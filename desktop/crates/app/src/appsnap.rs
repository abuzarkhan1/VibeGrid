//! AppSnap: the rules behind a frontmost-window capture. Both apps (Tauri and
//! GPUI) share these filters, caps and validations; the platform layer lives in
//! `appsnap::macos`.
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};

pub const MAX_WINDOWS: usize = 50;
pub const MAX_ICON_BYTES: usize = 128 * 1024;
pub const MAX_CAPTURE_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_CAPTURE_DIMENSION: u32 = 16_384;
pub const MAX_CAPTURE_PIXELS: u64 = 16_777_216;
pub const MAX_CAPTURE_DECODED_BYTES: u64 = 64 * 1024 * 1024;
pub const LEVEL_FLOOR_DB: f32 = -60.0;
pub const LEVEL_INTERVAL_MS: u64 = 33;
pub const LEVEL_MAX_SAMPLES: usize = 303;
pub const LEVEL_CAP_MS: u64 = 10_000;
pub const LEVEL_ZERO_STREAK: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    PermissionDenied,
    NoWindows,
    Timeout,
    ProtectedWindow,
    TooLarge,
    CaptureFailed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppSnapError {
    pub code: ErrorCode,
    pub message: String,
}

impl AppSnapError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: u32,
    #[serde(skip)]
    pub owner_pid: i32,
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub title: String,
    pub bounds: Bounds,
    pub frontmost: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_png: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMetadata {
    pub window_id: u32,
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub title: String,
    pub width: u32,
    pub height: u32,
}

/// One CoreGraphics window record before caps, ordering and exclusions.
#[derive(Clone, Debug)]
pub struct RawWindow {
    pub id: u32,
    pub owner_pid: i32,
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub title: String,
    pub layer: i32,
    pub sharing: i32,
    pub on_screen: bool,
    pub bounds: Bounds,
}

fn excluded(bundle_id: Option<&str>, exclusions: &[String]) -> bool {
    let Some(bundle_id) = bundle_id else {
        return false;
    };
    exclusions
        .iter()
        .any(|entry| entry.trim() == bundle_id && !entry.trim().is_empty())
}

pub fn eligible(raw: &RawWindow, own_pid: i32, exclusions: &[String]) -> bool {
    raw.layer == 0
        && raw.on_screen
        && raw.sharing != 0
        && raw.id != 0
        && raw.owner_pid != own_pid
        && raw.bounds.width >= 2.0
        && raw.bounds.height >= 2.0
        && !excluded(raw.bundle_id.as_deref(), exclusions)
}

/// Eligible windows, frontmost app first and then by app name. The input is in
/// CoreGraphics' front-to-back order, and sorting is stable so windows of one
/// app keep that order.
pub fn collect_windows(
    raw: Vec<RawWindow>,
    own_pid: i32,
    frontmost_pid: i32,
    exclusions: &[String],
) -> Vec<WindowInfo> {
    let mut windows: Vec<WindowInfo> = raw
        .into_iter()
        .filter(|window| eligible(window, own_pid, exclusions))
        .map(|window| WindowInfo {
            id: window.id,
            owner_pid: window.owner_pid,
            app_name: window.app_name.clone(),
            bundle_id: window.bundle_id,
            title: window.title,
            bounds: window.bounds,
            frontmost: window.owner_pid == frontmost_pid,
            icon_png: None,
        })
        .collect();
    windows.sort_by(|a, b| {
        (!a.frontmost, a.app_name.to_lowercase()).cmp(&(!b.frontmost, b.app_name.to_lowercase()))
    });
    windows.truncate(MAX_WINDOWS);
    windows
}

/// Latest-request-wins bookkeeping for captures. A result from an older id is a
/// tombstone: the caller deletes its file and drops the result.
#[derive(Default)]
pub struct CaptureQueue {
    next: u64,
    current: Option<u64>,
}

impl CaptureQueue {
    pub fn begin(&mut self) -> u64 {
        self.next += 1;
        self.current = Some(self.next);
        self.next
    }

