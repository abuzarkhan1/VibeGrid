use serde::{Deserialize, Serialize};

use super::{
    ScopeProjects, TeammateMascot, TeammateScope, TEAMMATE_MASCOT_COLORS, TEAMMATE_NAME_MAX_LENGTH,
    TEAMMATE_ROLE_MAX_LENGTH,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateTemplate {
    pub name: &'static str,
    pub role: &'static str,
    pub mascot_shape: &'static str,
    pub mascot_color: &'static str,
    pub instructions: &'static str,
}

pub const TEAMMATE_TEMPLATES: [TeammateTemplate; 5] = [
    TeammateTemplate {
        name: "Frontend",
        role: "Interfaces, components and styles",
        mascot_shape: "clover",
        mascot_color: "#2fb36b",
        instructions: "You own the user interface. Match the existing components and design tokens, keep it accessible, and check your change in light and dark. Small steps; test what you touch.",
    },
    TeammateTemplate {
        name: "Backend",
        role: "APIs, data and services",
        mascot_shape: "square",
        mascot_color: "#8b5cf6",
        instructions: "You own the server side: APIs, data, jobs. Keep interfaces stable, migrations reversible and errors explicit. Add a test for every behavior you change.",
    },
    TeammateTemplate {
        name: "QA",
        role: "Tests and reviews",
        mascot_shape: "hexagon",
        mascot_color: "#e5484d",
        instructions: "You keep the work honest: write and fix tests, and review what other teammates change for bugs and regressions. Report what fails with the command that shows it.",
    },
    TeammateTemplate {
        name: "Docs",
        role: "Docs and release notes",
        mascot_shape: "star",
        mascot_color: "#d9a400",
        instructions: "You keep the docs true: READMEs, guides, release notes. Short sentences, plain words, examples that run.",
    },
    TeammateTemplate {
        name: "iOS",
        role: "The iPhone app",
        mascot_shape: "triangle",
        mascot_color: "#1a80fa",
        instructions: "You own the iPhone app. Follow the Human Interface Guidelines and the existing SwiftUI patterns; run the tests in the simulator before you finish.",
    },
];

pub const TEAMMATE_CREW: [&str; 3] = ["Frontend", "Backend", "QA"];
pub const TEAMMATE_SUGGESTIONS_MAX: usize = 3;

const PALETTE_SHAPES: [&str; 9] = [
    "circle", "clover", "square", "hexagon", "star", "triangle", "gem", "drop", "pill",
];

const FRONTEND_FOLDERS: [&str; 5] = ["web", "frontend", "client", "site", "landing"];
const BACKEND_FOLDERS: [&str; 5] = ["api", "server", "backend", "services", "engine"];
const MOBILE_FOLDERS: [&str; 3] = ["ios", "android", "mobile"];
const SCAN_SKIPPED_FOLDERS: [&str; 6] =
    ["node_modules", "target", "vendor", "dist", "build", "Pods"];

pub fn mascot_for_index(index: usize) -> TeammateMascot {
    let safe = index;
    TeammateMascot {
        shape: PALETTE_SHAPES[safe % PALETTE_SHAPES.len()].to_string(),
        color: TEAMMATE_MASCOT_COLORS[safe % TEAMMATE_MASCOT_COLORS.len()].to_string(),
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateDraft {
    pub name: String,
    pub role: String,
    pub mascot: TeammateMascot,
    pub scope: TeammateScope,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScanInput {
    pub project_id: String,
    pub project_name: String,
    pub top_folders: Vec<String>,
    pub apps_folders: Vec<String>,
    pub has_github_workflows: bool,
    #[serde(default)]
    pub taken_names: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScan {
    pub drafts: Vec<TeammateDraft>,
    pub found: Vec<String>,
    pub message: String,
}

fn cut_chars(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    let keep = max.saturating_sub(1);
    let sliced: String = value.chars().take(keep).collect();
    format!("{}…", sliced.trim_end())
}

pub fn sentence_list(items: &[String]) -> String {
    let shown: Vec<String> = if items.len() > 6 {
        let mut v: Vec<String> = items.iter().take(5).cloned().collect();
        v.push(format!("{} more", items.len() - 5));
        v
    } else {
        items.to_vec()
    };
    match shown.len() {
        0 => String::new(),
        1 => shown[0].clone(),
        n => format!("{} and {}", shown[..n - 1].join(", "), shown[n - 1]),
    }
}

fn free_name(name: &str, project_name: &str, taken: &[String]) -> String {
    let used = |candidate: &str| {
        taken
            .iter()
            .any(|existing| existing.to_lowercase() == candidate.to_lowercase())
    };
    if !used(name) {
        return name.to_string();
    }
    let longer = cut_chars(
        &format!("{name} · {project_name}"),
        TEAMMATE_NAME_MAX_LENGTH,
    );
    if used(&longer) {
        name.to_string()
    } else {
        longer
    }
}

fn visible_folder(name: &str) -> bool {
    !name.starts_with('.') && !SCAN_SKIPPED_FOLDERS.contains(&name)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedProject {
    pub path: String,
    pub project_id: String,
    pub project_name: String,
    pub is_git_repo: bool,
    pub checkout_root: String,
    pub scan: ProjectScan,
}

fn path_text(path: &std::path::Path) -> String {
    let raw = path.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

fn child_dir_names(dir: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| visible_folder(name))
        .collect();
    names.sort();
    names
}

fn git_stdout(dir: &std::path::Path, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .stdin(std::process::Stdio::null())
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub fn scan_project_directory(
    path: &std::path::Path,
    taken_names: Vec<String>,
) -> Result<ScannedProject, String> {
    let canonical = std::fs::canonicalize(path)
        .map_err(|e| format!("Cannot open folder {}: {e}", path.display()))?;
    if !canonical.is_dir() {
        return Err(format!("Not a folder: {}", canonical.display()));
    }
    let top_folders = child_dir_names(&canonical);
    let apps_folders = child_dir_names(&canonical.join("apps"));
    let workflows_dir = canonical.join(".github").join("workflows");
    let has_github_workflows = workflows_dir.is_dir()
        && std::fs::read_dir(&workflows_dir)
            .map(|mut it| it.next().is_some())
            .unwrap_or(false);
    let inside_git = git_stdout(&canonical, &["rev-parse", "--is-inside-work-tree"])
        .map(|v| v == "true")
        .unwrap_or_else(|| canonical.join(".git").exists());
    let checkout_root = if inside_git {
        git_stdout(&canonical, &["rev-parse", "--show-toplevel"])
            .map(|s| {
                let cleaned = path_text(std::path::Path::new(&s));
                std::fs::canonicalize(cleaned)
                    .map(|p| path_text(&p))
                    .unwrap_or_else(|_| path_text(std::path::Path::new(&s)))
            })
            .unwrap_or_else(|| path_text(&canonical))
    } else {
        path_text(&canonical)
    };
    let project_id = path_text(&canonical);
    let project_name = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Project")
        .to_string();
    let scan = suggest_teammate_drafts(&ProjectScanInput {
        project_id: project_id.clone(),
        project_name: project_name.clone(),
        top_folders,
        apps_folders,
        has_github_workflows,
        taken_names,
    });
    Ok(ScannedProject {
        path: project_id.clone(),
        project_id,
        project_name,
        is_git_repo: inside_git,
        checkout_root,
        scan,
    })
}

pub fn suggest_teammate_drafts(input: &ProjectScanInput) -> ProjectScan {
    let mut groups: Vec<(&str, Vec<String>)> = vec![
        ("Frontend", Vec::new()),
        ("Backend", Vec::new()),
        ("Mobile", Vec::new()),
    ];
    let kinds: [&[&str]; 3] = [&FRONTEND_FOLDERS, &BACKEND_FOLDERS, &MOBILE_FOLDERS];

    let mut top: Vec<String> = input
        .top_folders
        .iter()
        .filter(|name| visible_folder(name))
        .cloned()
        .collect();
    top.sort();

    let mut apps: Vec<String> = input
        .apps_folders
        .iter()
        .filter(|name| visible_folder(name))
        .cloned()
        .collect();
    apps.sort();

    for name in top {
        let lower = name.to_lowercase();
        for (group_idx, set) in kinds.iter().enumerate() {
            if set.contains(&lower.as_str()) {
                groups[group_idx].1.push(name.clone());
            }
        }
        if name == "apps" {
            for child in &apps {
                let child_lower = child.to_lowercase();
                for (group_idx, set) in kinds.iter().enumerate() {
                    if set.contains(&child_lower.as_str()) {
                        groups[group_idx].1.push(format!("apps/{child}"));
                    }
                }
            }
        }
    }

    let mut suggestions: Vec<(String, Vec<String>, Vec<String>, String)> = Vec::new();
    for (name, folders) in groups {
        if folders.is_empty() {
            continue;
        }
        let paths: Vec<String> = folders.iter().map(|f| format!("{f}/**")).collect();
        let role = cut_chars(&folders.join(", "), TEAMMATE_ROLE_MAX_LENGTH);
        suggestions.push((name.to_string(), folders, paths, role));
    }
    if input.has_github_workflows {
        suggestions.push((
            "CI".to_string(),
            vec![".github/workflows".to_string()],
            vec![".github/**".to_string()],
            "GitHub workflows".to_string(),
        ));
    }

    let chosen: Vec<_> = suggestions
        .into_iter()
        .take(TEAMMATE_SUGGESTIONS_MAX)
        .collect();
    let scope = |paths: &[String]| TeammateScope {
        projects: ScopeProjects::List(vec![input.project_id.clone()]),
        paths: paths.to_vec(),
    };
    let trimmed_project = input.project_name.trim();
    let project_name = if trimmed_project.is_empty() {
        "Project"
    } else {
        trimmed_project
    };

    if chosen.is_empty() {
        return ProjectScan {
            drafts: vec![TeammateDraft {
                name: cut_chars(project_name, TEAMMATE_NAME_MAX_LENGTH),
                role: String::new(),
                mascot: mascot_for_index(0),
                scope: scope(&[]),
            }],
            found: Vec::new(),
            message: format!("{project_name} looks like one project. Set up a teammate for it?"),
        };
    }

    let found: Vec<String> = chosen
        .iter()
        .flat_map(|(_, folders, _, _)| folders.iter().cloned())
        .collect();
    let message = format!(
        "{project_name} has {}. Set up teammates for them?",
        sentence_list(&found)
    );
    let drafts = chosen
        .iter()
        .enumerate()
        .map(|(index, (name, _, paths, role))| TeammateDraft {
            name: free_name(name, project_name, &input.taken_names),
            role: role.clone(),
            mascot: mascot_for_index(index),
            scope: scope(paths),
        })
        .collect();

    ProjectScan {
        drafts,
        found,
        message,
    }
}

pub fn economy_model_slug(provider: &str, available_slugs: &[String]) -> Option<String> {
    if provider == "codex" {
        if available_slugs.iter().any(|slug| slug == "gpt-6-luna") {
            return Some("gpt-6-luna".to_string());
        }
        return available_slugs
            .iter()
            .find(|slug| slug.ends_with("-mini"))
            .cloned();
    }
    if provider == "claude" || provider == "claudeAgent" {
        return available_slugs
            .iter()
            .find(|slug| slug.contains("sonnet"))
            .cloned();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scanner_groups_top_and_apps_folders_and_ci() {
        let input = ProjectScanInput {
            project_id: "p1".into(),
            project_name: "Acme".into(),
            top_folders: vec![
                "web".into(),
                "api".into(),
                "node_modules".into(),
                ".git".into(),
                "apps".into(),
                "docs".into(),
            ],
            apps_folders: vec!["mobile".into(), "ios".into(), "target".into()],
            has_github_workflows: true,
            taken_names: vec!["Backend".into()],
        };
        let scan = suggest_teammate_drafts(&input);
        assert_eq!(scan.drafts.len(), 3);
        assert_eq!(scan.drafts[0].name, "Frontend");
        assert_eq!(scan.drafts[0].scope.paths, vec!["web/**".to_string()]);
        assert_eq!(scan.drafts[1].name, "Backend · Acme");
        assert_eq!(scan.drafts[1].scope.paths, vec!["api/**".to_string()]);
        assert_eq!(scan.drafts[2].name, "Mobile");
        assert_eq!(
            scan.drafts[2].scope.paths,
            vec!["apps/ios/**".to_string(), "apps/mobile/**".to_string()]
        );
        assert!(scan.message.starts_with("Acme has web, api"));
    }

    #[test]
    fn scanner_fallback_names_one_mate_after_project() {
        let input = ProjectScanInput {
            project_id: "p1".into(),
            project_name: "Library".into(),
            top_folders: vec!["src".into()],
            apps_folders: vec![],
            has_github_workflows: false,
            taken_names: vec![],
        };
        let scan = suggest_teammate_drafts(&input);
        assert_eq!(scan.drafts.len(), 1);
        assert_eq!(scan.drafts[0].name, "Library");
        assert!(scan.drafts[0].scope.paths.is_empty());
    }

    #[test]
    fn templates_and_mascot_palette() {
        assert_eq!(TEAMMATE_TEMPLATES.len(), 5);
        assert_eq!(TEAMMATE_CREW, ["Frontend", "Backend", "QA"]);
        assert_eq!(mascot_for_index(0).shape, "circle");
        assert_eq!(mascot_for_index(9).shape, "circle");
        assert_eq!(
            economy_model_slug("codex", &["gpt-mini".into()]),
            Some("gpt-mini".into())
        );
        assert_eq!(
            economy_model_slug("claude", &["claude-sonnet-4".into()]),
            Some("claude-sonnet-4".into())
        );
    }

    fn temp_project_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("vg-scan-{label}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn scan_project_directory_reads_real_folders_apps_and_workflows() {
        let dir = temp_project_dir("mono");
        for sub in [
            "web",
            "api",
            "apps/mobile",
            "node_modules/pkg",
            ".hidden",
            "target",
        ] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        std::fs::create_dir_all(dir.join(".github/workflows")).unwrap();
        std::fs::write(dir.join(".github/workflows/ci.yml"), "name: ci\n").unwrap();
        let canonical = std::fs::canonicalize(&dir).unwrap();
        let scanned = scan_project_directory(&canonical, vec!["Backend".into()]).unwrap();
        assert_eq!(scanned.project_id, path_text(&canonical));
        assert_eq!(scanned.checkout_root, scanned.project_id);
        assert!(!scanned.is_git_repo);
        assert_eq!(scanned.scan.drafts.len(), 3);
        assert_eq!(scanned.scan.drafts[0].name, "Frontend");
        assert!(scanned.scan.drafts[1].name.starts_with("Backend · "));
        assert!(scanned.scan.found.contains(&"apps/mobile".to_string()));
        assert!(!scanned
            .scan
            .found
            .iter()
            .any(|f| f.contains("node_modules")));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_project_directory_detects_git_root_and_missing_folder_errors() {
        let dir = temp_project_dir("git");
        let nested = dir.join("packages/web");
        std::fs::create_dir_all(&nested).unwrap();
        let init = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&dir)
            .status()
            .unwrap();
        assert!(init.success());
        let canonical_nested = std::fs::canonicalize(&nested).unwrap();
        let canonical_root = std::fs::canonicalize(&dir).unwrap();
        let scanned = scan_project_directory(&canonical_nested, Vec::new()).unwrap();
        assert!(scanned.is_git_repo);
        assert_eq!(scanned.checkout_root, path_text(&canonical_root));
        assert_eq!(scanned.project_id, path_text(&canonical_nested));
        let missing = dir.join("missing-subdir");
        assert!(scan_project_directory(&missing, Vec::new()).is_err());
        let file_path = canonical_root.join("README.md");
        std::fs::write(&file_path, "hi").unwrap();
        assert!(scan_project_directory(&file_path, Vec::new()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
