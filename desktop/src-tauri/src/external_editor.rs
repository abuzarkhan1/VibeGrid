use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

#[cfg(target_os = "macos")]
use crate::dirs_home;
use crate::{fs::expand_home, harness};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LaunchStyle {
    DirectPath,
    Goto,
    LineColumn,
    TerminalWorkingDirectory,
}

#[derive(Debug, PartialEq, Eq)]
struct LaunchTarget {
    raw: String,
    path: PathBuf,
    line: Option<u32>,
    column: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalEditor {
    id: &'static str,
    name: &'static str,
}

struct EditorDefinition {
    id: &'static str,
    name: &'static str,
    commands: &'static [&'static str],
    launch_style: LaunchStyle,
    #[cfg(target_os = "macos")]
    mac_apps: &'static [&'static str],
    #[cfg(windows)]
    windows_paths: &'static [(&'static str, &'static str)],
}

const EDITORS: &[EditorDefinition] = &[
    EditorDefinition {
        id: "cursor",
        name: "Cursor",
        commands: &["cursor"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Cursor"],
        #[cfg(windows)]
        windows_paths: &[
            ("LOCALAPPDATA", "Programs/cursor/Cursor.exe"),
            ("ProgramFiles", "Cursor/Cursor.exe"),
            ("ProgramFiles(x86)", "Cursor/Cursor.exe"),
        ],
    },
    EditorDefinition {
        id: "trae",
        name: "Trae",
        commands: &["trae"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Trae"],
        #[cfg(windows)]
        windows_paths: &[("LOCALAPPDATA", "Programs/Trae/Trae.exe")],
    },
    EditorDefinition {
        id: "vscode",
        name: "VS Code",
        commands: &["code"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Visual Studio Code"],
        #[cfg(windows)]
        windows_paths: &[
            ("LOCALAPPDATA", "Programs/Microsoft VS Code/Code.exe"),
            ("ProgramFiles", "Microsoft VS Code/Code.exe"),
            ("ProgramFiles(x86)", "Microsoft VS Code/Code.exe"),
        ],
    },
    EditorDefinition {
        id: "vscode-insiders",
        name: "VS Code Insiders",
        commands: &["code-insiders"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Visual Studio Code - Insiders"],
        #[cfg(windows)]
        windows_paths: &[
            (
                "LOCALAPPDATA",
                "Programs/Microsoft VS Code Insiders/Code - Insiders.exe",
            ),
            (
                "ProgramFiles",
                "Microsoft VS Code Insiders/Code - Insiders.exe",
            ),
            (
                "ProgramFiles(x86)",
                "Microsoft VS Code Insiders/Code - Insiders.exe",
            ),
        ],
    },
    EditorDefinition {
        id: "vscodium",
        name: "VSCodium",
        commands: &["codium"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["VSCodium"],
        #[cfg(windows)]
        windows_paths: &[
            ("LOCALAPPDATA", "Programs/VSCodium/VSCodium.exe"),
            ("ProgramFiles", "VSCodium/VSCodium.exe"),
            ("ProgramFiles(x86)", "VSCodium/VSCodium.exe"),
        ],
    },
    EditorDefinition {
        id: "zed",
        name: "Zed",
        commands: &["zed", "zeditor"],
        launch_style: LaunchStyle::DirectPath,
        #[cfg(target_os = "macos")]
        mac_apps: &["Zed", "Zed Preview"],
        #[cfg(windows)]
        windows_paths: &[
            ("LOCALAPPDATA", "Programs/Zed/Zed.exe"),
            ("ProgramFiles", "Zed/Zed.exe"),
        ],
    },
    EditorDefinition {
        id: "windsurf",
        name: "Windsurf",
        commands: &["windsurf"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Windsurf"],
        #[cfg(windows)]
        windows_paths: &[
            ("LOCALAPPDATA", "Programs/Windsurf/Windsurf.exe"),
            ("ProgramFiles", "Windsurf/Windsurf.exe"),
        ],
    },
    EditorDefinition {
        id: "sublime",
        name: "Sublime Text",
        commands: &["subl", "sublime_text"],
        launch_style: LaunchStyle::DirectPath,
        #[cfg(target_os = "macos")]
        mac_apps: &["Sublime Text"],
        #[cfg(windows)]
        windows_paths: &[
            ("ProgramFiles", "Sublime Text/sublime_text.exe"),
            ("ProgramFiles(x86)", "Sublime Text/sublime_text.exe"),
        ],
    },
    EditorDefinition {
        id: "antigravity",
        name: "Antigravity",
        commands: &["agy"],
        launch_style: LaunchStyle::Goto,
        #[cfg(target_os = "macos")]
        mac_apps: &["Antigravity"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "ghostty",
        name: "Ghostty",
        commands: &["ghostty"],
        launch_style: LaunchStyle::TerminalWorkingDirectory,
        #[cfg(target_os = "macos")]
        mac_apps: &["Ghostty"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "muxy",
        name: "Muxy",
        commands: &["muxy"],
        launch_style: LaunchStyle::TerminalWorkingDirectory,
        #[cfg(target_os = "macos")]
        mac_apps: &["Muxy"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "terminal",
        name: "Terminal",
        commands: &[
            "wt",
            "gnome-terminal",
            "kgx",
            "konsole",
            "xfce4-terminal",
            "tilix",
            "terminator",
            "x-terminal-emulator",
            "kitty",
            "alacritty",
            "wezterm",
            "cmd",
            "powershell",
            "pwsh",
        ],
        launch_style: LaunchStyle::TerminalWorkingDirectory,
        #[cfg(target_os = "macos")]
        mac_apps: &["Terminal"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "iterm",
        name: "iTerm",
        commands: &["iterm2"],
        launch_style: LaunchStyle::TerminalWorkingDirectory,
        #[cfg(target_os = "macos")]
        mac_apps: &["iTerm"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "warp",
        name: "Warp",
        commands: &["warp"],
        launch_style: LaunchStyle::TerminalWorkingDirectory,
        #[cfg(target_os = "macos")]
        mac_apps: &["Warp"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "xcode",
        name: "Xcode",
        commands: &["xed"],
        launch_style: LaunchStyle::DirectPath,
        #[cfg(target_os = "macos")]
        mac_apps: &["Xcode"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "idea",
        name: "IntelliJ IDEA",
        commands: &["idea", "idea64", "idea.sh", "intellij-idea"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &[
            "IntelliJ IDEA",
            "IntelliJ IDEA Ultimate",
            "IntelliJ IDEA Community Edition",
            "IntelliJ IDEA CE",
        ],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "webstorm",
        name: "WebStorm",
        commands: &["webstorm", "wstorm", "webstorm64", "webstorm.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["WebStorm"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "pycharm",
        name: "PyCharm",
        commands: &[
            "pycharm",
            "charm",
            "pycharm64",
            "pycharm.sh",
            "pycharm-professional",
        ],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["PyCharm", "PyCharm Professional", "PyCharm CE"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "phpstorm",
        name: "PhpStorm",
        commands: &["phpstorm", "pstorm", "phpstorm64", "phpstorm.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["PhpStorm"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "goland",
        name: "GoLand",
        commands: &["goland", "goland64", "goland.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["GoLand"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "clion",
        name: "CLion",
        commands: &["clion", "clion64", "clion.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["CLion"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "rider",
        name: "Rider",
        commands: &["rider", "rider64", "rider.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["Rider"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "rubymine",
        name: "RubyMine",
        commands: &["rubymine", "mine", "rubymine64", "rubymine.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["RubyMine"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "datagrip",
        name: "DataGrip",
        commands: &["datagrip", "datagrip64", "datagrip.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["DataGrip"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "rustrover",
        name: "RustRover",
        commands: &["rustrover", "rustrover64", "rustrover.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["RustRover"],
        #[cfg(windows)]
        windows_paths: &[],
    },
    EditorDefinition {
        id: "android-studio",
        name: "Android Studio",
        commands: &["studio", "android-studio", "studio.sh"],
        launch_style: LaunchStyle::LineColumn,
        #[cfg(target_os = "macos")]
        mac_apps: &["Android Studio"],
        #[cfg(windows)]
        windows_paths: &[],
    },
];

enum EditorLauncher {
    Command(PathBuf),
    #[cfg(target_os = "macos")]
    MacApp(PathBuf),
}

fn definition(id: &str) -> Option<&'static EditorDefinition> {
    EDITORS.iter().find(|editor| editor.id == id)
}

/// Split a `path` or `path:line[:column]` target without breaking Windows
/// drive letters: only numeric trailing segments count as a position.
fn parse_target(raw: &str) -> LaunchTarget {
    let mut path_text = raw;
    let mut line = None;
    let mut column = None;
    if let Some((head, tail)) = path_text.rsplit_once(':') {
        if let Ok(value) = tail.parse::<u32>() {
            if let Some((head_of_head, tail_of_head)) = head.rsplit_once(':') {
                if let Ok(line_value) = tail_of_head.parse::<u32>() {
                    line = Some(line_value);
                    column = Some(value);
                    path_text = head_of_head;
                } else {
                    line = Some(value);
                    path_text = head;
                }
            } else {
                line = Some(value);
                path_text = head;
            }
        }
    }
    LaunchTarget {
        raw: raw.to_string(),
        path: PathBuf::from(path_text),
        line,
        column,
    }
}

fn normalize_command_name(command: &str) -> String {
    let file_name = command.rsplit(['/', '\\']).next().unwrap_or(command);
    let lower = file_name.to_ascii_lowercase();
    for suffix in [".bat", ".cmd", ".com", ".exe"] {
        if let Some(stripped) = lower.strip_suffix(suffix) {
            return stripped.to_string();
        }
    }
    lower
}

fn terminal_working_directory(target: &LaunchTarget) -> PathBuf {
    if target.path.is_dir() {
        return target.path.clone();
    }
    if target.path.exists() {
        return target
            .path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| target.path.clone());
    }
    if target.path.extension().is_some() {
        return target
            .path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| target.path.clone());
    }
    target.path.clone()
}

fn terminal_arguments(command: &str, directory: &Path) -> Vec<String> {
    let directory = directory.to_string_lossy().into_owned();
    match normalize_command_name(command).as_str() {
        "wt" => vec!["-d".to_string(), directory],
        "cmd" => vec![
            "/K".to_string(),
            "cd".to_string(),
            "/d".to_string(),
            directory,
        ],
        "powershell" | "pwsh" => vec![
            "-NoExit".to_string(),
            "-Command".to_string(),
            format!(
                "Set-Location -LiteralPath '{}'",
                directory.replace('\'', "''")
            ),
        ],
        "konsole" => vec!["--workdir".to_string(), directory],
        "kitty" => vec!["--directory".to_string(), directory],
        "wezterm" => vec!["start".to_string(), "--cwd".to_string(), directory],
        // Muxy's CLI opens a project from a bare path.
        "muxy" => vec![directory],
        _ => vec![format!("--working-directory={directory}")],
    }
}

fn command_arguments(style: LaunchStyle, target: &LaunchTarget, command: &str) -> Vec<String> {
    match style {
        LaunchStyle::DirectPath => vec![target.raw.clone()],
        LaunchStyle::Goto => {
            if target.line.is_some() {
                vec!["--goto".to_string(), target.raw.clone()]
            } else {
                vec![target.raw.clone()]
            }
        }
        LaunchStyle::LineColumn => match target.line {
            Some(line) => {
                let mut args = vec!["--line".to_string(), line.to_string()];
                if let Some(column) = target.column {
                    args.push("--column".to_string());
                    args.push(column.to_string());
                }
                args.push(target.path.to_string_lossy().into_owned());
                args
            }
            None => vec![target.raw.clone()],
        },
        LaunchStyle::TerminalWorkingDirectory => {
            terminal_arguments(command, &terminal_working_directory(target))
        }
    }
}

#[cfg(target_os = "macos")]
fn mac_app_search_paths(app_name: &str) -> Vec<PathBuf> {
    let bundle = if app_name.ends_with(".app") {
        app_name.to_string()
    } else {
        format!("{app_name}.app")
    };
    let mut paths = Vec::new();
    if let Some(home) = dirs_home() {
        let home = PathBuf::from(home);
        paths.push(home.join("Applications").join(&bundle));
        paths.push(home.join("Applications/JetBrains Toolbox").join(&bundle));
    }
    for root in [
        "/Applications",
        "/Applications/Utilities",
        "/Applications/JetBrains Toolbox",
        "/System/Applications",
        "/System/Applications/Utilities",
    ] {
        paths.push(Path::new(root).join(&bundle));
    }
    paths
}

#[cfg(target_os = "macos")]
fn installed_mac_app(editor: &EditorDefinition) -> Option<PathBuf> {
    editor.mac_apps.iter().find_map(|name| {
        mac_app_search_paths(name)
            .into_iter()
            .find(|path| path.is_dir())
    })
}

#[cfg(windows)]
fn installed_windows_app(editor: &EditorDefinition) -> Option<PathBuf> {
    editor
        .windows_paths
        .iter()
        .find_map(|(variable, relative)| {
            let root = std::env::var_os(variable)?;
            let path = PathBuf::from(root).join(relative);
            path.is_file().then_some(path)
        })
}

#[cfg(target_os = "macos")]
fn mac_open_arguments(editor: &EditorDefinition, app: &Path, target: &LaunchTarget) -> Vec<String> {
    let mut args = vec!["-a".to_string(), app.to_string_lossy().into_owned()];
    match editor.launch_style {
        LaunchStyle::TerminalWorkingDirectory => {
            let directory = terminal_working_directory(target);
            if editor.id == "ghostty" {
                args.push("--args".to_string());
                args.push(format!("--working-directory={}", directory.display()));
            } else {
                args.push(directory.to_string_lossy().into_owned());
            }
        }
        LaunchStyle::LineColumn => {
            if target.line.is_some() {
                args.push("--args".to_string());
                args.extend(command_arguments(
                    LaunchStyle::LineColumn,
                    target,
                    editor.commands[0],
                ));
            } else {
                args.push(target.raw.clone());
            }
        }
        LaunchStyle::Goto => {
            if target.line.is_some() {
                args.push("--args".to_string());
                args.push("--goto".to_string());
                args.push(target.raw.clone());
            } else {
                args.push(target.raw.clone());
            }
        }
        LaunchStyle::DirectPath => {
            // `open -a` cannot resolve a `path:line:col` string as a file;
            // position the file only through the editor's CLI, which is
            // preferred for positioned targets before this fallback runs.
            args.push(target.path.to_string_lossy().into_owned());
        }
    }
    args
}

fn resolve_editor(editor: &EditorDefinition) -> Option<EditorLauncher> {
    #[cfg(target_os = "macos")]
    if let Some(path) = installed_mac_app(editor) {
        return Some(EditorLauncher::MacApp(path));
    }

    #[cfg(windows)]
    if let Some(path) = installed_windows_app(editor) {
        return Some(EditorLauncher::Command(path));
    }

    editor
        .commands
        .iter()
        .find_map(|command| harness::resolve_gui_binary(command))
        .map(EditorLauncher::Command)
}

fn installed_editors_sync() -> Vec<ExternalEditor> {
    EDITORS
        .iter()
        .filter(|editor| resolve_editor(editor).is_some())
        .map(|editor| ExternalEditor {
            id: editor.id,
            name: editor.name,
        })
        .collect()
}

#[tauri::command(async)]
pub async fn list_external_editors() -> Result<Vec<ExternalEditor>, String> {
    tauri::async_runtime::spawn_blocking(installed_editors_sync)
        .await
        .map_err(|error| error.to_string())
}

fn launch_editor_sync(editor_id: &str, target: &str) -> Result<(), String> {
    let editor = definition(editor_id).ok_or_else(|| "Unknown external editor.".to_string())?;
    let target = parse_target(target);
    let target_path = expand_home(&target.path.to_string_lossy());
    let target = LaunchTarget {
        raw: target.raw,
        path: target_path,
        line: target.line,
        column: target.column,
    };
    if !target.path.exists() {
        return Err(format!("{} does not exist.", target.path.display()));
    }
    let launcher =
        resolve_editor(editor).ok_or_else(|| format!("{} is no longer installed.", editor.name))?;

    #[cfg(target_os = "macos")]
    let mut command = match launcher {
        EditorLauncher::MacApp(app) => {
            // Positioned launches need the editor's CLI: `open -a` only hands
            // the app a path, while the CLI understands --goto/--line.
            let needs_cli = target.line.is_some()
                && matches!(
                    editor.launch_style,
                    LaunchStyle::Goto | LaunchStyle::LineColumn
                );
            let cli = needs_cli
                .then(|| {
                    editor
                        .commands
                        .iter()
                        .find_map(|command| harness::resolve_gui_binary(command))
                })
                .flatten();
            match cli {
                Some(program) => {
                    let name = program.to_string_lossy().into_owned();
                    let mut command = Command::new(program);
                    command.args(command_arguments(editor.launch_style, &target, &name));
                    command
                }
                None => {
                    let mut command = Command::new("/usr/bin/open");
                    command.args(mac_open_arguments(editor, &app, &target));
                    command
                }
            }
        }
        EditorLauncher::Command(program) => {
            let name = program.to_string_lossy().into_owned();
            let mut command = Command::new(program);
            command.args(command_arguments(editor.launch_style, &target, &name));
            command
        }
    };

    #[cfg(not(target_os = "macos"))]
    let mut command = match launcher {
        EditorLauncher::Command(program) => {
            let name = program.to_string_lossy().into_owned();
            let mut command = Command::new(program);
            command.args(command_arguments(editor.launch_style, &target, &name));
            command
        }
    };

    harness::apply_gui_env(&mut command);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open {}: {error}", editor.name))
}

#[tauri::command(async)]
pub async fn open_in_external_editor(editor_id: String, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || launch_editor_sync(&editor_id, &target))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXPECTED_EDITOR_IDS: &[&str] = &[
        "cursor",
        "trae",
        "vscode",
        "vscode-insiders",
        "vscodium",
        "zed",
        "windsurf",
        "sublime",
        "antigravity",
        "ghostty",
        "muxy",
        "terminal",
        "iterm",
        "warp",
        "xcode",
        "idea",
        "webstorm",
        "pycharm",
        "phpstorm",
        "goland",
        "clion",
        "rider",
        "rubymine",
        "datagrip",
        "rustrover",
        "android-studio",
    ];

    #[test]
    fn editor_ids_and_names_are_unique() {
        let mut ids = std::collections::HashSet::new();
        let mut names = std::collections::HashSet::new();
        for editor in EDITORS {
            assert!(ids.insert(editor.id), "duplicate editor id: {}", editor.id);
            assert!(
                names.insert(editor.name),
                "duplicate editor name: {}",
                editor.name
            );
            assert!(!editor.commands.is_empty());
        }
    }

    #[test]
    fn catalog_covers_the_supported_editors() {
        let ids: Vec<&str> = EDITORS.iter().map(|editor| editor.id).collect();
        assert_eq!(ids, EXPECTED_EDITOR_IDS);
    }

    #[test]
    fn each_editor_family_gets_its_launch_style() {
        let style = |id: &str| definition(id).expect(id).launch_style;
        assert_eq!(style("vscode"), LaunchStyle::Goto);
        assert_eq!(style("cursor"), LaunchStyle::Goto);
        assert_eq!(style("trae"), LaunchStyle::Goto);
        assert_eq!(style("zed"), LaunchStyle::DirectPath);
        assert_eq!(style("sublime"), LaunchStyle::DirectPath);
        assert_eq!(style("xcode"), LaunchStyle::DirectPath);
        assert_eq!(style("idea"), LaunchStyle::LineColumn);
        assert_eq!(style("android-studio"), LaunchStyle::LineColumn);
        assert_eq!(style("ghostty"), LaunchStyle::TerminalWorkingDirectory);
        assert_eq!(style("terminal"), LaunchStyle::TerminalWorkingDirectory);
        assert_eq!(style("iterm"), LaunchStyle::TerminalWorkingDirectory);
        assert_eq!(style("warp"), LaunchStyle::TerminalWorkingDirectory);
        assert_eq!(style("muxy"), LaunchStyle::TerminalWorkingDirectory);
    }

    #[test]
    fn parses_file_targets_with_an_optional_position() {
        assert_eq!(
            parse_target("/repo/src/a.ts"),
            LaunchTarget {
                raw: "/repo/src/a.ts".to_string(),
                path: PathBuf::from("/repo/src/a.ts"),
                line: None,
                column: None,
            }
        );

        let line_only = parse_target("/repo/src/a.ts:12");
        assert_eq!(line_only.path, PathBuf::from("/repo/src/a.ts"));
        assert_eq!(line_only.line, Some(12));
        assert_eq!(line_only.column, None);

        let position = parse_target("/repo/src/a.ts:12:3");
        assert_eq!(position.path, PathBuf::from("/repo/src/a.ts"));
        assert_eq!(position.line, Some(12));
        assert_eq!(position.column, Some(3));
        assert_eq!(position.raw, "/repo/src/a.ts:12:3");

        let windows = parse_target("C:\\repo\\src\\a.ts:12:3");
        assert_eq!(windows.path, PathBuf::from("C:\\repo\\src\\a.ts"));
        assert_eq!(windows.line, Some(12));
        assert_eq!(windows.column, Some(3));

        let not_a_position = parse_target("/repo/notes:final");
        assert_eq!(not_a_position.path, PathBuf::from("/repo/notes:final"));
        assert_eq!(not_a_position.line, None);
    }

    #[test]
    fn goto_editors_receive_the_raw_target() {
        let positioned = parse_target("/repo/a.ts:12:3");
        assert_eq!(
            command_arguments(LaunchStyle::Goto, &positioned, "code"),
            ["--goto", "/repo/a.ts:12:3"]
        );
        let plain = parse_target("/repo/src");
        assert_eq!(
            command_arguments(LaunchStyle::Goto, &plain, "code"),
            ["/repo/src"]
        );
    }

    #[test]
    fn line_column_editors_split_the_position() {
        let positioned = parse_target("/repo/a.ts:12:3");
        assert_eq!(
            command_arguments(LaunchStyle::LineColumn, &positioned, "idea"),
            ["--line", "12", "--column", "3", "/repo/a.ts"]
        );
        let line_only = parse_target("/repo/a.ts:12");
        assert_eq!(
            command_arguments(LaunchStyle::LineColumn, &line_only, "idea"),
            ["--line", "12", "/repo/a.ts"]
        );
        let plain = parse_target("/repo/src");
        assert_eq!(
            command_arguments(LaunchStyle::LineColumn, &plain, "idea"),
            ["/repo/src"]
        );
    }

    #[test]
    fn direct_path_editors_receive_the_raw_target() {
        let target = parse_target("/repo/a.ts");
        assert_eq!(
            command_arguments(LaunchStyle::DirectPath, &target, "subl"),
            ["/repo/a.ts"]
        );
    }

    #[test]
    fn terminal_arguments_follow_the_terminal_command() {
        let directory = parse_target("/repo");
        let args = |command: &str| {
            command_arguments(LaunchStyle::TerminalWorkingDirectory, &directory, command)
        };
        assert_eq!(args("wt"), ["-d", "/repo"]);
        assert_eq!(args("cmd"), ["/K", "cd", "/d", "/repo"]);
        assert_eq!(
            args("powershell"),
            ["-NoExit", "-Command", "Set-Location -LiteralPath '/repo'"]
        );
        assert_eq!(args("wezterm"), ["start", "--cwd", "/repo"]);
        assert_eq!(args("kitty"), ["--directory", "/repo"]);
        assert_eq!(args("konsole"), ["--workdir", "/repo"]);
        assert_eq!(args("muxy"), ["/repo"]);
        assert_eq!(args("ghostty"), ["--working-directory=/repo"]);
        assert_eq!(args("x-terminal-emulator"), ["--working-directory=/repo"]);
    }

    #[test]
    fn terminal_targets_open_the_containing_folder() {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));

        let file = parse_target(&manifest.join("Cargo.toml").to_string_lossy());
        assert_eq!(terminal_working_directory(&file), manifest);

        let directory = parse_target(&manifest.to_string_lossy());
        assert_eq!(terminal_working_directory(&directory), manifest);

        let missing_file = parse_target(&manifest.join("missing.ts").to_string_lossy());
        assert_eq!(terminal_working_directory(&missing_file), manifest);

        let missing_folder = parse_target(&manifest.join("missing-folder").to_string_lossy());
        assert_eq!(
            terminal_working_directory(&missing_folder),
            manifest.join("missing-folder")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_applications_get_their_own_arguments() {
        let target = parse_target("/repo/a.ts:12:3");

        let ghostty = definition("ghostty").unwrap();
        assert_eq!(
            mac_open_arguments(ghostty, Path::new("/Applications/Ghostty.app"), &target),
            [
                "-a",
                "/Applications/Ghostty.app",
                "--args",
                "--working-directory=/repo"
            ]
        );

        let terminal = definition("terminal").unwrap();
        assert_eq!(
            mac_open_arguments(
                terminal,
                Path::new("/System/Applications/Utilities/Terminal.app"),
                &parse_target("/repo")
            ),
            ["-a", "/System/Applications/Utilities/Terminal.app", "/repo"]
        );

        let idea = definition("idea").unwrap();
        assert_eq!(
            mac_open_arguments(idea, Path::new("/Applications/IntelliJ IDEA.app"), &target),
            [
                "-a",
                "/Applications/IntelliJ IDEA.app",
                "--args",
                "--line",
                "12",
                "--column",
                "3",
                "/repo/a.ts"
            ]
        );

        let vscode = definition("vscode").unwrap();
        assert_eq!(
            mac_open_arguments(
                vscode,
                Path::new("/Applications/Visual Studio Code.app"),
                &target
            ),
            [
                "-a",
                "/Applications/Visual Studio Code.app",
                "--args",
                "--goto",
                "/repo/a.ts:12:3"
            ]
        );

        let zed = definition("zed").unwrap();
        // DirectPath editors get the plain file from `open -a`; a raw
        // `path:line:col` string is not a file `open` can resolve.
        assert_eq!(
            mac_open_arguments(zed, Path::new("/Applications/Zed.app"), &target),
            ["-a", "/Applications/Zed.app", "/repo/a.ts"]
        );
    }

    #[test]
    fn unknown_editor_is_rejected_before_launch() {
        let error = launch_editor_sync("not-an-editor", ".").unwrap_err();
        assert_eq!(error, "Unknown external editor.");
    }

    #[test]
    fn missing_targets_are_rejected_before_an_editor_is_resolved() {
        let error =
            launch_editor_sync("vscode", "/definitely/missing/vibegrid-target").unwrap_err();
        assert_eq!(error, "/definitely/missing/vibegrid-target does not exist.");
    }
}
