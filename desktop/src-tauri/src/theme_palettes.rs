use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

pub const THEME_PALETTES_CHANGED_EVENT: &str = "crew-theme-palettes-changed";
const WATCH_POLL_INTERVAL: Duration = Duration::from_secs(2);
const EXAMPLE_PALETTE_FILENAME: &str = "midnight-ocean.json";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemePalette {
    pub id: String,
    pub name: String,
    pub appearance: String,
    pub colors: HashMap<String, String>,
}

pub type PaletteSnapshot = BTreeMap<PathBuf, (u128, u64)>;

const REQUIRED_KEYS: &[&str] = &[
    "canvas",
    "surface",
    "sidebar",
    "text",
    "textMuted",
    "border",
    "accent",
];

struct WatcherState {
    ref_count: usize,
    running: bool,
}

fn watcher_control() -> &'static Arc<(Mutex<WatcherState>, Condvar)> {
    static CONTROL: OnceLock<Arc<(Mutex<WatcherState>, Condvar)>> = OnceLock::new();
    CONTROL.get_or_init(|| {
        Arc::new((
            Mutex::new(WatcherState {
                ref_count: 0,
                running: false,
            }),
            Condvar::new(),
        ))
    })
}

pub fn palettes_dir_for_app(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("themes"))
}

pub fn is_valid_hex_color(value: &str) -> bool {
    let s = value.trim();
    if !s.starts_with('#') {
        return false;
    }
    let hex = &s[1..];
    (hex.len() == 6 || hex.len() == 8) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn parse_palette_json(id: &str, raw: &str) -> Result<CustomThemePalette, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("Invalid theme JSON: {e}"))?;
    let name = parsed
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing theme name".to_string())?
        .to_string();
    let appearance = parsed
        .get("appearance")
        .and_then(|v| v.as_str())
        .filter(|a| *a == "dark" || *a == "light")
        .ok_or_else(|| "appearance must be 'dark' or 'light'".to_string())?
        .to_string();
    let colors_obj = parsed
        .get("colors")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "Missing colors object".to_string())?;
    let mut colors = HashMap::new();
    for (k, v) in colors_obj {
        let Some(val) = v.as_str() else {
            return Err(format!("Color '{k}' must be a string"));
        };
        if !is_valid_hex_color(val) {
            return Err(format!("Color '{k}' has invalid hex '{val}'"));
        }
        colors.insert(k.clone(), val.trim().to_string());
    }
    for req in REQUIRED_KEYS {
        if !colors.contains_key(*req) {
            return Err(format!("Missing required color '{req}'"));
        }
    }
    Ok(CustomThemePalette {
        id: id.to_string(),
        name,
        appearance,
        colors,
    })
}

pub fn scan_palettes_dir(dir: &Path) -> Vec<CustomThemePalette> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(palette) = parse_palette_json(stem, &raw) {
                out.push(palette);
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn snapshot_palettes_dir(dir: &Path) -> PaletteSnapshot {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return BTreeMap::new();
    };
    let mut snap = BTreeMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let mtime_nanos = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        snap.insert(path, (mtime_nanos, meta.len()));
    }
    snap
}

pub fn snapshots_differ(prev: &PaletteSnapshot, next: &PaletteSnapshot) -> bool {
    prev != next
}

fn dir_has_json_files(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries
        .flatten()
        .any(|entry| entry.path().extension().and_then(|e| e.to_str()) == Some("json"))
}

fn example_palette_json() -> &'static str {
    r##"{
  "name": "Midnight Ocean",
  "appearance": "dark",
  "colors": {
    "canvas": "#0f172a",
    "surface": "#1e293b",
    "sidebar": "#0b1120",
    "text": "#f1f5f9",
    "textMuted": "#94a3b8",
    "border": "#334155",
    "accent": "#38bdf8",
    "success": "#34d399",
    "warning": "#fbbf24",
    "danger": "#f87171"
  }
}
"##
}

pub fn create_example_palette_in_dir(dir: &Path) -> Result<Option<CustomThemePalette>, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    if dir_has_json_files(dir) {
        return Ok(None);
    }
    let path = dir.join(EXAMPLE_PALETTE_FILENAME);
    let raw = example_palette_json();
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("midnight-ocean");
    let parsed = parse_palette_json(stem, raw)?;
    std::fs::write(&path, raw).map_err(|e| e.to_string())?;
    Ok(Some(parsed))
}

