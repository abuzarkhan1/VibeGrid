use std::str::FromStr;
use std::sync::Mutex;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use crate::session_store::SessionStore;

const SCREEN_ASK_LABEL: &str = "crew-screen-ask";
const PNG_MAGIC: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

// EXTERNAL(macOS): Option+Space collides with macOS input-source switching and accent
// input bindings, so Screen Ask defaults to Alt+Shift+Space instead.
pub(crate) const DEFAULT_SHORTCUT: &str = "Alt+Shift+Space";

#[derive(Default)]
pub struct ScreenAskState {
    shortcut: Mutex<Option<Shortcut>>,
    configured: Mutex<Option<String>>,
}

fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS screen_ask_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  shortcut TEXT
);
"#,
    )
}

fn load_shortcut_pref_db(conn: &Connection) -> rusqlite::Result<Option<String>> {
    ensure_table(conn)?;
    let row: Option<Option<String>> = conn
        .query_row(
            "SELECT shortcut FROM screen_ask_prefs WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match row {
        None => Some(DEFAULT_SHORTCUT.to_string()),
        Some(None) => None,
        Some(Some(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
    })
}

fn save_shortcut_pref_db(conn: &Connection, shortcut: Option<&str>) -> rusqlite::Result<()> {
    ensure_table(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO screen_ask_prefs (id, shortcut) VALUES (1, ?1)",
        params![shortcut],
    )?;
    Ok(())
}

pub(crate) fn parse_shortcut(value: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(value).map_err(|err| err.to_string())?;
    if !shortcut
        .mods
        .intersects(Modifiers::ALT | Modifiers::SUPER | Modifiers::CONTROL)
    {
        return Err("Use Option/Alt, Command/Super, or Control with another key.".into());
    }
    Ok(shortcut)
}

trait ShortcutRegistry {
    fn register(&self, shortcut: Shortcut) -> Result<(), String>;
    fn unregister(&self, shortcut: Shortcut) -> Result<(), String>;
}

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

fn check_shortcut_conflicts(
    candidate: Shortcut,
    quick_composer: Option<Shortcut>,
    appsnap: Option<Shortcut>,
    kill: Shortcut,
) -> Result<(), String> {
    if quick_composer == Some(candidate) {
        return Err("Shortcut conflicts with Quick Composer.".to_string());
    }
    if appsnap == Some(candidate) {
        return Err("Shortcut conflicts with App Snap.".to_string());
    }
    if candidate == kill {
        return Err("Shortcut conflicts with Computer Use emergency stop.".to_string());
    }
    Ok(())
}

fn apply_shortcut_update(
    registry: &impl ShortcutRegistry,
    conn: Option<&Connection>,
    current_shortcut: Option<Shortcut>,
    next_raw: Option<String>,
    quick_composer: Option<Shortcut>,
    appsnap: Option<Shortcut>,
    kill: Shortcut,
) -> Result<(Option<Shortcut>, Option<String>), String> {
    let cleaned = next_raw
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let Some(raw) = cleaned else {
        if let Some(prev) = current_shortcut {
            apply_shortcut(registry, Some(prev), false, prev)?;
        }
        if let Some(c) = conn {
            if let Err(err) = save_shortcut_pref_db(c, None) {
                if let Some(prev) = current_shortcut {
                    let _ = registry.register(prev);
                }
                return Err(format!("Could not save Screen Ask shortcut: {err}"));
            }
        }
        return Ok((None, None));
    };

    let next = parse_shortcut(&raw)?;
    check_shortcut_conflicts(next, quick_composer, appsnap, kill)?;
    let updated = apply_shortcut(registry, current_shortcut, true, next)?;
    if let Some(c) = conn {
        if let Err(err) = save_shortcut_pref_db(c, Some(&raw)) {
            if updated != current_shortcut {
                let _ = registry.unregister(next);
                if let Some(prev) = current_shortcut {
                    let _ = registry.register(prev);
                }
            }
            return Err(format!("Could not save Screen Ask shortcut: {err}"));
        }
    }
    Ok((updated, Some(raw)))
}

fn conflicting_shortcuts(app: &AppHandle) -> (Option<Shortcut>, Option<Shortcut>, Shortcut) {
    #[cfg(target_os = "macos")]
    let (quick_composer, appsnap) = (
        crate::quick_composer::active_shortcut(app).or_else(|| {
            crate::quick_composer::parse_shortcut(crate::quick_composer::DEFAULT_SHORTCUT).ok()
        }),
        crate::appsnap::active_shortcut(app).or_else(|| {
            crate::quick_composer::parse_shortcut(crate::appsnap::DEFAULT_SHORTCUT).ok()
        }),
    );
    #[cfg(not(target_os = "macos"))]
    let (quick_composer, appsnap) = {
        let _ = app;
        (None, None)
    };
    (
        quick_composer,
        appsnap,
        crate::computer_use::kill_shortcut(),
    )
}

pub fn init(app: &AppHandle) {
    let configured = app
        .try_state::<SessionStore>()
        .and_then(|store| {
            store
                .lock_conn()
                .ok()
                .and_then(|conn| load_shortcut_pref_db(&conn).ok())
        })
        .unwrap_or_else(|| Some(DEFAULT_SHORTCUT.to_string()));
    let state = ScreenAskState::default();
    if let Ok(mut slot) = state.configured.lock() {
        *slot = configured.clone();
    }
    if let Some(raw) = configured.as_deref() {
        if let Ok(shortcut) = parse_shortcut(raw) {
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
    }
    app.manage(state);
}

#[tauri::command]
pub fn screen_ask_get_shortcut(app: AppHandle) -> Result<Option<String>, String> {
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            if let Ok(pref) = load_shortcut_pref_db(&conn) {
                if let Some(state) = app.try_state::<ScreenAskState>() {
                    if let Ok(mut slot) = state.configured.lock() {
                        *slot = pref.clone();
                    }
                }
                return Ok(pref);
            }
        }
    }
    if let Some(state) = app.try_state::<ScreenAskState>() {
        if let Ok(slot) = state.configured.lock() {
            return Ok(slot.clone());
        }
    }
    Ok(Some(DEFAULT_SHORTCUT.to_string()))
}

