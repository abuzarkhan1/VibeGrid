//! projectFolders.ts, shared by native multi-folder consumers.
use crate::files::{is_equal_or_inside, path_key};
use crate::provider::Kind;

/// Providers that can grant extra folders natively via `--add-dir`: Codex
/// writable roots, Claude additional directories.
const MULTI_FOLDER_PROVIDERS: [&str; 2] = ["claude", "codex"];

fn is_multi_folder_provider(provider: &str) -> bool {
    MULTI_FOLDER_PROVIDERS.contains(&provider)
}

/// Ordered folder list whose first entry is the primary folder, normalized and
/// deduplicated. A single-folder project yields just its primary path.
pub fn project_folder_paths(primary: &str, additional: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for path in std::iter::once(primary.to_string()).chain(additional.iter().cloned()) {
        let normalized = normalize_project_path(&path);
        if normalized.is_empty() {
            continue;
        }
        let key = path_key(&normalized);
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(normalized);
    }
    out
}

/// Why a chat in a multi-folder project cannot run, or None when it can. Providers
/// that cannot be granted the extra folders are refused instead of silently
/// dropping them. Worktree chats are allowed: the worktree isolates the primary
/// folder while the other folders stay live, and the preamble says so.
pub fn project_folders_session_issue(provider: &str) -> Option<String> {
    if !is_multi_folder_provider(provider) {
        let name = match Kind::parse(provider) {
            Some(kind) => kind.label(),
            None => provider,
        };
        return Some(format!(
            "{name} cannot access a project's additional folders. Use Codex or Claude for this multi-folder project."
        ));
    }
    None
}

/// Native `--add-dir` arguments granting a provider the extra folders. Empty for
/// providers that cannot be granted them, or when there are none.
pub fn additional_folder_args(provider: &str, folders: &[String]) -> Vec<String> {
    if !is_multi_folder_provider(provider) {
        return Vec::new();
    }
    let mut args: Vec<String> = Vec::new();
    for folder in folders {
        let trimmed = folder.trim();
        if !trimmed.is_empty() {
            args.push("--add-dir".to_string());
            args.push(trimmed.to_string());
        }
    }
    args
}

fn normalize_project_path(path: &str) -> String {
    let slashed = path.replace('\\', "/");
    let trimmed = slashed.trim_end_matches('/');
    if trimmed.is_empty() {
        if slashed.starts_with('/') {
            "/".to_string()
        } else {
            String::new()
        }
    } else {
        trimmed.to_string()
    }
}

fn is_absolute_folder_path(path: &str) -> bool {
    let trimmed = path.trim();
    trimmed.starts_with('/')
        || trimmed.starts_with("\\\\")
        || trimmed
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphabetic)
            && trimmed.as_bytes().get(1) == Some(&b':')
            && matches!(trimmed.as_bytes().get(2), Some(b'/' | b'\\'))
}

fn folder_name(path: &str) -> String {
    path.replace('\\', "/")
        .split('/')
        .rfind(|part| !part.is_empty())
        .unwrap_or(path)
        .to_string()
}

/// Checks an ordered folder list whose first entry is the primary folder. Returns a
/// user-facing problem, or None when every folder is absolute, distinct, and not nested
/// inside another one (a nested folder adds no access its parent does not already grant).
pub fn find_project_folder_problem(paths: &[String]) -> Option<String> {
    if paths.is_empty() {
        return Some("Add at least one folder.".to_string());
    }
    for path in paths {
        if !is_absolute_folder_path(path) {
            return Some(format!("Use an absolute path: {path}"));
        }
    }
    for outer in 0..paths.len() {
        for inner in (outer + 1)..paths.len() {
            let left = &paths[outer];
            let right = &paths[inner];
            if path_key(left) == path_key(right) {
                return Some(format!(
                    "{} is already in this project.",
                    folder_name(right)
                ));
            }
            if is_equal_or_inside(right, left) {
                return Some(format!(
                    "{} is inside {}. Add only one of them.",
                    folder_name(right),
                    folder_name(left)
                ));
            }
            if is_equal_or_inside(left, right) {
                return Some(format!(
                    "{} is inside {}. Add only one of them.",
                    folder_name(left),
                    folder_name(right)
                ));
            }
        }
    }
    None
}