    pub fn is_current(&self, id: u64) -> bool {
        self.current == Some(id)
    }

    /// True when this result is still wanted. A stale id leaves the newer
    /// request untouched.
    pub fn finish(&mut self, id: u64) -> bool {
        if self.current == Some(id) {
            self.current = None;
            true
        } else {
            false
        }
    }

    pub fn cancel(&mut self) {
        self.current = None;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PngInfo {
    pub width: u32,
    pub height: u32,
}

fn bad_png(message: &str) -> AppSnapError {
    AppSnapError::new(ErrorCode::CaptureFailed, message)
}

pub fn read_capture(path: &Path) -> Result<Vec<u8>, AppSnapError> {
    let file = std::fs::File::open(path).map_err(|_| bad_png("The capture could not be read."))?;
    let length = file
        .metadata()
        .map_err(|_| bad_png("The capture could not be read."))?
        .len();
    if length > MAX_CAPTURE_BYTES as u64 {
        return Err(AppSnapError::new(
            ErrorCode::TooLarge,
            "That window capture is too large to attach.",
        ));
    }
    let mut bytes = Vec::with_capacity(length as usize);
    let mut bounded = std::io::Read::take(file, MAX_CAPTURE_BYTES as u64 + 1);
    std::io::Read::read_to_end(&mut bounded, &mut bytes)
        .map_err(|_| bad_png("The capture could not be read."))?;
    if bytes.len() > MAX_CAPTURE_BYTES {
        return Err(AppSnapError::new(
            ErrorCode::TooLarge,
            "That window capture is too large to attach.",
        ));
    }
    Ok(bytes)
}

pub fn inspect_png(bytes: &[u8]) -> Result<PngInfo, AppSnapError> {
    if bytes.len() > MAX_CAPTURE_BYTES {
        return Err(AppSnapError::new(
            ErrorCode::TooLarge,
            "That window capture is too large to attach.",
        ));
    }
    const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if bytes.len() < 24 || bytes[..8] != SIGNATURE || &bytes[12..16] != b"IHDR" {
        return Err(bad_png("The capture is not a PNG image."));
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if width == 0 || height == 0 {
        return Err(bad_png("The capture has no pixels."));
    }
    if width > MAX_CAPTURE_DIMENSION
        || height > MAX_CAPTURE_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_CAPTURE_PIXELS
    {
        return Err(AppSnapError::new(
            ErrorCode::TooLarge,
            "That window capture has too many pixels to inspect safely.",
        ));
    }
    Ok(PngInfo { width, height })
}

/// A protected or DRM window captures as an empty surface. Sample a grid so a
/// mostly-black app frame is not mistaken for one.
pub fn looks_protected(bytes: &[u8]) -> bool {
    if inspect_png(bytes).is_err() {
        return false;
    }
    let Ok(mut reader) = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()
    else {
        return false;
    };
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_CAPTURE_DIMENSION);
    limits.max_image_height = Some(MAX_CAPTURE_DIMENSION);
    limits.max_alloc = Some(MAX_CAPTURE_DECODED_BYTES);
    reader.limits(limits);
    let Ok(image) = reader.decode() else {
        return false;
    };
    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return true;
    }
    const GRID: u32 = 24;
    for row in 0..GRID {
        for column in 0..GRID {
            let x = (column * width / GRID).min(width - 1);
            let y = (row * height / GRID).min(height - 1);
            let [r, g, b, a] = rgba.get_pixel(x, y).0;
            let transparent = a == 0;
            let black = r <= 2 && g <= 2 && b <= 2;
            if !transparent && !black {
                return false;
            }
        }
    }
    true
}

/// Resolve a capture destination that is guaranteed to sit inside the staged
/// capture root, with no symlink escape at the file or its parent.
pub fn resolve_output(root: &Path, candidate: &Path) -> Result<PathBuf, AppSnapError> {
    let invalid = || bad_png("The capture path is outside the capture folder.");
    let canonical_root = root.canonicalize().map_err(|_| invalid())?;
    let name = candidate.file_name().ok_or_else(invalid)?;
    if !name.to_string_lossy().to_lowercase().ends_with(".png") {
        return Err(invalid());
    }
    if let Ok(meta) = candidate.symlink_metadata() {
        if meta.file_type().is_symlink() {
            return Err(invalid());
        }
    }
    let parent = candidate
        .parent()
        .ok_or_else(invalid)?
        .canonicalize()
        .map_err(|_| invalid())?;
    if !parent.starts_with(&canonical_root) {
        return Err(invalid());
    }
    Ok(parent.join(name))
}

/// RMS → dB, clamped to the trail floor and 0 dB.
pub fn rms_to_db(rms: f32, floor: f32) -> f32 {
    if !rms.is_finite() || rms <= 0.0 {
        return floor;
    }
    (20.0 * rms.log10()).clamp(floor, 0.0)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LevelSample {
    pub db: f32,
    pub elapsed_ms: u64,
}

/// Level-only trail state. Audio never reaches this type; it sees an RMS number
/// and keeps at most 10 seconds of decibels.
#[derive(Default)]
pub struct LevelTrail {
    samples: VecDeque<f32>,
    last_at: Option<u64>,
    zero_streak: u32,
    zeroed: bool,
}

impl LevelTrail {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, rms: f32, now_ms: u64) -> Option<LevelSample> {
        if now_ms > LEVEL_CAP_MS || self.zeroed {
            return None;
        }
        if let Some(last) = self.last_at {
            if now_ms.saturating_sub(last) < LEVEL_INTERVAL_MS {
                return None;
            }
        }
        if self.samples.len() >= LEVEL_MAX_SAMPLES {
            return None;
        }
        let db = rms_to_db(rms, LEVEL_FLOOR_DB);
        if db <= LEVEL_FLOOR_DB {
            self.zero_streak += 1;
            self.zeroed = self.zero_streak >= LEVEL_ZERO_STREAK;
        } else {
            self.zero_streak = 0;
        }
        self.last_at = Some(now_ms);
        self.samples.push_back(db);
        Some(LevelSample {
            db,
            elapsed_ms: now_ms,
        })
    }

    pub fn samples(&self) -> Vec<f32> {
        self.samples.iter().copied().collect()
    }

    pub fn zeroed(&self) -> bool {
        self.zeroed
    }
}

#[cfg(target_os = "macos")]
pub mod macos;

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(id: u32, pid: i32, app: &str, bundle: Option<&str>) -> RawWindow {
        RawWindow {
            id,
            owner_pid: pid,
            app_name: app.into(),
            bundle_id: bundle.map(str::to_string),
            title: format!("{app} window"),
            layer: 0,
            sharing: 1,
            on_screen: true,
            bounds: Bounds {
                x: 0.0,
                y: 0.0,
                width: 800.0,
                height: 600.0,
            },
        }
    }