#[tauri::command]
pub fn screen_ask_set_shortcut(
    app: AppHandle,
    shortcut: Option<String>,
) -> Result<Option<String>, String> {
    let state = app.state::<ScreenAskState>();
    let mut active_slot = state
        .shortcut
        .lock()
        .map_err(|_| "Screen Ask shortcut lock poisoned".to_string())?;
    let mut configured_slot = state
        .configured
        .lock()
        .map_err(|_| "Screen Ask config lock poisoned".to_string())?;
    let (quick_composer, appsnap, kill) = conflicting_shortcuts(&app);
    let result = if let Some(store) = app.try_state::<SessionStore>() {
        let conn = store.lock_conn()?;
        apply_shortcut_update(
            app.global_shortcut(),
            Some(&conn),
            *active_slot,
            shortcut,
            quick_composer,
            appsnap,
            kill,
        )
    } else {
        apply_shortcut_update(
            app.global_shortcut(),
            None,
            *active_slot,
            shortcut,
            quick_composer,
            appsnap,
            kill,
        )
    };
    let (updated_shortcut, updated_raw) = result?;
    *active_slot = updated_shortcut;
    *configured_slot = updated_raw.clone();
    Ok(updated_raw)
}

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

#[cfg(any(target_os = "windows", test))]
fn bgra_to_rgba_and_encode_png(width: u32, height: u32, bgra: &[u8]) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Capture dimensions overflowed".to_string())?;
    if width == 0 || height == 0 || bgra.len() < expected {
        return Err("Invalid BGRA capture buffer".to_string());
    }
    let mut rgba = Vec::with_capacity(expected);
    for px in bgra[..expected].chunks_exact(4) {
        rgba.push(px[2]);
        rgba.push(px[1]);
        rgba.push(px[0]);
        rgba.push(0xFF);
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("Failed to encode PNG header: {e}"))?;
        writer
            .write_image_data(&rgba)
            .map_err(|e| format!("Failed to write PNG pixel data: {e}"))?;
    }
    Ok(out)
}

