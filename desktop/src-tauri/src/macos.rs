//! macOS chrome: traffic lights and opaque window fills.
//!
//! The overlay titlebar is ~28pt. Our HTML tab bar is 40px (`h-10`), so the
//! native `NSTitlebarContainerView` has to be stretched to match or the
//! traffic-light strip looks shorter than the rest of the chrome.
//!
//! Tao's `trafficLightPosition` re-runs `setFrame` on the titlebar *every
//! drawRect* using `window.frame().height`. That is why the buttons jumped
//! during live resize. We never set that option. Buttons are Auto Layout
//! pinned once. The container is `setFrame`'d to 40px on install,
//! resize, and focus — not from `drawRect`.
//!
//! Workspace windows use an opaque AppKit background, so newly exposed
//! resize edges never wait for a WebKit frame. Borderless chats put the same
//! opaque fill on a rounded layer below Wry's unchanged content host.

use std::cell::RefCell;
use std::collections::HashMap;
#[cfg(debug_assertions)]
use std::ffi::OsStr;
#[cfg(debug_assertions)]
use std::path::{Component, Path};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use objc2::rc::Retained;
use objc2::runtime::NSObject;
use objc2::{
    define_class, msg_send, sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSApplication, NSAutoresizingMaskOptions, NSColor, NSMenu, NSMenuItem,
    NSRequestUserAttentionType, NSTitlebarSeparatorStyle, NSUserInterfaceItemIdentification,
    NSView, NSWindow, NSWindowOrderingMode,
};
use objc2_foundation::{NSDictionary, NSNumber, NSString, NSUserDefaults};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{AppHandle, Manager, Window, WindowEvent};

/// Must match the HTML title bar (`h-9` = 36px).
const TAB_BAR_HEIGHT: f64 = 36.0;
const BUTTON_SIZE: f64 = 14.0;
const LEFT_MARGIN: f64 = 12.0;
const BUTTON_SPACING: f64 = 6.0;
/// Vertically center 14pt buttons in the tab bar: (36 - 14) / 2.
const TOP_INSET: f64 = (TAB_BAR_HEIGHT - BUTTON_SIZE) / 2.0;

const FLOATING_CONTENT_ID: &str = "vibegrid.floating-content";
/// Matches the floating chat's `rounded-2xl` CSS outline.
const FLOATING_CORNER_RADIUS: f64 = 16.0;

static PINNED: AtomicBool = AtomicBool::new(false);
static WINDOW_BADGES: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();

/// WebKit reads this preference once, when its first webview starts. Register
/// a fallback so spelling underlines are enabled without replacing a saved
/// user preference. HTML spellcheck still controls which fields are checked.
pub fn register_spellcheck_default() {
    let key = NSString::from_str("WebContinuousSpellCheckingEnabled");
    let enabled = NSNumber::numberWithBool(true);
    let defaults: Retained<NSDictionary<NSString>> =
        NSDictionary::from_slices(&[&*key], &[enabled.as_ref()]);
    // SAFETY: The dictionary contains a string key and a property-list boolean.
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

pub fn install(window: &Window) {
    // Opaque for the dock bounce so the first frames are a solid field,
    // not a transparent window over the desktop.
    prepare_launch(window);
    let _ = pin(window);

    let event_window = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(true) => {
            pin(&event_window);
        }
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
            stretch_titlebar(&event_window);
        }
        WindowEvent::Destroyed => {
            set_window_badge(&event_window, 0);
        }
        _ => {}
    });
}

/// Slack-style red count on the Dock icon. `count` is this window's pending
/// approvals; the tile shows the sum across windows.
pub fn set_window_badge(window: &Window, count: u32) {
    let label = window.label().to_string();
    let apply = move || paint_window_badge(&label, count);
    if MainThreadMarker::new().is_some() {
        apply();
        return;
    }
    let _ = window.app_handle().run_on_main_thread(apply);
}

fn window_badges() -> &'static Mutex<HashMap<String, u32>> {
    WINDOW_BADGES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn paint_window_badge(label: &str, count: u32) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let mut map = window_badges()
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    let previous: u32 = map.values().copied().sum();
    if count == 0 {
        map.remove(label);
    } else {
        map.insert(label.to_string(), count);
    }
    let total: u32 = map.values().copied().sum();
    drop(map);

    let ns_app = NSApplication::sharedApplication(mtm);
    let tile = ns_app.dockTile();
    tile.setShowsApplicationBadge(total > 0);
    if total == 0 {
        tile.setBadgeLabel(None);
    } else {
        let text = if total > 99 {
            "99+".to_string()
        } else {
            total.to_string()
        };
        tile.setBadgeLabel(Some(&NSString::from_str(&text)));
    }
    tile.display();

    if total > previous && !ns_app.isActive() {
        ns_app.requestUserAttention(NSRequestUserAttentionType::InformationalRequest);
    }
}

