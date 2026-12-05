//! Accessibility-tree inspection for Computer Use.
//!
//! An agent that can only see pixels has to guess where a control is. This
//! module answers the other way round: it walks one window's accessibility
//! tree and returns addressable controls, each with an id the action path can
//! act on. A click by id is delivered by the app itself (`AXPress`) instead of
//! by a synthetic event at a guessed coordinate, which is what makes control of
//! an Electron or SwiftUI app reliable at all.
//!
//! Three rules keep the walk honest:
//!
//! - It is bounded. A deep or hostile tree stops at [`MAX_VISITED`] nodes, at
//!   [`MAX_RECORDED`] controls and at a wall-clock deadline, and the answer says
//!   when it did, rather than making the user wait on a wedged app.
//! - It never invents geometry. A node whose position or size cannot be read
//!   reports `bounds: None`, and callers fall back to a semantic press or refuse
//!   instead of clicking at the origin.
//! - Every element it hands out is retained with its target window id, so an id
//!   from one window can never be used against another, and a fresh inspection
//!   of that window replaces the previous ids.
//!
//! `AXUIElement` is a Core Foundation object: immutable, reference counted and
//! documented as callable from any thread. The wrapper below is `Send + Sync`
//! for that reason, and every call is made against a retained element whose
//! lifetime is owned by the table, never by a raw pointer a caller could keep.

use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use libc::{dlsym, RTLD_DEFAULT};
use objc2_application_services::{AXError, AXUIElement, AXValue, AXValueType};
use objc2_core_foundation::{
    CFArray, CFBoolean, CFGetTypeID, CFIndex, CFNumber, CFRetained, CFString, CFType, ConcreteType,
};
use objc2_foundation::NSString;
use vibegrid_app_core::computer_use::{ScreenBounds, TargetWindow, UiElement};

/// Nodes the walk may visit before it stops, recorded or not.
const MAX_VISITED: usize = 1_500;
/// Controls one inspection returns. More than this is noise in a model's
/// context and a slow answer for the user.
const MAX_RECORDED: usize = 200;
/// How deep the walk follows containers.
const MAX_DEPTH: usize = 64;
/// Wall-clock ceiling for one walk. Accessibility calls are IPC to another
/// process, and a wedged app must not wedge the caller.
const WALK_BUDGET: Duration = Duration::from_millis(2_500);
/// Per-call messaging timeout handed to the target, so one unresponsive
/// element cannot consume the whole budget.
const MESSAGING_TIMEOUT_SECONDS: f32 = 1.0;
/// Maximum UTF-8 bytes copied from one accessibility string attribute.
const MAX_FIELD_BYTES: usize = 16 * 1024;
/// Maximum serialized element payload; the outer observation gets 4 KiB of
/// headroom for its fixed envelope and target identity.
const MAX_INSPECTION_BYTES: usize = 256 * 1024;
const MAX_ELEMENT_JSON_BYTES: usize = MAX_INSPECTION_BYTES - 4 * 1024;
/// Accessibility may expose an unexpectedly large process-wide window array.
const MAX_WINDOW_CANDIDATES: CFIndex = 512;

/// Roles worth handing to an agent: things a person can operate, plus the text
/// surfaces whose contents answer "what does this screen say?".
const INTERESTING_ROLES: &[&str] = &[
    "AXButton",
    "AXCheckBox",
    "AXRadioButton",
    "AXPopUpButton",
    "AXMenuButton",
    "AXMenuItem",
    "AXMenuBarItem",
    "AXLink",
    "AXTextField",
    "AXTextArea",
    "AXSearchField",
    "AXComboBox",
    "AXSlider",
    "AXIncrementor",
    "AXTab",
    "AXDisclosureTriangle",
    "AXCell",
    "AXRow",
    "AXOutline",
    "AXTable",
    "AXScrollArea",
    "AXStaticText",
    "AXImage",
    "AXColorWell",
    "AXToolbar",
];

const ATTR_ROLE: &str = "AXRole";
const ATTR_SUBROLE: &str = "AXSubrole";
const ATTR_TITLE: &str = "AXTitle";
const ATTR_VALUE: &str = "AXValue";
const ATTR_DESCRIPTION: &str = "AXDescription";
const ATTR_PLACEHOLDER: &str = "AXPlaceholderValue";
const ATTR_POSITION: &str = "AXPosition";
const ATTR_SIZE: &str = "AXSize";
const ATTR_ENABLED: &str = "AXEnabled";
const ATTR_CHILDREN: &str = "AXChildren";
const ATTR_WINDOWS: &str = "AXWindows";
const ATTR_FOCUSED: &str = "AXFocused";

