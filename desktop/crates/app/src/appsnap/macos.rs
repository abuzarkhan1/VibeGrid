//! macOS platform layer for AppSnap: window enumeration through
//! CoreGraphics, capture through `/usr/sbin/screencapture`, Screen Recording
//! and Microphone grants, and a level-only audio trail.
//!
//! No screen content, audio buffer or window title ever reaches a log; the
//! trail carries decibel levels only.

use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};
use std::ptr::NonNull;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use block2::RcBlock;
use objc2::rc::autoreleasepool;
use objc2::runtime::Bool;
use objc2::AnyThread;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSRunningApplication, NSWorkspace,
};
use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};
use objc2_avf_audio::{AVAudioEngine, AVAudioPCMBuffer, AVAudioTime};
use objc2_core_foundation::{CFArray, CFBoolean, CFDictionary, CFNumber, CFString, CFType, CGRect};
use objc2_core_graphics::{
    kCGNullWindowID, kCGWindowBounds, kCGWindowIsOnscreen, kCGWindowLayer, kCGWindowName,
    kCGWindowNumber, kCGWindowOwnerName, kCGWindowOwnerPID, kCGWindowSharingState,
    CGPreflightScreenCaptureAccess, CGRectMakeWithDictionaryRepresentation,
    CGRequestScreenCaptureAccess, CGWindowListCopyWindowInfo, CGWindowListOption,
};
use objc2_foundation::{NSDictionary, NSRect, NSSize};

use super::{
    collect_windows, inspect_png, looks_protected, read_capture, resolve_output, AppSnapError,
    Bounds, CaptureMetadata, ErrorCode, LevelSample, LevelTrail, RawWindow, WindowInfo,
    LEVEL_CAP_MS, LEVEL_INTERVAL_MS, MAX_ICON_BYTES,
};

/// A capture that has not finished in this window is wedged, not slow.
pub const CAPTURE_TIMEOUT: Duration = Duration::from_secs(10);
const CAPTURE_POLL: Duration = Duration::from_millis(50);
const ICON_POINTS: f64 = 64.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrontApp {
    pub pid: i32,
    pub bundle_id: Option<String>,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MicStatus {
    Granted,
    Denied,
    NotDetermined,
}

pub fn own_pid() -> i32 {
    std::process::id() as i32
}

pub fn frontmost() -> Option<FrontApp> {
    autoreleasepool(|_| {
        let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        Some(FrontApp {
            pid: app.processIdentifier(),
            bundle_id: app.bundleIdentifier().map(|value| value.to_string()),
            name: app
                .localizedName()
                .map(|value| value.to_string())
                .unwrap_or_default(),
        })
    })
}

fn app_identity(pid: i32) -> Option<(Option<String>, String)> {
    let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?;
    let bundle = app.bundleIdentifier().map(|value| value.to_string());
    let name = app
        .localizedName()
        .map(|value| value.to_string())
        .unwrap_or_default();
    Some((bundle, name))
}

fn app_icon(pid: i32) -> Option<String> {
    let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?;
    let icon = app.icon()?;
    let block: RcBlock<dyn Fn(NSRect) -> Bool> = RcBlock::new(move |rect: NSRect| {
        icon.drawInRect(rect);
        Bool::YES
    });
    let scaled = NSImage::imageWithSize_flipped_drawingHandler(
        NSSize {
            width: ICON_POINTS,
            height: ICON_POINTS,
        },
        false,
        &block,
    );
    let tiff = scaled.TIFFRepresentation()?;
    let rep = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff)?;
    // Safety: the properties dictionary is empty and its generics match the
    // selector's declared key type.
    let png = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    if png.len() > MAX_ICON_BYTES {
        return None;
    }
    Some(BASE64.encode(png.to_vec()))
}

type WindowDict = CFDictionary<CFString, CFType>;