#[cfg(any(target_os = "linux", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct LinuxCaptureTool {
    program: &'static str,
    args_before_path: &'static [&'static str],
}

#[cfg(any(target_os = "linux", test))]
fn linux_capture_candidates(wayland: bool) -> &'static [LinuxCaptureTool] {
    const WAYLAND_TOOLS: [LinuxCaptureTool; 4] = [
        LinuxCaptureTool {
            program: "grim",
            args_before_path: &[],
        },
        LinuxCaptureTool {
            program: "gnome-screenshot",
            args_before_path: &["-f"],
        },
        LinuxCaptureTool {
            program: "spectacle",
            args_before_path: &["-b", "-n", "-o"],
        },
        LinuxCaptureTool {
            program: "scrot",
            args_before_path: &[],
        },
    ];
    const X11_TOOLS: [LinuxCaptureTool; 4] = [
        LinuxCaptureTool {
            program: "gnome-screenshot",
            args_before_path: &["-f"],
        },
        LinuxCaptureTool {
            program: "scrot",
            args_before_path: &[],
        },
        LinuxCaptureTool {
            program: "grim",
            args_before_path: &[],
        },
        LinuxCaptureTool {
            program: "spectacle",
            args_before_path: &["-b", "-n", "-o"],
        },
    ];
    if wayland {
        &WAYLAND_TOOLS
    } else {
        &X11_TOOLS
    }
}

#[cfg(target_os = "windows")]
fn capture_windows_png_bytes() -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT,
        DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetDesktopWindow, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    struct ScreenDc(HWND, HDC);
    impl Drop for ScreenDc {
        fn drop(&mut self) {
            if !self.1.is_null() {
                unsafe {
                    ReleaseDC(self.0, self.1);
                }
            }
        }
    }

    struct MemDc(HDC);
    impl Drop for MemDc {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteDC(self.0);
                }
            }
        }
    }

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteObject(self.0 as HGDIOBJ);
                }
            }
        }
    }

    let x = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let y = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let width = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) };
    let height = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) };
    if width <= 0 || height <= 0 {
        return Err("Windows desktop returned empty screen dimensions".to_string());
    }

    let desktop = unsafe { GetDesktopWindow() };
    let screen_dc = ScreenDc(desktop, unsafe { GetDC(desktop) });
    if screen_dc.1.is_null() {
        return Err("Could not acquire Windows screen device context".to_string());
    }
    let mem_dc = MemDc(unsafe { CreateCompatibleDC(screen_dc.1) });
    if mem_dc.0.is_null() {
        return Err("Could not create compatible GDI device context".to_string());
    }
    let bitmap = BitmapGuard(unsafe { CreateCompatibleBitmap(screen_dc.1, width, height) });
    if bitmap.0.is_null() {
        return Err("Could not allocate compatible GDI bitmap".to_string());
    }

    let prev_obj = unsafe { SelectObject(mem_dc.0, bitmap.0 as HGDIOBJ) };
    let blt_ok = unsafe {
        BitBlt(
            mem_dc.0,
            0,
            0,
            width,
            height,
            screen_dc.1,
            x,
            y,
            SRCCOPY | CAPTUREBLT,
        )
    };
    if !prev_obj.is_null() {
        unsafe {
            SelectObject(mem_dc.0, prev_obj);
        }
    }
    if blt_ok == 0 {
        return Err("Windows screen capture BitBlt failed".to_string());
    }

    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
    let lines = unsafe {
        GetDIBits(
            mem_dc.0,
            bitmap.0,
            0,
            height as u32,
            bgra.as_mut_ptr().cast(),
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };
    if lines == 0 {
        return Err("Windows screen capture GetDIBits failed".to_string());
    }
    bgra_to_rgba_and_encode_png(width as u32, height as u32, &bgra)
}

