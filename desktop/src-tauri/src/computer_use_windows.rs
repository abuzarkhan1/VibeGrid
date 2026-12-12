//! Windows desktop control for Computer Use.
//!
//! The same promises the macOS backend keeps, delivered through the Win32
//! surface the crate already links: a window is identified by its handle, its
//! owner and the executable that owns it; every action is revalidated against
//! the live window before anything is injected; and a capture is a real image
//! of that exact window or an error.
//!
//! Two platform facts shape what this can honestly claim:
//!
//! - **Input is system-wide.** Windows has one injection pipeline
//!   (`SendInput`), with no per-process equivalent to macOS's
//!   `CGEventPostToPid`. An action therefore brings its target forward first,
//!   so `background` and `foreground` are delivered the same way here. The
//!   alternative — `PostMessage` — is ignored by modern apps, and pretending it
//!   worked would report dispatches that changed nothing.
//! - **There is no accessibility tree yet.** `inspect` refuses instead of
//!   answering an empty tree, so an agent falls back to a screenshot and
//!   coordinates. That is a real gap, not a silent one.
//!
//! Everything that reads or writes is filtered through the shared denylist
//! first, so a password manager or a UAC prompt is never a target at all.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{CloseHandle, FALSE, HWND, LPARAM, POINT, RECT, TRUE};
use windows_sys::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleBitmap, CreateCompatibleDC,
    DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, GetDIBits, HBITMAP, HDC, HGDIOBJ, ReleaseDC,
    SelectObject,
};
use windows_sys::Win32::Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE, MOUSE_EVENT_FLAGS, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_WHEEL, MOUSEINPUT,
    SendInput, VIRTUAL_KEY, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1,
    VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE,
    VK_TAB, VK_UP, VkKeyScanW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetParent, GetSystemMetrics, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsWindowVisible, PW_RENDERFULLCONTENT, SM_CXVIRTUALSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE, SetForegroundWindow,
    ShowWindow, WindowFromPoint,
};
use windows_sys::core::BOOL;

use vibegrid_app::computer_use::{
    ActionInput, ActionKind, ComputerUseError, ObservedWindow, ScreenBounds, TargetWindow,
    UiElement, deny_reason,
};

use crate::computer_use::ObservationBackend;

/// One notch of a wheel, in the units `MOUSEEVENTF_WHEEL` reads.
const WHEEL_NOTCH: i32 = 120;
/// Coordinates are normalized to the virtual desktop, so a multi-monitor setup
/// keeps landing where the window list said the window is.
const NORMALIZED_MAX: f32 = 65_535.0;
/// How much of a window title is read before it is cut. A title is a label,
/// not a document.
const MAX_TITLE_UNITS: usize = 512;
/// A 32-bit GDI bitmap has four bytes per pixel.
const CAPTURE_BYTES_PER_PIXEL: usize = 4;
/// Bound both axes before asking GDI to create a bitmap.
const MAX_CAPTURE_DIMENSION: i32 = 16_384;
/// Bound the pixel count independently of either axis (16 megapixels).
const MAX_CAPTURE_PIXELS: usize = 16_777_216;
/// Bound the raw RGBA allocation before any buffer is created (64 MiB).
const MAX_CAPTURE_BUFFER_BYTES: usize = 64 * 1024 * 1024;
/// `PrintWindow` runs in a detached worker; the caller waits no longer than this.
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(5);
/// Windows may apply a foreground lock, so focus is verified rather than assumed.
const FOREGROUND_TIMEOUT: Duration = Duration::from_millis(750);
const FOREGROUND_POLL_INTERVAL: Duration = Duration::from_millis(10);

/// The whole virtual desktop, in physical pixels.
struct VirtualScreen {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
}

/// A handle together with the live identity that was validated before focus.
struct ActiveWindow {
    hwnd: HWND,
    target: TargetWindow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CaptureSize {
    width: u32,
    height: u32,
    byte_len: usize,
}

static CAPTURE_ACTIVE: AtomicBool = AtomicBool::new(false);

struct CaptureSlot;

impl CaptureSlot {
    fn acquire() -> Result<Self, ComputerUseError> {
        CAPTURE_ACTIVE
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| ComputerUseError::ObservationTimeout)
    }
}

impl Drop for CaptureSlot {
    fn drop(&mut self) {
        CAPTURE_ACTIVE.store(false, Ordering::Release);
    }
}

struct Enumeration {
    found: Vec<ObservedWindow>,
    foreground: HWND,
}

#[derive(Default)]
pub struct WindowsBackend;

impl WindowsBackend {
    pub fn new() -> Self {
        Self
    }
}

