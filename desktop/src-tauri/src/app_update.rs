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
    progress: Option<u8>,
    error: Option<String>,
}

#[derive(Default)]
pub(crate) struct AppUpdate(Mutex<Option<Progress>>);

impl AppUpdate {
    fn start(&self, current_version: String, version: String) -> Result<Option<Progress>, String> {
        let mut slot = self.0.lock().map_err(|_| "Update state is unavailable")?;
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
            progress: None,
            error: None,
        };
        *slot = Some(update.clone());
        Ok(Some(update))
    }

    fn change(&self, change: impl FnOnce(&mut Progress) -> bool) -> Option<Progress> {
        let mut state = self.0.lock().ok()?;
        let update = state.as_mut()?;
        if !change(update) {
            return None;
        }
        update.revision += 1;
        Some(update.clone())
    }
}

fn emit(app: &AppHandle, progress: Progress) {
    // Other windows, including one opened during an update, can also read the
    // latest snapshot from the process even if they missed an event.
    let _ = app.emit(EVENT, progress);
}

#[tauri::command]
pub(crate) fn app_update_status(state: tauri::State<'_, AppUpdate>) -> Option<Progress> {
    state.0.lock().ok()?.clone()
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

async fn download_and_install(
    app: &AppHandle,
    state: &AppUpdate,
    version: &str,
) -> Result<(), String> {
    let update = app
        .updater()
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
                    progress.progress = total.filter(|total| *total > 0).map(|total| {
                        (((bytes as f64) * 100.0 / total as f64).round().min(100.0)) as u8
                    });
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
        progress.phase = Phase::Installing;
        true
    }) {
        emit(app, installing);
    }
    update.install(payload).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn app_update_restart(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppUpdate>();
    if let Some(restarting) = state.change(|update| {
        if update.phase != Phase::Ready {
            return false;
        }
        update.phase = Phase::Restarting;
        true
    }) {
        emit(&app, restarting);
        app.request_restart();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert!(
            state
                .start("1.0.0".into(), "1.1.0".into())
                .unwrap()
                .is_none()
        );

        state.change(|update| {
            update.phase = Phase::Failed;
            true
        });
        assert!(
            state
                .start("1.0.0".into(), "1.1.0".into())
                .unwrap()
                .is_some()
        );
    }
}
