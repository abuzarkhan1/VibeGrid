//! Linux desktop control for Computer Use, over X11.
//!
//! The same contract the macOS and Windows backends keep: a window is a
//! handle, the process that owns it, and the name of that process; every
//! action is revalidated against the live window before anything is injected;
//! and a surface the denylist protects never appears at all.
//!
//! Two honest limits shape what this can claim:
//!
//! - **There is no accessibility tree here yet.** `inspect` and `capture` both
//!   refuse, so an agent on Linux can enumerate windows and act by coordinate,
//!   but cannot see pixels or controls. Refusing is better than answering an
//!   empty tree, which would read as an empty window.
//! - **X11 only.** A Wayland session has no X input injection without the
//!   compositor's cooperation, and pretending otherwise would report
//!   dispatches that changed nothing. A session with no X display reports the
//!   platform as unsupported.
//!
//! The libraries are resolved at runtime through `dlopen` rather than linked,
//! so a machine without X (`libX11.so.6` absent, or a headless CI box) starts
//! VibeGrid normally and reports Computer Use as unsupported, instead of
//! failing to launch.

use std::collections::HashSet;
use std::ffi::{c_char, c_int, c_void, CString};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use vibegrid_app::computer_use::{
    deny_reason, ActionInput, ActionKind, ComputerUseError, ObservedWindow, ScreenBounds,
    TargetWindow, UiElement,
};

use crate::computer_use::ObservationBackend;

/// X ids are 32-bit values even where `unsigned long` is 64 bits.
type XWindow = u64;
type XAtom = u64;
type XKeySym = u64;
type XKeyCode = u8;
type XDisplay = c_void;

const SUCCESS: c_int = 0;
const XA_CARDINAL: XAtom = 6;
const REVERT_TO_PARENT: c_int = 2;
const CURRENT_TIME: u64 = 0;
/// `_NET_WM_PID` is how a window names the process that owns it.
const NET_WM_PID: &str = "_NET_WM_PID";
/// X properties are bounded even though only the small PID property remains.
const MAX_PROPERTY_BYTES: usize = 4096;
const MAX_X_WINDOWS: usize = 8192;
const MAX_X_DEPTH: usize = 128;

/// The X11 symbols this backend uses. Each is resolved once, and a missing one
/// means the session cannot be driven at all.
struct Xlib {
    handle: *mut c_void,
    xtst: *mut c_void,
    open_display: unsafe extern "C" fn(*const c_char) -> *mut XDisplay,
    close_display: unsafe extern "C" fn(*mut XDisplay) -> c_int,
    default_root_window: unsafe extern "C" fn(*mut XDisplay) -> XWindow,
    default_screen: unsafe extern "C" fn(*mut XDisplay) -> c_int,
    query_tree: unsafe extern "C" fn(
        *mut XDisplay,
        XWindow,
        *mut XWindow,
        *mut XWindow,
        *mut *mut XWindow,
        *mut u32,
    ) -> c_int,
    free: unsafe extern "C" fn(*mut c_void) -> c_int,
    intern_atom: unsafe extern "C" fn(*mut XDisplay, *const c_char, c_int) -> XAtom,
    get_window_property: unsafe extern "C" fn(
        *mut XDisplay,
        XWindow,
        XAtom,
        i64,
        i64,
        c_int,
        XAtom,
        *mut XAtom,
        *mut c_int,
        *mut u64,
        *mut u64,
        *mut *mut u8,
    ) -> c_int,
    get_geometry: unsafe extern "C" fn(
        *mut XDisplay,
        XWindow,
        *mut XWindow,
        *mut c_int,
        *mut c_int,
        *mut u32,
        *mut u32,
        *mut u32,
        *mut u32,
    ) -> c_int,
    translate_coordinates: unsafe extern "C" fn(
        *mut XDisplay,
        XWindow,
        XWindow,
        c_int,
        c_int,
        *mut c_int,
        *mut c_int,
        *mut XWindow,
    ) -> c_int,
    raise_window: unsafe extern "C" fn(*mut XDisplay, XWindow) -> c_int,
    set_input_focus: unsafe extern "C" fn(*mut XDisplay, XWindow, c_int, u64) -> c_int,
    get_input_focus: unsafe extern "C" fn(*mut XDisplay, *mut XWindow, *mut c_int) -> c_int,
    sync: unsafe extern "C" fn(*mut XDisplay, c_int) -> c_int,
    string_to_keysym: unsafe extern "C" fn(*const c_char) -> XKeySym,
    keysym_to_keycode: unsafe extern "C" fn(*mut XDisplay, XKeySym) -> XKeyCode,
    keycode_to_keysym: unsafe extern "C" fn(*mut XDisplay, XKeyCode, c_int, c_int) -> XKeySym,
    test_motion: unsafe extern "C" fn(*mut XDisplay, c_int, c_int, c_int, u64) -> c_int,
    test_button: unsafe extern "C" fn(*mut XDisplay, u32, c_int, u64) -> c_int,
    test_key: unsafe extern "C" fn(*mut XDisplay, u32, c_int, u64) -> c_int,
}

// SAFETY: the structure holds only function pointers and library handles, both
// of which are immutable for the process lifetime.
unsafe impl Send for Xlib {}
unsafe impl Sync for Xlib {}

/// One open connection to the display. Xlib is not thread-safe, so every use is
/// serialized behind the mutex in `LinuxBackend`.
struct Connection {
    display: *mut XDisplay,
    root: XWindow,
    screen: c_int,
    pid_atom: XAtom,
}

pub struct LinuxBackend {
    xlib: Xlib,
    connection: Mutex<Connection>,
}

// SAFETY: the only shared mutable state is the connection, which is reachable
// only through its mutex; the library handles are read-only.
unsafe impl Send for LinuxBackend {}
unsafe impl Sync for LinuxBackend {}

impl LinuxBackend {
    /// Connect to the display, or answer an error a caller turns into
    /// `UnsupportedBackend` so a headless session reports itself as such.
    pub fn new() -> Result<Self, String> {
        let wayland_display = std::env::var("WAYLAND_DISPLAY").ok();
        let session_type = std::env::var("XDG_SESSION_TYPE").ok();
        let x_display = std::env::var("DISPLAY").ok();
        if native_wayland_session(
            wayland_display.as_deref(),
            session_type.as_deref(),
            x_display.as_deref(),
        ) {
            return Err(
                "Native Wayland sessions are unsupported by the Linux X11 Computer Use backend."
                    .into(),
            );
        }
        let xlib = Xlib::open()?;
        let display = unsafe { (xlib.open_display)(std::ptr::null()) };
        if display.is_null() {
            return Err("No X display is available for Computer Use.".into());
        }
        let root = unsafe { (xlib.default_root_window)(display) };
        let screen = unsafe { (xlib.default_screen)(display) };
        let pid_atom = intern(&xlib, display, NET_WM_PID)?;
        Ok(Self {
            xlib,
            connection: Mutex::new(Connection {
                display,
                root,
                screen,
                pid_atom,
            }),
        })
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>, ComputerUseError> {
        self.connection
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)
    }
}

impl Drop for LinuxBackend {
    fn drop(&mut self) {
        if let Ok(connection) = self.connection.lock() {
            if !connection.display.is_null() {
                // SAFETY: the display was opened by this backend and is closed
                // exactly once, here.
                unsafe { (self.xlib.close_display)(connection.display) };
            }
        }
    }
}