impl ObservationBackend for WindowsBackend {
    fn platform(&self) -> &'static str {
        "windows"
    }

    fn supported(&self) -> bool {
        true
    }

    /// Windows needs no per-application grant to inject input; a target that is
    /// elevated above VibeGrid is refused by the OS itself (UIPI), which
    /// surfaces as a failed dispatch rather than a permission error.
    fn permission_granted(&self) -> bool {
        true
    }

    fn accessibility_permission_granted(&self) -> bool {
        true
    }

    fn requires_focus_capability(&self) -> bool {
        true
    }

    fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError> {
        let own_pid = unsafe { GetCurrentProcessId() } as i32;
        Ok(windows()
            .into_iter()
            .filter(|window| window.target.pid != own_pid)
            .filter(|window| deny_reason(&window.target, &window.app_name).is_none())
            .collect())
    }

    fn find_target(
        &self,
        target: &TargetWindow,
    ) -> Result<Option<ObservedWindow>, ComputerUseError> {
        let own_pid = unsafe { GetCurrentProcessId() } as i32;
        let Some(window) = windows()
            .into_iter()
            .find(|window| window.target == *target)
        else {
            return Ok(None);
        };
        if window.target.pid != target.pid || window.target.pid == own_pid {
            return Ok(None);
        }
        if deny_reason(target, &window.app_name).is_some() {
            return Err(ComputerUseError::ProtectedWindow);
        }
        Ok(Some(window))
    }

    /// No UI Automation bridge yet, so this refuses rather than answering an
    /// empty tree that would look like an empty window.
    fn inspect(&self, _target: &TargetWindow) -> Result<Vec<UiElement>, ComputerUseError> {
        Err(ComputerUseError::UnsupportedAction)
    }

    fn capture(&self, target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError> {
        let window = self
            .find_target(target)?
            .ok_or(ComputerUseError::TargetNotFound)?;
        let bounds = window.bounds.ok_or(ComputerUseError::TargetNotFound)?;
        let width = bounds.width.round() as i32;
        let height = bounds.height.round() as i32;
        if width <= 0 || height <= 0 {
            return Err(ComputerUseError::ObservationFailed);
        }
        let pixels = capture_target_window(target, width, height)?;
        let png = encode_png(&pixels, width as u32, height as u32)?;
        if png.len() > vibegrid_app::appsnap::MAX_CAPTURE_BYTES {
            return Err(ComputerUseError::ObservationTooLarge);
        }
        use base64::Engine as _;
        Ok((
            width as u32,
            height as u32,
            base64::engine::general_purpose::STANDARD.encode(png),
        ))
    }

    fn execute_action(
        &self,
        permit: &vibegrid_app::computer_use::ActionPermit,
        action: &vibegrid_app::computer_use::ActionRequest,
        permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Result<(), ComputerUseError> {
        if action.kind.is_read_only() {
            return Err(ComputerUseError::UnsupportedAction);
        }
        ensure_permit(&*permit_current)?;
        // An element action needs a tree this backend does not have, and it is
        // refused here rather than silently clicking at the origin.
        if matches!(
            &action.input,
            ActionInput::Element { .. } | ActionInput::ElementText { .. }
        ) {
            return Err(ComputerUseError::UnsupportedAction);
        }
        let target = permit.target();
        let window = focus_target(target, &*permit_current)?;
        ensure_permit(&*permit_current)?;
        match (&action.kind, &action.input) {
            (ActionKind::FocusWindow, _) => Ok(()),
            (ActionKind::Click, ActionInput::Point { x, y }) => {
                click(&window, *x, *y, false, &*permit_current)
            }
            (ActionKind::DoubleClick, ActionInput::Point { x, y }) => {
                click(&window, *x, *y, true, &*permit_current)
            }
            (ActionKind::Move, ActionInput::Point { x, y }) => {
                move_pointer(&window, *x, *y, &*permit_current)
            }
            (
                ActionKind::Drag,
                ActionInput::Drag {
                    from_x,
                    from_y,
                    to_x,
                    to_y,
                },
            ) => drag(&window, *from_x, *from_y, *to_x, *to_y, &*permit_current),
            (ActionKind::Type, ActionInput::Text { value }) => {
                type_text(&window, value, &*permit_current)
            }
            (ActionKind::KeyPress, ActionInput::Key { value }) => {
                press_key(&window, value, &*permit_current)
            }
            (ActionKind::Scroll, ActionInput::Scroll { delta_x, delta_y }) => {
                scroll(&window, *delta_x, *delta_y, &*permit_current)
            }
            _ => Err(ComputerUseError::InvalidRequest),
        }
    }
}

fn ensure_permit(permit_current: &dyn Fn() -> bool) -> Result<(), ComputerUseError> {
    if permit_current() {
        Ok(())
    } else {
        Err(ComputerUseError::StaleGeneration)
    }
}

/// Every visible top-level window that carries a title and a real size.
fn windows() -> Vec<ObservedWindow> {
    let mut enumeration = Enumeration {
        found: Vec::new(),
        // SAFETY: this reads the desktop's current foreground handle.
        foreground: unsafe { GetForegroundWindow() },
    };
    let pointer = &mut enumeration as *mut Enumeration as isize;
    // SAFETY: the callback only touches the enumeration it was handed, and
    // `EnumWindows` returns before that borrow ends.
    unsafe {
        EnumWindows(Some(collect), pointer as LPARAM);
    }
    enumeration.found
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let enumeration = unsafe { &mut *(lparam as *mut Enumeration) };
    if unsafe { IsWindowVisible(hwnd) } == FALSE {
        return TRUE;
    }
    let mut raw_title = [0u16; MAX_TITLE_UNITS];
    let length = unsafe { GetWindowTextW(hwnd, raw_title.as_mut_ptr(), MAX_TITLE_UNITS as i32) };
    if length <= 0 {
        return TRUE;
    }
    let title = String::from_utf16_lossy(&raw_title[..length as usize]);
    if title.trim().is_empty() {
        return TRUE;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 {
        return TRUE;
    }
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) } == FALSE {
        return TRUE;
    }
    let width = (rect.right - rect.left) as f64;
    let height = (rect.bottom - rect.top) as f64;
    if width <= 0.0 || height <= 0.0 {
        return TRUE;
    }
    let Some(executable) = executable_name(pid) else {
        return TRUE;
    };
    enumeration.found.push(ObservedWindow {
        target: TargetWindow {
            window_id: window_id(hwnd),
            pid: pid as i32,
            bundle_id: executable.clone(),
        },
        // Document titles are private window content, not process identity.
        app_name: executable,
        bounds: Some(ScreenBounds {
            x: rect.left as f64,
            y: rect.top as f64,
            width,
            height,
        }),
        frontmost: hwnd == enumeration.foreground,
    });
    TRUE
}