fn number(info: &WindowDict, key: &CFString) -> Option<i32> {
    info.get(key).and_then(|value| {
        value
            .downcast_ref::<CFNumber>()
            .and_then(|number| number.as_i32())
    })
}

fn text(info: &WindowDict, key: &CFString) -> Option<String> {
    info.get(key).and_then(|value| {
        value
            .downcast_ref::<CFString>()
            .map(|value| value.to_string())
    })
}

fn boolean(info: &WindowDict, key: &CFString) -> Option<bool> {
    info.get(key).and_then(|value| {
        value
            .downcast_ref::<CFBoolean>()
            .map(|value| value.as_bool())
    })
}

fn bounds(info: &WindowDict) -> Option<Bounds> {
    let key = unsafe { kCGWindowBounds };
    let value = info.get(key)?;
    let dictionary = value.downcast_ref::<CFDictionary>()?;
    let mut rect = CGRect::ZERO;
    // Safety: the dictionary generics are the ones the function writes out.
    let ok = unsafe { CGRectMakeWithDictionaryRepresentation(Some(dictionary), &mut rect) };
    if !ok {
        return None;
    }
    Some(Bounds {
        x: rect.origin.x,
        y: rect.origin.y,
        width: rect.size.width,
        height: rect.size.height,
    })
}

fn raw_windows() -> Vec<RawWindow> {
    let Some(array) = CGWindowListCopyWindowInfo(
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return Vec::new();
    };
    let keys = unsafe {
        (
            kCGWindowNumber,
            kCGWindowOwnerPID,
            kCGWindowOwnerName,
            kCGWindowName,
            kCGWindowLayer,
            kCGWindowSharingState,
            kCGWindowIsOnscreen,
        )
    };
    // Safety: every entry of a window-info array is a CFDictionary, and its
    // keys are CFStrings.
    let windows: &CFArray<CFDictionary> = unsafe { array.cast_unchecked::<CFDictionary>() };
    let mut raw = Vec::with_capacity(windows.len());
    for index in 0..windows.len() {
        // Safety: the index is inside the array and the array outlives the
        // borrow.
        let entry = unsafe { windows.get_unchecked(index as isize) };
        // Safety: window descriptions are string-keyed dictionaries.
        let info: &WindowDict = unsafe { entry.cast_unchecked::<CFString, CFType>() };
        let id = number(info, keys.0).unwrap_or(0);
        if id == 0 {
            continue;
        }
        raw.push(RawWindow {
            id: id as u32,
            owner_pid: number(info, keys.1).unwrap_or(0),
            app_name: text(info, keys.2).unwrap_or_default(),
            bundle_id: None,
            title: text(info, keys.3).unwrap_or_default(),
            layer: number(info, keys.4).unwrap_or(0),
            sharing: number(info, keys.5).unwrap_or(0),
            on_screen: boolean(info, keys.6).unwrap_or(false),
            bounds: bounds(info).unwrap_or(Bounds {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 0.0,
            }),
        });
    }
    raw
}

/// Raw windows enriched with bundle ids and app names, in CoreGraphics order.
fn resolved_windows() -> Vec<RawWindow> {
    let mut raw = raw_windows();
    let mut identities: HashMap<i32, Option<(Option<String>, String)>> = HashMap::new();
    for window in &mut raw {
        let identity = identities
            .entry(window.owner_pid)
            .or_insert_with(|| app_identity(window.owner_pid));
        if let Some((bundle, name)) = identity {
            window.bundle_id.clone_from(bundle);
            if window.app_name.is_empty() {
                window.app_name.clone_from(name);
            }
        }
    }
    raw
}