/// A retained element, safe to hold across threads for the reasons in the
/// module comment: it is a Core Foundation object, not a GUI-thread object.
struct AxHandle {
    element: CFRetained<AXUIElement>,
    window_id: u32,
}

// SAFETY: `AXUIElement` is an immutable Core Foundation object. Retain/release
// are atomic, and the Accessibility API is documented as callable from any
// thread. Nothing here hands a pointer to a caller that could outlive the
// table's ownership.
unsafe impl Send for AxHandle {}
unsafe impl Sync for AxHandle {}

#[derive(Default)]
struct AxTable {
    next_id: u64,
    handles: HashMap<u64, AxHandle>,
}

/// The element ids one process handed out, keyed by id, owned per window.
#[derive(Default)]
pub struct AxElements {
    table: Mutex<AxTable>,
}

/// What went wrong during an inspection, in the app's own vocabulary.
#[derive(Debug)]
pub enum AxFailure {
    /// The window has no accessibility element this process can address.
    WindowNotFound,
    /// The target answered but not within the budget.
    Timeout,
    /// A structural limit prevented a complete tree walk.
    Incomplete,
    /// Authorization changed before an action completed.
    Stale,
}

static WALK_ACTIVE: AtomicBool = AtomicBool::new(false);

struct WalkSlot;

impl WalkSlot {
    fn acquire() -> Result<Self, AxFailure> {
        WALK_ACTIVE
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| AxFailure::Timeout)
    }
}

impl Drop for WalkSlot {
    fn drop(&mut self) {
        WALK_ACTIVE.store(false, Ordering::Release);
    }
}

fn finish_with_budget<T>(
    budget: Duration,
    work: impl FnOnce() -> Result<T, AxFailure> + Send + 'static,
) -> Result<T, AxFailure>
where
    T: Send + 'static,
{
    let deadline = Instant::now() + budget;
    let slot = WalkSlot::acquire()?;
    let worker_lease = crate::computer_use::NativeWorkLease::acquire_before(deadline)
        .map_err(|_| AxFailure::Timeout)?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let _slot = slot;
        let _worker_lease = worker_lease;
        let _ = sender.send(work());
    });
    receiver
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| AxFailure::Timeout)?
}

fn validate_live_element(
    window_id: u32,
    live_window: impl FnOnce() -> Option<u32>,
    permit_current: &dyn Fn() -> bool,
) -> Result<(), AxFailure> {
    if live_window() != Some(window_id) {
        return Err(AxFailure::WindowNotFound);
    }
    if permit_current() {
        Ok(())
    } else {
        Err(AxFailure::Stale)
    }
}

impl AxElements {
    /// Walk one window and register what it found.
    ///
    /// A previous inspection of the same window is dropped first: an id names
    /// the element that inspection returned, never one from an older screen.
    pub fn inspect(&self, target: &TargetWindow) -> Result<Vec<UiElement>, AxFailure> {
        let target = target.clone();
        let window_id = target.window_id;
        {
            let mut table = self.table.lock().map_err(|_| AxFailure::Timeout)?;
            table
                .handles
                .retain(|_, handle| handle.window_id != window_id);
        }
        let recorded = finish_with_budget(WALK_BUDGET, move || walk_window(&target))?;
        let mut table = self.table.lock().map_err(|_| AxFailure::Timeout)?;
        let mut elements = Vec::with_capacity(recorded.len());
        for (handle, mut described) in recorded {
            table.next_id += 1;
            let id = table.next_id;
            described.id = id;
            table.handles.insert(id, handle);
            elements.push(described);
        }
        Ok(elements)
    }