/// Windows handles are sign-extended 32-bit values, so the low half is the
/// identity a caller can carry and a lookup can match.
fn window_id(hwnd: HWND) -> u32 {
    hwnd as usize as u32
}

fn hwnd_for(window_id: u32) -> Option<HWND> {
    // A zero handle names no window, and `Pointer` would only hide that.
    (window_id != 0).then_some(window_id as usize as HWND)
}

/// The executable that owns a window, which is the identity the denylist and
/// the grant bind to.
fn executable_name(pid: u32) -> Option<String> {
    // SAFETY: the process handle is closed before this returns, and the buffer
    // is sized for a long path with room for the terminator.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
        if handle.is_null() {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let result =
            QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut size);
        let _ = CloseHandle(handle);
        if result == FALSE {
            return None;
        }
        let path = String::from_utf16_lossy(&buffer[..size as usize]);
        // The last component is the identity: a full install path differs per
        // machine, the executable name does not.
        path.rsplit(['\\', '/'])
            .next()
            .filter(|name| !name.is_empty())
            .map(str::to_string)
    }
}

/// The grant's process identity must still describe the live window. A PID
/// alone is insufficient when Windows recycles process ids.
fn target_process_matches(target: &TargetWindow, pid: u32, executable: Option<&str>) -> bool {
    let Ok(expected_pid) = u32::try_from(target.pid) else {
        return false;
    };
    expected_pid != 0
        && pid == expected_pid
        && !target.bundle_id.is_empty()
        && executable == Some(target.bundle_id.as_str())
}

/// Bring a window forward and prove that it is foreground before returning.
/// Windows input is system-wide, so a target behind another window cannot be
/// typed into at all.
fn focus_target(
    target: &TargetWindow,
    permit_current: &dyn Fn() -> bool,
) -> Result<ActiveWindow, ComputerUseError> {
    let hwnd = hwnd_for(target.window_id).ok_or(ComputerUseError::TargetNotFound)?;
    let mut pid = 0u32;
    // SAFETY: both calls read descriptors of a handle the caller already
    // resolved.
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || pid == GetCurrentProcessId() || IsWindowVisible(hwnd) == FALSE {
            return Err(ComputerUseError::TargetNotFound);
        }
    }
    let Some(executable) = executable_name(pid) else {
        return Err(ComputerUseError::TargetNotFound);
    };
    if !target_process_matches(target, pid, Some(&executable)) {
        return Err(ComputerUseError::TargetNotFound);
    }
    if deny_reason(target, &executable).is_some() {
        return Err(ComputerUseError::ProtectedWindow);
    }
    ensure_permit(permit_current)?;

    // SAFETY: the live handle was validated above. `SetForegroundWindow` can
    // report failure transiently under Windows' foreground lock, so its return
    // value is not treated as proof either way: the actual foreground is.
    unsafe {
        ShowWindow(hwnd, SW_RESTORE);
        SetForegroundWindow(hwnd);
    }
    let window = ActiveWindow {
        hwnd,
        target: target.clone(),
    };
    let started = Instant::now();
    loop {
        ensure_permit(permit_current)?;
        // SAFETY: this reads the desktop's current foreground handle.
        if unsafe { GetForegroundWindow() } == hwnd {
            ensure_foreground(&window)?;
            return Ok(window);
        }
        let remaining = FOREGROUND_TIMEOUT.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            return Err(ComputerUseError::TargetNotFound);
        }
        thread::sleep(remaining.min(FOREGROUND_POLL_INTERVAL));
    }
}

/// Check immediately before a non-release injection. Revalidating the process
/// as well as the handle prevents a recycled HWND from selecting another app.
fn ensure_foreground(window: &ActiveWindow) -> Result<(), ComputerUseError> {
    // SAFETY: this reads the desktop's current foreground handle.
    if unsafe { GetForegroundWindow() } != window.hwnd {
        return Err(ComputerUseError::TargetNotFound);
    }
    let mut pid = 0u32;
    // SAFETY: the handle was resolved by `focus_target` and these calls only
    // read its live descriptors.
    unsafe {
        GetWindowThreadProcessId(window.hwnd, &mut pid);
        if pid == 0 || IsWindowVisible(window.hwnd) == FALSE {
            return Err(ComputerUseError::TargetNotFound);
        }
    }
    let Some(executable) = executable_name(pid) else {
        return Err(ComputerUseError::TargetNotFound);
    };
    if !target_process_matches(&window.target, pid, Some(&executable)) {
        return Err(ComputerUseError::TargetNotFound);
    }
    // Process queries can take time. Repeat the exact-handle check as the last
    // operation before the caller enters `SendInput`.
    // SAFETY: this reads the desktop's current foreground handle.
    if unsafe { GetForegroundWindow() } == window.hwnd {
        Ok(())
    } else {
        Err(ComputerUseError::TargetNotFound)
    }
}