fn window_list(
    exclusions: &[String],
    with_icons: bool,
) -> (Vec<WindowInfo>, HashMap<u32, i32>, Option<i32>) {
    autoreleasepool(|_| {
        let raw = resolved_windows();
        if raw.is_empty() {
            return (Vec::new(), HashMap::new(), None);
        }
        let frontmost_pid = frontmost().map(|app| app.pid);
        let id_to_pid = raw
            .iter()
            .map(|window| (window.id, window.owner_pid))
            .collect::<HashMap<_, _>>();
        let mut windows = collect_windows(raw, own_pid(), frontmost_pid.unwrap_or(0), exclusions);
        if with_icons {
            let mut icons: HashMap<i32, Option<String>> = HashMap::new();
            for window in &mut windows {
                if let Some(pid) = id_to_pid.get(&window.id) {
                    window.icon_png = icons.entry(*pid).or_insert_with(|| app_icon(*pid)).clone();
                }
            }
        }
        (windows, id_to_pid, frontmost_pid)
    })
}

/// Eligible windows for the picker: frontmost app first, 50 at most.
pub fn list_windows(exclusions: &[String]) -> Vec<WindowInfo> {
    window_list(exclusions, true).0
}

pub fn find_window_by_id(window_id: u32) -> Option<WindowInfo> {
    let frontmost_pid = frontmost().map(|app| app.pid);
    resolved_windows()
        .into_iter()
        .find(|window| window.id == window_id)
        .map(|window| WindowInfo {
            id: window.id,
            owner_pid: window.owner_pid,
            app_name: window.app_name,
            bundle_id: window.bundle_id,
            title: window.title,
            bounds: window.bounds,
            frontmost: window.owner_pid == frontmost_pid.unwrap_or(0),
            icon_png: None,
        })
}

/// The window a capture with no picker would take: the frontmost window of the
/// frontmost app. `None` when VibeGrid itself is frontmost or nothing is
/// eligible.
pub fn current_window_id(exclusions: &[String]) -> Option<u32> {
    let (windows, id_to_pid, frontmost_pid) = window_list(exclusions, false);
    let frontmost_pid = frontmost_pid?;
    windows
        .iter()
        .find(|window| id_to_pid.get(&window.id) == Some(&frontmost_pid))
        .map(|window| window.id)
}

pub fn screen_recording_granted() -> bool {
    CGPreflightScreenCaptureAccess()
}

pub fn request_screen_recording() -> bool {
    CGRequestScreenCaptureAccess()
}

pub fn microphone_status() -> MicStatus {
    let Some(media) = (unsafe { AVMediaTypeAudio }) else {
        return MicStatus::Denied;
    };
    let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(media) };
    if status == AVAuthorizationStatus::Authorized {
        MicStatus::Granted
    } else if status == AVAuthorizationStatus::NotDetermined {
        MicStatus::NotDetermined
    } else {
        MicStatus::Denied
    }
}

/// Asks for the microphone when macOS has not decided yet, and reports what it
/// decided. A prompt that never answers is not a grant.
pub fn request_microphone(timeout: Duration) -> MicStatus {
    if microphone_status() != MicStatus::NotDetermined {
        return microphone_status();
    }
    let Some(media) = (unsafe { AVMediaTypeAudio }) else {
        return MicStatus::Denied;
    };
    let (sender, receiver) = mpsc::channel();
    let handler: RcBlock<dyn Fn(Bool)> = RcBlock::new(move |granted: Bool| {
        let _ = sender.send(granted.as_bool());
    });
    unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(media, &handler) };
    match receiver.recv_timeout(timeout) {
        Ok(true) => MicStatus::Granted,
        Ok(false) => MicStatus::Denied,
        Err(_) => microphone_status(),
    }
}

fn cleanup(path: &Path) {
    let _ = std::fs::remove_file(path);
}

fn window_metadata(id: u32) -> Option<WindowInfo> {
    window_list(&[], false)
        .0
        .into_iter()
        .find(|window| window.id == id)
}

