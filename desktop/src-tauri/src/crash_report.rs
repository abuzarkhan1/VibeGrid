use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tauri::Manager;

const MAX_FRAME_CHARS: usize = 240;
const MAX_OUTPUT_CHARS: usize = 200;
const MAX_FRAMES: usize = 16;
const CRASH_MARKER: &str = "last-native-crash-v1";

#[derive(Clone, Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingCrashReport {
    pub signal: String,
    pub arch: String,
    pub os_version: String,
    pub fingerprint: String,
    pub stack: Vec<String>,
}

fn replace_numbers(token: &str) -> String {
    let mut output = String::new();
    let mut in_number = false;
    for ch in token.chars() {
        if ch.is_ascii_digit() {
            if !in_number {
                output.push('N');
                in_number = true;
            }
            continue;
        }
        in_number = false;
        output.push(ch);
    }
    output
}

fn is_address(token: &str) -> bool {
    let Some(rest) = token
        .strip_prefix("0x")
        .or_else(|| token.strip_prefix("0X"))
    else {
        return false;
    };
    rest.len() >= 4 && rest.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn is_uuid(token: &str) -> bool {
    const WIDTHS: [usize; 5] = [8, 4, 4, 4, 12];
    let parts = token.split('-').collect::<Vec<_>>();
    parts.len() == WIDTHS.len()
        && parts.iter().zip(WIDTHS).all(|(part, width)| {
            part.len() == width && part.chars().all(|ch| ch.is_ascii_hexdigit())
        })
}

pub fn normalize_frame(frame: &str) -> String {
    fn flush(token: &mut String, output: &mut String) {
        if token.is_empty() {
            return;
        }
        let raw = std::mem::take(token);
        let part = if is_address(&raw) || is_uuid(&raw) {
            "[id]".to_string()
        } else if raw.starts_with("/Users/")
            || raw.starts_with("/home/")
            || raw.starts_with("C:\\Users\\")
        {
            "[user]".to_string()
        } else {
            replace_numbers(&raw)
        };
        if !output.is_empty() {
            output.push(' ');
        }
        output.push_str(&part);
    }
    let collapsed = frame.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    let mut output = String::new();
    let mut token = String::new();
    for ch in collapsed.chars() {
        if ch.is_whitespace() {
            flush(&mut token, &mut output);
            continue;
        }
        if token.len() >= MAX_FRAME_CHARS {
            continue;
        }
        token.push(ch);
    }
    flush(&mut token, &mut output);
    output.chars().take(MAX_OUTPUT_CHARS).collect()
}

pub fn normalize_frames(frames: &[String]) -> Vec<String> {
    frames
        .iter()
        .map(|frame| normalize_frame(frame))
        .filter(|frame| !frame.is_empty())
        .take(MAX_FRAMES)
        .collect()
}

pub fn fingerprint(frames: &[String], category: &str) -> String {
    let normalized = normalize_frames(frames);
    let body = format!(
        "{category}\n{}",
        normalized
            .iter()
            .take(6)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
    let digest = Sha256::digest(body.as_bytes());
    digest[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn crash_marker_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CRASH_MARKER))
}

pub fn crash_enabled(app: &tauri::AppHandle) -> bool {
    crate::telemetry::consent::crash_enabled(app)
}

#[tauri::command]
pub fn crash_report_enabled(app: tauri::AppHandle) -> bool {
    crash_enabled(&app)
}

pub fn install_crash_capture(app: &tauri::AppHandle) {
    let Ok(directory) = app.path().app_data_dir() else {
        return;
    };
    let state = app.clone();
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if crash_enabled(&state) {
            let backtrace = std::backtrace::Backtrace::force_capture().to_string();
            if std::fs::create_dir_all(&directory).is_ok() {
                let _ = std::fs::write(directory.join(CRASH_MARKER), backtrace);
            }
        }
        previous(info);
    }));
}

fn platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else if cfg!(target_arch = "x86") {
        "x86"
    } else if cfg!(target_arch = "arm") {
        "arm"
    } else {
        "other"
    }
}

#[tauri::command]
pub fn crash_report_take(app: tauri::AppHandle) -> Result<Option<PendingCrashReport>, String> {
    let Some(marker) = crash_marker_path(&app) else {
        return Err("Crash diagnostics are unavailable".into());
    };
    if !crash_enabled(&app) {
        let _ = std::fs::remove_file(&marker);
        return Ok(None);
    }
    let content = match std::fs::read_to_string(&marker) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Crash diagnostics are unavailable".into()),
    };
    let normalized = normalize_frames(&content.lines().map(str::to_owned).collect::<Vec<_>>());
    if normalized.is_empty() {
        let _ = std::fs::remove_file(&marker);
        return Ok(None);
    }
    let fp = fingerprint(&normalized, "native_panic");
    let _ = std::fs::remove_file(&marker);
    Ok(Some(PendingCrashReport {
        signal: "native_panic".into(),
        arch: arch().into(),
        os_version: format!("{} {}", platform(), arch()),
        fingerprint: fp,
        stack: normalized,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalisation_groups_the_same_bug_across_paths_and_addresses() {
        let first = normalize_frame("0x7ff9 app::run at /Users/alice/src/main.rs:42:9");
        let second = normalize_frame("0xdeadbeef app::run at /Users/bob/src/main.rs:99:1");
        assert_eq!(first, second);
        assert!(!first.contains("alice"));
        assert_eq!(
            fingerprint(std::slice::from_ref(&first), "native_panic"),
            fingerprint(std::slice::from_ref(&second), "native_panic")
        );
        assert_ne!(
            fingerprint(std::slice::from_ref(&first), "native_crash"),
            fingerprint(&[first], "native_panic")
        );
        assert_eq!(
            normalize_frame("thread 1234 id 0af7c2d3-93b1-4f2a-9c11-2b8f0d7e5a66"),
            "thread N id [id]"
        );
    }

    #[test]
    fn frame_and_token_limits_are_enforced() {
        let frames = (0..40)
            .map(|index| format!("function{index} {}", "x".repeat(500)))
            .collect::<Vec<_>>();
        let normalized = normalize_frames(&frames);
        assert_eq!(normalized.len(), MAX_FRAMES);
        assert!(normalized
            .iter()
            .all(|frame| frame.chars().count() <= MAX_OUTPUT_CHARS));
        assert!(normalized.iter().all(|frame| !frame.is_empty()));
    }

    #[test]
    fn pending_crash_report_serializes_camel_case_with_hex_fingerprint() {
        let frames = vec!["0x1234 app::run at /Users/alice/lib.rs:10".to_string()];
        let report = PendingCrashReport {
            signal: "native_panic".into(),
            arch: arch().into(),
            os_version: format!("{} {}", platform(), arch()),
            fingerprint: fingerprint(&frames, "native_panic"),
            stack: normalize_frames(&frames),
        };
        let value = serde_json::to_value(&report).unwrap();
        assert_eq!(value["signal"], "native_panic");
        let fp = value["fingerprint"].as_str().unwrap();
        assert_eq!(fp.len(), 32);
        assert!(fp
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert!(value["osVersion"].is_string());
        assert!(value.get("os_version").is_none());
        assert_eq!(value["stack"].as_array().unwrap().len(), 1);
    }
}