fn click(
    window: &ActiveWindow,
    x: i32,
    y: i32,
    double: bool,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    ensure_permit(permit_current)?;
    ensure_inside(window.hwnd, x, y)?;
    move_pointer(window, x, y, permit_current)?;
    let presses = if double { 2 } else { 1 };
    for _ in 0..presses {
        ensure_inside(window.hwnd, x, y)?;
        guarded_press(
            window,
            permit_current,
            || {
                send_pointer_to(
                    window,
                    &[mouse_input(MOUSEEVENTF_LEFTDOWN, x, y, 0)],
                    x,
                    y,
                    permit_current,
                )
            },
            || release_mouse(MOUSEEVENTF_LEFTUP, x, y, 0),
        )?;
        ensure_permit(permit_current)?;
    }
    Ok(())
}

fn move_pointer(
    window: &ActiveWindow,
    x: i32,
    y: i32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    mouse(
        window,
        MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE,
        x,
        y,
        0,
        permit_current,
    )
}

fn drag(
    window: &ActiveWindow,
    from_x: i32,
    from_y: i32,
    to_x: i32,
    to_y: i32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    ensure_permit(permit_current)?;
    ensure_inside(window.hwnd, from_x, from_y)?;
    ensure_inside(window.hwnd, to_x, to_y)?;
    move_pointer(window, from_x, from_y, permit_current)?;
    // Once LEFTDOWN is attempted, every exit from the closure is followed by a
    // release, including motion, send, focus, and permit failures.
    guarded_press(
        window,
        permit_current,
        || {
            send_pointer_to(
                window,
                &[mouse_input(MOUSEEVENTF_LEFTDOWN, from_x, from_y, 0)],
                from_x,
                from_y,
                permit_current,
            )?;
            // A short path rather than one jump, so an app that tracks movement
            // sees a drag instead of a teleport with the button held.
            let steps = 8;
            for step in 1..=steps {
                let (x, y) = drag_point((from_x, from_y), (to_x, to_y), step, steps);
                move_pointer(window, x, y, permit_current)?;
            }
            Ok(())
        },
        || release_mouse(MOUSEEVENTF_LEFTUP, to_x, to_y, 0),
    )?;
    ensure_permit(permit_current)
}

/// Interpolate in a wider integer type so extreme but valid coordinates cannot
/// overflow before the release path gets a chance to run.
fn drag_point(from: (i32, i32), to: (i32, i32), step: i32, steps: i32) -> (i32, i32) {
    if steps <= 0 {
        return from;
    }
    let interpolate = |start: i32, end: i32| {
        (i64::from(start)
            + (i64::from(end) - i64::from(start)) * i64::from(step) / i64::from(steps))
            as i32
    };
    (interpolate(from.0, to.0), interpolate(from.1, to.1))
}

fn scroll(
    window: &ActiveWindow,
    delta_x: i32,
    delta_y: i32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    if delta_x == 0 && delta_y == 0 {
        return Err(ComputerUseError::InvalidRequest);
    }
    let bounds = window_bounds(window.hwnd).ok_or(ComputerUseError::TargetNotFound)?;
    let x = (bounds.x + bounds.width / 2.0).round() as i32;
    let y = (bounds.y + bounds.height / 2.0).round() as i32;
    move_pointer(window, x, y, permit_current)?;
    if delta_y != 0 {
        // Windows scrolls up for a positive delta while the contract uses a
        // positive delta for down, so the sign flips here once rather than
        // surprising a caller that already learned one convention.
        let notches = -delta_y.clamp(-1_000, 1_000);
        mouse(
            window,
            MOUSEEVENTF_WHEEL,
            x,
            y,
            (notches * WHEEL_NOTCH) as u32,
            permit_current,
        )?;
    }
    if delta_x != 0 {
        let notches = delta_x.clamp(-1_000, 1_000);
        mouse(
            window,
            MOUSEEVENTF_HWHEEL,
            x,
            y,
            (notches * WHEEL_NOTCH) as u32,
            permit_current,
        )?;
    }
    Ok(())
}

fn window_bounds(window: HWND) -> Option<ScreenBounds> {
    let mut rect = RECT::default();
    // SAFETY: the rectangle is a live local and the handle is a resolved
    // window.
    if unsafe { GetWindowRect(window, &mut rect) } == FALSE {
        return None;
    }
    let width = (rect.right - rect.left) as f64;
    let height = (rect.bottom - rect.top) as f64;
    (width > 0.0 && height > 0.0).then_some(ScreenBounds {
        x: rect.left as f64,
        y: rect.top as f64,
        width,
        height,
    })
}

/// Refuse a point outside the window, so a stale coordinate cannot land on
/// whatever the desktop happens to show there.
fn ensure_inside(window: HWND, x: i32, y: i32) -> Result<(), ComputerUseError> {
    let bounds = window_bounds(window).ok_or(ComputerUseError::TargetNotFound)?;
    let inside = (x as f64) >= bounds.x
        && (x as f64) < bounds.x + bounds.width
        && (y as f64) >= bounds.y
        && (y as f64) < bounds.y + bounds.height;
    if inside {
        Ok(())
    } else {
        Err(ComputerUseError::InvalidRequest)
    }
}

fn ensure_pointer_target(window: HWND, x: i32, y: i32) -> Result<(), ComputerUseError> {
    ensure_inside(window, x, y)?;
    // SAFETY: the point is a live local and this only queries the window under it.
    let hit = unsafe { WindowFromPoint(POINT { x, y }) };
    if hit.is_null() {
        return Err(ComputerUseError::TargetNotFound);
    }
    let belongs = crate::computer_use::window_belongs_to_target(hit, window, |candidate| {
        // SAFETY: the candidate came from WindowFromPoint or GetParent.
        let parent = unsafe { GetParent(candidate) };
        (!parent.is_null()).then_some(parent)
    });
    if belongs {
        Ok(())
    } else {
        Err(ComputerUseError::TargetNotFound)
    }
}