pub fn set_visible(window: &Window, visible: bool) {
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    for kind in button_kinds() {
        if let Some(button) = ns_window.standardWindowButton(kind) {
            button.setHidden(!visible);
        }
    }
}

/// Solid field behind the dock bounce. Same colour as the HTML sheet.
fn prepare_launch(window: &Window) {
    set_launch_background(window, 15, 15, 15);
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    ns_window.setHasShadow(true);
    ns_window.invalidateShadow();
    ns_window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);
}

fn set_launch_background(window: &Window, r: u8, g: u8, b: u8) {
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    ns_window.setOpaque(!window.label().starts_with(crate::window::MONO_CHAT_PREFIX));
    set_native_background(
        window,
        &ns_window,
        &NSColor::colorWithRed_green_blue_alpha(
            r as f64 / 255.0,
            g as f64 / 255.0,
            b as f64 / 255.0,
            1.0,
        ),
    );
}

/// Borderless chats need their rounded shape and opaque fill in AppKit, so
/// newly exposed resize edges never wait for a WebKit frame or CSS paint.
pub fn prepare_floating_window(window: &Window) {
    let Some(native) = ns_window(window) else {
        return;
    };
    let Some(content) = native.contentView() else {
        return;
    };
    // Wry owns this host and its responder hierarchy. Insert the fill below
    // WebKit instead of replacing or reparenting the content view.
    content.setWantsLayer(true);
    if let Some(layer) = content.layer() {
        layer.setCornerRadius(FLOATING_CORNER_RADIUS);
        layer.setMasksToBounds(true);
    }

    let fill = NSView::initWithFrame(NSView::alloc(native.mtm()), content.bounds());
    fill.setIdentifier(Some(&NSString::from_str(FLOATING_CONTENT_ID)));
    fill.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    fill.setWantsLayer(true);
    if let Some(layer) = fill.layer() {
        layer.setCornerRadius(FLOATING_CORNER_RADIUS);
        layer.setMasksToBounds(true);
    }
    content.addSubview_positioned_relativeTo(&fill, NSWindowOrderingMode::Below, None);
    native.setHasShadow(true);
    set_launch_background(window, 23, 23, 23);
}

fn set_native_background(window: &Window, native: &NSWindow, color: &NSColor) {
    if window.label().starts_with(crate::window::MONO_CHAT_PREFIX) {
        if let Some(layer) = native.contentView().and_then(|view| {
            view.subviews()
                .iter()
                .find(|view| {
                    view.identifier().as_deref() == Some(&NSString::from_str(FLOATING_CONTENT_ID))
                })
                .and_then(|view| view.layer())
        }) {
            layer.setBackgroundColor(Some(&color.CGColor()));
            // Even 1% alpha across NSWindow's full rectangle makes its shadow
            // square. All of this panel's fill belongs to the clipped layer.
            native.setBackgroundColor(Some(&NSColor::clearColor()));
            native.invalidateShadow();
            return;
        }
    }
    native.setBackgroundColor(Some(color));
}

fn pin(window: &Window) -> bool {
    let Some(ns_window) = ns_window(window) else {
        return PINNED.load(Ordering::Relaxed);
    };
    unsafe {
        if !PINNED.load(Ordering::Relaxed) && !pin_ns_window(&ns_window) {
            return false;
        }
        stretch_ns_window(&ns_window);
    }
    true
}

fn stretch_titlebar(window: &Window) {
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    unsafe { stretch_ns_window(&ns_window) }
}

pub(crate) fn ns_window(window: &Window) -> Option<objc2::rc::Retained<NSWindow>> {
    let Ok(handle) = window.window_handle() else {
        return None;
    };
    let RawWindowHandle::AppKit(appkit) = handle.as_raw() else {
        return None;
    };
    let ns_view: *mut objc2::runtime::AnyObject = appkit.ns_view.as_ptr().cast();
    if ns_view.is_null() {
        return None;
    }
    let view = unsafe { &*ns_view.cast::<objc2_app_kit::NSView>() };
    view.window()
}

fn button_kinds() -> [objc2_app_kit::NSWindowButton; 3] {
    use objc2_app_kit::NSWindowButton;
    [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ]
}