    #[test]
    fn eligibility_rejects_own_hidden_excluded_and_tiny_windows() {
        let exclusions = vec!["com.example.private".to_string()];
        assert!(eligible(
            &raw(1, 10, "Safari", Some("com.apple.Safari")),
            99,
            &exclusions
        ));
        assert!(!eligible(
            &raw(1, 99, "VibeGrid", Some("dev.vibegrid")),
            99,
            &exclusions
        ));
        assert!(!eligible(&raw(0, 10, "Safari", None), 99, &exclusions));

        let mut hidden = raw(2, 10, "Safari", None);
        hidden.on_screen = false;
        assert!(!eligible(&hidden, 99, &exclusions));

        let mut desktop = raw(3, 10, "Safari", None);
        desktop.layer = -2147483623;
        assert!(!eligible(&desktop, 99, &exclusions));

        let mut unshared = raw(4, 10, "Safari", None);
        unshared.sharing = 0;
        assert!(!eligible(&unshared, 99, &exclusions));

        let mut tiny = raw(5, 10, "Safari", None);
        tiny.bounds.width = 1.5;
        assert!(!eligible(&tiny, 99, &exclusions));

        assert!(!eligible(
            &raw(6, 10, "Secret", Some("com.example.private")),
            99,
            &exclusions
        ));
        assert!(eligible(
            &raw(7, 10, "Secret", Some("com.example.private")),
            99,
            &[]
        ));
    }