fn virtual_screen() -> VirtualScreen {
    // SAFETY: every call reads a system metric and has no preconditions.
    unsafe {
        VirtualScreen {
            left: GetSystemMetrics(SM_XVIRTUALSCREEN),
            top: GetSystemMetrics(SM_YVIRTUALSCREEN),
            width: GetSystemMetrics(SM_CXVIRTUALSCREEN),
            height: GetSystemMetrics(SM_CYVIRTUALSCREEN),
        }
    }
}

fn mouse_input(flags: MOUSE_EVENT_FLAGS, x: i32, y: i32, data: u32) -> INPUT {
    let (normalized_x, normalized_y) = normalized_point(x, y);
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: normalized_x,
                dy: normalized_y,
                mouseData: data,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn mouse(
    window: &ActiveWindow,
    flags: MOUSE_EVENT_FLAGS,
    x: i32,
    y: i32,
    data: u32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    send_pointer_to(
        window,
        &[mouse_input(flags, x, y, data)],
        x,
        y,
        permit_current,
    )
}

/// Releases bypass both checks on purpose: once a press was attempted, focus
/// loss or a stale permit must never strand a button or modifier key down.
fn release_mouse(
    flags: MOUSE_EVENT_FLAGS,
    x: i32,
    y: i32,
    data: u32,
) -> Result<(), ComputerUseError> {
    release_inputs(&[mouse_input(flags, x, y, data)])
}

/// Screen coordinates normalized to the whole virtual desktop, which is the
/// space `MOUSEEVENTF_ABSOLUTE` reads. Normalizing against the primary
/// monitor instead would land on the wrong screen in a multi-monitor setup.
fn normalized_point(x: i32, y: i32) -> (i32, i32) {
    let screen = virtual_screen();
    if screen.width <= 1 || screen.height <= 1 {
        return (0, 0);
    }
    let normalized_x =
        ((x - screen.left) as f32 * NORMALIZED_MAX / (screen.width - 1) as f32).round() as i32;
    let normalized_y =
        ((y - screen.top) as f32 * NORMALIZED_MAX / (screen.height - 1) as f32).round() as i32;
    (
        normalized_x.clamp(0, NORMALIZED_MAX as i32),
        normalized_y.clamp(0, NORMALIZED_MAX as i32),
    )
}

/// Every non-release pointer injection crosses this guard immediately before Win32.
fn send_pointer_to(
    window: &ActiveWindow,
    inputs: &[INPUT],
    x: i32,
    y: i32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    ensure_permit(permit_current)?;
    ensure_foreground(window)?;
    ensure_pointer_target(window.hwnd, x, y)?;
    ensure_permit(permit_current)?;
    send_raw(inputs)
}

/// Run an action and then attempt its release on every result path.
fn finish_press<T>(
    action: impl FnOnce() -> Result<T, ComputerUseError>,
    release: impl FnOnce() -> Result<(), ComputerUseError>,
) -> Result<T, ComputerUseError> {
    let result = action();
    let released = release();
    match result {
        Ok(value) => released.map(|_| value),
        Err(error) => Err(error),
    }
}

/// Validate before the press starts, then unconditionally finish that press.
fn guarded_press<T>(
    window: &ActiveWindow,
    permit_current: &dyn Fn() -> bool,
    action: impl FnOnce() -> Result<T, ComputerUseError>,
    release: impl FnOnce() -> Result<(), ComputerUseError>,
) -> Result<T, ComputerUseError> {
    ensure_permit(permit_current)?;
    ensure_foreground(window)?;
    ensure_permit(permit_current)?;
    finish_press(action, release)
}

/// Only key-up and mouse-up events may use this path.
fn release_inputs(inputs: &[INPUT]) -> Result<(), ComputerUseError> {
    send_raw(inputs)
}

fn send_raw(inputs: &[INPUT]) -> Result<(), ComputerUseError> {
    // SAFETY: the slice is a live array of fully initialized `INPUT` records
    // whose size is passed with it.
    let sent = unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        )
    };
    if sent == inputs.len() as u32 {
        Ok(())
    } else {
        // A blocked injection is the normal answer for an elevated target, and
        // reporting it as a failure is what keeps the caller honest.
        Err(ComputerUseError::ObservationFailed)
    }
}

