#[cfg(target_os = "macos")]
use serde::Deserialize;
#[cfg(target_os = "macos")]
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use tauri::menu::{
    AboutMetadata, CheckMenuItem, Menu, MenuItem, MenuItemBuilder, MenuItemKind, SubmenuBuilder,
};
#[cfg(target_os = "macos")]
use tauri::Wry;
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "macos")]
#[derive(Deserialize)]
pub struct KeybindingOverride {
    pub(crate) disabled: Option<bool>,
    pub(crate) shortcut: Option<String>,
}

#[cfg(target_os = "macos")]
static AUTOSAVE_ENABLED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
fn set_autosave_menu_checked(app: &AppHandle, enabled: bool) {
    let Some(menu) = app.menu() else {
        return;
    };
    let Some(MenuItemKind::Submenu(file)) = menu.get("file") else {
        return;
    };
    let Some(MenuItemKind::Check(item)) = file.get("toggle_autosave") else {
        return;
    };
    let _ = item.set_checked(enabled);
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn custom_accelerator(shortcut: &str) -> String {
    let mut parts = shortcut.split('+');
    let key = parts.next_back().unwrap_or_default();
    let key = match key {
        value if value.starts_with("Key") => &value[3..],
        value if value.starts_with("Digit") => &value[5..],
        "Equal" => "=",
        "Minus" => "-",
        "Backquote" => "`",
        "BracketLeft" => "[",
        "BracketRight" => "]",
        "Backslash" => "\\",
        "ArrowUp" => "Up",
        "ArrowDown" => "Down",
        "ArrowLeft" => "Left",
        "ArrowRight" => "Right",
        other => other,
    };
    parts
        .map(|part| match part {
            "Command" => "Cmd",
            "Control" => "Ctrl",
            "Option" => "Option",
            "Shift" => "Shift",
            other => other,
        })
        .chain(std::iter::once(key))
        .collect::<Vec<_>>()
        .join("+")
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    app.set_menu(build(app, &HashMap::new(), true)?)?;
    let _ = app;
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn keybindings_set_overrides(
    app: AppHandle,
    overrides: HashMap<String, KeybindingOverride>,
    notes_enabled: Option<bool>,
) -> Result<(), String> {
    let menu = build(&app, &overrides, notes_enabled.unwrap_or(true))
        .map_err(|error| error.to_string())?;
    app.set_menu(menu).map_err(|error| error.to_string())?;
    crate::browser::shortcuts::update_bindings(&overrides);
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn autosave_set_enabled(app: AppHandle, enabled: bool) {
    AUTOSAVE_ENABLED.store(enabled, Ordering::Relaxed);
    set_autosave_menu_checked(&app, enabled);
}

#[cfg(target_os = "macos")]
fn menu_item(
    app: &AppHandle,
    id: &str,
    text: &str,
    accelerator: &str,
    command: &str,
    overrides: &HashMap<String, KeybindingOverride>,
) -> tauri::Result<MenuItem<Wry>> {
    let builder = MenuItemBuilder::with_id(id, text);
    let override_ = overrides.get(command);
    let builder = if override_.and_then(|value| value.disabled).unwrap_or(false) {
        builder
    } else if let Some(shortcut) = override_.and_then(|value| value.shortcut.as_deref()) {
        builder.accelerator(custom_accelerator(shortcut))
    } else {
        builder.accelerator(accelerator)
    };
    builder.build(app)
}

pub fn dispatch(app: &AppHandle, id: &str) {
    match id {
        "help_website" => {
            let _ = open::that("https://vibegrid.dev");
        }
        "help_github" => {
            let _ = open::that("https://github.com/hardbeat920/vibegrid");
        }
        "help_report_bug" => {
            let _ = open::that(
                "https://github.com/hardbeat920/vibegrid/issues/new?template=bug_report.yml",
            );
        }
        "help_request_feature" => {
            let _ = open::that(
                "https://github.com/hardbeat920/vibegrid/issues/new?template=feature_request.yml",
            );
        }
        "new_window" => {
            let _ = crate::window::open_new_window(app);
        }
        #[cfg(target_os = "macos")]
        "toggle_autosave" => {
            let enabled = !AUTOSAVE_ENABLED.fetch_xor(true, Ordering::Relaxed);
            set_autosave_menu_checked(app, enabled);
            let _ = app.emit("toggle_autosave", enabled);
        }
        "quit" => crate::window::request_quit(app),
        "close_other_tabs" | "next_tab" | "prev_tab" | "back_tab" | "forward_tab"
        | "split_right" | "split_down" | "focus_left" | "focus_right" | "focus_up"
        | "focus_down" | "sidebar_opacity" | "open_project" | "go_to_file" | "open_search"
        | "open_inbox" | "open_notes" | "find_in_project" | "find" | "new_terminal"
        | "new_terminal_tab" | "toggle_terminal" | "open_model_picker" | "open_settings" => {
            let _ = app.emit(id, ());
        }
        "crew_open" | "crew_new" | "crew_stop_all" => emit_to_focused(app, id),
        "open_library"
        | "import_conversations"
        | "new_session"
        | "new_tab"
        | "close_tab"
        | "toggle_sidebar"
        | "toggle_session_sidebar"
        | "zoom_in"
        | "zoom_out"
        | "zoom_reset"
        | "reload"
        | "open_command_palette"
        | "close_all_tabs"
        | "check_for_updates"
        | "capture_app_window" => emit_to_focused(app, id),
        _ if id.starts_with("tm_ctx:") => {
            let rest = &id["tm_ctx:".len()..];
            if let Some((action, teammate_id)) = rest.split_once(':') {
                let payload = serde_json::json!({ "action": action, "teammateId": teammate_id });
                let _ = app.emit("teammate-menu-action", payload);
            }
        }
        _ => {}
    }
}

fn emit_to_focused(app: &AppHandle, id: &str) {
    let windows = crate::window::workspace_windows(app);
    let target = windows
        .iter()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| {
            windows
                .iter()
                .find(|window| window.is_visible().unwrap_or(false))
        })
        .or(windows.first());
    match target {
        Some(window) => {
            let _ = app.emit_to(window.label(), id, ());
        }
        None => {
            let _ = app.emit(id, ());
        }
    }
}

#[cfg(target_os = "macos")]
fn build(
    app: &AppHandle,
    overrides: &HashMap<String, KeybindingOverride>,
    notes_enabled: bool,
) -> tauri::Result<Menu<Wry>> {
    let open_settings = menu_item(
        app,
        "open_settings",
        "Settings…",
        "CmdOrCtrl+,",
        "App: Settings",
        overrides,
    )?;
    let check_for_updates =
        MenuItemBuilder::with_id("check_for_updates", "Check for Updates…").build(app)?;
    let new_window = menu_item(
        app,
        "new_window",
        "New Window",
        "CmdOrCtrl+Shift+N",
        "App: New Window",
        overrides,
    )?;
    let open_project = menu_item(
        app,
        "open_project",
        "Open Project…",
        "CmdOrCtrl+O",
        "App: Open Project",
        overrides,
    )?;
    let go_to_file = menu_item(
        app,
        "go_to_file",
        "Go to File…",
        "CmdOrCtrl+P",
        "App: Go to File",
        overrides,
    )?;
    let command_palette = menu_item(
        app,
        "open_command_palette",
        "Command Palette…",
        "CmdOrCtrl+Shift+P",
        "App: Command Palette",
        overrides,
    )?;
    let open_search = menu_item(
        app,
        "open_search",
        "Search…",
        "CmdOrCtrl+K",
        "App: Search",
        overrides,
    )?;
    let open_inbox = menu_item(
        app,
        "open_inbox",
        "PRs",
        "CmdOrCtrl+Shift+I",
        "App: Inbox",
        overrides,
    )?;
    let open_notes = menu_item(
        app,
        "open_notes",
        "Notes",
        "CmdOrCtrl+Shift+O",
        "App: Notes",
        overrides,
    )?;
    let new_session = menu_item(
        app,
        "new_session",
        "New Session",
        "CmdOrCtrl+N",
        "Session: New",
        overrides,
    )?;
    let new_tab = menu_item(
        app,
        "new_tab",
        "New Tab",
        "CmdOrCtrl+T",
        "Tab: New",
        overrides,
    )?;
    let new_terminal = menu_item(
        app,
        "new_terminal",
        "New Terminal",
        "CmdOrCtrl+`",
        "Terminal: New",
        overrides,
    )?;
    let new_terminal_tab = menu_item(
        app,
        "new_terminal_tab",
        "New Terminal Tab",
        "CmdOrCtrl+Shift+`",
        "Terminal: New Tab",
        overrides,
    )?;
    let toggle_terminal = menu_item(
        app,
        "toggle_terminal",
        "Toggle Terminal",
        "CmdOrCtrl+J",
        "Terminal: Toggle Dock",
        overrides,
    )?;
    let split_right = menu_item(
        app,
        "split_right",
        "Split Pane Right",
        "CmdOrCtrl+D",
        "Pane: Split Right",
        overrides,
    )?;
    let split_down = menu_item(
        app,
        "split_down",
        "Split Pane Down",
        "CmdOrCtrl+Shift+D",
        "Pane: Split Down",
        overrides,
    )?;
    let close_tab = menu_item(
        app,
        "close_tab",
        "Close Pane",
        "CmdOrCtrl+W",
        "Pane: Close",
        overrides,
    )?;
    let close_other_tabs = menu_item(
        app,
        "close_other_tabs",
        "Close Other Tabs",
        "CmdOrCtrl+Alt+T",
        "Tab: Close Others",
        overrides,
    )?;
    let close_all_tabs = menu_item(
        app,
        "close_all_tabs",
        "Close All Tabs",
        "CmdOrCtrl+Shift+W",
        "Tab: Close All",
        overrides,
    )?;
    let next_tab = menu_item(
        app,
        "next_tab",
        "Next Tab",
        "CmdOrCtrl+Shift+]",
        "Tab: Next",
        overrides,
    )?;
    let prev_tab = menu_item(
        app,
        "prev_tab",
        "Previous Tab",
        "CmdOrCtrl+Shift+[",
        "Tab: Previous",
        overrides,
    )?;
    let back_tab = menu_item(
        app,
        "back_tab",
        "Go Back",
        "CmdOrCtrl+[",
        "Tab: Back",
        overrides,
    )?;
    let forward_tab = menu_item(
        app,
        "forward_tab",
        "Go Forward",
        "CmdOrCtrl+]",
        "Tab: Forward",
        overrides,
    )?;

    let focus_left = menu_item(
        app,
        "focus_left",
        "Focus Pane Left",
        "CmdOrCtrl+Alt+Left",
        "Pane: Focus Left",
        overrides,
    )?;
    let focus_right = menu_item(
        app,
        "focus_right",
        "Focus Pane Right",
        "CmdOrCtrl+Alt+Right",
        "Pane: Focus Right",
        overrides,
    )?;
    let focus_up = menu_item(
        app,
        "focus_up",
        "Focus Pane Up",
        "CmdOrCtrl+Alt+Up",
        "Pane: Focus Up",
        overrides,
    )?;
    let focus_down = menu_item(
        app,
        "focus_down",
        "Focus Pane Down",
        "CmdOrCtrl+Alt+Down",
        "Pane: Focus Down",
        overrides,
    )?;

    let toggle_sidebar = menu_item(
        app,
        "toggle_sidebar",
        "Toggle Sidebar",
        "CmdOrCtrl+B",
        "App: Toggle Sidebar",
        overrides,
    )?;
    let toggle_session_sidebar = menu_item(
        app,
        "toggle_session_sidebar",
        "Toggle Session Sidebar",
        "CmdOrCtrl+Shift+B",
        "App: Toggle Session Sidebar",
        overrides,
    )?;
    let open_model_picker = menu_item(
        app,
        "open_model_picker",
        "Switch Model…",
        "CmdOrCtrl+.",
        "App: Switch Model",
        overrides,
    )?;
    let sidebar_opacity =
        MenuItemBuilder::with_id("sidebar_opacity", "Sidebar Appearance…").build(app)?;
    let capture_app_window =
        MenuItemBuilder::with_id("capture_app_window", "Capture App Window").build(app)?;
    let zoom_in = MenuItemBuilder::with_id("zoom_in", "Zoom In").build(app)?;
    let zoom_out = MenuItemBuilder::with_id("zoom_out", "Zoom Out").build(app)?;
    let zoom_reset = MenuItemBuilder::with_id("zoom_reset", "Reset Zoom").build(app)?;
    let reload = menu_item(
        app,
        "reload",
        "Reload",
        "CmdOrCtrl+Shift+R",
        "View: Reload",
        overrides,
    )?;
    let find = menu_item(
        app,
        "find",
        "Find",
        "CmdOrCtrl+F",
        "Editor: Find",
        overrides,
    )?;

    let find_in_project = menu_item(
        app,
        "find_in_project",
        "Find in Files…",
        "CmdOrCtrl+Shift+F",
        "App: Find in Files",
        overrides,
    )?;
    let autosave = CheckMenuItem::with_id(
        app,
        "toggle_autosave",
        "Autosave",
        true,
        AUTOSAVE_ENABLED.load(Ordering::Relaxed),
        None::<&str>,
    )?;

    let crew_open = menu_item(
        app,
        "crew_open",
        "Open Crew",
        "Alt+CmdOrCtrl+B",
        "Crew: Open",
        overrides,
    )?;
    let crew_new = MenuItemBuilder::with_id("crew_new", "New Teammate…").build(app)?;
    let crew_stop_all = MenuItemBuilder::with_id("crew_stop_all", "Stop All…").build(app)?;
    let crew_menu = SubmenuBuilder::with_id(app, "crew_menu", "Crew")
        .item(&crew_open)
        .item(&crew_new)
        .separator()
        .item(&crew_stop_all)
        .build()?;

    let import =
        MenuItemBuilder::with_id("import_conversations", "Import Conversations…").build(app)?;
    let library = MenuItemBuilder::with_id("open_library", "Library").build(app)?;
    let file = SubmenuBuilder::with_id(app, "file", "File")
        .item(&new_window)
        .item(&open_project)
        .item(&import)
        .item(&open_search)
        .item(&go_to_file)
        .item(&command_palette)
        .item(&find_in_project)
        .separator()
        .item(&autosave)
        .separator()
        .item(&new_session)
        .item(&new_tab)
        .item(&new_terminal)
        .item(&new_terminal_tab)
        .item(&split_right)
        .item(&split_down)
        .item(&close_tab)
        .item(&close_other_tabs)
        .item(&close_all_tabs)
        .separator()
        .item(&prev_tab)
        .item(&next_tab)
        .item(&back_tab)
        .item(&forward_tab)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&toggle_sidebar)
        .item(&toggle_session_sidebar)
        .item(&open_inbox);
    let view = if notes_enabled {
        view.item(&open_notes)
    } else {
        view
    };
    let view = view
        .item(&library)
        .item(&toggle_terminal)
        .item(&open_model_picker)
        .item(&capture_app_window)
        .separator()
        .item(&focus_left)
        .item(&focus_right)
        .item(&focus_up)
        .item(&focus_down)
        .separator()
        .item(&zoom_in)
        .item(&zoom_out)
        .item(&zoom_reset)
        .item(&reload)
        .separator()
        .item(&sidebar_opacity)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&find)
        .build()?;

    #[cfg(target_os = "macos")]
    {
        let quit = MenuItemBuilder::with_id("quit", "Quit VibeGrid")
            .accelerator("CmdOrCtrl+Q")
            .build(app)?;
        let app_menu = SubmenuBuilder::new(app, "VibeGrid")
            .about(Some(AboutMetadata::default()))
            .separator()
            .item(&open_settings)
            .item(&check_for_updates)
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&quit)
            .build()?;
        // EXTERNAL(macOS / Tauri): Tauri registers the Window submenu via
        // `NSApp.setWindowsMenu:`, which throws on macOS 12 and aborts at launch if the submenu
        // is empty.
        let window_menu = SubmenuBuilder::with_id(app, tauri::menu::WINDOW_SUBMENU_ID, "Window")
            .minimize()
            .maximize()
            .build()?;
        let website = MenuItemBuilder::with_id("help_website", "VibeGrid Website").build(app)?;
        let github = MenuItemBuilder::with_id("help_github", "View on GitHub").build(app)?;
        let report_bug = MenuItemBuilder::with_id("help_report_bug", "Report a Bug…").build(app)?;
        let request_feature =
            MenuItemBuilder::with_id("help_request_feature", "Request a Feature…").build(app)?;
        let help = SubmenuBuilder::with_id(app, tauri::menu::HELP_SUBMENU_ID, "Help")
            .item(&website)
            .item(&github)
            .separator()
            .item(&report_bug)
            .item(&request_feature)
            .build()?;
        return Menu::with_items(
            app,
            &[
                &app_menu,
                &file,
                &edit,
                &view,
                &crew_menu,
                &window_menu,
                &help,
            ],
        );
    }

    #[allow(unreachable_code)]
    Menu::with_items(app, &[&file, &edit, &view, &crew_menu])
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextMenuEntry {
    pub id: String,
    pub label: String,
    pub kind: Option<String>,
    pub enabled: Option<bool>,
}

