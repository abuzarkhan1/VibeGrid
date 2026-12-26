use std::process::Command;
#[cfg(target_os = "macos")]
use std::str::FromStr;
#[cfg(target_os = "macos")]
use std::sync::Mutex;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(target_os = "macos")]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

const SCREEN_ASK_LABEL: &str = "crew-screen-ask";
const PNG_MAGIC: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

#[cfg(target_os = "macos")]
pub(crate) const DEFAULT_SHORTCUT: &str = "Alt+Shift+Space";

#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct ScreenAskState {
    shortcut: Mutex<Option<Shortcut>>,
}

#[cfg(target_os = "macos")]
pub(crate) fn parse_shortcut(value: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(value).map_err(|err| err.to_string())?;
    if !shortcut
        .mods
        .intersects(Modifiers::ALT | Modifiers::SUPER | Modifiers::CONTROL)
    {
        return Err("Use Option, Command, or Control with another key.".into());
    }
    Ok(shortcut)
}

#[cfg(target_os = "macos")]
trait ShortcutRegistry {
    fn register(&self, shortcut: Shortcut) -> Result<(), String>;
    fn unregister(&self, shortcut: Shortcut) -> Result<(), String>;
}

#[cfg(target_os = "macos")]
impl<R: tauri::Runtime> ShortcutRegistry for tauri_plugin_global_shortcut::GlobalShortcut<R> {
    fn register(&self, shortcut: Shortcut) -> Result<(), String> {
        tauri_plugin_global_shortcut::GlobalShortcut::<R>::register(self, shortcut)
            .map_err(|err| format!("Could not claim {shortcut}: {err}"))
    }

    fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
        tauri_plugin_global_shortcut::GlobalShortcut::<R>::unregister(self, shortcut)
            .map_err(|err| err.to_string())
    }
}

#[cfg(target_os = "macos")]
fn apply_shortcut(
    registry: &impl ShortcutRegistry,
    current: Option<Shortcut>,
    enabled: bool,
    next: Shortcut,
) -> Result<Option<Shortcut>, String> {
    if enabled {
        if current == Some(next) {
            return Ok(current);
        }
        registry.register(next)?;
        if let Some(previous) = current {
            if let Err(err) = registry.unregister(previous) {
                let _ = registry.unregister(next);
                return Err(format!("Could not release {previous}: {err}"));
            }
        }
        Ok(Some(next))
    } else {
        if let Some(previous) = current {
            registry.unregister(previous)?;
        }
        Ok(None)
    }
}

#[cfg(target_os = "macos")]
pub fn init(app: &AppHandle) {
    let state = ScreenAskState::default();
    if let Ok(shortcut) = parse_shortcut(DEFAULT_SHORTCUT) {
        match apply_shortcut(app.global_shortcut(), None, true, shortcut) {
            Ok(registered) => {
                if let Ok(mut slot) = state.shortcut.lock() {
                    *slot = registered;
                }
            }
            Err(err) => {
                eprintln!("vibegrid: could not claim Screen Ask shortcut: {err}");
            }
        }
    }
    app.manage(state);
}

#[cfg(target_os = "macos")]
pub fn shortcut_pressed(app: &AppHandle, shortcut: Shortcut) -> bool {
    let claimed = app
        .try_state::<ScreenAskState>()
        .and_then(|state| state.shortcut.lock().ok().and_then(|slot| *slot));
    if claimed != Some(shortcut) {
        return false;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = screen_ask_open(handle);
    });
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenAskSnapshot {
    pub image_base64: String,
    pub captured_at: i64,
}

pub(crate) fn validate_png_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < PNG_MAGIC.len() || bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("Payload is not a valid PNG image".to_string());
    }
    Ok(())
}

fn capture_screen_png_base64() -> Result<String, String> {
    let tmp =
        std::env::temp_dir().join(format!("vibegrid-screen-ask-{}.png", uuid::Uuid::new_v4()));
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("screencapture")
            .args(["-x", "-t", "png"])
            .arg(&tmp)
            .status()
            .map_err(|e| format!("Failed to run screencapture: {e}"))?;
        if !status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err("Screen capture cancelled or permission denied".to_string());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = tmp;
        return Err("Native screen capture is currently supported on macOS".to_string());
    }
    let bytes = std::fs::read(&tmp).map_err(|e| format!("Failed to read capture: {e}"))?;
    let _ = std::fs::remove_file(&tmp);
    validate_png_bytes(&bytes)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
