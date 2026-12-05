//! Holds the operating system out of idle sleep for the React window. The GPUI
//! shell uses `App::prevent_idle_sleep`; both honor the same saved mode.

use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
struct ActiveHold {
    owners: std::collections::HashSet<String>,
    hold: Option<platform::Hold>,
}

#[derive(Default)]
pub struct KeepAwakeState {
    state: Mutex<ActiveHold>,
}

impl KeepAwakeState {
    pub(crate) fn apply(&self, window: &str, active: bool) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Keep-awake state is poisoned".to_string())?;
        if active {
            if state.hold.is_none() {
                state.hold = Some(platform::Hold::acquire()?);
            }
            state.owners.insert(window.to_owned());
        } else {
            state.owners.remove(window);
            if state.owners.is_empty() {
                state.hold = None;
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn keep_awake_set(
    window: tauri::Window,
    state: State<'_, KeepAwakeState>,
    active: bool,
) -> Result<(), String> {
    state.apply(window.label(), active)
}

#[cfg(target_os = "macos")]
mod platform {
    use std::process::{Child, Command, Stdio};

    pub struct Hold(Child);

    impl Hold {
        pub fn acquire() -> Result<Self, String> {
            let child = Command::new("/usr/bin/caffeinate")
                // Display, idle, and disk sleep stay off until this process exits.
                .args(["-dims", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|err| format!("Could not start caffeinate: {err}"))?;
            Ok(Self(child))
        }

        #[cfg(test)]
        pub fn pid(&self) -> u32 {
            self.0.id()
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
    };
    use windows_sys::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    pub struct Hold(OwnedHandle);

    impl Hold {
        pub fn acquire() -> Result<Self, String> {
            let mut reason: Vec<u16> = "VibeGrid is running agent work\0".encode_utf16().collect();
            let context = REASON_CONTEXT {
                Version: 0,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: reason.as_mut_ptr(),
                },
            };
            let handle = unsafe { PowerCreateRequest(&context) };
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                return Err("Could not create the power request".into());
            }
            let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
            if unsafe { PowerSetRequest(handle.as_raw_handle(), PowerRequestSystemRequired) } == 0 {
                return Err("Could not hold the system awake".into());
            }
            Ok(Self(handle))
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            unsafe {
                PowerClearRequest(self.0.as_raw_handle(), PowerRequestSystemRequired);
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::process::{Child, Command, Stdio};

    pub struct Hold(Child);

    impl Hold {
        pub fn acquire() -> Result<Self, String> {
            let child = Command::new("systemd-inhibit")
                .args([
                    "--what=idle",
                    "--who=VibeGrid",
                    "--why=Agent work is running",
                    "--mode=block",
                    "sleep",
                    "infinity",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|err| format!("Could not start systemd-inhibit: {err}"))?;
            Ok(Self(child))
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_state_is_thread_safe() {
        fn managed<T: Send + Sync + 'static>() {}
        managed::<KeepAwakeState>();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn releasing_one_window_does_not_release_another() {
        let state = KeepAwakeState::default();
        state.apply("first", true).unwrap();
        state.apply("second", true).unwrap();
        state.apply("idle", false).unwrap();
        state.apply("first", false).unwrap();
        assert!(state.state.lock().unwrap().hold.is_some());
        state.apply("second", false).unwrap();
        assert!(state.state.lock().unwrap().hold.is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_repeated_hold_reuses_the_assertion_and_release_clears_it() {
        fn alive(pid: u32) -> bool {
            unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
        }

        let state = KeepAwakeState::default();
        state.apply("first", true).unwrap();
        let pid = state.state.lock().unwrap().hold.as_ref().unwrap().pid();
        assert!(alive(pid), "caffeinate must be running while held");

        state.apply("first", true).unwrap();
        assert_eq!(
            state.state.lock().unwrap().hold.as_ref().unwrap().pid(),
            pid,
            "a second hold must not start another caffeinate"
        );

        state.apply("first", false).unwrap();
        assert!(state.state.lock().unwrap().hold.is_none());
        assert!(!alive(pid), "releasing the hold must stop caffeinate");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn toggling_the_hold_is_idempotent() {
        let state = KeepAwakeState::default();
        state.apply("first", false).unwrap();
        assert!(state.state.lock().unwrap().hold.is_none());
    }
}