    /// Run `work` against one retained element.
    ///
    /// The id must belong to this window: an id from another window, or one an
    /// earlier inspection replaced, is `ElementNotFound` rather than a guess.
    pub fn with_element<R>(
        &self,
        id: u64,
        window_id: u32,
        permit_current: &dyn Fn() -> bool,
        work: impl FnOnce(&AXUIElement) -> Result<R, AxFailure>,
    ) -> Result<R, AxFailure> {
        let element = {
            let table = self.table.lock().map_err(|_| AxFailure::Timeout)?;
            match table.handles.get(&id) {
                Some(handle) if handle.window_id == window_id => handle.element.clone(),
                _ => return Err(AxFailure::WindowNotFound),
            }
        };
        validate_live_element(window_id, || window_number(&element), permit_current)?;
        work(&element)
    }
}

fn append_element_bytes(total: &mut usize, element: &UiElement) -> Result<(), AxFailure> {
    let encoded = serde_json::to_vec(element).map_err(|_| AxFailure::Incomplete)?;
    let bytes = encoded.len().checked_add(20).ok_or(AxFailure::Incomplete)?;
    let next = total
        .checked_add(bytes)
        .filter(|total| *total <= MAX_ELEMENT_JSON_BYTES)
        .ok_or(AxFailure::Incomplete)?;
    *total = next;
    Ok(())
}

fn walk_window(target: &TargetWindow) -> Result<Vec<(AxHandle, UiElement)>, AxFailure> {
    let started = Instant::now();
    let app = unsafe { AXUIElement::new_application(target.pid) };
    unsafe { app.set_messaging_timeout(MESSAGING_TIMEOUT_SECONDS) };
    let window = find_window(&app, target.window_id, &started)?.ok_or(AxFailure::WindowNotFound)?;
    unsafe { window.set_messaging_timeout(MESSAGING_TIMEOUT_SECONDS) };

    let mut recorded = Vec::new();
    let mut stack = vec![(window, 0)];
    let mut visited = 0usize;
    let mut response_bytes = 0usize;
    let mut incomplete = false;

    while let Some((element, depth)) = stack.pop() {
        if visited >= MAX_VISITED || recorded.len() >= MAX_RECORDED {
            return Err(AxFailure::Incomplete);
        }
        if started.elapsed() >= WALK_BUDGET {
            return Err(AxFailure::Timeout);
        }
        visited += 1;
        if let Some(described) = describe(&element)? {
            append_element_bytes(&mut response_bytes, &described)?;
            recorded.push((
                AxHandle {
                    element: element.clone(),
                    window_id: target.window_id,
                },
                described,
            ));
        }
        if depth >= MAX_DEPTH {
            incomplete = true;
            continue;
        }
        let (children, truncated) = children(&element, MAX_VISITED.saturating_sub(visited))?;
        incomplete |= truncated;
        stack.extend(children.into_iter().map(|child| (child, depth + 1)));
    }

    if incomplete {
        Err(AxFailure::Incomplete)
    } else {
        Ok(recorded)
    }
}

/// Press a control the way the app itself would.
pub fn press(element: &AXUIElement) -> Result<(), AxFailure> {
    let action = CFString::from_str("AXPress");
    let status = unsafe { element.perform_action(&action) };
    if status == AXError::Success {
        Ok(())
    } else {
        Err(AxFailure::WindowNotFound)
    }
}

/// Give an element keyboard focus, so a following keystroke lands in it.
pub fn focus(element: &AXUIElement) -> Result<(), AxFailure> {
    let attribute = CFString::from_str(ATTR_FOCUSED);
    let value = CFBoolean::new(true);
    let status = unsafe { element.set_attribute_value(&attribute, value) };
    if status == AXError::Success {
        Ok(())
    } else {
        Err(AxFailure::WindowNotFound)
    }
}

/// Replace an element's value. Text fields accept this without a keystroke,
/// which is both faster and immune to a mid-typing focus change.
pub fn set_value(element: &AXUIElement, text: &str) -> Result<(), AxFailure> {
    let attribute = CFString::from_str(ATTR_VALUE);
    let value = CFString::from_str(text);
    let status = unsafe { element.set_attribute_value(&attribute, &value) };
    if status == AXError::Success {
        Ok(())
    } else {
        Err(AxFailure::WindowNotFound)
    }
}