    #[test]
    fn windows_are_frontmost_app_first_then_named_and_capped() {
        let mut windows = vec![
            raw(1, 20, "Zebra", Some("z")),
            raw(2, 10, "Safari", Some("a")),
            raw(3, 30, "Alpha", Some("b")),
            raw(4, 10, "Safari", Some("a")),
        ];
        for id in 10..80 {
            windows.push(raw(id, 40 + id as i32, "Bulk", Some("bulk")));
        }
        let collected = collect_windows(windows, 99, 10, &[]);
        assert_eq!(collected.len(), MAX_WINDOWS);
        assert_eq!(collected[0].id, 2);
        assert_eq!(collected[1].id, 4);
        assert!(collected[0].frontmost && collected[1].frontmost);
        assert_eq!(collected[2].app_name, "Alpha");
        assert!(!collected[2].frontmost);
        let bulk: Vec<_> = collected.iter().filter(|w| w.app_name == "Bulk").collect();
        assert_eq!(bulk.first().unwrap().id, 10);
        assert_eq!(bulk.last().unwrap().id, 56);
    }

    #[test]
    fn latest_capture_wins_and_an_older_finish_is_a_tombstone() {
        let mut queue = CaptureQueue::default();
        let first = queue.begin();
        let second = queue.begin();
        assert!(!queue.is_current(first));
        assert!(queue.is_current(second));
        assert!(!queue.finish(first));
        assert!(queue.is_current(second));
        assert!(queue.finish(second));
        assert!(!queue.is_current(second));
        let third = queue.begin();
        queue.cancel();
        assert!(!queue.finish(third));
    }

    fn png(pixels: &[u8], width: u32, height: u32) -> Vec<u8> {
        let image = image::RgbaImage::from_raw(width, height, pixels.to_vec()).unwrap();
        let mut bytes = Vec::new();
        image::DynamicImage::ImageRgba8(image)
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        bytes
    }