fn key_event(key: VIRTUAL_KEY, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// A named key: a virtual key, optionally released.
fn named_event(key: VIRTUAL_KEY, up: bool) -> INPUT {
    key_event(
        key,
        0,
        if up {
            KEYEVENTF_KEYUP
        } else {
            KEYBD_EVENT_FLAGS::default()
        },
    )
}

/// A typed character, which travels as a UTF-16 code unit rather than a key so
/// the user's keyboard layout cannot change what the agent writes.
fn unicode_event(unit: u16, up: bool) -> INPUT {
    key_event(
        0,
        unit,
        KEYEVENTF_UNICODE | if up { KEYEVENTF_KEYUP } else { 0 },
    )
}

fn type_text(
    window: &ActiveWindow,
    value: &str,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    // Unicode injection is what makes typing independent of the keyboard
    // layout the user happens to have chosen.
    for unit in value.encode_utf16() {
        guarded_press(
            window,
            permit_current,
            || send_raw(&[unicode_event(unit, false)]),
            || release_inputs(&[unicode_event(unit, true)]),
        )?;
        ensure_permit(permit_current)?;
    }
    Ok(())
}

fn press_key(
    window: &ActiveWindow,
    value: &str,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    let (key, modifiers) = key_binding(value).ok_or(ComputerUseError::InvalidRequest)?;
    let mut down: Vec<INPUT> = modifiers
        .iter()
        .map(|modifier| named_event(*modifier, false))
        .collect();
    down.push(named_event(key, false));
    let mut up: Vec<INPUT> = vec![named_event(key, true)];
    up.extend(
        modifiers
            .iter()
            .rev()
            .map(|modifier| named_event(*modifier, true)),
    );
    guarded_press(
        window,
        permit_current,
        || send_raw(&down),
        || release_inputs(&up),
    )?;
    ensure_permit(permit_current)
}

/// A chord from the contract's spelling: `enter`, `cmd+s`, `shift+tab`.
fn key_binding(value: &str) -> Option<(VIRTUAL_KEY, Vec<VIRTUAL_KEY>)> {
    let value = value.trim();
    if value.is_empty() || value.len() > 64 {
        return None;
    }
    let parts: Vec<&str> = value.split('+').collect();
    if parts.len() > 5 {
        return None;
    }
    let (key, modifiers) = parts.split_last()?;
    let mut resolved: Vec<VIRTUAL_KEY> = Vec::new();
    for modifier in modifiers {
        let modifier = match modifier.to_ascii_lowercase().as_str() {
            "cmd" | "command" | "super" | "win" => VK_LWIN,
            "ctrl" | "control" => VK_CONTROL,
            "alt" | "option" => VK_MENU,
            "shift" => VK_SHIFT,
            _ => return None,
        };
        if resolved.contains(&modifier) {
            return None;
        }
        resolved.push(modifier);
    }
    Some((named_key(key)?, resolved))
}

fn named_key(key: &str) -> Option<VIRTUAL_KEY> {
    let lowered = key.to_ascii_lowercase();
    let named = match lowered.as_str() {
        "enter" | "return" => VK_RETURN,
        "tab" => VK_TAB,
        "space" => VK_SPACE,
        "escape" | "esc" => VK_ESCAPE,
        "backspace" => VK_BACK,
        "delete" => VK_DELETE,
        "up" => VK_UP,
        "down" => VK_DOWN,
        "left" => VK_LEFT,
        "right" => VK_RIGHT,
        "home" => VK_HOME,
        "end" => VK_END,
        "pageup" => VK_PRIOR,
        "pagedown" => VK_NEXT,
        _ => {
            if let Some(number) = lowered.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()) {
                if (1..=12).contains(&number) {
                    return Some(VK_F1 + (number as u16 - 1));
                }
            }
            let mut characters = lowered.chars();
            let (first, rest) = (characters.next()?, characters.next());
            if rest.is_some() || !first.is_ascii_alphanumeric() {
                return None;
            }
            // The layout decides which virtual key carries a character, and
            // the low byte of `VkKeyScanW` is that key.
            let scanned = unsafe { VkKeyScanW(first as u16) };
            if scanned == -1 {
                return None;
            }
            return Some((scanned & 0xff) as u16);
        }
    };
    Some(named)
}

/// Validate all dimensions and arithmetic before a bitmap or buffer exists.
fn capture_size(width: i32, height: i32) -> Result<CaptureSize, ComputerUseError> {
    if width <= 0 || height <= 0 {
        return Err(ComputerUseError::ObservationFailed);
    }
    if width > MAX_CAPTURE_DIMENSION || height > MAX_CAPTURE_DIMENSION {
        return Err(ComputerUseError::ObservationTooLarge);
    }
    let width = width as u32;
    let height = height as u32;
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .ok_or(ComputerUseError::ObservationTooLarge)?;
    if pixels > MAX_CAPTURE_PIXELS {
        return Err(ComputerUseError::ObservationTooLarge);
    }
    let byte_len = pixels
        .checked_mul(CAPTURE_BYTES_PER_PIXEL)
        .ok_or(ComputerUseError::ObservationTooLarge)?;
    if byte_len > MAX_CAPTURE_BUFFER_BYTES {
        return Err(ComputerUseError::ObservationTooLarge);
    }
    Ok(CaptureSize {
        width,
        height,
        byte_len,
    })
}

/// Fallible allocation keeps a hostile window size from aborting the process.
fn capture_buffer(byte_len: usize) -> Result<Vec<u8>, ComputerUseError> {
    let mut buffer = Vec::new();
    buffer
        .try_reserve_exact(byte_len)
        .map_err(|_| ComputerUseError::ObservationTooLarge)?;
    buffer.resize(byte_len, 0);
    Ok(buffer)
}

fn receive_capture(
    receiver: mpsc::Receiver<Result<Vec<u8>, ComputerUseError>>,
    timeout: Duration,
) -> Result<Vec<u8>, ComputerUseError> {
    receiver
        .recv_timeout(timeout)
        .unwrap_or_else(|error| match error {
            mpsc::RecvTimeoutError::Timeout => Err(ComputerUseError::ObservationTimeout),
            mpsc::RecvTimeoutError::Disconnected => Err(ComputerUseError::ObservationFailed),
        })
}

/// Print one window into an RGBA buffer a PNG encoder can write.
fn capture_target_window(
    target: &TargetWindow,
    width: i32,
    height: i32,
) -> Result<Vec<u8>, ComputerUseError> {
    hwnd_for(target.window_id).ok_or(ComputerUseError::TargetNotFound)?;
    let size = capture_size(width, height)?;
    capture_window_sized(target.clone(), size)
}