/// Captures one window into `destination`, which must stay inside `root`.
/// A missing grant, a wedged process, a protected frame and an oversized image
/// each surface as their own error code, and every failure removes the file.
pub fn capture_window(
    id: u32,
    root: &Path,
    destination: &Path,
) -> Result<CaptureMetadata, AppSnapError> {
    if !screen_recording_granted() {
        return Err(AppSnapError::new(
            ErrorCode::PermissionDenied,
            "Allow VibeGrid to record the screen in System Settings › Privacy & Security › Screen Recording.",
        ));
    }
    let path = resolve_output(root, destination)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            AppSnapError::new(
                ErrorCode::CaptureFailed,
                format!("Could not prepare the capture folder: {error}"),
            )
        })?;
    }
    cleanup(&path);
    let mut child = Command::new("/usr/sbin/screencapture")
        .args(["-l", &id.to_string(), "-x", "-o", "-t", "png"])
        .arg(&path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| {
            AppSnapError::new(
                ErrorCode::CaptureFailed,
                format!("Could not start the capture: {error}"),
            )
        })?;
    let deadline = Instant::now() + CAPTURE_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(CAPTURE_POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                cleanup(&path);
                return Err(AppSnapError::new(
                    ErrorCode::Timeout,
                    "The window did not answer the capture in time.",
                ));
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                cleanup(&path);
                return Err(AppSnapError::new(
                    ErrorCode::CaptureFailed,
                    error.to_string(),
                ));
            }
        }
    };
    if !status.success() {
        cleanup(&path);
        return Err(AppSnapError::new(
            ErrorCode::CaptureFailed,
            "The window could not be captured.",
        ));
    }
    let bytes = match read_capture(&path) {
        Ok(bytes) => bytes,
        Err(error) => {
            cleanup(&path);
            return Err(error);
        }
    };
    let png = match inspect_png(&bytes) {
        Ok(png) => png,
        Err(error) => {
            cleanup(&path);
            return Err(error);
        }
    };
    if looks_protected(&bytes) {
        cleanup(&path);
        return Err(AppSnapError::new(
            ErrorCode::ProtectedWindow,
            "This window does not allow screen capture.",
        ));
    }
    let info = window_metadata(id);
    Ok(CaptureMetadata {
        window_id: id,
        app_name: info
            .as_ref()
            .map(|window| window.app_name.clone())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "App".into()),
        bundle_id: info.as_ref().and_then(|window| window.bundle_id.clone()),
        title: info.map(|window| window.title).unwrap_or_default(),
        width: png.width,
        height: png.height,
    })
}

/// A running level trail.
pub struct LevelTrailHandle {
    stop: mpsc::Sender<()>,
}

impl LevelTrailHandle {
    pub fn stop(&self) {
        let _ = self.stop.send(());
    }
}

/// Root-mean-square of one channel of a float buffer.
pub(crate) fn rms_from_channel(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum = samples
        .iter()
        .map(|sample| {
            let value = if sample.is_finite() {
                *sample as f64
            } else {
                0.0
            };
            value * value
        })
        .sum::<f64>();
    (sum / samples.len() as f64).sqrt() as f32
}

unsafe fn buffer_rms(buffer: &AVAudioPCMBuffer) -> f32 {
    let frames = buffer.frameLength() as usize;
    if frames == 0 {
        return 0.0;
    }
    let channels = buffer.floatChannelData();
    if channels.is_null() {
        return 0.0;
    }
    let first = (*channels).as_ptr();
    if first.is_null() {
        return 0.0;
    }
    rms_from_channel(std::slice::from_raw_parts(first, frames))
}

