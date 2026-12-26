use std::path::{Component, Path};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;
use crate::teammates::{emit_teammate_event, load_task_by_id_db, now_ms, upsert_task_db};
use crate::teammates_git::{run_git, run_git_raw, task_cwd};

const MAX_FILE_DIFF_BYTES: usize = 128 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDiffFile {
    pub path: String,
    pub status: String,
    pub additions: i64,
    pub deletions: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDiffSummary {
    pub base_ref: String,
    pub branch: String,
    pub files: Vec<TaskDiffFile>,
    pub total_additions: i64,
    pub total_deletions: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanWorktreeResult {
    pub cleaned: bool,
    pub message: Option<String>,
}

pub fn is_safe_relative_diff_path(path: &str) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty()
        || trimmed.len() > 1024
        || trimmed.starts_with('-')
        || trimmed.contains('\0')
    {
        return false;
    }
    let p = Path::new(trimmed);
    if p.is_absolute() {
        return false;
    }
    for comp in p.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    true
}

pub fn parse_numstat_output(numstat: &str, name_status: &str) -> Vec<TaskDiffFile> {
    let mut status_by_path = std::collections::HashMap::<String, String>::new();
    for line in name_status.lines() {
        let mut parts = line.split('\t');
        let Some(raw_status) = parts.next() else {
            continue;
        };
        let status = raw_status
            .chars()
            .next()
            .map(|c| c.to_ascii_uppercase().to_string())
            .unwrap_or_else(|| "M".to_string());
        let path = match (parts.next(), parts.next()) {
            (_, Some(dest)) if !dest.trim().is_empty() => dest.trim().to_string(),
            (Some(src), _) if !src.trim().is_empty() => src.trim().to_string(),
            _ => continue,
        };
        status_by_path.insert(path, status);
    }

    let mut files = Vec::new();
    for line in numstat.lines() {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 3 {
            continue;
        }
        let additions = parts[0].trim().parse::<i64>().unwrap_or(0);
        let deletions = parts[1].trim().parse::<i64>().unwrap_or(0);
        let path = parts[2..].join("\t").trim().to_string();
        if path.is_empty() {
            continue;
        }
        let status = status_by_path
            .get(&path)
            .cloned()
            .unwrap_or_else(|| "M".to_string());
        files.push(TaskDiffFile {
            path,
            status,
            additions,
            deletions,
        });
    }
    files
}

fn resolve_base_ref(cwd: &Path, task: &vibegrid_app::teammates::TeammateTask) -> String {
    if let Some(base) = task
        .progress
        .as_ref()
        .and_then(|p| p.get("baseRef"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if run_git(cwd, &["rev-parse", "--verify", base]).is_ok() {
            return base.to_string();
        }
    }
    for candidate in ["origin/HEAD", "main", "master", "HEAD~1"] {
        if run_git(cwd, &["rev-parse", "--verify", candidate]).is_ok() {
            return candidate.to_string();
        }
    }
    "HEAD".to_string()
}

pub fn collect_task_diff_summary(
    cwd: &Path,
    task: &vibegrid_app::teammates::TeammateTask,
) -> Result<TaskDiffSummary, String> {
    if !cwd.is_dir() {
        return Err("Task working directory no longer exists on disk.".to_string());
    }
    let branch = task
        .branch
        .clone()
        .or_else(|| run_git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"]).ok())
        .unwrap_or_else(|| "HEAD".to_string());
    let base_ref = resolve_base_ref(cwd, task);
    let range = format!("{base_ref}...HEAD");

    let numstat = run_git_raw(cwd, &["diff", "--numstat", &range])
        .or_else(|_| run_git_raw(cwd, &["diff", "--numstat", &base_ref]))
        .unwrap_or_default();
    let name_status = run_git_raw(cwd, &["diff", "--name-status", &range])
        .or_else(|_| run_git_raw(cwd, &["diff", "--name-status", &base_ref]))
        .unwrap_or_default();

    let mut files = parse_numstat_output(&numstat, &name_status);

    if files.is_empty() {
        let wt_numstat = run_git_raw(cwd, &["diff", "--numstat", "HEAD"]).unwrap_or_default();
        let wt_status = run_git_raw(cwd, &["diff", "--name-status", "HEAD"]).unwrap_or_default();
        files = parse_numstat_output(&wt_numstat, &wt_status);
    }

    let total_additions = files.iter().map(|f| f.additions).sum();
    let total_deletions = files.iter().map(|f| f.deletions).sum();

    Ok(TaskDiffSummary {
        base_ref,
        branch,
        files,
        total_additions,
        total_deletions,
    })
}

pub fn collect_task_file_diff(
    cwd: &Path,
    task: &vibegrid_app::teammates::TeammateTask,
    rel_path: &str,
) -> Result<String, String> {
    if !is_safe_relative_diff_path(rel_path) {
        return Err("Invalid file path requested for diff.".to_string());
    }
    if !cwd.is_dir() {
        return Err("Task working directory no longer exists on disk.".to_string());
    }
    let base_ref = resolve_base_ref(cwd, task);
    let range = format!("{base_ref}...HEAD");
    let mut diff = run_git_raw(cwd, &["diff", "--no-color", &range, "--", rel_path])
        .or_else(|_| run_git_raw(cwd, &["diff", "--no-color", &base_ref, "--", rel_path]))
        .unwrap_or_default();
    if diff.trim().is_empty() {
        diff =
            run_git_raw(cwd, &["diff", "--no-color", "HEAD", "--", rel_path]).unwrap_or_default();
    }
    if diff.len() > MAX_FILE_DIFF_BYTES {
        let mut cut = MAX_FILE_DIFF_BYTES;
        while cut > 0 && !diff.is_char_boundary(cut) {
            cut -= 1;
        }
        diff.truncate(cut);
        diff.push_str("\n... (diff truncated at 128 KB)\n");
    }
    Ok(diff)
}

#[tauri::command]
pub async fn teammates_task_diff_summary(
    app: AppHandle,
    task_id: String,
) -> Result<TaskDiffSummary, String> {
    let task = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        load_task_by_id_db(&conn, &task_id)?.ok_or_else(|| format!("Task not found: {task_id}"))?
    };
    let cwd = task_cwd(&task);
    tauri::async_runtime::spawn_blocking(move || collect_task_diff_summary(&cwd, &task))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn teammates_task_file_diff(
    app: AppHandle,
    task_id: String,
    path: String,
) -> Result<String, String> {
    let task = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        load_task_by_id_db(&conn, &task_id)?.ok_or_else(|| format!("Task not found: {task_id}"))?
    };
    let cwd = task_cwd(&task);
    tauri::async_runtime::spawn_blocking(move || collect_task_file_diff(&cwd, &task, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn teammates_clean_task_worktree(
    app: AppHandle,
    task_id: String,
    force: Option<bool>,
) -> Result<CleanWorktreeResult, String> {
    let force_remove = force.unwrap_or(false);
    let mut task = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        load_task_by_id_db(&conn, &task_id)?.ok_or_else(|| format!("Task not found: {task_id}"))?
    };

    let Some(worktree_cwd) = task.worktree_cwd.clone().filter(|s| !s.trim().is_empty()) else {
        return Ok(CleanWorktreeResult {
            cleaned: true,
            message: Some("No active worktree to clean.".to_string()),
        });
    };
    let project_cwd = task.target_project_cwd.clone();

    let removal_message =
        tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
            let wt_path = Path::new(&worktree_cwd);
            let proj_path = Path::new(&project_cwd);
            if wt_path.is_dir() && proj_path.is_dir() {
                let args: Vec<&str> = if force_remove {
                    vec!["worktree", "remove", "--force", &worktree_cwd]
                } else {
                    vec!["worktree", "remove", &worktree_cwd]
                };
                if let Err(err) = run_git(proj_path, &args) {
                    return Err(format!("Could not remove worktree: {err}"));
                }
            }
            if proj_path.is_dir() {
                let _ = run_git(proj_path, &["worktree", "prune"]);
            }
            Ok(Some("Worktree removed and pruned.".to_string()))
        })
        .await
        .map_err(|e| e.to_string())??;

    let at = now_ms();
    task.worktree_cwd = None;
    let mut progress = task
        .progress
        .clone()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    progress.insert("worktreeCleanedAt".to_string(), json!(at));
    task.progress = Some(Value::Object(progress));
    task.updated_at = at;

    let saved = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        upsert_task_db(&conn, &task)?
    };
    emit_teammate_event(
        &app,
        json!({ "kind": "task-upserted", "task": saved, "at": at }),
    );

    Ok(CleanWorktreeResult {
        cleaned: true,
        message: removal_message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsafe_diff_paths() {
        assert!(!is_safe_relative_diff_path(""));
        assert!(!is_safe_relative_diff_path("../etc/passwd"));
        assert!(!is_safe_relative_diff_path("/etc/passwd"));
        assert!(!is_safe_relative_diff_path("-n"));
        assert!(is_safe_relative_diff_path(
            "src/features/teammates/ui/TaskCard.tsx"
        ));
    }

    #[test]
    fn parses_git_numstat_and_name_status() {
        let numstat = "12\t3\tsrc/a.ts\n40\t0\tsrc/new.ts\n-\t-\tassets/logo.png\n";
        let status = "M\tsrc/a.ts\nA\tsrc/new.ts\nA\tassets/logo.png\n";
        let parsed = parse_numstat_output(numstat, status);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].path, "src/a.ts");
        assert_eq!(parsed[0].status, "M");
        assert_eq!(parsed[0].additions, 12);
        assert_eq!(parsed[0].deletions, 3);
        assert_eq!(parsed[1].status, "A");
        assert_eq!(parsed[2].additions, 0);
    }
}