impl ObservationBackend for LinuxBackend {
    fn platform(&self) -> &'static str {
        "linux"
    }

    fn supported(&self) -> bool {
        true
    }

    /// X11 lets a client inject input without a per-application grant, so the
    /// only permission that can be missing is the display itself, which is
    /// checked when this backend is built.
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
        let connection = self.connection()?;
        let own_pid = std::process::id() as i32;
        Ok(self
            .windows(&connection)?
            .into_iter()
            .filter(|window| window.target.pid != own_pid)
            .filter(|window| deny_reason(&window.target, &window.app_name).is_none())
            .collect())
    }

    fn find_target(
        &self,
        target: &TargetWindow,
    ) -> Result<Option<ObservedWindow>, ComputerUseError> {
        let connection = self.connection()?;
        let own_pid = std::process::id() as i32;
        let Some(window) = self
            .windows(&connection)?
            .into_iter()
            .find(|window| window.target == *target)
        else {
            return Ok(None);
        };
        if window.target.pid == own_pid {
            return Ok(None);
        }
        if deny_reason(target, &window.app_name).is_some() {
            return Err(ComputerUseError::ProtectedWindow);
        }
        Ok(Some(window))
    }

    /// No AT-SPI bridge yet, so this refuses rather than answering an empty
    /// tree.
    fn inspect(&self, _target: &TargetWindow) -> Result<Vec<UiElement>, ComputerUseError> {
        Err(ComputerUseError::UnsupportedAction)
    }

    /// Reading pixels would need an `XImage` layout this build does not carry,
    /// so a screenshot is unavailable on Linux instead of black.
    fn capture(&self, _target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError> {
        Err(ComputerUseError::UnsupportedAction)
    }

    fn execute_action(
        &self,
        permit: &vibegrid_app::computer_use::ActionPermit,
        action: &vibegrid_app::computer_use::ActionRequest,
        permit_current: std::sync::Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Result<(), ComputerUseError> {
        if action.kind.is_read_only() {
            return Err(ComputerUseError::UnsupportedAction);
        }
        if matches!(
            &action.input,
            ActionInput::Element { .. } | ActionInput::ElementText { .. }
        ) {
            return Err(ComputerUseError::UnsupportedAction);
        }
        ensure_permit(&*permit_current)?;
        let target = permit.target();
        // Only enumerated top-level windows are eligible. The same identity is
        // checked again after the X connection is held and before every input.
        self.find_target(target)?
            .ok_or(ComputerUseError::TargetNotFound)?;
        let connection = self.connection()?;
        let own_pid = std::process::id() as i32;
        let verify_observed = || -> Result<ObservedWindow, ComputerUseError> {
            let observed = self.describe(&connection, target.window_id as XWindow);
            validate_observed_target(target, observed, own_pid)?
                .ok_or(ComputerUseError::TargetNotFound)
        };
        let verify_input = || -> Result<ScreenBounds, ComputerUseError> {
            let observed = verify_observed()?;
            ensure_input_focus(&connection, &self.xlib, target.window_id as XWindow)?;
            observed.bounds.ok_or(ComputerUseError::TargetNotFound)
        };
        let verify_pointer = |x: i32, y: i32| -> Result<ScreenBounds, ComputerUseError> {
            let bounds = verify_input()?;
            ensure_pointer_target(
                &connection,
                &self.xlib,
                target.window_id as XWindow,
                &bounds,
                x,
                y,
            )?;
            Ok(bounds)
        };
        // Keyboard input goes to the focused window on X11, so the target is
        // raised and focused first — the same trade Windows makes. A successful
        // request is not enough: the server must actually report this focus.
        ensure_permit(&*permit_current)?;
        verify_observed()?;
        ensure_permit(&*permit_current)?;
        focus_target(
            &connection,
            &self.xlib,
            target.window_id as XWindow,
            &*permit_current,
        )?;
        ensure_permit(&*permit_current)?;
        verify_input()?;
        ensure_permit(&*permit_current)?;
        match (&action.kind, &action.input) {
            (ActionKind::FocusWindow, _) => Ok(()),
            (ActionKind::Click, ActionInput::Point { x, y }) => click(
                &connection,
                &self.xlib,
                &verify_pointer,
                (*x, *y),
                false,
                &*permit_current,
            ),
            (ActionKind::DoubleClick, ActionInput::Point { x, y }) => click(
                &connection,
                &self.xlib,
                &verify_pointer,
                (*x, *y),
                true,
                &*permit_current,
            ),
            (ActionKind::Move, ActionInput::Point { x, y }) => guarded_input(
                &*permit_current,
                || verify_pointer(*x, *y),
                |bounds| {
                    ensure_inside(&bounds, *x, *y)?;
                    motion(&connection, &self.xlib, *x, *y)
                },
            ),
            (
                ActionKind::Drag,
                ActionInput::Drag {
                    from_x,
                    from_y,
                    to_x,
                    to_y,
                },
            ) => drag(
                &connection,
                &self.xlib,
                &verify_pointer,
                (*from_x, *from_y),
                (*to_x, *to_y),
                &*permit_current,
            ),
            (ActionKind::Type, ActionInput::Text { value }) => type_text(
                &connection,
                &self.xlib,
                &verify_input,
                value,
                &*permit_current,
            ),
            (ActionKind::KeyPress, ActionInput::Key { value }) => press_key(
                &connection,
                &self.xlib,
                &verify_input,
                value,
                &*permit_current,
            ),
            (ActionKind::Scroll, ActionInput::Scroll { delta_x, delta_y }) => scroll(
                &connection,
                &self.xlib,
                &verify_input,
                &verify_pointer,
                *delta_x,
                *delta_y,
                &*permit_current,
            ),
            _ => Err(ComputerUseError::InvalidRequest),
        }
    }
}

impl Xlib {
    fn open() -> Result<Self, String> {
        let handle = unsafe { dlopen(lib_name("libX11.so.6"), RTLD_NOW) };
        if handle.is_null() {
            return Err("libX11 is not available.".into());
        }
        let xtst = unsafe { dlopen(lib_name("libXtst.so.6"), RTLD_NOW) };
        if xtst.is_null() {
            unsafe { dlclose(handle) };
            return Err("libXtst is not available, so input cannot be injected.".into());
        }
        // SAFETY: every symbol is looked up by its documented name and cast to
        // the signature Xlib declares for it. A missing symbol is an error, and
        // the libraries stay loaded for the process lifetime.
        unsafe {
            Ok(Self {
                handle,
                xtst,
                open_display: symbol(handle, "XOpenDisplay")?,
                close_display: symbol(handle, "XCloseDisplay")?,
                default_root_window: symbol(handle, "XDefaultRootWindow")?,
                default_screen: symbol(handle, "XDefaultScreen")?,
                query_tree: symbol(handle, "XQueryTree")?,
                free: symbol(handle, "XFree")?,
                intern_atom: symbol(handle, "XInternAtom")?,
                get_window_property: symbol(handle, "XGetWindowProperty")?,
                get_geometry: symbol(handle, "XGetGeometry")?,
                translate_coordinates: symbol(handle, "XTranslateCoordinates")?,
                raise_window: symbol(handle, "XRaiseWindow")?,
                set_input_focus: symbol(handle, "XSetInputFocus")?,
                get_input_focus: symbol(handle, "XGetInputFocus")?,
                sync: symbol(handle, "XSync")?,
                string_to_keysym: symbol(handle, "XStringToKeysym")?,
                keysym_to_keycode: symbol(handle, "XKeysymToKeycode")?,
                keycode_to_keysym: symbol(handle, "XkbKeycodeToKeysym")?,
                test_motion: symbol(xtst, "XTestFakeMotionEvent")?,
                test_button: symbol(xtst, "XTestFakeButtonEvent")?,
                test_key: symbol(xtst, "XTestFakeKeyEvent")?,
            })
        }
    }
}

impl Drop for Xlib {
    fn drop(&mut self) {
        // SAFETY: both handles were opened here and are closed exactly once.
        unsafe {
            if !self.xtst.is_null() {
                dlclose(self.xtst);
            }
            if !self.handle.is_null() {
                dlclose(self.handle);
            }
        }
    }
}

impl LinuxBackend {
    /// Every window that names an owning process we can identify, including
    /// clients a window manager has reparented inside a frame.
    fn windows(&self, connection: &Connection) -> Result<Vec<ObservedWindow>, ComputerUseError> {
        let ids = discover_x_windows(connection.root, |id| {
            query_tree(connection, &self.xlib, id).map(|(_, _, children)| children)
        })?;
        Ok(ids
            .into_iter()
            .filter_map(|id| self.describe(connection, id))
            .collect())
    }

    fn describe(&self, connection: &Connection, id: XWindow) -> Option<ObservedWindow> {
        let pid = self.property_u32(connection, id, connection.pid_atom)?;
        if pid == 0 {
            return None;
        }
        let process = process_name(pid)?;
        let bounds = self.bounds(connection, id);
        Some(ObservedWindow {
            target: TargetWindow {
                window_id: id as u32,
                pid: pid as i32,
                bundle_id: process.clone(),
            },
            // Titles are untrusted labels and can launder a denylisted
            // process, so observations expose the owning process identity.
            app_name: process,
            bounds,
            frontmost: false,
        })
    }

    /// A window's position on the root, and its size.
    fn bounds(&self, connection: &Connection, id: XWindow) -> Option<ScreenBounds> {
        let mut root_return = 0;
        let mut x = 0;
        let mut y = 0;
        let mut width = 0u32;
        let mut height = 0u32;
        let mut border = 0u32;
        let mut depth = 0u32;
        // SAFETY: every out parameter is a live local.
        let ok = unsafe {
            (self.xlib.get_geometry)(
                connection.display,
                id,
                &mut root_return,
                &mut x,
                &mut y,
                &mut width,
                &mut height,
                &mut border,
                &mut depth,
            )
        };
        if ok == 0 || width == 0 || height == 0 {
            return None;
        }
        let mut absolute_x = 0;
        let mut absolute_y = 0;
        let mut child = 0;
        // SAFETY: the out parameters are live locals; the call only reads.
        let translated = unsafe {
            (self.xlib.translate_coordinates)(
                connection.display,
                id,
                connection.root,
                0,
                0,
                &mut absolute_x,
                &mut absolute_y,
                &mut child,
            )
        };
        let root_position = (translated != 0).then_some((absolute_x, absolute_y));
        screen_bounds_from_geometry(x, y, width, height, root_position)
    }

    fn property_u32(&self, connection: &Connection, id: XWindow, atom: XAtom) -> Option<u32> {
        let bytes = self.property_bytes(connection, id, atom, XA_CARDINAL)?;
        // `_NET_WM_PID` is a single 32-bit cardinal in the host's byte order.
        bytes
            .get(..4)
            .map(|slice| u32::from_ne_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn property_bytes(
        &self,
        connection: &Connection,
        id: XWindow,
        atom: XAtom,
        requested_type: XAtom,
    ) -> Option<Vec<u8>> {
        let mut actual_type = 0;
        let mut actual_format = 0;
        let mut count = 0u64;
        let mut remaining = 0u64;
        let mut data: *mut u8 = std::ptr::null_mut();
        // SAFETY: the out parameters are live locals, and `data` is released
        // with `XFree` below when Xlib hands back a buffer.
        let status = unsafe {
            (self.xlib.get_window_property)(
                connection.display,
                id,
                atom,
                0,
                (MAX_PROPERTY_BYTES / 4) as i64,
                0,
                requested_type,
                &mut actual_type,
                &mut actual_format,
                &mut count,
                &mut remaining,
                &mut data,
            )
        };
        if status != SUCCESS || data.is_null() {
            return None;
        }
        let width = match actual_format {
            8 => 1,
            16 => 2,
            32 => 4,
            _ => {
                // SAFETY: the buffer came from Xlib and is freed once.
                unsafe { (self.xlib.free)(data.cast()) };
                return None;
            }
        };
        let length = (count as usize)
            .saturating_mul(width)
            .min(MAX_PROPERTY_BYTES);
        // SAFETY: `length` is within the allocation Xlib reported.
        let bytes = unsafe { std::slice::from_raw_parts(data, length).to_vec() };
        // SAFETY: the buffer came from Xlib and is freed once.
        unsafe { (self.xlib.free)(data.cast()) };
        Some(bytes)
    }
}

fn ensure_permit(permit_current: &dyn Fn() -> bool) -> Result<(), ComputerUseError> {
    if permit_current() {
        Ok(())
    } else {
        Err(ComputerUseError::StaleGeneration)
    }
}

fn discover_x_windows(
    root: XWindow,
    mut children: impl FnMut(XWindow) -> Result<Vec<XWindow>, ComputerUseError>,
) -> Result<Vec<XWindow>, ComputerUseError> {
    let mut pending = vec![(root, 0usize)];
    let mut seen = HashSet::new();
    let mut discovered = Vec::new();
    while let Some((window, depth)) = pending.pop() {
        if !seen.insert(window) {
            continue;
        }
        if depth > MAX_X_DEPTH || discovered.len() >= MAX_X_WINDOWS {
            return Err(ComputerUseError::ObservationFailed);
        }
        discovered.push(window);
        for child in children(window)? {
            if child != 0 {
                pending.push((child, depth + 1));
            }
        }
    }
    Ok(discovered)
}

fn xquery_tree_succeeded(status: c_int) -> bool {
    status != 0
}

fn query_tree(
    connection: &Connection,
    xlib: &Xlib,
    window: XWindow,
) -> Result<(XWindow, XWindow, Vec<XWindow>), ComputerUseError> {
    let mut root = 0;
    let mut parent = 0;
    let mut children: *mut XWindow = std::ptr::null_mut();
    let mut count = 0u32;
    // SAFETY: the out parameters are live locals, and any returned array is
    // released with XFree below.
    let status = unsafe {
        (xlib.query_tree)(
            connection.display,
            window,
            &mut root,
            &mut parent,
            &mut children,
            &mut count,
        )
    };
    // XQueryTree follows the Xlib convention for this function: nonzero is
    // success. XGetWindowProperty and several other Xlib calls instead use
    // the `Success == 0` status code, so do not reuse that constant here.
    let count = usize::try_from(count).map_err(|_| ComputerUseError::ObservationFailed)?;
    let ids = if xquery_tree_succeeded(status) && count <= MAX_X_WINDOWS {
        if count == 0 {
            Vec::new()
        } else if !children.is_null() {
            // SAFETY: Xlib reported an allocation of exactly `count` window ids.
            unsafe { std::slice::from_raw_parts(children, count).to_vec() }
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };
    if !children.is_null() {
        // SAFETY: the array came from Xlib and is freed exactly once.
        unsafe { (xlib.free)(children.cast()) };
    }
    if !xquery_tree_succeeded(status) || count > MAX_X_WINDOWS || (count != 0 && children.is_null())
    {
        return Err(ComputerUseError::ObservationFailed);
    }
    Ok((root, parent, ids))
}

fn screen_bounds_from_geometry(
    _parent_x: i32,
    _parent_y: i32,
    width: u32,
    height: u32,
    root_position: Option<(i32, i32)>,
) -> Option<ScreenBounds> {
    let (x, y) = root_position?;
    (width != 0 && height != 0).then(|| ScreenBounds {
        x: f64::from(x),
        y: f64::from(y),
        width: f64::from(width),
        height: f64::from(height),
    })
}

fn validate_observed_target(
    expected: &TargetWindow,
    observed: Option<ObservedWindow>,
    own_pid: i32,
) -> Result<Option<ObservedWindow>, ComputerUseError> {
    let Some(observed) = observed else {
        return Ok(None);
    };
    if observed.target != *expected || observed.target.pid <= 0 || observed.target.pid == own_pid {
        return Ok(None);
    }
    if deny_reason(&observed.target, &observed.app_name).is_some() {
        return Err(ComputerUseError::ProtectedWindow);
    }
    Ok(Some(observed))
}

fn guarded_input<T, V>(
    permit_current: &dyn Fn() -> bool,
    verify_input: impl FnOnce() -> Result<V, ComputerUseError>,
    inject: impl FnOnce(V) -> Result<T, ComputerUseError>,
) -> Result<T, ComputerUseError> {
    ensure_permit(permit_current)?;
    let verified = verify_input()?;
    ensure_permit(permit_current)?;
    inject(verified)
}

fn root_child_for_target(
    root: XWindow,
    target: XWindow,
    mut parent: impl FnMut(XWindow) -> Option<XWindow>,
) -> Result<XWindow, ComputerUseError> {
    if root == 0 || target == 0 || target == root {
        return Err(ComputerUseError::TargetNotFound);
    }
    let mut current = target;
    for _ in 0..MAX_X_DEPTH {
        let Some(next) = parent(current) else {
            return Err(ComputerUseError::TargetNotFound);
        };
        if next == root {
            return Ok(current);
        }
        if next == 0 || next == current {
            return Err(ComputerUseError::TargetNotFound);
        }
        current = next;
    }
    Err(ComputerUseError::ObservationFailed)
}

fn x11_hit_belongs_to_target(
    root: XWindow,
    hit: XWindow,
    target: XWindow,
    mut parent: impl FnMut(XWindow) -> Option<XWindow>,
) -> bool {
    if hit == root || target == root {
        return false;
    }
    crate::computer_use::window_belongs_to_target(hit, target, &mut parent)
        || crate::computer_use::window_belongs_to_target(target, hit, &mut parent)
}

fn focus_target(
    connection: &Connection,
    xlib: &Xlib,
    target: XWindow,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    let root_child = root_child_for_target(connection.root, target, |candidate| {
        parent_window(connection, xlib, candidate).ok().flatten()
    })?;
    ensure_permit(permit_current)?;
    // SAFETY: the display and resolved root child belong to the live connection.
    let raised = unsafe { (xlib.raise_window)(connection.display, root_child) };
    ensure_permit(permit_current)?;
    // SAFETY: the display is live and the focus/revert arguments are values.
    let focused = unsafe {
        (xlib.set_input_focus)(connection.display, target, REVERT_TO_PARENT, CURRENT_TIME)
    };
    // SAFETY: the display belongs to the caller's live connection.
    let synced = unsafe { (xlib.sync)(connection.display, 0) };
    validate_focus_requests(raised, focused, synced)?;
    ensure_input_focus(connection, xlib, target)
}

fn ensure_input_focus(
    connection: &Connection,
    xlib: &Xlib,
    target: XWindow,
) -> Result<(), ComputerUseError> {
    let mut actual = 0;
    let mut revert_to = 0;
    // SAFETY: both out parameters are live locals and the display is live.
    let status = unsafe { (xlib.get_input_focus)(connection.display, &mut actual, &mut revert_to) };
    validate_input_focus(target, status, actual)
}

fn validate_focus_requests(
    raised: c_int,
    focused: c_int,
    synced: c_int,
) -> Result<(), ComputerUseError> {
    // XRaiseWindow, XSetInputFocus, and XSync return nonzero on success.
    if raised != 0 && focused != 0 && synced != 0 {
        Ok(())
    } else {
        Err(ComputerUseError::ObservationFailed)
    }
}

fn validate_input_focus(
    target: XWindow,
    status: c_int,
    actual: XWindow,
) -> Result<(), ComputerUseError> {
    if status == SUCCESS && actual == target {
        Ok(())
    } else {
        Err(ComputerUseError::ObservationFailed)
    }
}

fn press_tracked_key<F>(
    pressed: &mut Vec<XKeyCode>,
    keycode: XKeyCode,
    press: F,
) -> Result<(), ComputerUseError>
where
    F: FnOnce() -> Result<(), ComputerUseError>,
{
    press()?;
    pressed.push(keycode);
    Ok(())
}

fn release_tracked_keys<F>(
    pressed: &mut Vec<XKeyCode>,
    mut release: F,
) -> Result<(), ComputerUseError>
where
    F: FnMut(XKeyCode) -> Result<(), ComputerUseError>,
{
    let mut result = Ok(());
    while let Some(keycode) = pressed.pop() {
        let released = release(keycode);
        if result.is_ok() {
            result = released;
        }
    }
    result
}

fn ensure_inside(bounds: &ScreenBounds, x: i32, y: i32) -> Result<(), ComputerUseError> {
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

fn parent_window(
    connection: &Connection,
    xlib: &Xlib,
    window: XWindow,
) -> Result<Option<XWindow>, ComputerUseError> {
    let (_, parent, _) = query_tree(connection, xlib, window)?;
    Ok((parent != 0).then_some(parent))
}

fn window_at_point(
    connection: &Connection,
    xlib: &Xlib,
    x: i32,
    y: i32,
) -> Result<XWindow, ComputerUseError> {
    let mut dest_x = 0;
    let mut dest_y = 0;
    let mut child = 0;
    // SAFETY: the display is live and every out parameter is a live local.
    let status = unsafe {
        (xlib.translate_coordinates)(
            connection.display,
            connection.root,
            connection.root,
            x,
            y,
            &mut dest_x,
            &mut dest_y,
            &mut child,
        )
    };
    if status != 0 && child != 0 {
        Ok(child)
    } else {
        Err(ComputerUseError::TargetNotFound)
    }
}

fn ensure_pointer_target(
    connection: &Connection,
    xlib: &Xlib,
    target: XWindow,
    bounds: &ScreenBounds,
    x: i32,
    y: i32,
) -> Result<(), ComputerUseError> {
    ensure_inside(bounds, x, y)?;
    let hit = window_at_point(connection, xlib, x, y)?;
    let belongs = x11_hit_belongs_to_target(connection.root, hit, target, |candidate| {
        parent_window(connection, xlib, candidate).ok().flatten()
    });
    if belongs {
        Ok(())
    } else {
        Err(ComputerUseError::TargetNotFound)
    }
}

fn motion(connection: &Connection, xlib: &Xlib, x: i32, y: i32) -> Result<(), ComputerUseError> {
    // The screen number matters on a multi-head session: `-1` means "the
    // default one", which is the wrong head as soon as there are two.
    // SAFETY: the display belongs to the caller's live connection.
    let ok = unsafe { (xlib.test_motion)(connection.display, connection.screen, x, y, 0) };
    if ok != 0 {
        Ok(())
    } else {
        Err(ComputerUseError::ObservationFailed)
    }
}

fn button(
    connection: &Connection,
    xlib: &Xlib,
    number: u32,
    press: bool,
) -> Result<(), ComputerUseError> {
    // SAFETY: the display belongs to the caller's live connection.
    let ok = unsafe { (xlib.test_button)(connection.display, number, i32::from(press), 0) };
    if ok != 0 {
        Ok(())
    } else {
        Err(ComputerUseError::ObservationFailed)
    }
}

/// Releases a successfully pressed button on every exit path, without consulting
/// focus or the permit again. Those checks may be exactly what failed.
struct ButtonHold<'a> {
    connection: &'a Connection,
    xlib: &'a Xlib,
    number: u32,
    active: bool,
}

impl<'a> ButtonHold<'a> {
    fn new(connection: &'a Connection, xlib: &'a Xlib, number: u32) -> Self {
        Self {
            connection,
            xlib,
            number,
            active: true,
        }
    }

    fn release(mut self) -> Result<(), ComputerUseError> {
        self.active = false;
        button(self.connection, self.xlib, self.number, false)
    }
}

impl Drop for ButtonHold<'_> {
    fn drop(&mut self) {
        if self.active {
            let _ = button(self.connection, self.xlib, self.number, false);
        }
    }
}

fn click(
    connection: &Connection,
    xlib: &Xlib,
    verify_pointer: &dyn Fn(i32, i32) -> Result<ScreenBounds, ComputerUseError>,
    point: (i32, i32),
    double: bool,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    guarded_input(
        permit_current,
        || verify_pointer(point.0, point.1),
        |bounds| {
            ensure_inside(&bounds, point.0, point.1)?;
            motion(connection, xlib, point.0, point.1)
        },
    )?;
    let presses = if double { 2 } else { 1 };
    for _ in 0..presses {
        guarded_input(
            permit_current,
            || verify_pointer(point.0, point.1),
            |bounds| {
                ensure_inside(&bounds, point.0, point.1)?;
                button(connection, xlib, 1, true)
            },
        )?;
        let held = ButtonHold::new(connection, xlib, 1);
        // A press that cannot be released leaves the button held, so the
        // release is attempted even for a permit that already went stale.
        let stale = !permit_current();
        let release = held.release();
        if stale {
            return Err(ComputerUseError::StaleGeneration);
        }
        release?;
    }
    Ok(())
}

fn drag_point(from: (i32, i32), to: (i32, i32), step: i32, steps: i32) -> (i32, i32) {
    let x = i64::from(from.0)
        + (i64::from(to.0) - i64::from(from.0)) * i64::from(step) / i64::from(steps);
    let y = i64::from(from.1)
        + (i64::from(to.1) - i64::from(from.1)) * i64::from(step) / i64::from(steps);
    (x as i32, y as i32)
}

fn drag(
    connection: &Connection,
    xlib: &Xlib,
    verify_pointer: &dyn Fn(i32, i32) -> Result<ScreenBounds, ComputerUseError>,
    from: (i32, i32),
    to: (i32, i32),
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    guarded_input(
        permit_current,
        || verify_pointer(from.0, from.1),
        |bounds| {
            ensure_inside(&bounds, from.0, from.1)?;
            ensure_inside(&bounds, to.0, to.1)?;
            motion(connection, xlib, from.0, from.1)
        },
    )?;
    guarded_input(
        permit_current,
        || verify_pointer(from.0, from.1),
        |bounds| {
            ensure_inside(&bounds, from.0, from.1)?;
            button(connection, xlib, 1, true)
        },
    )?;
    let held = ButtonHold::new(connection, xlib, 1);
    let result: Result<(), ComputerUseError> = (|| {
        let steps = 8;
        for step in 1..=steps {
            let (x, y) = drag_point(from, to, step, steps);
            guarded_input(
                permit_current,
                || verify_pointer(x, y),
                |bounds| {
                    ensure_inside(&bounds, x, y)?;
                    motion(connection, xlib, x, y)
                },
            )?;
        }
        Ok(())
    })();
    // Motion and permit failures both leave through this unconditional release.
    let released = held.release();
    result.and(released)
}

fn scroll(
    connection: &Connection,
    xlib: &Xlib,
    verify_input: &dyn Fn() -> Result<ScreenBounds, ComputerUseError>,
    verify_pointer: &dyn Fn(i32, i32) -> Result<ScreenBounds, ComputerUseError>,
    delta_x: i32,
    delta_y: i32,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    if delta_x == 0 && delta_y == 0 {
        return Err(ComputerUseError::InvalidRequest);
    }
    // Buttons 4 and 5 are vertical up and down, 6 and 7 horizontal. The
    // contract uses a positive delta for down and for right.
    let vertical = if delta_y > 0 { 5 } else { 4 };
    let horizontal = if delta_x > 0 { 7 } else { 6 };
    let notches = |value: i32| (value.unsigned_abs() as usize / 100).clamp(1, 10);
    let notch = |number| {
        let point = guarded_input(permit_current, verify_input, |bounds| {
            let x = (bounds.x + bounds.width / 2.0).round() as i32;
            let y = (bounds.y + bounds.height / 2.0).round() as i32;
            ensure_inside(&bounds, x, y)?;
            Ok((x, y))
        })?;
        guarded_input(
            permit_current,
            || verify_pointer(point.0, point.1),
            |bounds| {
                ensure_inside(&bounds, point.0, point.1)?;
                motion(connection, xlib, point.0, point.1)
            },
        )?;
        guarded_input(
            permit_current,
            || verify_pointer(point.0, point.1),
            |bounds| {
                ensure_inside(&bounds, point.0, point.1)?;
                button(connection, xlib, number, true)
            },
        )?;
        let held = ButtonHold::new(connection, xlib, number);
        let stale = !permit_current();
        let released = held.release();
        if stale {
            Err(ComputerUseError::StaleGeneration)
        } else {
            released
        }
    };
    for _ in 0..notches(delta_y) {
        if delta_y != 0 {
            notch(vertical)?;
        }
    }
    for _ in 0..notches(delta_x) {
        if delta_x != 0 {
            notch(horizontal)?;
        }
    }
    Ok(())
}

fn type_text(
    connection: &Connection,
    xlib: &Xlib,
    verify_input: &dyn Fn() -> Result<ScreenBounds, ComputerUseError>,
    value: &str,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    for character in value.chars() {
        ensure_permit(permit_current)?;
        let (keycode, shift) = match character_key(connection, xlib, character) {
            Some(found) => found,
            // A character the layout cannot produce is refused rather than
            // typed as something else.
            None => return Err(ComputerUseError::UnsupportedAction),
        };
        press(
            connection,
            xlib,
            verify_input,
            keycode,
            shift,
            permit_current,
        )?;
    }
    Ok(())
}

fn press_key(
    connection: &Connection,
    xlib: &Xlib,
    verify_input: &dyn Fn() -> Result<ScreenBounds, ComputerUseError>,
    value: &str,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    let parts: Vec<&str> = value.split('+').collect();
    if parts.is_empty() || parts.len() > 5 {
        return Err(ComputerUseError::InvalidRequest);
    }
    let (named, modifiers) = parts.split_last().ok_or(ComputerUseError::InvalidRequest)?;
    let keycode = keysym_keycode(connection, xlib, &key_name(named))
        .ok_or(ComputerUseError::InvalidRequest)?;
    let mut modifier_codes: Vec<XKeyCode> = Vec::new();
    for modifier in modifiers {
        let sym = match modifier.to_ascii_lowercase().as_str() {
            "cmd" | "command" | "super" | "win" => "Super_L",
            "ctrl" | "control" => "Control_L",
            "alt" | "option" => "Alt_L",
            "shift" => "Shift_L",
            _ => return Err(ComputerUseError::InvalidRequest),
        };
        let code = keysym_keycode(connection, xlib, sym).ok_or(ComputerUseError::InvalidRequest)?;
        if modifier_codes.contains(&code) {
            return Err(ComputerUseError::InvalidRequest);
        }
        modifier_codes.push(code);
    }
    let mut held = HeldKeys::new(connection, xlib);
    for code in &modifier_codes {
        guarded_input(permit_current, verify_input, |_| held.press(*code))?;
    }
    let pressed = guarded_input(permit_current, verify_input, |_| held.press(keycode));
    // Release the key and every modifier even when a down request failed or
    // focus/permit changed while the chord was being assembled.
    let released = held.release();
    if !permit_current() {
        return Err(ComputerUseError::StaleGeneration);
    }
    pressed.and(released)
}

fn send_key(
    connection: &Connection,
    xlib: &Xlib,
    keycode: XKeyCode,
    down: bool,
) -> Result<(), ComputerUseError> {
    // SAFETY: the display belongs to the caller's live connection.
    let ok = unsafe { (xlib.test_key)(connection.display, keycode as u32, i32::from(down), 0) };
    if ok != 0 {
        Ok(())
    } else {
        Err(ComputerUseError::ObservationFailed)
    }
}

/// Tracks only successful down events and releases all of them in reverse order.
/// Dropping this guard is the final safety net for early returns and panics.
struct HeldKeys<'a> {
    connection: &'a Connection,
    xlib: &'a Xlib,
    pressed: Vec<XKeyCode>,
}

impl<'a> HeldKeys<'a> {
    fn new(connection: &'a Connection, xlib: &'a Xlib) -> Self {
        Self {
            connection,
            xlib,
            pressed: Vec::new(),
        }
    }

    fn press(&mut self, keycode: XKeyCode) -> Result<(), ComputerUseError> {
        press_tracked_key(&mut self.pressed, keycode, || {
            send_key(self.connection, self.xlib, keycode, true)
        })
    }

    fn release(&mut self) -> Result<(), ComputerUseError> {
        release_tracked_keys(&mut self.pressed, |keycode| {
            send_key(self.connection, self.xlib, keycode, false)
        })
    }
}

impl Drop for HeldKeys<'_> {
    fn drop(&mut self) {
        let _ = self.release();
    }
}

/// Type one keycode, holding Shift when the character lives on the shifted
/// level of that key.
fn press(
    connection: &Connection,
    xlib: &Xlib,
    verify_input: &dyn Fn() -> Result<ScreenBounds, ComputerUseError>,
    keycode: XKeyCode,
    shift: bool,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), ComputerUseError> {
    let shift_code = if shift {
        keysym_keycode(connection, xlib, "Shift_L")
    } else {
        None
    };
    let mut held = HeldKeys::new(connection, xlib);
    if let Some(code) = shift_code {
        guarded_input(permit_current, verify_input, |_| held.press(code))?;
    }
    let pressed = guarded_input(permit_current, verify_input, |_| held.press(keycode));
    // A stale permit or changed focus must never strand Shift or the key.
    let released = held.release();
    if !permit_current() {
        return Err(ComputerUseError::StaleGeneration);
    }
    pressed.and(released)
}

fn keysym_keycode(connection: &Connection, xlib: &Xlib, name: &str) -> Option<XKeyCode> {
    let name = CString::new(name).ok()?;
    // SAFETY: the name is a NUL-terminated string, and the display is live.
    let sym = unsafe { (xlib.string_to_keysym)(name.as_ptr()) };
    if sym == 0 {
        return None;
    }
    // SAFETY: the display is live.
    let code = unsafe { (xlib.keysym_to_keycode)(connection.display, sym) };
    (code != 0).then_some(code)
}

/// The keycode that produces a character, and whether Shift is needed for it.
fn character_key(
    connection: &Connection,
    xlib: &Xlib,
    character: char,
) -> Option<(XKeyCode, bool)> {
    let name = match character {
        ' ' => "space".to_string(),
        other => other.to_string(),
    };
    let keycode = keysym_keycode(connection, xlib, &name)?;
    // SAFETY: the display is live, and level 0/1 are the unshifted/shifted
    // positions of that keycode in the current group.
    let unshifted = unsafe { (xlib.keycode_to_keysym)(connection.display, keycode, 0, 0) };
    let shifted = unsafe { (xlib.keycode_to_keysym)(connection.display, keycode, 0, 1) };
    let wanted = {
        let name = CString::new(name).ok()?;
        // SAFETY: the name is NUL-terminated.
        unsafe { (xlib.string_to_keysym)(name.as_ptr()) }
    };
    if unshifted == wanted {
        Some((keycode, false))
    } else if shifted == wanted {
        Some((keycode, true))
    } else {
        None
    }
}

/// The X keysym name for a key from the contract's spelling.
fn key_name(key: &str) -> String {
    match key.to_ascii_lowercase().as_str() {
        "enter" | "return" => "Return".into(),
        "tab" => "Tab".into(),
        "space" => "space".into(),
        "escape" | "esc" => "Escape".into(),
        "backspace" => "BackSpace".into(),
        "delete" => "Delete".into(),
        "up" => "Up".into(),
        "down" => "Down".into(),
        "left" => "Left".into(),
        "right" => "Right".into(),
        "home" => "Home".into(),
        "end" => "End".into(),
        "pageup" => "Prior".into(),
        "pagedown" => "Next".into(),
        _ => key.to_string(),
    }
}

/// The name of the process that owns a window, which is the identity the
/// denylist and the grant bind to.
fn process_name(pid: u32) -> Option<String> {
    process_name_from_proc(Path::new("/proc"), pid)
}

fn process_name_from_proc(proc_root: &Path, pid: u32) -> Option<String> {
    let path = std::fs::read_link(proc_root.join(pid.to_string()).join("exe")).ok()?;
    let name = path_basename(&path)?;
    let name = name.strip_suffix(" (deleted)").unwrap_or(&name);
    (!name.is_empty()).then(|| name.to_string())
}

fn path_basename(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_string_lossy();
    (!name.is_empty()).then(|| name.to_string())
}

fn native_wayland_session(
    wayland_display: Option<&str>,
    xdg_session_type: Option<&str>,
    x_display: Option<&str>,
) -> bool {
    let has_x_display = x_display.is_some_and(|display| !display.is_empty());
    !has_x_display
        && (wayland_display.is_some_and(|display| !display.is_empty())
            || xdg_session_type.is_some_and(|session| session.eq_ignore_ascii_case("wayland")))
}

fn intern(xlib: &Xlib, display: *mut XDisplay, name: &str) -> Result<XAtom, String> {
    let name = CString::new(name).map_err(|_| "An atom name was not a C string.".to_string())?;
    // SAFETY: the name is NUL-terminated and the display is live.
    let atom = unsafe { (xlib.intern_atom)(display, name.as_ptr(), 0) };
    if atom == 0 {
        return Err(format!(
            "The X server has no {} atom.",
            name.to_string_lossy()
        ));
    }
    Ok(atom)
}

fn lib_name(name: &str) -> *const c_char {
    // Every name above is a static ASCII string with a NUL terminator.
    static_cache(name)
}

/// A `*const c_char` for one of the fixed library names, built once.
fn static_cache(name: &str) -> *const c_char {
    use std::sync::OnceLock;
    // The set of names is tiny and fixed, so a small map of owned C strings is
    // enough and keeps the pointers alive for the process.
    static CACHE: OnceLock<Mutex<Vec<(String, CString)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(Vec::new()));
    let mut cache = cache.lock().expect("the library name cache");
    if let Some((_, value)) = cache.iter().find(|(key, _)| key == name) {
        return value.as_ptr();
    }
    let value = CString::new(name).expect("a library name is a C string");
    let pointer = value.as_ptr();
    cache.push((name.to_string(), value));
    pointer
}