#[cfg(target_os = "linux")]
fn capture_linux_png_bytes() -> Result<Vec<u8>, String> {
    use std::process::Command;

    let tmp =
        std::env::temp_dir().join(format!("vibegrid-screen-ask-{}.png", uuid::Uuid::new_v4()));
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let mut found_tool = false;
    let mut last_error: Option<String> = None;

    for tool in linux_capture_candidates(wayland) {
        let mut cmd = Command::new(tool.program);
        cmd.args(tool.args_before_path).arg(&tmp);
        match cmd.status() {
            Ok(status) if status.success() => {
                found_tool = true;
                match std::fs::read(&tmp) {
                    Ok(bytes) if validate_png_bytes(&bytes).is_ok() => {
                        let _ = std::fs::remove_file(&tmp);
                        return Ok(bytes);
                    }
                    Ok(_) => {
                        last_error = Some(format!("{} produced an invalid PNG file", tool.program));
                    }
                    Err(err) => {
                        last_error =
                            Some(format!("Failed to read {} capture: {err}", tool.program));
                    }
                }
                let _ = std::fs::remove_file(&tmp);
            }
            Ok(status) => {
                found_tool = true;
                let _ = std::fs::remove_file(&tmp);
                last_error = Some(format!("{} exited with status {status}", tool.program));
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => {
                last_error = Some(format!("Failed to launch {}: {err}", tool.program));
            }
        }
    }

    let _ = std::fs::remove_file(&tmp);
    if !found_tool {
        return Err(
            "Screen capture on Linux requires grim (Wayland), gnome-screenshot, spectacle, or scrot (X11), or an active desktop screenshot portal. Install one of these tools and try again."
                .to_string(),
        );
    }
    Err(last_error.unwrap_or_else(|| "Linux screen capture failed".to_string()))
}

fn capture_screen_png_base64() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    let bytes = {
        use std::process::Command;

        let tmp =
            std::env::temp_dir().join(format!("vibegrid-screen-ask-{}.png", uuid::Uuid::new_v4()));
        let status = Command::new("screencapture")
            .args(["-x", "-t", "png"])
            .arg(&tmp)
            .status()
            .map_err(|e| format!("Failed to run screencapture: {e}"))?;
        if !status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err("Screen capture cancelled or permission denied".to_string());
        }
        let bytes = std::fs::read(&tmp).map_err(|e| format!("Failed to read capture: {e}"))?;
        let _ = std::fs::remove_file(&tmp);
        bytes
    };
    #[cfg(target_os = "windows")]
    let bytes = capture_windows_png_bytes()?;
    #[cfg(target_os = "linux")]
    let bytes = capture_linux_png_bytes()?;
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let bytes: Vec<u8> = {
        return Err("Screen capture is not supported on this platform".to_string());
    };

    validate_png_bytes(&bytes)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
