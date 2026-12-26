use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const EVENT: &str = "vibegrid:update-progress";

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Downloading,
    Installing,
    Ready,
    Restarting,
    Failed,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Progress {
    revision: u32,
    phase: Phase,
    current_version: String,
    version: String,
    downloaded_bytes: Option<u64>,
    total_bytes: Option<u64>,
    progress: Option<u8>,
    error: Option<String>,
}

type InstallTask = Box<dyn FnOnce() -> Result<(), String> + Send + 'static>;

pub(crate) struct AppUpdate {
    progress: Mutex<Option<Progress>>,
    pending_install: Mutex<Option<InstallTask>>,
}

impl Default for AppUpdate {
    fn default() -> Self {
        Self {
            progress: Mutex::new(None),
            pending_install: Mutex::new(None),
        }
    }
}

impl AppUpdate {
    fn start(&self, current_version: String, version: String) -> Result<Option<Progress>, String> {
        let mut slot = self
            .progress
            .lock()
            .map_err(|_| "Update state is unavailable")?;
        if slot
            .as_ref()
            .is_some_and(|active| active.phase != Phase::Failed)
        {
            return Ok(None);
        }
        let update = Progress {
            revision: slot.as_ref().map_or(1, |active| active.revision + 1),
            phase: Phase::Downloading,
            current_version,
            version,
            downloaded_bytes: None,
            total_bytes: None,
            progress: None,
            error: None,
        };
        *slot = Some(update.clone());
        Ok(Some(update))
    }

    fn change(&self, change: impl FnOnce(&mut Progress) -> bool) -> Option<Progress> {
        let mut state = self.progress.lock().ok()?;
        let update = state.as_mut()?;
        if !change(update) {
            return None;
        }
        update.revision += 1;
        Some(update.clone())
    }
}

fn emit(app: &AppHandle, progress: Progress) {
    let _ = app.emit(EVENT, progress);
}

#[tauri::command]
pub(crate) fn app_update_status(state: tauri::State<'_, AppUpdate>) -> Option<Progress> {
    state.progress.lock().ok()?.clone()
}

#[tauri::command]
pub(crate) async fn app_update_install(app: AppHandle, version: String) -> Result<bool, String> {
    use tauri::utils::{config::BundleType, platform::bundle_type};

    if matches!(bundle_type(), Some(BundleType::Deb | BundleType::Rpm)) {
        return Err("Update this installation with its package manager.".into());
    }

    let state = app.state::<AppUpdate>();
    let Some(started) = state.start(app.package_info().version.to_string(), version.clone())?
    else {
        return Ok(false);
    };
    emit(&app, started);

    let result = download_and_install(&app, &state, &version).await;

    if let Some(finished) = state.change(|update| {
        update.phase = if result.is_ok() {
            Phase::Ready
        } else {
            Phase::Failed
        };
        update.error = result.as_ref().err().cloned();
        true
    }) {
        emit(&app, finished);
    }
    result.map(|()| true)
}

fn download_progress_percent(bytes: u64, total: Option<u64>) -> Option<u8> {
    total
        .filter(|total| *total > 0)
        .map(|total| (((bytes as f64) * 100.0 / total as f64).floor().min(99.0)) as u8)
}