unsafe fn pin_ns_window(window: &NSWindow) -> bool {
    let kinds = button_kinds();
    let Some(close) = window.standardWindowButton(kinds[0]) else {
        return false;
    };
    let Some(titlebar) = close.superview() else {
        return false;
    };

    titlebar.setClipsToBounds(false);
    if let Some(container) = titlebar.superview() {
        container.setClipsToBounds(false);
    }

    for (i, kind) in kinds.iter().enumerate() {
        let Some(button) = window.standardWindowButton(*kind) else {
            continue;
        };
        button.setTranslatesAutoresizingMaskIntoConstraints(false);
        let x = LEFT_MARGIN + i as f64 * (BUTTON_SIZE + BUTTON_SPACING);
        let w = button.widthAnchor().constraintEqualToConstant(BUTTON_SIZE);
        let h = button.heightAnchor().constraintEqualToConstant(BUTTON_SIZE);
        let leading = button
            .leadingAnchor()
            .constraintEqualToAnchor_constant(&titlebar.leadingAnchor(), x);
        let top = button
            .topAnchor()
            .constraintEqualToAnchor_constant(&titlebar.topAnchor(), TOP_INSET);
        w.setActive(true);
        h.setActive(true);
        leading.setActive(true);
        top.setActive(true);
    }

    PINNED.store(true, Ordering::Relaxed);
    true
}

unsafe fn stretch_ns_window(window: &NSWindow) {
    let kinds = button_kinds();
    let Some(close) = window.standardWindowButton(kinds[0]) else {
        return;
    };
    let Some(titlebar) = close.superview() else {
        return;
    };
    let Some(container) = titlebar.superview() else {
        return;
    };

    let parent_height = container
        .superview()
        .map(|parent| parent.frame().size.height)
        .unwrap_or_else(|| window.frame().size.height);

    let mut frame = container.frame();
    frame.size.height = TAB_BAR_HEIGHT;
    frame.origin.y = parent_height - TAB_BAR_HEIGHT;
    container.setFrame(frame);

    let mut inner = titlebar.frame();
    inner.origin.y = 0.0;
    inner.size.height = TAB_BAR_HEIGHT;
    inner.size.width = frame.size.width;
    titlebar.setFrame(inner);
}

struct DockMenuTargetIvars {
    app: AppHandle,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "VibeGridDockMenuTarget"]
    #[ivars = DockMenuTargetIvars]
    struct DockMenuTarget;

    impl DockMenuTarget {
        #[unsafe(method(newWindow:))]
        fn new_window(&self, _sender: Option<&NSMenuItem>) {
            let _ = crate::window::open_new_window(&self.ivars().app);
        }
    }
);

thread_local! {
    static DOCK_MENU_TARGET: RefCell<Option<Retained<DockMenuTarget>>> =
        const { RefCell::new(None) };
}

/// Since macOS 12, `NSDockTile` badge updates are ignored unless the app has
/// requested `UNUserNotificationCenter` authorization with the badge option.
/// Must run on the main thread after launch (`RunEvent::Ready`), not in setup.
///
/// Only re-requests once the user has already answered the prompt: the
/// one-time system dialog is reserved for the Notifications toggle, so a
/// badge-only request at startup must not consume it. Until then the badge
/// stays off.
pub(crate) fn request_badge_authorization() {
    if MainThreadMarker::new().is_none() {
        return;
    }

    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::NSError;
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNNotificationSettings,
        UNUserNotificationCenter,
    };
    use std::ptr::NonNull;

    let center = UNUserNotificationCenter::currentNotificationCenter();
    let handler = RcBlock::new(|settings: NonNull<UNNotificationSettings>| {
        let settings = unsafe { settings.as_ref() };
        if settings.authorizationStatus() == UNAuthorizationStatus::NotDetermined {
            return;
        }
        let done = RcBlock::new(|_granted: Bool, _error: *mut NSError| {});
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Badge,
                &done,
            );
    });
    center.getNotificationSettingsWithCompletionHandler(&handler);
}

pub(crate) fn install_dock_menu(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };

    let target = DockMenuTarget::alloc().set_ivars(DockMenuTargetIvars { app: app.clone() });
    let target: Retained<DockMenuTarget> = unsafe { msg_send![super(target), init] };
    DOCK_MENU_TARGET.with(|slot| {
        *slot.borrow_mut() = Some(target.clone());
    });

    let menu = NSMenu::new(mtm);
    let item = unsafe {
        NSMenuItem::initWithTitle_action_keyEquivalent(
            NSMenuItem::alloc(mtm),
            &NSString::from_str("New Window"),
            Some(sel!(newWindow:)),
            &NSString::new(),
        )
    };
    unsafe {
        item.setTarget(Some(&target));
    }
    menu.addItem(&item);

    let ns_app = NSApplication::sharedApplication(mtm);
    unsafe {
        let _: () = msg_send![&*ns_app, setDockMenu: Some(&*menu)];
    }
}