unsafe fn symbol<T: Copy>(handle: *mut c_void, name: &str) -> Result<T, String> {
    let pointer = {
        let name = CString::new(name).map_err(|_| format!("{name} is not a symbol name"))?;
        // SAFETY: the handle is live and the name is NUL-terminated.
        unsafe { dlsym(handle, name.as_ptr()) }
    };
    if pointer.is_null() {
        return Err(format!("The X libraries have no {name}."));
    }
    // SAFETY: every caller asks for the function signature Xlib documents for
    // that name.
    Ok(unsafe { std::mem::transmute_copy::<*mut c_void, T>(&pointer) })
}

#[link(name = "dl")]
extern "C" {
    fn dlopen(filename: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    fn dlclose(handle: *mut c_void) -> c_int;
}

const RTLD_NOW: c_int = 2;

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempProcRoot(PathBuf);

    impl TempProcRoot {
        fn new(label: &str) -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "vibegrid-linux-proc-{label}-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn process_dir(&self, pid: u32) -> PathBuf {
            let path = self.0.join(pid.to_string());
            std::fs::create_dir_all(&path).unwrap();
            path
        }
    }

    impl Drop for TempProcRoot {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn key_names_map_to_the_keysyms_x_documents() {
        assert_eq!(key_name("Enter"), "Return");
        assert_eq!(key_name("pageup"), "Prior");
        assert_eq!(key_name("a"), "a");
        // A name outside the table is passed through with its case intact.
        assert_eq!(key_name("XF86AudioMute"), "XF86AudioMute");
    }

    #[test]
    fn a_point_outside_the_window_is_refused() {
        let bounds = ScreenBounds {
            x: 100.0,
            y: 100.0,
            width: 200.0,
            height: 100.0,
        };
        assert!(ensure_inside(&bounds, 150, 150).is_ok());
        assert!(ensure_inside(&bounds, 99, 150).is_err());
        assert!(ensure_inside(&bounds, 300, 150).is_err());
        assert!(ensure_inside(&bounds, 150, 200).is_err());
    }

    #[test]
    fn a_stale_permit_is_refused_before_anything_is_injected() {
        assert_eq!(
            ensure_permit(&|| false),
            Err(ComputerUseError::StaleGeneration)
        );
        assert_eq!(ensure_permit(&|| true), Ok(()));
    }

    #[test]
    fn a_long_denylisted_process_name_comes_from_the_exe_symlink() {
        let proc_root = TempProcRoot::new("long-exe");
        let process = proc_root.process_dir(42);
        std::fs::write(process.join("comm"), "polkit-gnome-au\n").unwrap();
        std::fs::write(process.join("cmdline"), b"/usr/bin/other-name\0--flag\0").unwrap();
        std::os::unix::fs::symlink(
            "/usr/bin/polkit-gnome-authentication-agent-1",
            process.join("exe"),
        )
        .unwrap();

        assert_eq!(
            process_name_from_proc(&proc_root.0, 42).as_deref(),
            Some("polkit-gnome-authentication-agent-1")
        );
    }

    #[test]
    fn process_identity_fails_closed_without_an_executable_symlink() {
        let proc_root = TempProcRoot::new("untrusted-fallbacks");
        let process = proc_root.process_dir(43);
        std::fs::write(process.join("comm"), "notes\n").unwrap();
        std::fs::write(
            process.join("cmdline"),
            b"/opt/polkit-gnome-authentication-agent-1\0--window\0",
        )
        .unwrap();

        assert_eq!(process_name_from_proc(&proc_root.0, 43), None);
    }

    #[test]
    fn a_kernel_truncated_comm_cannot_stand_in_for_process_identity() {
        let proc_root = TempProcRoot::new("truncated-comm");
        let process = proc_root.process_dir(46);
        std::fs::write(process.join("comm"), "polkit-gnome-au\n").unwrap();

        assert_eq!(process_name_from_proc(&proc_root.0, 46), None);
    }

    #[test]
    fn live_target_validation_rejects_recycled_or_changed_identity() {
        let expected = TargetWindow {
            window_id: 91,
            pid: 100,
            bundle_id: "notes".into(),
        };
        let observed = ObservedWindow {
            target: expected.clone(),
            app_name: "notes".into(),
            bounds: None,
            frontmost: true,
        };
        assert_eq!(
            validate_observed_target(&expected, Some(observed.clone()), 999),
            Ok(Some(observed.clone()))
        );

        let changed_pid = ObservedWindow {
            target: TargetWindow {
                pid: 101,
                ..expected.clone()
            },
            ..observed.clone()
        };
        assert_eq!(
            validate_observed_target(&expected, Some(changed_pid), 100),
            Ok(None)
        );

        let changed_executable = ObservedWindow {
            target: TargetWindow {
                bundle_id: "other".into(),
                ..expected.clone()
            },
            app_name: "other".into(),
            ..observed.clone()
        };
        assert_eq!(
            validate_observed_target(&expected, Some(changed_executable), 100),
            Ok(None)
        );
        assert_eq!(validate_observed_target(&expected, None, 100), Ok(None));
        assert_eq!(
            validate_observed_target(&expected, Some(observed), 100),
            Ok(None)
        );

        let nonpositive = TargetWindow {
            pid: -1,
            ..expected
        };
        let invalid = ObservedWindow {
            target: nonpositive.clone(),
            app_name: "notes".into(),
            bounds: None,
            frontmost: false,
        };
        assert_eq!(
            validate_observed_target(&nonpositive, Some(invalid), 100),
            Ok(None)
        );
    }

    #[test]
    fn live_target_validation_refuses_the_host_and_denylisted_processes() {
        let protected = TargetWindow {
            window_id: 92,
            pid: 102,
            bundle_id: "1Password".into(),
        };
        let observed = ObservedWindow {
            target: protected.clone(),
            app_name: "1Password".into(),
            bounds: None,
            frontmost: false,
        };
        assert_eq!(
            validate_observed_target(&protected, Some(observed.clone()), 102),
            Ok(None)
        );
        assert_eq!(
            validate_observed_target(&protected, Some(observed), 999),
            Err(ComputerUseError::ProtectedWindow)
        );
    }

    #[test]
    fn an_x11_or_xwayland_session_with_a_display_still_uses_x11() {
        assert!(!native_wayland_session(
            Some("wayland-0"),
            Some("x11"),
            Some(":0")
        ));
        assert!(!native_wayland_session(
            Some("wayland-0"),
            Some("wayland"),
            Some(":0")
        ));
        assert!(!native_wayland_session(Some("wayland-0"), None, Some(":0")));
        assert!(!native_wayland_session(None, None, Some(":0")));
    }

    #[test]
    fn native_wayland_indicators_without_an_x_display_are_unsupported() {
        assert!(native_wayland_session(None, Some("wayland"), None));
        assert!(native_wayland_session(Some("wayland-0"), None, None));
        assert!(native_wayland_session(Some(""), Some("wayland"), Some("")));
        assert!(!native_wayland_session(None, Some("x11"), Some(":0")));
        assert!(!native_wayland_session(Some(""), Some(""), Some("")));
    }

    #[test]
    fn a_deleted_executable_suffix_cannot_launder_its_identity() {
        let proc_root = TempProcRoot::new("deleted-exe");
        let process = proc_root.process_dir(45);
        std::os::unix::fs::symlink("/usr/bin/1Password (deleted)", process.join("exe")).unwrap();

        assert_eq!(
            process_name_from_proc(&proc_root.0, 45).as_deref(),
            Some("1Password")
        );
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
    fn input_guard_checks_permit_and_focus_before_injection() {
        let calls = std::cell::RefCell::new(Vec::new());
        let result = guarded_input(
            &|| true,
            || -> Result<(), ComputerUseError> {
                calls.borrow_mut().push("focus");
                Ok(())
            },
            |_| {
                calls.borrow_mut().push("inject");
                Ok(17)
            },
        );
        assert_eq!(result, Ok(17));
        assert_eq!(calls.borrow().as_slice(), ["focus", "inject"]);

        calls.borrow_mut().clear();
        let result = guarded_input(
            &|| false,
            || -> Result<(), ComputerUseError> {
                calls.borrow_mut().push("focus");
                Ok(())
            },
            |_| {
                calls.borrow_mut().push("inject");
                Ok::<_, ComputerUseError>(())
            },
        );
        assert_eq!(result, Err(ComputerUseError::StaleGeneration));
        assert!(calls.borrow().is_empty());

        calls.borrow_mut().clear();
        let result = guarded_input(
            &|| true,
            || -> Result<(), ComputerUseError> {
                calls.borrow_mut().push("focus");
                Err(ComputerUseError::ObservationFailed)
            },
            |_| -> Result<(), ComputerUseError> {
                calls.borrow_mut().push("inject");
                Ok(())
            },
        );
        assert_eq!(result, Err(ComputerUseError::ObservationFailed));
        assert_eq!(calls.borrow().as_slice(), ["focus"]);

        calls.borrow_mut().clear();
        let current = std::cell::Cell::new(true);
        let result = guarded_input(
            &|| current.get(),
            || {
                calls.borrow_mut().push("focus");
                current.set(false);
                Ok(())
            },
            |_| {
                calls.borrow_mut().push("inject");
                Ok::<_, ComputerUseError>(())
            },
        );
        assert_eq!(result, Err(ComputerUseError::StaleGeneration));
        assert_eq!(calls.borrow().as_slice(), ["focus"]);
    }

    #[test]
    fn input_guard_passes_fresh_geometry_to_every_injection() {
        let calls = std::cell::RefCell::new(Vec::new());
        let bounds = std::cell::RefCell::new(ScreenBounds {
            x: 0.0,
            y: 0.0,
            width: 100.0,
            height: 100.0,
        });
        for expected_x in [0.0, 100.0] {
            let next = ScreenBounds {
                x: expected_x,
                ..bounds.borrow().clone()
            };
            bounds.replace(next);
            let result = guarded_input(
                &|| true,
                || {
                    calls.borrow_mut().push("focus");
                    Ok(bounds.borrow().clone())
                },
                |current| {
                    calls.borrow_mut().push("inject");
                    assert_eq!(current.x, expected_x);
                    Ok::<_, ComputerUseError>(())
                },
            );
            assert_eq!(result, Ok(()));
        }
        assert_eq!(
            calls.borrow().as_slice(),
            ["focus", "inject", "focus", "inject"]
        );
    }

    #[test]
    fn every_focus_request_must_succeed() {
        assert_eq!(validate_focus_requests(1, 1, 1), Ok(()));
        assert_eq!(
            validate_focus_requests(0, 1, SUCCESS),
            Err(ComputerUseError::ObservationFailed)
        );
        assert_eq!(
            validate_focus_requests(1, 0, SUCCESS),
            Err(ComputerUseError::ObservationFailed)
        );
        assert_eq!(validate_focus_requests(1, 1, 1), Ok(()));
        assert_eq!(
            validate_focus_requests(1, 1, 0),
            Err(ComputerUseError::ObservationFailed)
        );
    }

    #[test]
    fn xquery_tree_accepts_nonzero_success_and_rejects_zero_failure() {
        assert!(xquery_tree_succeeded(1));
        assert!(!xquery_tree_succeeded(0));
    }

    #[test]
    fn input_focus_verification_requires_the_target_window() {
        assert_eq!(validate_input_focus(77, SUCCESS, 77), Ok(()));
        assert_eq!(
            validate_input_focus(77, SUCCESS, 78),
            Err(ComputerUseError::ObservationFailed)
        );
        assert_eq!(
            validate_input_focus(77, 1, 77),
            Err(ComputerUseError::ObservationFailed)
        );
    }

    #[test]
    fn key_release_state_tracks_successful_downs_and_releases_all_in_reverse() {
        let mut pressed = Vec::new();
        let mut released = Vec::new();
        assert_eq!(press_tracked_key(&mut pressed, 50, || Ok(())), Ok(()));
        assert_eq!(press_tracked_key(&mut pressed, 37, || Ok(())), Ok(()));
        assert_eq!(
            press_tracked_key(&mut pressed, 62, || Err(
                ComputerUseError::ObservationFailed
            )),
            Err(ComputerUseError::ObservationFailed)
        );

        let result = release_tracked_keys(&mut pressed, |code| {
            released.push(code);
            Err(ComputerUseError::ObservationFailed)
        });

        assert_eq!(released, vec![37, 50]);
        assert!(pressed.is_empty());
        assert_eq!(result, Err(ComputerUseError::ObservationFailed));
    }

    #[test]
    fn discovery_finds_a_client_inside_a_window_manager_frame() {
        let children = |window| match window {
            1 => Ok(vec![2, 9]),
            2 => Ok(vec![3]),
            3 => Ok(vec![4]),
            _ => Ok(Vec::new()),
        };

        let mut discovered = discover_x_windows(1, children).unwrap();
        discovered.sort_unstable();
        assert_eq!(discovered, vec![1, 2, 3, 4, 9]);
    }

    #[test]
    fn discovery_rejects_cycles_and_reports_traversal_limits() {
        assert_eq!(
            discover_x_windows(1, |window| Ok(vec![if window == 1 { 2 } else { 1 }])),
            Ok(vec![1, 2])
        );

        let too_deep = discover_x_windows(1, |window| {
            Ok(if window < (MAX_X_WINDOWS + MAX_X_DEPTH) as u64 {
                vec![window + 1]
            } else {
                Vec::new()
            })
        });
        assert!(too_deep.is_err());

        let too_many = discover_x_windows(1, |window| {
            Ok(if window == 1 {
                (2..=MAX_X_WINDOWS as u64 + 1).collect()
            } else {
                Vec::new()
            })
        });
        assert!(too_many.is_err());
    }

    #[test]
    fn a_frame_hit_test_belongs_to_its_client_but_the_root_does_not() {
        let parents = |window| match window {
            4 => Some(3),
            3 => Some(2),
            2 => Some(1),
            _ => None,
        };
        assert!(x11_hit_belongs_to_target(1, 3, 2, parents));
        assert!(x11_hit_belongs_to_target(1, 2, 3, parents));
        assert!(x11_hit_belongs_to_target(1, 3, 4, parents));
        assert!(x11_hit_belongs_to_target(1, 4, 3, parents));
        assert!(!x11_hit_belongs_to_target(1, 1, 3, parents));
        assert!(!x11_hit_belongs_to_target(1, 8, 3, parents));
    }

    #[test]
    fn focus_resolves_the_highest_root_child_without_following_a_cycle() {
        let parents = |window| match window {
            4 => Some(3),
            3 => Some(2),
            2 => Some(1),
            _ => None,
        };
        assert_eq!(root_child_for_target(1, 4, parents), Ok(2));
        assert_eq!(root_child_for_target(1, 2, parents), Ok(2));
        assert!(root_child_for_target(1, 1, parents).is_err());
        assert!(root_child_for_target(1, 8, parents).is_err());
        assert!(root_child_for_target(1, 4, |window| match window {
            4 => Some(3),
            3 => Some(4),
            _ => None,
        })
        .is_err());
    }

    #[test]
    fn root_geometry_never_falls_back_to_parent_relative_coordinates() {
        assert_eq!(screen_bounds_from_geometry(10, 20, 80, 60, None), None);
        assert_eq!(
            screen_bounds_from_geometry(10, 20, 80, 60, Some((60, 70))),
            Some(ScreenBounds {
                x: 60.0,
                y: 70.0,
                width: 80.0,
                height: 60.0,
            })
        );
        assert_eq!(screen_bounds_from_geometry(0, 0, 0, 60, Some((0, 0))), None);
    }

    #[test]
    #[ignore = "requires a disposable Xvfb display"]
    fn x11_backend_handles_a_reparented_client_inside_a_frame() {
        type CreateWindow = unsafe extern "C" fn(
            *mut XDisplay,
            XWindow,
            i32,
            i32,
            u32,
            u32,
            u32,
            u64,
            u64,
        ) -> XWindow;
        type ReparentWindow =
            unsafe extern "C" fn(*mut XDisplay, XWindow, XWindow, i32, i32) -> c_int;
        type ChangeProperty = unsafe extern "C" fn(
            *mut XDisplay,
            XWindow,
            XAtom,
            XAtom,
            i32,
            i32,
            *const u8,
            i32,
        ) -> c_int;
        type MapWindow = unsafe extern "C" fn(*mut XDisplay, XWindow) -> c_int;
        type Flush = unsafe extern "C" fn(*mut XDisplay) -> c_int;

        struct DisplayGuard(std::option::Option<std::ffi::OsString>);
        impl Drop for DisplayGuard {
            fn drop(&mut self) {
                if let Some(value) = &self.0 {
                    std::env::set_var("DISPLAY", value);
                } else {
                    std::env::remove_var("DISPLAY");
                }
            }
        }
        struct ChildGuard(std::process::Child);
        impl Drop for ChildGuard {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        let _display = DisplayGuard(std::env::var_os("DISPLAY"));
        std::env::set_var("DISPLAY", ":99");
        let child = ChildGuard(
            std::process::Command::new("sleep")
                .arg("60")
                .spawn()
                .unwrap(),
        );
        let backend = LinuxBackend::new().unwrap();
        let create_window =
            unsafe { symbol::<CreateWindow>(backend.xlib.handle, "XCreateSimpleWindow") }.unwrap();
        let reparent_window =
            unsafe { symbol::<ReparentWindow>(backend.xlib.handle, "XReparentWindow") }.unwrap();
        let change_property =
            unsafe { symbol::<ChangeProperty>(backend.xlib.handle, "XChangeProperty") }.unwrap();
        let map_window = unsafe { symbol::<MapWindow>(backend.xlib.handle, "XMapWindow") }.unwrap();
        let flush = unsafe { symbol::<Flush>(backend.xlib.handle, "XFlush") }.unwrap();
        let (frame, client, sibling) = {
            let connection = backend.connection().unwrap();
            let display = connection.display;
            // SAFETY: all windows and property data belong to this live display.
            unsafe {
                let frame = create_window(display, connection.root, 50, 50, 300, 200, 0, 0, 0);
                let client = create_window(display, connection.root, 90, 90, 200, 100, 0, 0, 0);
                let sibling = create_window(display, connection.root, 400, 10, 100, 100, 0, 0, 0);
                assert_eq!(reparent_window(display, client, frame, 10, 10), 1);
                let pid = [u64::from(child.0.id())];
                assert_eq!(
                    change_property(
                        display,
                        client,
                        connection.pid_atom,
                        XA_CARDINAL,
                        32,
                        0,
                        pid.as_ptr().cast(),
                        1,
                    ),
                    1
                );
                assert_eq!(map_window(display, frame), 1);
                assert_eq!(map_window(display, client), 1);
                assert_eq!(map_window(display, sibling), 1);
                assert_eq!(flush(display), 1);
                assert_eq!((backend.xlib.sync)(display, 0), 1);
                (frame, client, sibling)
            }
        };

        let target = TargetWindow {
            window_id: client as u32,
            pid: i32::try_from(child.0.id()).unwrap(),
            bundle_id: "sleep".into(),
        };
        {
            let connection = backend.connection().unwrap();
            discover_x_windows(connection.root, |id| {
                query_tree(&connection, &backend.xlib, id)
                    .map(|(_, _, children)| children)
                    .inspect_err(|error| {
                        eprintln!("XQueryTree failed for {id}: {error:?}");
                    })
            })
            .unwrap();
        }
        let listed = backend.list_targets().unwrap();
        assert!(listed.iter().any(|window| window.target == target));
        let observed = backend.find_target(&target).unwrap().unwrap();
        assert_eq!(
            observed.bounds,
            Some(ScreenBounds {
                x: 60.0,
                y: 60.0,
                width: 200.0,
                height: 100.0,
            })
        );
        {
            let connection = backend.connection().unwrap();
            ensure_pointer_target(
                &connection,
                &backend.xlib,
                client,
                observed.bounds.as_ref().unwrap(),
                70,
                80,
            )
            .unwrap();
            assert!(ensure_pointer_target(
                &connection,
                &backend.xlib,
                client,
                observed.bounds.as_ref().unwrap(),
                70,
                50,
            )
            .is_err());
        }
        {
            let connection = backend.connection().unwrap();
            focus_target(&connection, &backend.xlib, client, &|| true).unwrap();
        }
        let connection = backend.connection().unwrap();
        ensure_input_focus(&connection, &backend.xlib, client).unwrap();
        let (_, _, children) = query_tree(&connection, &backend.xlib, connection.root).unwrap();
        let frame_position = children.iter().position(|window| *window == frame).unwrap();
        let sibling_position = children
            .iter()
            .position(|window| *window == sibling)
            .unwrap();
        assert!(frame_position > sibling_position);
    }
}