fn run_meter<F>(level: Arc<Mutex<f32>>, stop: mpsc::Receiver<()>, emit: F)
where
    F: Fn(LevelSample),
{
    autoreleasepool(|_| {
        let engine = unsafe { AVAudioEngine::init(AVAudioEngine::alloc()) };
        let input = unsafe { engine.inputNode() };
        let format = unsafe { input.outputFormatForBus(0) };
        let shared = level.clone();
        let tap: RcBlock<dyn Fn(NonNull<AVAudioPCMBuffer>, NonNull<AVAudioTime>)> = RcBlock::new(
            move |buffer: NonNull<AVAudioPCMBuffer>, _when: NonNull<AVAudioTime>| {
                let rms = unsafe { buffer_rms(buffer.as_ref()) };
                if let Ok(mut slot) = shared.lock() {
                    *slot = rms;
                }
            },
        );
        unsafe {
            input.installTapOnBus_bufferSize_format_block(
                0,
                1024,
                Some(&format),
                RcBlock::as_ptr(&tap),
            );
            engine.prepare();
        }
        if unsafe { engine.startAndReturnError() }.is_err() {
            unsafe { input.removeTapOnBus(0) };
            return;
        }
        let started = Instant::now();
        let mut trail = LevelTrail::default();
        loop {
            if stop.try_recv().is_ok() {
                break;
            }
            thread::sleep(Duration::from_millis(LEVEL_INTERVAL_MS));
            let rms = level.lock().map(|slot| *slot).unwrap_or(0.0);
            let elapsed = started.elapsed().as_millis() as u64;
            if let Some(sample) = trail.push(rms, elapsed) {
                emit(sample);
            }
            if trail.zeroed() || elapsed >= LEVEL_CAP_MS {
                break;
            }
        }
        unsafe {
            input.removeTapOnBus(0);
            engine.stop();
        }
    });
}

/// Starts the microphone meter. Samples arrive at 33 ms intervals until the
/// trail zeroes out, the 10 s cap hits, or the handle stops. A denied grant or
/// a meter thread that cannot spawn is an error; an engine that will not start
/// simply goes quiet, and capture never waits on the trail.
pub fn start_level_trail<F>(emit: F) -> Result<LevelTrailHandle, AppSnapError>
where
    F: Fn(LevelSample) + Send + 'static,
{
    if microphone_status() != MicStatus::Granted {
        return Err(AppSnapError::new(
            ErrorCode::PermissionDenied,
            "Allow VibeGrid to use the microphone in System Settings › Privacy & Security › Microphone.",
        ));
    }
    let level = Arc::new(Mutex::new(0.0_f32));
    let (stop, stopping) = mpsc::channel();
    let shared = level.clone();
    thread::Builder::new()
        .name("appsnap-meter".into())
        .spawn(move || run_meter(shared, stopping, emit))
        .map_err(|error| {
            AppSnapError::new(
                ErrorCode::CaptureFailed,
                format!("Could not start the audio trail: {error}"),
            )
        })?;
    Ok(LevelTrailHandle { stop })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appsnap::MAX_WINDOWS;

    #[test]
    fn rms_reads_silence_as_zero() {
        assert_eq!(rms_from_channel(&[]), 0.0);
        assert_eq!(rms_from_channel(&[0.0; 64]), 0.0);
    }

    #[test]
    fn rms_matches_constant_amplitude() {
        assert!((rms_from_channel(&[0.5; 32]) - 0.5).abs() < 0.001);
        assert!((rms_from_channel(&[-0.5, 0.5, -0.5, 0.5]) - 0.5).abs() < 0.001);
    }

    #[test]
    fn rms_ignores_non_finite_samples() {
        let rms = rms_from_channel(&[f32::NAN, f32::INFINITY, 0.5, 0.5]);
        assert!((rms - 0.3535).abs() < 0.001);
    }

    #[test]
    fn listing_windows_stays_within_contract() {
        let windows = list_windows(&[]);
        assert!(windows.len() <= MAX_WINDOWS);
        for window in windows {
            assert_ne!(window.id, 0);
            assert!(!window.app_name.is_empty());
            assert!(window.bounds.width >= 2.0 && window.bounds.height >= 2.0);
            if let Some(icon) = window.icon_png {
                let bytes = BASE64.decode(icon).expect("icons are base64");
                assert!(!bytes.is_empty());
                assert!(bytes.len() <= MAX_ICON_BYTES);
            }
        }
    }
}