/// `tauri dev` launches a raw binary. The Dock then skips Icon Services and
/// paints Tauri's embedded icns edge-to-edge. Wrap that binary in a real
/// `.app` so macOS applies the plate, mask, and padding.
#[cfg(debug_assertions)]
pub(crate) fn ensure_dev_bundle(version: &str, bundle_version: &str) {
    if let Err(err) = relaunch_from_dev_bundle(version, bundle_version) {
        eprintln!("vibegrid: macos dev bundle: {err}");
    }
}

/// Tauri sets `applicationIconImage` on Ready in dev, which undoes the bundle
/// icon. Clearing it restores Icon Services.
#[cfg(debug_assertions)]
pub(crate) fn prefer_bundle_dock_icon() {
    if !current_exe_is_bundled() {
        return;
    }
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    unsafe { app.setApplicationIconImage(None) };
    app.dockTile().display();
    // Tauri assigns the embedded bitmap after Ready. Clear again so Icon
    // Services keeps the composed AppIcon (squircle fill + artwork).
    unsafe {
        let _: () = msg_send![
            &app,
            performSelector: sel!(setApplicationIconImage:),
            withObject: None::<&objc2::runtime::AnyObject>,
            afterDelay: 0.3_f64
        ];
    }
}

#[cfg(debug_assertions)]
fn current_exe_is_bundled() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| existing_bundle_root_from_exe(&exe))
        .is_some()
}

#[cfg(debug_assertions)]
fn existing_bundle_root_from_exe(exe: &Path) -> Option<(std::path::PathBuf, String)> {
    let app = exe.parent()?.parent()?.parent()?.to_path_buf();
    let app_name = bundle_name_from_app_path(&app)?;
    app.join("Contents/Info.plist")
        .exists()
        .then_some((app, app_name))
}

#[cfg(debug_assertions)]
fn relaunch_from_dev_bundle(version: &str, bundle_version: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if let Some((app, app_name)) = existing_bundle_root_from_exe(&exe) {
        write_dev_bundle_icons(&app, &app_name, version, bundle_version)?;
        return Ok(());
    }
    let app_name = dev_bundle_name_from_env(DEV_BUNDLE_DEFAULT_NAME);

    let app = exe
        .parent()
        .ok_or("missing exe parent")?
        .join(dev_bundle_dir_name(&app_name));
    let macos_dir = app.join("Contents/MacOS");
    std::fs::create_dir_all(&macos_dir).map_err(|e| e.to_string())?;
    write_dev_bundle_icons(&app, &app_name, version, bundle_version)?;

    let bundled = macos_dir.join("vibegrid");
    let _ = std::fs::remove_file(&bundled);
    // A copy, not a hard link: re-signing below rewrites the file, and the
    // linked original is the executable running this code.
    std::fs::copy(&exe, &bundled).map_err(|e| e.to_string())?;
    let mut perms = std::fs::metadata(&bundled)
        .map_err(|e| e.to_string())?
        .permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&bundled, perms).map_err(|e| e.to_string())?;

    // The linker's ad-hoc signature carries a `vibegrid-<hash>` identifier.
    // UNUserNotificationCenter refuses authorization, without prompting,
    // unless the signing identifier matches CFBundleIdentifier.
    let signed = Command::new("/usr/bin/codesign")
        .args(["--force", "--sign", "-", "--identifier", DEV_BUNDLE_ID])
        .arg(&app)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if !signed {
        eprintln!("vibegrid: macos dev bundle: codesign failed; notifications stay off");
    }

    let err = Command::new(&bundled)
        .args(std::env::args_os().skip(1))
        .exec();
    Err(err.to_string())
}

#[cfg(debug_assertions)]
fn write_dev_bundle_icons(
    app: &Path,
    app_name: &str,
    version: &str,
    bundle_version: &str,
) -> Result<(), String> {
    let resources = app.join("Contents/Resources");
    std::fs::create_dir_all(&resources).map_err(|e| e.to_string())?;
    std::fs::write(
        app.join("Contents/Info.plist"),
        dev_bundle_plist(app_name, version, bundle_version),
    )
    .map_err(|e| e.to_string())?;
    std::fs::write(resources.join("AppIcon.icns"), DEV_ICNS).map_err(|e| e.to_string())?;
    let _ = std::process::Command::new("/usr/bin/touch")
        .arg(app)
        .status();
    Ok(())
}