#[tauri::command]
pub fn teammates_popup_context_menu(
    window: tauri::Window,
    x: f64,
    y: f64,
    items: Vec<ContextMenuEntry>,
) -> Result<bool, String> {
    use tauri::menu::{ContextMenu, MenuBuilder, MenuItemBuilder};
    let mut builder = MenuBuilder::new(&window);
    for item in items {
        if item.kind.as_deref() == Some("separator") {
            builder = builder.separator();
        } else {
            let mi = MenuItemBuilder::with_id(format!("tm_ctx:{}", item.id), item.label)
                .enabled(item.enabled.unwrap_or(true))
                .build(&window)
                .map_err(|e| e.to_string())?;
            builder = builder.item(&mi);
        }
    }
    let menu = builder.build().map_err(|e| e.to_string())?;
    menu.popup_at(window, tauri::LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn sanitize_crew_menu_label(value: &str, fallback: &str, max_chars: usize) -> String {
    let collapsed = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return fallback.to_string();
    }
    collapsed.chars().take(max_chars).collect()
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn crew_menu_labels(open_name: Option<&str>) -> (String, String) {
    let open = match open_name {
        Some(name) => sanitize_crew_menu_label(name, "Crew", 48),
        None => "Crew".to_string(),
    };
    (format!("Open {open}"), "New Teammate…".to_string())
}

#[cfg(target_os = "macos")]
fn apply_crew_menu_labels(app: &AppHandle, open_label: &str, new_label: &str) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    let Some(MenuItemKind::Submenu(submenu)) = menu.get("crew_menu") else {
        return Ok(());
    };
    let (default_open, default_new) = crew_menu_labels(None);
    if let Some(MenuItemKind::MenuItem(item)) = submenu.get("crew_open") {
        item.set_text(sanitize_crew_menu_label(open_label, &default_open, 72))?;
    }
    if let Some(MenuItemKind::MenuItem(item)) = submenu.get("crew_new") {
        item.set_text(sanitize_crew_menu_label(new_label, &default_new, 72))?;
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn apply_crew_menu_labels(
    _app: &AppHandle,
    _open_label: &str,
    _new_label: &str,
) -> tauri::Result<()> {
    Ok(())
}

#[tauri::command]
pub fn crew_menu_set_labels(
    app: AppHandle,
    open_label: String,
    new_label: String,
) -> Result<(), String> {
    apply_crew_menu_labels(&app, &open_label, &new_label).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{crew_menu_labels, sanitize_crew_menu_label};

    #[test]
    fn crew_menu_labels_default_and_named_teammate() {
        assert_eq!(
            crew_menu_labels(None),
            ("Open Crew".to_string(), "New Teammate…".to_string())
        );
        assert_eq!(
            crew_menu_labels(Some("  Backend   Owl ")).0,
            "Open Backend Owl".to_string()
        );
        assert_eq!(crew_menu_labels(Some("   ")).0, "Open Crew".to_string());
    }

    #[test]
    fn crew_menu_label_sanitizer_bounds_length_and_falls_back() {
        let long = "A".repeat(100);
        assert_eq!(
            sanitize_crew_menu_label(&long, "Open Crew", 20)
                .chars()
                .count(),
            20
        );
        assert_eq!(
            sanitize_crew_menu_label(" \n\t ", "New Teammate…", 20),
            "New Teammate…".to_string()
        );
    }
}