    #[test]
    fn capture_reads_are_bounded_before_allocating_the_file() {
        let directory = tempfile::tempdir().unwrap();
        let exact = directory.path().join("exact.png");
        std::fs::write(&exact, vec![0u8; MAX_CAPTURE_BYTES]).unwrap();
        assert_eq!(read_capture(&exact).unwrap().len(), MAX_CAPTURE_BYTES);

        let oversized = directory.path().join("oversized.png");
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&oversized)
            .unwrap();
        file.set_len(MAX_CAPTURE_BYTES as u64 + 1).unwrap();
        drop(file);
        assert_eq!(
            read_capture(&oversized).unwrap_err().code,
            ErrorCode::TooLarge
        );
    }

    #[test]
    fn png_inspection_accepts_real_pngs_and_rejects_bad_input() {
        let colored = png(&[255, 80, 40, 255].repeat(16), 4, 4);
        let info = inspect_png(&colored).unwrap();
        assert_eq!((info.width, info.height), (4, 4));

        assert_eq!(
            inspect_png(b"not a png").unwrap_err().code,
            ErrorCode::CaptureFailed
        );
        assert_eq!(inspect_png(&[]).unwrap_err().code, ErrorCode::CaptureFailed);
        let huge = vec![0u8; MAX_CAPTURE_BYTES + 1];
        assert_eq!(inspect_png(&huge).unwrap_err().code, ErrorCode::TooLarge);

        let mut zero_width = colored.clone();
        zero_width[16..20].copy_from_slice(&0u32.to_be_bytes());
        assert_eq!(
            inspect_png(&zero_width).unwrap_err().code,
            ErrorCode::CaptureFailed
        );
    }

    #[test]
    fn png_inspection_rejects_dimensions_before_decode_can_allocate() {
        let colored = png(&[255, 80, 40, 255], 1, 1);
        for (width, height) in [(16_385u32, 1u32), (4_097, 4_097)] {
            let mut forged = colored.clone();
            forged[16..20].copy_from_slice(&width.to_be_bytes());
            forged[20..24].copy_from_slice(&height.to_be_bytes());
            assert_eq!(inspect_png(&forged).unwrap_err().code, ErrorCode::TooLarge);
            assert!(!looks_protected(&forged));
        }
    }

    #[test]
    fn a_blank_capture_is_protected_but_a_colored_one_is_not() {
        assert!(looks_protected(&png(&[0, 0, 0, 0].repeat(64), 8, 8)));
        assert!(looks_protected(&png(&[0, 0, 0, 255].repeat(64), 8, 8)));
        assert!(!looks_protected(&png(
            &[250, 250, 250, 255].repeat(64),
            8,
            8
        )));
        let mut mixed = vec![0, 0, 0, 255];
        mixed.extend([10, 120, 200, 255]);
        assert!(!looks_protected(&png(&mixed.repeat(32), 8, 8)));
        assert!(!looks_protected(b"not an image"));
    }

    #[test]
    fn capture_paths_must_stay_inside_the_staging_root() {
        let root = tempfile::tempdir().unwrap();
        let inside = root.path().join("shot.png");
        std::fs::write(&inside, b"x").unwrap();
        assert_eq!(
            resolve_output(root.path(), &inside).unwrap(),
            inside.canonicalize().unwrap()
        );

        let outside = tempfile::tempdir().unwrap();
        let escaped = outside.path().join("shot.png");
        std::fs::write(&escaped, b"x").unwrap();
        assert_eq!(
            resolve_output(root.path(), &escaped).unwrap_err().code,
            ErrorCode::CaptureFailed
        );
        assert_eq!(
            resolve_output(root.path(), &root.path().join("shot.txt"))
                .unwrap_err()
                .code,
            ErrorCode::CaptureFailed
        );

        #[cfg(unix)]
        {
            let link = root.path().join("link.png");
            std::os::unix::fs::symlink(&escaped, &link).unwrap();
            assert_eq!(
                resolve_output(root.path(), &link).unwrap_err().code,
                ErrorCode::CaptureFailed
            );
        }
    }

    #[test]
    fn decibels_floor_at_silence_and_clamp_at_zero() {
        assert_eq!(rms_to_db(0.0, LEVEL_FLOOR_DB), LEVEL_FLOOR_DB);
        assert_eq!(rms_to_db(f32::NAN, LEVEL_FLOOR_DB), LEVEL_FLOOR_DB);
        assert_eq!(rms_to_db(1.0, LEVEL_FLOOR_DB), 0.0);
        assert_eq!(rms_to_db(4.0, LEVEL_FLOOR_DB), 0.0);
        assert!((rms_to_db(0.5, LEVEL_FLOOR_DB) + 6.0206).abs() < 0.001);
    }

    #[test]
    fn the_level_trail_samples_at_33ms_caps_at_ten_seconds_and_detects_zero() {
        let mut trail = LevelTrail::new();
        assert_eq!(trail.push(0.5, 0).unwrap().elapsed_ms, 0);
        assert!(trail.push(0.5, 10).is_none());
        assert_eq!(trail.push(0.5, 33).unwrap().elapsed_ms, 33);
        assert_eq!(trail.samples().len(), 2);

        let mut capped = LevelTrail::new();
        let mut now = 0;
        while now <= LEVEL_CAP_MS {
            capped.push(0.5, now);
            now += LEVEL_INTERVAL_MS;
        }
        assert!(capped.samples().len() <= LEVEL_MAX_SAMPLES);
        assert!(capped.push(0.5, LEVEL_CAP_MS).is_none());

        let mut silent = LevelTrail::new();
        assert!(!silent.zeroed());
        silent.push(0.0, 0);
        silent.push(0.0, 33);
        assert!(!silent.zeroed());
        silent.push(0.0, 66);
        assert!(silent.zeroed(), "three silent samples switch the trail off");
        assert!(silent.push(0.5, 99).is_none(), "a zeroed trail stays off");
        assert!(silent.samples().iter().all(|db| *db == LEVEL_FLOOR_DB));
    }
}