/// Where the element sits, when the app reports it.
pub fn bounds(element: &AXUIElement) -> Option<ScreenBounds> {
    let position = copy_attr(element, ATTR_POSITION).and_then(|value| {
        let value = value.downcast::<AXValue>().ok()?;
        let mut point = objc2_core_foundation::CGPoint { x: 0.0, y: 0.0 };
        let ok = unsafe { value.value(AXValueType::CGPoint, NonNull::from(&mut point).cast()) };
        ok.then_some(point)
    })?;
    let size = copy_attr(element, ATTR_SIZE).and_then(|value| {
        let value = value.downcast::<AXValue>().ok()?;
        let mut size = objc2_core_foundation::CGSize {
            width: 0.0,
            height: 0.0,
        };
        let ok = unsafe { value.value(AXValueType::CGSize, NonNull::from(&mut size).cast()) };
        ok.then_some(size)
    })?;
    if !position.x.is_finite()
        || !position.y.is_finite()
        || !size.width.is_finite()
        || !size.height.is_finite()
        || size.width <= 0.0
        || size.height <= 0.0
    {
        return None;
    }
    Some(ScreenBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

/// Whether the app reports the control as usable.
pub fn enabled(element: &AXUIElement) -> bool {
    copy_attr(element, ATTR_ENABLED)
        .and_then(|value| {
            value
                .downcast::<CFBoolean>()
                .ok()
                .map(|flag| flag.as_bool())
        })
        .unwrap_or(true)
}

fn find_window(
    app: &AXUIElement,
    window_id: u32,
    started: &Instant,
) -> Result<Option<CFRetained<AXUIElement>>, AxFailure> {
    let Some(windows) = copy_attr(app, ATTR_WINDOWS) else {
        return Ok(None);
    };
    let windows = windows
        .downcast::<CFArray>()
        .map_err(|_| AxFailure::Incomplete)?;
    let count = window_candidate_limit(windows.count())?;
    for index in 0..count {
        ensure_window_budget(started)?;
        let Some(candidate) = retain_at(&windows, index) else {
            continue;
        };
        if window_number(&candidate) == Some(window_id) {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

pub(crate) fn find_window_for_pid(
    pid: i32,
    window_id: u32,
) -> Result<Option<CFRetained<AXUIElement>>, AxFailure> {
    let started = Instant::now();
    let app = unsafe { AXUIElement::new_application(pid) };
    unsafe { app.set_messaging_timeout(MESSAGING_TIMEOUT_SECONDS) };
    let window = find_window(&app, window_id, &started)?;
    if let Some(window) = &window {
        unsafe { window.set_messaging_timeout(MESSAGING_TIMEOUT_SECONDS) };
    }
    Ok(window)
}

fn window_candidate_limit(count: CFIndex) -> Result<CFIndex, AxFailure> {
    if !(0..=MAX_WINDOW_CANDIDATES).contains(&count) {
        Err(AxFailure::Incomplete)
    } else {
        Ok(count)
    }
}

fn ensure_window_budget(started: &Instant) -> Result<(), AxFailure> {
    if started.elapsed() >= WALK_BUDGET {
        Err(AxFailure::Timeout)
    } else {
        Ok(())
    }
}

fn children(
    element: &AXUIElement,
    limit: usize,
) -> Result<(Vec<CFRetained<AXUIElement>>, bool), AxFailure> {
    let (status, value) = copy_attr_status(element, ATTR_CHILDREN);
    children_from_status(status, value, limit)
}

fn children_from_status(
    status: AXError,
    value: Option<CFRetained<CFType>>,
    limit: usize,
) -> Result<(Vec<CFRetained<AXUIElement>>, bool), AxFailure> {
    if matches!(status, AXError::AttributeUnsupported | AXError::NoValue) {
        return Ok((Vec::new(), false));
    }
    if status != AXError::Success {
        return Err(AxFailure::Incomplete);
    }
    let Some(value) = value else {
        return Err(AxFailure::Incomplete);
    };
    let array = value
        .downcast::<CFArray>()
        .map_err(|_| AxFailure::Incomplete)?;
    let count = array.count();
    let taken = count.min(limit as CFIndex);
    let mut found = Vec::with_capacity(taken as usize);
    for index in 0..taken {
        if let Some(child) = retain_at(&array, index) {
            found.push(child);
        }
    }
    Ok((found, taken < count))
}

/// Take ownership of one array slot as an accessibility element.
///
/// The array only lends its values, so the handle is retained: an id handed to
/// a caller must keep resolving after the array itself is released.
pub(crate) fn retain_at(array: &CFArray, index: CFIndex) -> Option<CFRetained<AXUIElement>> {
    // SAFETY: `index` is inside the array's own count. The array only lends
    // its values, and another process controls their dynamic CF type.
    let pointer = unsafe { array.value_at_index(index) };
    let pointer = NonNull::new(pointer as *mut AXUIElement)?;
    let value = unsafe { pointer.cast::<CFType>().as_ref() };
    if CFGetTypeID(Some(value)) != AXUIElement::type_id() {
        return None;
    }
    Some(unsafe { CFRetained::retain(pointer) })
}

/// Describe one node, or skip it when it is a container with nothing to say.
fn describe(element: &AXUIElement) -> Result<Option<UiElement>, AxFailure> {
    let role = attr_string(element, ATTR_ROLE)?.unwrap_or_default();
    if role.is_empty() {
        return Ok(None);
    }
    let title = attr_string(element, ATTR_TITLE)?.unwrap_or_default();
    let value = attr_string(element, ATTR_VALUE)?.unwrap_or_default();
    let description = attr_string(element, ATTR_DESCRIPTION)?
        .or(attr_string(element, ATTR_PLACEHOLDER)?)
        .unwrap_or_default();
    let subrole = attr_string(element, ATTR_SUBROLE)?.unwrap_or_default();
    // A container is only worth reporting when it carries text of its own:
    // otherwise every scroll area would crowd out the controls inside it.
    let interesting = INTERESTING_ROLES.contains(&role.as_str())
        || (!subrole.is_empty() && INTERESTING_ROLES.contains(&subrole.as_str()))
        || !title.is_empty()
        || !value.is_empty();
    if !interesting {
        return Ok(None);
    }
    Ok(Some(UiElement {
        id: 0,
        role,
        title,
        value,
        description,
        bounds: bounds(element),
        enabled: enabled(element),
    }))
}

fn attr_string(element: &AXUIElement, name: &str) -> Result<Option<String>, AxFailure> {
    let Some(value) = copy_attr(element, name) else {
        return Ok(None);
    };
    if let Ok(text) = value.clone().downcast::<CFString>() {
        return bounded_cf_string(&text);
    }
    if let Ok(number) = value.clone().downcast::<CFNumber>() {
        return Ok(number.as_i64().map(|value| value.to_string()));
    }
    if let Ok(flag) = value.downcast::<CFBoolean>() {
        return Ok(Some(flag.as_bool().to_string()));
    }
    Ok(None)
}

fn bounded_cf_string(text: &CFString) -> Result<Option<String>, AxFailure> {
    let ns_string: &NSString = text.as_ref();
    if ns_string.len() > MAX_FIELD_BYTES {
        return Err(AxFailure::Incomplete);
    }
    let text = text.to_string();
    if text.len() > MAX_FIELD_BYTES {
        return Err(AxFailure::Incomplete);
    }
    Ok((!text.is_empty()).then_some(text))
}

fn copy_attr(element: &AXUIElement, name: &str) -> Option<CFRetained<CFType>> {
    copy_attr_status(element, name).1
}

fn copy_attr_status(element: &AXUIElement, name: &str) -> (AXError, Option<CFRetained<CFType>>) {
    let attribute = CFString::from_str(name);
    let mut value: *const CFType = std::ptr::null();
    // SAFETY: the attribute name is a valid CFString, and `value` is a live
    // out parameter the API writes a +1 reference into.
    let status = unsafe { element.copy_attribute_value(&attribute, NonNull::from(&mut value)) };
    if status != AXError::Success {
        return (status, None);
    }
    let Some(pointer) = NonNull::new(value.cast_mut()) else {
        return (status, None);
    };
    // SAFETY: the API returned a +1 reference on success; taking ownership here
    // is what balances it.
    (status, Some(unsafe { CFRetained::from_raw(pointer) }))
}

/// Public AX window elements do not expose their CGWindowID, so the private
/// `_AXUIElementGetWindow` is the only way to match an accessibility element
/// to the window id the window list reported.
///
/// It is resolved at runtime rather than linked, and that is the whole point:
/// a linked private symbol that a future macOS drops makes the app fail to
/// launch, while a resolved one that is missing only makes inspection refuse.
/// Nothing here crashes, and nothing pretends a window was found.
type AxWindowNumber = unsafe extern "C-unwind" fn(&AXUIElement, *mut u32) -> AXError;

fn window_number_fn() -> Option<AxWindowNumber> {
    static RESOLVED: OnceLock<Option<AxWindowNumber>> = OnceLock::new();
    *RESOLVED.get_or_init(|| {
        let name = c"_AXUIElementGetWindow";
        // SAFETY: the symbol name is a NUL-terminated C string, and the
        // pointer is only reinterpreted after a null check.
        let symbol = unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) };
        if symbol.is_null() {
            return None;
        }
        // SAFETY: a non-null `dlsym` result for this name is the function
        // declared above; the signature is the one Apple's header defines.
        Some(unsafe { std::mem::transmute::<*mut c_void, AxWindowNumber>(symbol) })
    })
}

/// The window id an element belongs to, or `None` when the private symbol is
/// unavailable or the element refused to answer.
pub fn window_number(element: &AXUIElement) -> Option<u32> {
    let resolve = window_number_fn()?;
    let mut identified = 0u32;
    // SAFETY: the function is the private AX call, and the out parameter is a
    // live local.
    let status = unsafe { resolve(element, &mut identified) };
    (status == AXError::Success).then_some(identified)
}

#[cfg(test)]
mod tests {
    use super::*;

    static INSPECTION_TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn ax_text_fields_reject_more_than_16_kib_before_conversion() {
        let allowed = CFString::from_str(&"a".repeat(16 * 1024));
        assert_eq!(
            bounded_cf_string(&allowed).unwrap().unwrap().len(),
            16 * 1024
        );

        let oversized = CFString::from_str(&"😀".repeat(8 * 1024));
        assert!(matches!(
            bounded_cf_string(&oversized),
            Err(AxFailure::Incomplete)
        ));
    }

    #[test]
    fn ax_payload_counts_json_escaping_against_the_256_kib_cap() {
        let text = "\0".repeat(16 * 1024);
        let element = UiElement {
            id: 0,
            role: "AXTextField".into(),
            title: text.clone(),
            value: text.clone(),
            description: text,
            bounds: None,
            enabled: true,
        };
        let mut total = 0;
        assert!(matches!(
            append_element_bytes(&mut total, &element),
            Err(AxFailure::Incomplete)
        ));
        assert_eq!(total, 0);
    }

    #[test]
    fn ax_array_values_are_type_checked_before_retaining_as_elements() {
        fn array_of(value: &CFType) -> CFRetained<CFArray> {
            let mut values = [value as *const CFType as *const c_void];
            unsafe {
                CFArray::new(
                    None,
                    values.as_mut_ptr(),
                    1,
                    &objc2_core_foundation::kCFTypeArrayCallBacks,
                )
            }
            .unwrap()
        }

        let text = CFString::from_str("not an accessibility element");
        assert!(retain_at(&array_of(text.as_ref()), 0).is_none());

        let element = unsafe { AXUIElement::new_application(std::process::id() as i32) };
        assert!(retain_at(&array_of(element.as_ref()), 0).is_some());
    }

    #[test]
    fn ax_window_search_caps_the_array_and_honors_the_walk_deadline() {
        assert_eq!(window_candidate_limit(512).unwrap(), 512);
        assert!(matches!(
            window_candidate_limit(513),
            Err(AxFailure::Incomplete)
        ));
        assert!(matches!(
            window_candidate_limit(-1),
            Err(AxFailure::Incomplete)
        ));
        ensure_window_budget(&Instant::now()).unwrap();
        let expired = Instant::now() - WALK_BUDGET - Duration::from_millis(1);
        assert!(matches!(
            ensure_window_budget(&expired),
            Err(AxFailure::Timeout)
        ));
    }

    #[test]
    fn element_authorization_is_checked_after_live_window_resolution() {
        let calls = std::cell::RefCell::new(Vec::new());
        let result = validate_live_element(
            42,
            || {
                calls.borrow_mut().push("window");
                Some(42)
            },
            &|| {
                calls.borrow_mut().push("permit");
                false
            },
        );
        assert!(matches!(result, Err(AxFailure::Stale)));
        assert_eq!(calls.borrow().as_slice(), &["window", "permit"]);
    }

    #[test]
    fn an_unknown_element_id_is_refused_before_any_ax_call() {
        let elements = AxElements::default();
        assert!(matches!(
            elements.with_element(7, 42, &|| true, |_| Ok(())),
            Err(AxFailure::WindowNotFound)
        ));
    }

    #[test]
    fn element_window_is_rechecked_before_any_ax_mutation() {
        let elements = AxElements::default();
        let window_id = 42;
        let element = unsafe { AXUIElement::new_application(std::process::id() as i32) };
        elements
            .table
            .lock()
            .unwrap()
            .handles
            .insert(7, AxHandle { element, window_id });
        let called = AtomicBool::new(false);

        let result = elements.with_element(7, window_id, &|| true, |_| {
            called.store(true, Ordering::SeqCst);
            Ok(())
        });

        assert!(matches!(result, Err(AxFailure::WindowNotFound)));
        assert!(!called.load(Ordering::SeqCst));
    }

    #[test]
    fn failed_reinspection_invalidates_the_previous_element_generation() {
        let _serial = INSPECTION_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _native = crate::computer_use::NATIVE_WORK_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let elements = AxElements::default();
        let window_id = 42;
        let element = unsafe { AXUIElement::new_application(std::process::id() as i32) };
        elements
            .table
            .lock()
            .unwrap()
            .handles
            .insert(7, AxHandle { element, window_id });

        let result = elements.inspect(&TargetWindow {
            window_id,
            pid: i32::MAX,
            bundle_id: "dev.vibegrid.missing".into(),
        });
        assert!(result.is_err());
        assert!(matches!(
            elements.with_element(7, window_id, &|| true, |_| Ok(())),
            Err(AxFailure::WindowNotFound)
        ));
    }

    #[test]
    fn inspection_bounds_the_caller_and_does_not_accumulate_workers() {
        let _serial = INSPECTION_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _native = crate::computer_use::NATIVE_WORK_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (first, release_tx) = {
            let mut admitted = None;
            for _ in 0..50 {
                let (started_tx, started_rx) = std::sync::mpsc::channel();
                let (release_tx, release_rx) = std::sync::mpsc::channel();
                let first = std::thread::spawn(move || {
                    finish_with_budget(Duration::from_secs(1), move || {
                        started_tx.send(()).unwrap();
                        release_rx.recv().unwrap();
                        Ok::<Vec<UiElement>, AxFailure>(Vec::new())
                    })
                });
                match started_rx.recv_timeout(Duration::from_millis(100)) {
                    Ok(()) => {
                        admitted = Some((first, release_tx));
                        break;
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        assert!(first.join().unwrap().is_err());
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                        panic!("the admitted AX worker did not start");
                    }
                }
            }
            admitted.expect("the process-wide native-work lease did not clear")
        };

        let second = finish_with_budget(Duration::from_millis(20), || {
            Ok::<Vec<UiElement>, AxFailure>(Vec::new())
        });
        release_tx.send(()).unwrap();
        assert!(first.join().unwrap().is_ok());
        assert!(matches!(second, Err(AxFailure::Timeout)));
    }

    #[test]
    fn child_read_failures_are_not_silently_treated_as_leaves() {
        for status in [AXError::AttributeUnsupported, AXError::NoValue] {
            let (children, truncated) =
                children_from_status(status, None, MAX_VISITED).expect("leaf status");
            assert!(children.is_empty());
            assert!(!truncated);
        }
        assert!(matches!(
            children_from_status(AXError::CannotComplete, None, MAX_VISITED),
            Err(AxFailure::Incomplete)
        ));
        assert!(matches!(
            children_from_status(AXError::Success, None, MAX_VISITED),
            Err(AxFailure::Incomplete)
        ));
    }

    #[test]
    fn the_role_list_names_the_operating_parts_and_stays_readable() {
        // The interesting-role table is what keeps a walk's answer to controls:
        // it must name what a person can operate and skip bare containers.
        assert!(INTERESTING_ROLES.contains(&"AXButton"));
        assert!(INTERESTING_ROLES.contains(&"AXTextField"));
        assert!(!INTERESTING_ROLES.contains(&"AXGroup"));
        assert!(INTERESTING_ROLES.len() < 40);
    }

    /// The walk's own bounds must stay inside what the core promises a caller:
    /// one inspection never answers more controls than the contract allows, and
    /// visiting more nodes than it records is what makes that possible.
    const _: () = {
        assert!(MAX_RECORDED <= vibegrid_app_core::computer_use::MAX_ELEMENTS_INSPECTED);
        assert!(MAX_VISITED >= MAX_RECORDED);
    };
}
