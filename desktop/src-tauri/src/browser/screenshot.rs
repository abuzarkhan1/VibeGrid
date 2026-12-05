//! Screenshot capture for a browser pane.
//!
//! macOS is the only platform with a capture path: WKWebView's own snapshot
//! API returns the page, not the window around it, and needs no screen-recording
//! permission. Every other platform reports the shared unsupported error.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::AnyThread;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDictionary, NSError};
use objc2_web_kit::WKWebView;
use tauri::Webview;

/// Matches the eval timeout: a page that cannot snapshot in this window is
/// wedged, not slow.
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(8);

/// One file per pane, overwritten on every capture, so repeated screenshots do
/// not grow the cache without bound.
pub fn destination(cache_dir: &Path, pane: &str) -> PathBuf {
    cache_dir
        .join("browser-screenshots")
        .join(format!("{pane}.png"))
}

fn png_bytes(image: &NSImage) -> Option<Vec<u8>> {
    let tiff = image.TIFFRepresentation()?;
    let rep = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff)?;
    // Safety: the properties dictionary is empty and its generics match the
    // selector's declared key type.
    let png = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    Some(png.to_vec())
}

pub fn capture(webview: &Webview, destination: &Path) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel::<Result<Vec<u8>, String>>();
    // The snapshot completes on the main run loop after this dispatch returns,
    // so the wait happens on the bridge thread and never on the main thread.
    webview
        .with_webview(move |platform| {
            // Safety: Tauri hands back the WKWebView this child was created
            // with, and the handle stays alive for the call.
            let view: &WKWebView = unsafe { &*platform.inner().cast::<WKWebView>() };
            let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                let outcome = if image.is_null() {
                    let message = if error.is_null() {
                        "The page could not be captured".to_string()
                    } else {
                        unsafe { (*error).localizedDescription().to_string() }
                    };
                    Err(message)
                } else {
                    // Safety: a non-null image is valid for this callback.
                    unsafe { png_bytes(&*image) }
                        .ok_or_else(|| "Could not encode the capture as PNG".to_string())
                };
                let _ = sender.send(outcome);
            });
            unsafe {
                view.takeSnapshotWithConfiguration_completionHandler(None, &handler);
            }
        })
        .map_err(|error| error.to_string())?;
    let bytes = receiver
        .recv_timeout(CAPTURE_TIMEOUT)
        .map_err(|_| "The page did not answer the capture in time".to_string())??;
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(destination, bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_capture_overwrites_the_panes_own_file() {
        let cache = Path::new("/tmp/vibegrid-cache");
        assert_eq!(
            destination(cache, "pane-a"),
            cache.join("browser-screenshots").join("pane-a.png")
        );
        assert_ne!(destination(cache, "pane-a"), destination(cache, "pane-b"));
    }
}