/// Must match `CFBundleIdentifier` in the generated dev bundle plist and tauri.conf.json.
#[cfg(debug_assertions)]
const DEV_BUNDLE_DEFAULT_NAME: &str = "VibeGrid";
#[cfg(debug_assertions)]
const DEV_BUNDLE_NAME_ENV: &str = "VIBEGRID_DEV_APP_NAME";
#[cfg(debug_assertions)]
const DEV_BUNDLE_ID: &str = "com.vibegrid.desktop";
#[cfg(debug_assertions)]
const DEV_ICNS: &[u8] = include_bytes!("../icons/icon.icns");
#[cfg(debug_assertions)]
fn dev_bundle_dir_name(app_name: &str) -> String {
    format!("{app_name}.app")
}

#[cfg(debug_assertions)]
fn dev_bundle_name_from_env(fallback: &str) -> String {
    std::env::var(DEV_BUNDLE_NAME_ENV)
        .ok()
        .and_then(|value| sanitized_dev_bundle_name(&value))
        .unwrap_or_else(|| fallback.into())
}

#[cfg(debug_assertions)]
fn sanitized_dev_bundle_name(value: &str) -> Option<String> {
    let value = value.trim();
    let mut components = Path::new(value).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(component)), None) if component == OsStr::new(value) => {
            Some(value.into())
        }
        _ => None,
    }
}

#[cfg(debug_assertions)]
fn bundle_name_from_app_path(app: &Path) -> Option<String> {
    (app.extension() == Some(OsStr::new("app")))
        .then(|| app.file_stem())
        .flatten()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .filter(|name| !name.is_empty())
}

#[cfg(debug_assertions)]
fn escape_plist_text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(debug_assertions)]
fn dev_bundle_plist(app_name: &str, version: &str, bundle_version: &str) -> Vec<u8> {
    let app_name = escape_plist_text(app_name);
    let version = escape_plist_text(version);
    let bundle_version = escape_plist_text(bundle_version);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>en</string>
	<key>CFBundleDisplayName</key>
	<string>{app_name}</string>
	<key>CFBundleExecutable</key>
	<string>vibegrid</string>
	<key>CFBundleIconFile</key>
	<string>AppIcon</string>
	<key>CFBundleIdentifier</key>
	<string>com.vibegrid.desktop</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>{app_name}</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>{version}</string>
	<key>CFBundleVersion</key>
	<string>{bundle_version}</string>
	<key>LSMinimumSystemVersion</key>
	<string>13.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
"#
    )
    .into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_bundle_exe_path(app_name: &str) -> (PathBuf, PathBuf) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "vibegrid-macos-tests-{}-{nonce}",
            std::process::id()
        ));
        let app = root.join(app_name);
        let exe = app.join("Contents/MacOS/vibegrid");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(app.join("Contents/Info.plist"), b"plist").unwrap();
        (root, exe)
    }

    #[test]
    fn sanitized_dev_bundle_name_accepts_single_component() {
        assert_eq!(
            sanitized_dev_bundle_name("  VibeGrid Dev  "),
            Some("VibeGrid Dev".into())
        );
    }

    #[test]
    fn sanitized_dev_bundle_name_rejects_invalid_components() {
        for invalid in ["", "   ", ".", "..", "../Other", "/tmp/Other", "Foo/Bar"] {
            assert_eq!(sanitized_dev_bundle_name(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn bundle_name_from_app_path_reads_existing_bundle_name() {
        assert_eq!(
            bundle_name_from_app_path(Path::new("/tmp/VibeGrid Dev.app")),
            Some("VibeGrid Dev".into())
        );
    }

    #[test]
    fn existing_bundle_root_from_exe_rejects_bundle_roots_without_a_usable_name() {
        let (root, exe) = test_bundle_exe_path(".app");
        assert_eq!(existing_bundle_root_from_exe(&exe), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn dev_bundle_plist_uses_the_provided_app_name() {
        let plist = String::from_utf8(dev_bundle_plist("VibeGrid Dev", "1.2.3", "1.2.3")).unwrap();
        assert!(plist.contains("<string>VibeGrid Dev</string>"));
        assert!(!plist.contains("<string>VibeGrid</string>"));
    }
}
