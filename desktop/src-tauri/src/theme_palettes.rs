use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemePalette {
    pub id: String,
    pub name: String,
    pub appearance: String,
    pub colors: HashMap<String, String>,
}

const REQUIRED_KEYS: &[&str] = &[
    "canvas",
    "surface",
    "sidebar",
    "text",
    "textMuted",
    "border",
    "accent",
];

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

#[tauri::command]
pub fn theme_palettes_list(app: AppHandle) -> Result<Vec<CustomThemePalette>, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("themes");
    Ok(scan_palettes_dir(&dir))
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
}