fn capture_window_sized(
    target: TargetWindow,
    size: CaptureSize,
) -> Result<Vec<u8>, ComputerUseError> {
    let deadline = Instant::now() + CAPTURE_TIMEOUT;
    let slot = CaptureSlot::acquire()?;
    let worker_lease = crate::computer_use::NativeWorkLease::acquire_before(deadline)?;
    let (sender, receiver) = mpsc::channel();
    // `PrintWindow` can block inside another process. The caller is bounded,
    // but the Win32 call is not cancelled: the worker holds both slots until it
    // returns, so later host operations cannot overlap it after a timeout.
    let worker = move || {
        let _slot = slot;
        let _worker_lease = worker_lease;
        let result = (|| {
            let backend = WindowsBackend::new();
            backend
                .find_target(&target)?
                .ok_or(ComputerUseError::TargetNotFound)?;
            let hwnd = hwnd_for(target.window_id).ok_or(ComputerUseError::TargetNotFound)?;
            let pixels = capture_hwnd(hwnd, size)?;
            backend
                .find_target(&target)?
                .ok_or(ComputerUseError::TargetNotFound)?;
            Ok(pixels)
        })();
        let _ = sender.send(result);
    };
    thread::Builder::new()
        .name("vibegrid-window-capture".into())
        .spawn(worker)
        .map_err(|_| ComputerUseError::ObservationFailed)?;
    receive_capture(receiver, deadline.saturating_duration_since(Instant::now()))
}

fn capture_hwnd(hwnd: HWND, size: CaptureSize) -> Result<Vec<u8>, ComputerUseError> {
    // Allocate before acquiring GDI handles so an allocation error cannot skip
    // their cleanup. The size was checked with explicit ceilings by the caller.
    let mut buffer = capture_buffer(size.byte_len)?;
    // SAFETY: every handle created here is released before the function
    // returns, and the DIB buffer matches the validated bitmap dimensions.
    unsafe {
        let screen: HDC = GetDC(std::ptr::null_mut());
        if screen.is_null() {
            return Err(ComputerUseError::ObservationFailed);
        }
        let memory: HDC = CreateCompatibleDC(screen);
        let bitmap: HBITMAP = CreateCompatibleBitmap(screen, size.width as i32, size.height as i32);
        let mut previous: HGDIOBJ = std::ptr::null_mut();
        let mut pixels: Result<Vec<u8>, ComputerUseError> =
            Err(ComputerUseError::ObservationFailed);
        if !memory.is_null() && !bitmap.is_null() {
            previous = SelectObject(memory, bitmap as HGDIOBJ);
            if !previous.is_null() {
                let printed = PrintWindow(hwnd, memory, PW_RENDERFULLCONTENT as PRINT_WINDOW_FLAGS);
                if printed != FALSE {
                    let mut info = BITMAPINFO {
                        bmiHeader: BITMAPINFOHEADER {
                            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                            biWidth: size.width as i32,
                            // A negative height asks for top-down rows, which is the
                            // order a PNG encoder writes.
                            biHeight: -(size.height as i32),
                            biPlanes: 1,
                            biBitCount: 32,
                            biCompression: BI_RGB,
                            ..Default::default()
                        },
                        ..Default::default()
                    };
                    let copied = GetDIBits(
                        memory,
                        bitmap,
                        0,
                        size.height,
                        buffer.as_mut_ptr().cast::<c_void>(),
                        &mut info,
                        DIB_RGB_COLORS,
                    );
                    if copied == size.height as i32 {
                        // GDI answers BGRA and leaves the alpha byte alone, so the
                        // buffer is converted before it reaches the encoder.
                        for pixel in buffer.chunks_exact_mut(4) {
                            pixel.swap(0, 2);
                            pixel[3] = 0xff;
                        }
                        pixels = Ok(buffer);
                    }
                }
            }
        }
        if !previous.is_null() {
            SelectObject(memory, previous);
        }
        if !bitmap.is_null() {
            DeleteObject(bitmap as HGDIOBJ);
        }
        if !memory.is_null() {
            DeleteDC(memory);
        }
        ReleaseDC(std::ptr::null_mut(), screen);
        // A window that refuses `PrintWindow` is reported as a failed
        // observation: an all-black image would read as a working desktop.
        pixels
    }
}