#[tauri::command]
pub fn theme_palettes_list(app: AppHandle) -> Result<Vec<CustomThemePalette>, String> {
    let dir = palettes_dir_for_app(&app)?;
    Ok(scan_palettes_dir(&dir))
}

#[tauri::command]
pub fn theme_palettes_dir_path(app: AppHandle) -> Result<String, String> {
    let dir = palettes_dir_for_app(&app)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn theme_palettes_open_dir(app: AppHandle) -> Result<String, String> {
    let dir = palettes_dir_for_app(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path_str = dir.to_string_lossy().into_owned();
    app.opener()
        .open_path(path_str.clone(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(path_str)
}

#[tauri::command]
pub fn theme_palettes_create_example(app: AppHandle) -> Result<Option<CustomThemePalette>, String> {
    let dir = palettes_dir_for_app(&app)?;
    let created = create_example_palette_in_dir(&dir)?;
    if created.is_some() {
        let _ = app.emit(THEME_PALETTES_CHANGED_EVENT, ());
    }
    Ok(created)
}

#[tauri::command]
pub fn theme_palettes_watch_start(app: AppHandle) -> Result<(), String> {
    let dir = palettes_dir_for_app(&app)?;
    let control = Arc::clone(watcher_control());
    let should_spawn = {
        let mut guard = control
            .0
            .lock()
            .map_err(|_| "Theme palette watcher lock poisoned".to_string())?;
        guard.ref_count = guard.ref_count.saturating_add(1);
        if guard.running {
            false
        } else {
            guard.running = true;
            true
        }
    };
    if !should_spawn {
        return Ok(());
    }

    let thread_control = Arc::clone(&control);
    let spawn_result = std::thread::Builder::new()
        .name("crew-theme-palettes-watch".to_string())
        .spawn(move || {
            let mut prev = snapshot_palettes_dir(&dir);
            loop {
                let keep_running = {
                    let guard = match thread_control.0.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    if guard.ref_count == 0 {
                        let mut g = guard;
                        g.running = false;
                        return;
                    }
                    let (mut guard, _) =
                        match thread_control.1.wait_timeout(guard, WATCH_POLL_INTERVAL) {
                            Ok(res) => res,
                            Err(_) => return,
                        };
                    if guard.ref_count == 0 {
                        guard.running = false;
                        return;
                    }
                    true
                };
                if !keep_running {
                    return;
                }
                let next = snapshot_palettes_dir(&dir);
                if snapshots_differ(&prev, &next) {
                    prev = next;
                    let _ = app.emit(THEME_PALETTES_CHANGED_EVENT, ());
                }
            }
        });

    if let Err(err) = spawn_result {
        if let Ok(mut guard) = control.0.lock() {
            guard.ref_count = guard.ref_count.saturating_sub(1);
            guard.running = false;
        }
        return Err(err.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn theme_palettes_watch_stop() -> Result<(), String> {
    let control = watcher_control();
    let mut guard = control
        .0
        .lock()
        .map_err(|_| "Theme palette watcher lock poisoned".to_string())?;
    guard.ref_count = guard.ref_count.saturating_sub(1);
    if guard.ref_count == 0 {
        control.1.notify_all();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_good_and_rejects_bad_theme_palettes() {
        let good = r##"{
          "name": "Midnight Tokyo",
          "appearance": "dark",
          "colors": {
            "canvas": "#1a1b26",
            "surface": "#24283b",
            "sidebar": "#13141c",
            "text": "#a9b1d6",
            "textMuted": "#565f89",
            "border": "#414868",
            "accent": "#7aa2f7"
          }
        }"##;
        let parsed = parse_palette_json("midnight-tokyo", good).unwrap();
        assert_eq!(parsed.name, "Midnight Tokyo");
        assert_eq!(parsed.appearance, "dark");

        let bad_hex = good.replace("#7aa2f7", "not-a-color");
        assert!(parse_palette_json("bad", &bad_hex).is_err());

        let missing_key =
            r##"{"name":"Incomplete","appearance":"dark","colors":{"canvas":"#000000"}}"##;
        assert!(parse_palette_json("inc", missing_key).is_err());
    }

    #[test]
    fn scans_palette_directory_ignoring_invalid_files_and_sorting_by_name() {
        let dir = std::env::temp_dir().join(format!("vg-themes-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let make = |name: &str| {
            format!(
                r##"{{"name":"{name}","appearance":"dark","colors":{{"canvas":"#101010","surface":"#202020","sidebar":"#151515","text":"#ffffff","textMuted":"#888888","border":"#333333","accent":"#4da3f5"}}}}"##
            )
        };
        std::fs::write(dir.join("zeta.json"), make("Zeta")).unwrap();
        std::fs::write(dir.join("alpha.json"), make("Alpha")).unwrap();
        std::fs::write(dir.join("broken.json"), "{not-valid-json").unwrap();
        std::fs::write(dir.join("notes.txt"), "ignore").unwrap();

        let scanned = scan_palettes_dir(&dir);
        assert_eq!(scanned.len(), 2);
        assert_eq!(scanned[0].name, "Alpha");
        assert_eq!(scanned[1].name, "Zeta");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_optional_semantic_keys_and_rejects_invalid_optional_hex() {
        let with_optional = r##"{
          "name": "Nordic Slate",
          "appearance": "dark",
          "colors": {
            "canvas": "#1a1b26",
            "surface": "#24283b",
            "sidebar": "#13141c",
            "text": "#e2e8f0",
            "textMuted": "#94a3b8",
            "border": "#334155",
            "accent": "#60a5fa",
            "success": "#22c55e",
            "warning": "#f59e0b",
            "danger": "#ef4444"
          }
        }"##;
        let parsed = parse_palette_json("nordic-slate", with_optional).unwrap();
        assert_eq!(
            parsed.colors.get("success").map(String::as_str),
            Some("#22c55e")
        );
        assert_eq!(
            parsed.colors.get("warning").map(String::as_str),
            Some("#f59e0b")
        );
        assert_eq!(
            parsed.colors.get("danger").map(String::as_str),
            Some("#ef4444")
        );

        let bad_optional = with_optional.replace("#ef4444", "red");
        assert!(parse_palette_json("bad-danger", &bad_optional).is_err());

        let non_string_optional = with_optional.replace("\"#f59e0b\"", "12345");
        assert!(parse_palette_json("bad-warning-type", &non_string_optional).is_err());
    }

    #[test]
    fn detects_snapshot_diff_on_create_edit_and_delete_ignoring_non_json() {
        let dir = std::env::temp_dir().join(format!(
            "vg-themes-snap-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let snap0 = snapshot_palettes_dir(&dir);
        assert!(snap0.is_empty());

        std::fs::write(dir.join("library.sqlite3"), b"sqlite-placeholder").unwrap();
        let snap_after_db = snapshot_palettes_dir(&dir);
        assert!(!snapshots_differ(&snap0, &snap_after_db));

        let palette_path = dir.join("ocean.json");
        std::fs::write(&palette_path, r##"{"name":"Ocean"}"##).unwrap();
        let snap1 = snapshot_palettes_dir(&dir);
        assert!(snapshots_differ(&snap0, &snap1));
        assert!(!snapshots_differ(&snap1, &snapshot_palettes_dir(&dir)));

        std::fs::write(&palette_path, r##"{"name":"Ocean Revised"}"##).unwrap();
        let snap2 = snapshot_palettes_dir(&dir);
        assert!(snapshots_differ(&snap1, &snap2));

        std::fs::remove_file(&palette_path).unwrap();
        let snap3 = snapshot_palettes_dir(&dir);
        assert!(snapshots_differ(&snap2, &snap3));
        assert!(snap3.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn creates_example_palette_only_when_no_json_files_exist() {
        let dir = std::env::temp_dir().join(format!(
            "vg-themes-example-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("library.sqlite3"), b"db").unwrap();

        let created = create_example_palette_in_dir(&dir).unwrap();
        let palette = created.expect("expected example palette to be created");
        assert_eq!(palette.appearance, "dark");
        assert!(palette.colors.contains_key("canvas"));
        assert!(palette.colors.contains_key("success"));
        assert!(palette.colors.contains_key("warning"));
        assert!(palette.colors.contains_key("danger"));
        assert_eq!(scan_palettes_dir(&dir).len(), 1);

        let second = create_example_palette_in_dir(&dir).unwrap();
        assert!(second.is_none());
        assert_eq!(scan_palettes_dir(&dir).len(), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