async fn download_and_install(
    app: &AppHandle,
    state: &AppUpdate,
    version: &str,
) -> Result<(), String> {
    let app_for_exit = app.clone();
    let update = app
        .updater_builder()
        .configure_client(|client| {
            client
                .connect_timeout(Duration::from_secs(20))
                .read_timeout(Duration::from_secs(45))
        })
        .on_before_exit(move || crate::window::cleanup_before_exit(&app_for_exit))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?
        .filter(|update| update.version == version)
        .ok_or("The offered version has changed. Check for updates again.")?;

    let mut bytes = 0u64;
    let mut last_emit = None::<Instant>;
    let payload = update
        .download(
            |chunk, total| {
                bytes += chunk as u64;
                let now = Instant::now();
                if last_emit
                    .is_some_and(|last| now.duration_since(last) < Duration::from_millis(100))
                {
                    return;
                }
                last_emit = Some(now);
                if let Some(progress) = state.change(|progress| {
                    progress.downloaded_bytes = Some(bytes);
                    progress.total_bytes = total.filter(|total| *total > 0);
                    progress.progress = download_progress_percent(bytes, total);
                    true
                }) {
                    emit(app, progress);
                }
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;

    if let Some(installing) = state.change(|progress| {
        progress.downloaded_bytes = Some(payload.len() as u64);
        progress.total_bytes = progress.downloaded_bytes;
        progress.progress = Some(100);
        progress.phase = Phase::Installing;
        true
    }) {
        emit(app, installing);
    }
    #[cfg(windows)]
    {
        state.store_install(Box::new(move || {
            update.install(&payload).map_err(|error| error.to_string())
        }));
        Ok(())
    }
    #[cfg(not(windows))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            update.install(&payload).map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

impl AppUpdate {
    #[cfg(any(windows, test))]
    fn store_install(&self, task: InstallTask) {
        if let Ok(mut slot) = self.pending_install.lock() {
            *slot = Some(task);
        }
    }

    fn take_install(&self) -> Option<InstallTask> {
        self.pending_install.lock().ok()?.take()
    }

    pub(crate) fn is_restart_pending(&self) -> bool {
        self.progress.lock().ok().is_some_and(|slot| {
            slot.as_ref()
                .is_some_and(|update| update.phase == Phase::Restarting)
        })
    }

    pub(crate) fn begin_restart(&self) -> Option<Progress> {
        self.change(|update| {
            if update.phase != Phase::Ready {
                return false;
            }
            update.phase = Phase::Restarting;
            update.error = None;
            true
        })
    }

    pub(crate) fn defer_restart(&self, error: Option<&str>) -> Option<Progress> {
        self.change(|update| {
            if update.phase != Phase::Restarting {
                return false;
            }
            update.phase = Phase::Ready;
            update.error = error.map(str::to_owned);
            true
        })
    }

    #[cfg(test)]
    pub(crate) fn seed_ready_for_test(&self) {
        let _ = self.start("1.0.0".into(), "1.1.0".into());
        self.change(|update| {
            update.phase = Phase::Ready;
            true
        });
    }
}

pub(crate) fn restart_pending(app: &AppHandle) -> bool {
    app.try_state::<AppUpdate>()
        .is_some_and(|state| state.is_restart_pending())
}

pub(crate) fn defer_restart(app: &AppHandle, error: Option<&str>) -> bool {
    let Some(state) = app.try_state::<AppUpdate>() else {
        return false;
    };
    if let Some(ready) = state.defer_restart(error) {
        emit(app, ready);
        return true;
    }
    false
}

pub(crate) fn install_pending(app: &AppHandle) -> Result<(), String> {
    let task = app
        .try_state::<AppUpdate>()
        .and_then(|state| state.take_install());
    if let Some(task) = task {
        task()?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn app_update_restart(app: AppHandle) -> Result<(), String> {
    let Some(state) = app.try_state::<AppUpdate>() else {
        return Err("Update state is unavailable".into());
    };
    if let Some(restarting) = state.begin_restart() {
        emit(&app, restarting);
        // EXTERNAL(Tauri): Tauri ignores prevent_exit for a restart, so every window must
        // confirm and persist first and the restart runs from confirm_quit.
        crate::window::request_quit(&app);
    } else if restart_pending(&app) {
        crate::window::request_quit(&app);
    } else {
        return Err("No installed update is ready to restart.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deferring_a_restart_preserves_the_install_and_allows_another_attempt() {
        let state = AppUpdate::default();
        state.start("1.0.0".into(), "1.1.0".into()).unwrap();
        assert!(state.begin_restart().is_none());
        state.change(|update| {
            update.phase = Phase::Ready;
            true
        });
        let first = state.begin_restart().unwrap();
        assert!(state.begin_restart().is_none());
        let canceled = state.defer_restart(None).unwrap();
        assert!(canceled.phase == Phase::Ready && canceled.error.is_none());
        assert!(state
            .start("1.0.0".into(), "1.1.0".into())
            .unwrap()
            .is_none());
        let retry = state.begin_restart().unwrap();
        assert!(retry.revision > canceled.revision && canceled.revision > first.revision);
        let failed = state.defer_restart(Some("save failed")).unwrap();
        assert_eq!(failed.error.as_deref(), Some("save failed"));
        assert!(state.begin_restart().unwrap().error.is_none());
    }

    #[test]
    fn download_progress_percent_bounds_edges() {
        assert_eq!(download_progress_percent(0, None), None);
        assert_eq!(download_progress_percent(50, Some(0)), None);
        assert_eq!(download_progress_percent(50, Some(100)), Some(50));
        assert_eq!(download_progress_percent(100, Some(100)), Some(99));
        assert_eq!(download_progress_percent(150, Some(100)), Some(99));
    }

    #[test]
    fn deferred_install_runs_only_when_taken() {
        let state = AppUpdate::default();
        let ran = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = ran.clone();
        state.store_install(Box::new(move || {
            flag.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        }));
        assert!(!ran.load(std::sync::atomic::Ordering::SeqCst));
        let task = state.take_install().expect("pending install task");
        task().unwrap();
        assert!(ran.load(std::sync::atomic::Ordering::SeqCst));
        assert!(state.take_install().is_none());
    }

    #[test]
    fn only_one_window_can_install_until_the_process_restarts() {
        let state = AppUpdate::default();
        std::thread::scope(|scope| {
            let attempts: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| state.start("1.0.0".into(), "1.1.0".into()).unwrap()))
                .collect();
            let acquired = attempts
                .into_iter()
                .filter_map(|attempt| attempt.join().unwrap())
                .count();
            assert_eq!(acquired, 1);
        });

        state.change(|update| {
            update.phase = Phase::Ready;
            true
        });
        assert!(state
            .start("1.0.0".into(), "1.1.0".into())
            .unwrap()
            .is_none());

        state.change(|update| {
            update.phase = Phase::Failed;
            true
        });
        assert!(state
            .start("1.0.0".into(), "1.1.0".into())
            .unwrap()
            .is_some());
    }
}