pub fn screen_ask_open(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        return Err("Native screen capture is currently supported on macOS".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(win) = app.get_webview_window(SCREEN_ASK_LABEL) {
            let _ = win.show();
            let _ = win.set_focus();
            let _ = app.emit_to(SCREEN_ASK_LABEL, "crew_screen_ask_refresh", ());
            return Ok(());
        }
        let url = WebviewUrl::App("screen-ask.html".into());
        WebviewWindowBuilder::new(&app, SCREEN_ASK_LABEL, url)
            .title("Ask About Screen")
            .fullscreen(true)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .build()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn screen_ask_dismiss(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(SCREEN_ASK_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn screen_ask_snapshot() -> Result<ScreenAskSnapshot, String> {
    let image_base64 = tauri::async_runtime::spawn_blocking(capture_screen_png_base64)
        .await
        .map_err(|e| format!("Screen capture task failed: {e}"))??;
    let captured_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    Ok(ScreenAskSnapshot {
        image_base64,
        captured_at,
    })
}

#[tauri::command]
pub async fn screen_ask_submit(
    app: AppHandle,
    teammate_id: String,
    prompt: String,
    cropped_png_base64: String,
) -> Result<String, String> {
    let clean_b64 = cropped_png_base64
        .trim()
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(cropped_png_base64.trim())
        .to_string();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&clean_b64)
        .map_err(|e| format!("Invalid PNG payload: {e}"))?;
    validate_png_bytes(&bytes)?;
    let out_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("screen-ask");
    let path_str = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
        let file_path = out_dir.join(format!("ask-{}.png", uuid::Uuid::new_v4()));
        std::fs::write(&file_path, bytes).map_err(|e| e.to_string())?;
        Ok(file_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Failed to save screen capture: {e}"))??;

    let payload = serde_json::json!({
        "teammateId": teammate_id,
        "prompt": prompt,
        "imagePath": path_str,
    });
    if let Some(target) = crate::window::primary_workspace_window(&app) {
        let _ = app.emit_to(target.label(), "crew_screen_ask_submitted", &payload);
    }
    if let Some(win) = app.get_webview_window(SCREEN_ASK_LABEL) {
        let _ = win.hide();
    }
    Ok(path_str)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_png_magic_bytes() {
        assert!(validate_png_bytes(&PNG_MAGIC).is_ok());
        assert!(validate_png_bytes(b"not-a-png").is_err());
        assert!(validate_png_bytes(&[]).is_err());
    }

    #[test]
    fn rejects_truncated_header_and_accepts_full_png_payload() {
        assert!(validate_png_bytes(&PNG_MAGIC[..4]).is_err());
        let mut full = PNG_MAGIC.to_vec();
        full.extend_from_slice(&[0x00, 0x00, 0x00, 0x0D]);
        assert!(validate_png_bytes(&full).is_ok());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn default_shortcut_parses_and_is_distinct_from_other_global_shortcuts() {
        use tauri_plugin_global_shortcut::{Code, Modifiers};

        let screen_ask = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        assert_eq!(screen_ask.key, Code::Space);
        assert_eq!(screen_ask.mods, Modifiers::ALT | Modifiers::SHIFT);

        let composer =
            crate::quick_composer::parse_shortcut(crate::quick_composer::DEFAULT_SHORTCUT).unwrap();
        let appsnap =
            crate::quick_composer::parse_shortcut(crate::appsnap::DEFAULT_SHORTCUT).unwrap();
        let kill = crate::computer_use::kill_shortcut();

        assert_ne!(screen_ask, composer);
        assert_ne!(screen_ask, appsnap);
        assert_ne!(screen_ask, kill);
        assert!(parse_shortcut("Shift+Space").is_err());
        assert!(parse_shortcut("Space").is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn shortcut_registration_is_safe_and_reversible() {
        use std::cell::RefCell;

        #[derive(Default)]
        struct FakeRegistry {
            registered: RefCell<Vec<String>>,
            fail_register: bool,
        }

        impl ShortcutRegistry for FakeRegistry {
            fn register(&self, shortcut: Shortcut) -> Result<(), String> {
                if self.fail_register {
                    return Err("already registered".into());
                }
                self.registered.borrow_mut().push(shortcut.to_string());
                Ok(())
            }

            fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
                let text = shortcut.to_string();
                self.registered.borrow_mut().retain(|item| item != &text);
                Ok(())
            }
        }

        let first = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        let second = parse_shortcut("Alt+Shift+KeyS").unwrap();
        let registry = FakeRegistry::default();

        let current = apply_shortcut(&registry, None, true, first).unwrap();
        assert_eq!(current, Some(first));
        assert_eq!(registry.registered.borrow().len(), 1);

        let current = apply_shortcut(&registry, current, true, first).unwrap();
        assert_eq!(current, Some(first));
        assert_eq!(registry.registered.borrow().len(), 1);

        let current = apply_shortcut(&registry, current, true, second).unwrap();
        assert_eq!(current, Some(second));
        assert_eq!(&*registry.registered.borrow(), &[second.to_string()]);

        let current = apply_shortcut(&registry, current, false, second).unwrap();
        assert_eq!(current, None);
        assert!(registry.registered.borrow().is_empty());

        let rejecting = FakeRegistry {
            fail_register: true,
            ..Default::default()
        };
        assert!(apply_shortcut(&rejecting, Some(first), true, second).is_err());
    }
}