pub fn screen_ask_open(app: AppHandle) -> Result<(), String> {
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
    use std::cell::RefCell;

    #[derive(Default)]
    struct TestRegistry {
        registered: RefCell<Vec<String>>,
        fail_register: bool,
        fail_unregister_for: Option<String>,
    }

    impl ShortcutRegistry for TestRegistry {
        fn register(&self, shortcut: Shortcut) -> Result<(), String> {
            if self.fail_register {
                return Err("already registered".into());
            }
            self.registered.borrow_mut().push(shortcut.to_string());
            Ok(())
        }

        fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
            let text = shortcut.to_string();
            if self.fail_unregister_for.as_deref() == Some(text.as_str()) {
                return Err("wedged".into());
            }
            self.registered.borrow_mut().retain(|item| item != &text);
            Ok(())
        }
    }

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

    #[test]
    fn default_shortcut_parses_and_is_distinct_from_other_global_shortcuts() {
        use tauri_plugin_global_shortcut::{Code, Modifiers};

        let screen_ask = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        assert_eq!(screen_ask.key, Code::Space);
        assert_eq!(screen_ask.mods, Modifiers::ALT | Modifiers::SHIFT);

        #[cfg(target_os = "macos")]
        {
            let composer =
                crate::quick_composer::parse_shortcut(crate::quick_composer::DEFAULT_SHORTCUT)
                    .unwrap();
            let appsnap =
                crate::quick_composer::parse_shortcut(crate::appsnap::DEFAULT_SHORTCUT).unwrap();
            assert_ne!(screen_ask, composer);
            assert_ne!(screen_ask, appsnap);
        }

        let kill = crate::computer_use::kill_shortcut();
        assert_ne!(screen_ask, kill);
        assert!(parse_shortcut("Shift+Space").is_err());
        assert!(parse_shortcut("Space").is_err());
    }

    #[test]
    fn shortcut_registration_is_safe_and_reversible() {
        let first = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        let second = parse_shortcut("Alt+Shift+KeyS").unwrap();
        let registry = TestRegistry::default();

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

        let rejecting = TestRegistry {
            fail_register: true,
            ..Default::default()
        };
        assert!(apply_shortcut(&rejecting, Some(first), true, second).is_err());
    }

    #[test]
    fn persists_configured_and_disabled_shortcuts_in_sqlite() {
        let conn = Connection::open_in_memory().unwrap();
        assert_eq!(
            load_shortcut_pref_db(&conn).unwrap(),
            Some(DEFAULT_SHORTCUT.to_string())
        );

        save_shortcut_pref_db(&conn, Some("Option+Shift+KeyS")).unwrap();
        assert_eq!(
            load_shortcut_pref_db(&conn).unwrap(),
            Some("Option+Shift+KeyS".to_string())
        );

        save_shortcut_pref_db(&conn, None).unwrap();
        assert_eq!(load_shortcut_pref_db(&conn).unwrap(), None);
    }

    #[test]
    fn rejects_conflicts_with_quick_composer_appsnap_and_kill_switch() {
        let conn = Connection::open_in_memory().unwrap();
        let registry = TestRegistry::default();
        let initial = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        apply_shortcut(&registry, None, true, initial).unwrap();

        let quick_composer = parse_shortcut("Command+Shift+Space").unwrap();
        let appsnap = parse_shortcut("Command+Option+Digit6").unwrap();
        let kill = crate::computer_use::kill_shortcut();

        let err_qc = apply_shortcut_update(
            &registry,
            Some(&conn),
            Some(initial),
            Some("Command+Shift+Space".to_string()),
            Some(quick_composer),
            Some(appsnap),
            kill,
        )
        .unwrap_err();
        assert!(err_qc.contains("Quick Composer"), "got: {err_qc}");

        let err_snap = apply_shortcut_update(
            &registry,
            Some(&conn),
            Some(initial),
            Some("Command+Option+Digit6".to_string()),
            Some(quick_composer),
            Some(appsnap),
            kill,
        )
        .unwrap_err();
        assert!(err_snap.contains("App Snap"), "got: {err_snap}");

        let err_kill = apply_shortcut_update(
            &registry,
            Some(&conn),
            Some(initial),
            Some(kill.to_string()),
            Some(quick_composer),
            Some(appsnap),
            kill,
        )
        .unwrap_err();
        assert!(err_kill.contains("Computer Use"), "got: {err_kill}");

        assert_eq!(&*registry.registered.borrow(), &[initial.to_string()]);
        assert_eq!(
            load_shortcut_pref_db(&conn).unwrap(),
            Some(DEFAULT_SHORTCUT.to_string())
        );
    }

    #[test]
    fn rolls_back_on_register_unregister_and_db_failures() {
        let conn = Connection::open_in_memory().unwrap();
        let initial = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        let replacement = parse_shortcut("Alt+Shift+KeyS").unwrap();
        let kill = crate::computer_use::kill_shortcut();

        let failing_register = TestRegistry {
            fail_register: true,
            ..Default::default()
        };
        failing_register
            .registered
            .borrow_mut()
            .push(initial.to_string());
        assert!(apply_shortcut_update(
            &failing_register,
            Some(&conn),
            Some(initial),
            Some("Alt+Shift+KeyS".to_string()),
            None,
            None,
            kill,
        )
        .is_err());
        assert_eq!(
            &*failing_register.registered.borrow(),
            &[initial.to_string()]
        );

        let failing_unregister = TestRegistry {
            fail_unregister_for: Some(initial.to_string()),
            ..Default::default()
        };
        apply_shortcut(&failing_unregister, None, true, initial).unwrap();
        assert!(apply_shortcut_update(
            &failing_unregister,
            Some(&conn),
            Some(initial),
            Some("Alt+Shift+KeyS".to_string()),
            None,
            None,
            kill,
        )
        .is_err());
        assert_eq!(
            &*failing_unregister.registered.borrow(),
            &[initial.to_string()]
        );

        let broken_conn = Connection::open_in_memory().unwrap();
        ensure_table(&broken_conn).unwrap();
        broken_conn
            .execute_batch(
                "CREATE TRIGGER fail_screen_ask_prefs BEFORE INSERT ON screen_ask_prefs BEGIN SELECT RAISE(FAIL, 'disk full'); END;",
            )
            .unwrap();
        let db_rollback_registry = TestRegistry::default();
        apply_shortcut(&db_rollback_registry, None, true, initial).unwrap();
        let err = apply_shortcut_update(
            &db_rollback_registry,
            Some(&broken_conn),
            Some(initial),
            Some("Alt+Shift+KeyS".to_string()),
            None,
            None,
            kill,
        )
        .unwrap_err();
        assert!(err.contains("disk full"), "got: {err}");
        assert_eq!(
            &*db_rollback_registry.registered.borrow(),
            &[initial.to_string()]
        );

        let working_registry = TestRegistry::default();
        apply_shortcut(&working_registry, None, true, initial).unwrap();
        let (updated, stored) = apply_shortcut_update(
            &working_registry,
            Some(&conn),
            Some(initial),
            Some("Alt+Shift+KeyS".to_string()),
            None,
            None,
            kill,
        )
        .unwrap();
        assert_eq!(updated, Some(replacement));
        assert_eq!(stored.as_deref(), Some("Alt+Shift+KeyS"));
        assert_eq!(
            &*working_registry.registered.borrow(),
            &[replacement.to_string()]
        );
        assert_eq!(
            load_shortcut_pref_db(&conn).unwrap().as_deref(),
            Some("Alt+Shift+KeyS")
        );

        let (disabled, stored_disabled) = apply_shortcut_update(
            &working_registry,
            Some(&conn),
            updated,
            None,
            None,
            None,
            kill,
        )
        .unwrap();
        assert_eq!(disabled, None);
        assert_eq!(stored_disabled, None);
        assert!(working_registry.registered.borrow().is_empty());
        assert_eq!(load_shortcut_pref_db(&conn).unwrap(), None);
    }

    #[test]
    fn encodes_bgra_pixels_to_valid_png_and_orders_linux_capture_tools() {
        let bgra = [
            0x10u8, 0x20, 0x30, 0x00, 0x40, 0x50, 0x60, 0x7f, 0x80, 0x90, 0xa0, 0x00, 0xb0, 0xc0,
            0xd0, 0xff,
        ];
        let png_bytes = bgra_to_rgba_and_encode_png(2, 2, &bgra).unwrap();
        validate_png_bytes(&png_bytes).unwrap();

        let mut decoder = png::Decoder::new(std::io::Cursor::new(&png_bytes))
            .read_info()
            .unwrap();
        let mut out = vec![0u8; decoder.output_buffer_size().unwrap()];
        let info = decoder.next_frame(&mut out).unwrap();
        assert_eq!((info.width, info.height), (2, 2));
        assert_eq!(&out[0..4], &[0x30, 0x20, 0x10, 0xff]);
        assert_eq!(&out[4..8], &[0x60, 0x50, 0x40, 0xff]);

        let wayland = linux_capture_candidates(true);
        assert_eq!(wayland[0].program, "grim");
        let x11 = linux_capture_candidates(false);
        assert_eq!(x11[0].program, "gnome-screenshot");
        assert!(x11.iter().any(|tool| tool.program == "scrot"));
    }
}