fn encode_png(pixels: &[u8], width: u32, height: u32) -> Result<Vec<u8>, ComputerUseError> {
    let mut buffer = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buffer, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| ComputerUseError::ObservationFailed)?;
        writer
            .write_image_data(pixels)
            .map_err(|_| ComputerUseError::ObservationFailed)?;
    }
    Ok(buffer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn target_identity_requires_the_live_pid_and_executable() {
        let target = TargetWindow {
            window_id: 7,
            pid: 42,
            bundle_id: "app.exe".into(),
        };
        assert!(target_process_matches(&target, 42, Some("app.exe")));
        assert!(!target_process_matches(&target, 43, Some("app.exe")));
        assert!(!target_process_matches(&target, 42, Some("other.exe")));
        assert!(!target_process_matches(&target, 42, None));
        assert!(!target_process_matches(&target, 0, Some("app.exe")));

        let nonpositive_pid = TargetWindow { pid: -1, ..target };
        assert!(!target_process_matches(
            &nonpositive_pid,
            u32::MAX,
            Some("app.exe")
        ));
    }

    #[test]
    fn a_stale_session_refuses_before_injection() {
        assert_eq!(ensure_permit(&|| true), Ok(()));
        assert_eq!(
            ensure_permit(&|| false),
            Err(ComputerUseError::StaleGeneration)
        );
    }

    #[test]
    fn a_press_attempts_release_after_every_action_failure() {
        for failure in [
            ComputerUseError::StaleGeneration,
            ComputerUseError::TargetNotFound,
            ComputerUseError::ObservationFailed,
        ] {
            let released = Cell::new(false);
            let result = finish_press(
                || Err::<(), _>(failure),
                || {
                    released.set(true);
                    Ok(())
                },
            );
            assert!(released.get(), "release skipped after {failure:?}");
            assert_eq!(result, Err(failure));
        }
    }

    #[test]
    fn a_successful_press_reports_a_failed_release() {
        let result = finish_press(
            || Ok::<_, ComputerUseError>(17),
            || Err(ComputerUseError::ObservationFailed),
        );
        assert_eq!(result, Err(ComputerUseError::ObservationFailed));
    }

    #[test]
    fn drag_interpolation_cannot_overflow_i32() {
        let from = (i32::MIN, i32::MAX);
        let to = (i32::MAX, i32::MIN);
        assert_eq!(drag_point(from, to, 0, 8), from);
        assert_eq!(drag_point(from, to, 4, 8), (-1, 0));
        assert_eq!(drag_point(from, to, 8, 8), to);
    }

    #[test]
    fn capture_dimensions_enforce_dimension_pixel_and_size_ceilings() {
        let small = capture_size(10, 10).unwrap();
        assert_eq!(small.width, 10);
        assert_eq!(small.height, 10);
        assert_eq!(small.byte_len, 400);

        let largest_pixel_count = capture_size(4096, 4096).unwrap();
        assert_eq!(largest_pixel_count.byte_len, 64 * 1024 * 1024);
        assert_eq!(
            capture_size(4097, 4096),
            Err(ComputerUseError::ObservationTooLarge)
        );
        assert_eq!(
            capture_size(16_385, 1),
            Err(ComputerUseError::ObservationTooLarge)
        );
        assert_eq!(
            capture_size(i32::MAX, i32::MAX),
            Err(ComputerUseError::ObservationTooLarge)
        );
        for invalid in [(0, 10), (10, 0), (-1, 10), (10, -1)] {
            assert_eq!(
                capture_size(invalid.0, invalid.1),
                Err(ComputerUseError::ObservationFailed)
            );
        }
    }

    #[test]
    fn capture_allocation_reports_capacity_errors_instead_of_aborting() {
        assert_eq!(
            capture_buffer(usize::MAX),
            Err(ComputerUseError::ObservationTooLarge)
        );
        assert_eq!(capture_buffer(4).unwrap(), vec![0, 0, 0, 0]);
    }

    #[test]
    fn capture_slot_refuses_a_second_worker_until_the_first_finishes() {
        let first = CaptureSlot::acquire().unwrap();
        assert_eq!(
            CaptureSlot::acquire().err(),
            Some(ComputerUseError::ObservationTimeout)
        );
        drop(first);
        assert!(CaptureSlot::acquire().is_ok());
    }

    #[test]
    fn capture_receive_times_out_while_the_worker_is_still_running() {
        let (sender, receiver) = mpsc::channel::<Result<Vec<u8>, ComputerUseError>>();
        assert_eq!(
            receive_capture(receiver, Duration::from_millis(5)),
            Err(ComputerUseError::ObservationTimeout)
        );
        drop(sender);
    }

    #[test]
    fn capture_receive_accepts_a_finished_worker_result() {
        let (sender, receiver) = mpsc::channel();
        sender.send(Ok(vec![1, 2, 3])).unwrap();
        assert_eq!(
            receive_capture(receiver, Duration::from_secs(1)),
            Ok(vec![1, 2, 3])
        );
    }

    #[test]
    fn capture_receive_reports_a_dropped_worker_as_failure() {
        let (sender, receiver) = mpsc::channel::<Result<Vec<u8>, ComputerUseError>>();
        drop(sender);
        assert_eq!(
            receive_capture(receiver, Duration::from_secs(1)),
            Err(ComputerUseError::ObservationFailed)
        );
    }

    #[test]
    fn chords_map_to_virtual_keys_and_refuse_nonsense() {
        let (key, modifiers) = key_binding("cmd+shift+s").unwrap();
        assert_eq!(modifiers, vec![VK_LWIN, VK_SHIFT]);
        assert_ne!(key, 0);
        let (enter, none) = key_binding("enter").unwrap();
        assert_eq!(enter, VK_RETURN);
        assert!(none.is_empty());
        assert_eq!(key_binding("f12").unwrap().0, VK_F1 + 11);
        assert!(key_binding("shift+shift+a").is_none());
        assert!(key_binding("bogus+key").is_none());
        assert!(key_binding("").is_none());
        assert!(key_binding("+").is_none());
    }

    #[test]
    fn a_window_id_round_trips_and_a_zero_handle_names_nothing() {
        let handle = 0x1_0004usize as HWND;
        assert_eq!(hwnd_for(window_id(handle)), Some(handle));
        assert_eq!(hwnd_for(0), None);
        // A capture of a handle that names nothing refuses rather than
        // synthesizing an empty image.
        assert!(
            capture_target_window(
                &TargetWindow {
                    window_id: 0,
                    pid: 42,
                    bundle_id: "app.exe".into(),
                },
                10,
                10
            )
            .is_err()
        );
    }
}