fn path_segments(path: &str) -> Vec<String> {
    path.replace('\\', "/")
        .split('/')
        .filter(|part| !part.is_empty())
        .map(str::to_string)
        .collect()
}

/// Shortest distinct trailing path for each folder: `api`, or `server/api` when two are named `api`.
pub fn derive_project_folder_labels(paths: &[String]) -> Vec<String> {
    let segments: Vec<Vec<String>> = paths.iter().map(|path| path_segments(path)).collect();
    let mut labels: Vec<String> = segments
        .iter()
        .enumerate()
        .map(|(index, parts)| {
            parts
                .last()
                .cloned()
                .unwrap_or_else(|| paths[index].clone())
        })
        .collect();
    for depth in 2..=8 {
        let mut counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for label in &labels {
            *counts.entry(label.clone()).or_insert(0) += 1;
        }
        let mut changed = false;
        for (index, label) in labels.iter_mut().enumerate() {
            let parts = &segments[index];
            if counts.get(label).copied().unwrap_or(0) > 1 && parts.len() >= depth {
                *label = parts[parts.len() - depth..].join("/");
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    labels
}

/// Ambient context for a multi-folder project, prefixed to the provider input like the
/// project instructions. None for a single-folder project.
pub fn build_project_folders_preamble(
    primary: &str,
    additional: &[String],
    worktree_of: Option<&str>,
) -> Option<String> {
    if additional.is_empty() {
        return None;
    }
    let paths: Vec<String> = std::iter::once(primary.to_string())
        .chain(additional.iter().cloned())
        .collect();
    let labels = derive_project_folder_labels(&paths);
    let mut lines = vec![
        "<project_folders>".to_string(),
        "This project spans several folders. You can read and edit all of them:".to_string(),
    ];
    let worktree_of = worktree_of.filter(|path| !path.trim().is_empty());
    for (index, path) in paths.iter().enumerate() {
        let suffix = match (index, worktree_of) {
            (0, Some(parent)) => format!(" (primary, worktree of {parent})"),
            (0, None) => " (primary)".to_string(),
            _ => String::new(),
        };
        lines.push(format!("- {}: {path}{suffix}", labels[index]));
    }
    if worktree_of.is_some() {
        lines.push(
            "Edit the primary folder only inside its worktree path above, never in the original checkout. The other folders are not isolated: edits there apply directly."
                .to_string(),
        );
    }
    lines.push("Use absolute paths for files outside the primary folder.".to_string());
    lines.push("</project_folders>".to_string());
    Some(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn project_folder_paths_puts_primary_first_and_keeps_order() {
        assert_eq!(
            project_folder_paths("/repos/web", &paths(&["/repos/api", "/repos/shared"])),
            paths(&["/repos/web", "/repos/api", "/repos/shared"])
        );
    }

    #[test]
    fn project_folder_paths_normalizes_and_dedups_the_primary() {
        assert_eq!(
            project_folder_paths("/repos/web/", &paths(&["/repos/web", "/repos/api/"])),
            paths(&["/repos/web", "/repos/api"])
        );
    }

    #[test]
    fn project_folder_paths_is_just_the_primary_for_a_single_folder() {
        assert_eq!(
            project_folder_paths("/repos/web", &[]),
            paths(&["/repos/web"])
        );
    }

    #[test]
    fn find_problem_accepts_distinct_sibling_folders() {
        assert_eq!(
            find_project_folder_problem(&paths(&["/repos/web", "/repos/api", "/repos/shared"])),
            None
        );
    }

    #[test]
    fn find_problem_requires_at_least_one_folder() {
        assert_eq!(
            find_project_folder_problem(&[]),
            Some("Add at least one folder.".to_string())
        );
    }

    #[test]
    fn find_problem_rejects_relative_paths() {
        assert_eq!(
            find_project_folder_problem(&paths(&["/repos/web", "api"])),
            Some("Use an absolute path: api".to_string())
        );
    }

    #[test]
    fn find_problem_accepts_windows_drive_and_unc_paths() {
        assert_eq!(
            find_project_folder_problem(&paths(&["C:\\repos\\web", "\\\\server\\share\\api"])),
            None
        );
    }

    #[test]
    fn find_problem_rejects_the_same_folder_ignoring_trailing_slashes() {
        assert_eq!(
            find_project_folder_problem(&paths(&["/repos/web", "/repos/web/"])),
            Some("web is already in this project.".to_string())
        );
    }

    #[test]
    fn find_problem_rejects_a_nested_folder_in_either_order() {
        assert_eq!(
            find_project_folder_problem(&paths(&["/repos", "/repos/api"])),
            Some("api is inside repos. Add only one of them.".to_string())
        );
        assert_eq!(
            find_project_folder_problem(&paths(&["/repos/api", "/repos"])),
            Some("api is inside repos. Add only one of them.".to_string())
        );
    }

    #[test]
    fn labels_use_the_folder_name_when_unique() {
        assert_eq!(
            derive_project_folder_labels(&paths(&["/repos/web", "/repos/api"])),
            paths(&["web", "api"])
        );
    }

    #[test]
    fn labels_add_parent_segments_until_duplicates_differ() {
        assert_eq!(
            derive_project_folder_labels(&paths(&["/a/server/api", "/b/client/api", "/c/web"])),
            paths(&["server/api", "client/api", "web"])
        );
    }

    #[test]
    fn preamble_is_none_for_a_single_folder_project() {
        assert_eq!(
            build_project_folders_preamble("/repos/web", &[], None),
            None
        );
    }

    #[test]
    fn preamble_lists_every_folder_and_marks_the_primary() {
        assert_eq!(
            build_project_folders_preamble("/repos/web", &paths(&["/repos/api"]), None),
            Some(
                [
                    "<project_folders>",
                    "This project spans several folders. You can read and edit all of them:",
                    "- web: /repos/web (primary)",
                    "- api: /repos/api",
                    "Use absolute paths for files outside the primary folder.",
                    "</project_folders>",
                ]
                .join("\n")
            )
        );
    }

    #[test]
    fn a_worktree_primary_names_the_checkout_it_shadows() {
        assert_eq!(
            build_project_folders_preamble(
                "/worktrees/web-2",
                &paths(&["/repos/api"]),
                Some("/repos/web"),
            ),
            Some(
                [
                    "<project_folders>",
                    "This project spans several folders. You can read and edit all of them:",
                    "- web-2: /worktrees/web-2 (primary, worktree of /repos/web)",
                    "- api: /repos/api",
                    "Edit the primary folder only inside its worktree path above, never in the original checkout. The other folders are not isolated: edits there apply directly.",
                    "Use absolute paths for files outside the primary folder.",
                    "</project_folders>",
                ]
                .join("\n")
            )
        );
    }

    #[test]
    fn session_issue_allows_codex_and_claude_in_any_mode() {
        assert_eq!(project_folders_session_issue("codex"), None);
        assert_eq!(project_folders_session_issue("claude"), None);
    }

    #[test]
    fn session_issue_refuses_providers_that_cannot_be_granted_folders() {
        assert_eq!(
            project_folders_session_issue("opencode"),
            Some(
                "OpenCode cannot access a project's additional folders. Use Codex or Claude for this multi-folder project."
                    .to_string()
            )
        );
    }

    #[test]
    fn additional_args_grant_each_folder_for_claude_and_codex() {
        assert_eq!(
            additional_folder_args("claude", &paths(&["/repos/api", "/repos/shared"])),
            paths(&["--add-dir", "/repos/api", "--add-dir", "/repos/shared"])
        );
        assert_eq!(
            additional_folder_args("codex", &paths(&["/repos/api"])),
            paths(&["--add-dir", "/repos/api"])
        );
    }

    #[test]
    fn additional_args_are_empty_for_other_providers_or_no_folders() {
        assert_eq!(
            additional_folder_args("opencode", &paths(&["/repos/api"])),
            Vec::<String>::new()
        );
        assert_eq!(additional_folder_args("claude", &[]), Vec::<String>::new());
    }

    #[test]
    fn additional_args_trim_whitespace_and_skip_blanks() {
        assert_eq!(
            additional_folder_args("claude", &paths(&[" /repos/api ", "  "])),
            paths(&["--add-dir", "/repos/api"])
        );
    }
}
