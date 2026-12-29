use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use vibegrid_app::teammates::merge_proof::{
    evaluate_merge_proof, MergeProof, MergeProofInput, PrCheckItem,
};

use crate::session_store::SessionStore;
use crate::teammates::{
    emit_teammate_event, load_cards_db, load_profile_by_id_db, load_task_by_id_db, now_ms,
    upsert_card_db, upsert_task_db,
};
use vibegrid_app::teammates::TeammateCard;

pub const SHIP_WINDOW_MS: i64 = 60 * 60 * 1000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShipGitState {
    pub branch: Option<String>,
    pub default_branch: String,
    pub is_default_branch: bool,
    pub clean: bool,
    pub has_remote: bool,
    pub remote_name: Option<String>,
    pub has_github_remote: bool,
    pub commits_ahead: i64,
    pub upstream: Option<String>,
    pub own_upstream: bool,
    pub gh_authenticated: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyLocalResult {
    pub merged: bool,
    pub conflicts: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeActionResult {
    pub merged: bool,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBranchResult {
    pub updated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug)]
pub struct PrDetail {
    pub number: i64,
    pub url: String,
    pub state: String,
    pub is_draft: bool,
    pub head_sha: Option<String>,
    pub base_branch: String,
    pub merge_state_status: Option<String>,
    pub mergeable: Option<String>,
    pub checks: Vec<PrCheckItem>,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShippedPr {
    pub number: i64,
    pub url: String,
    pub state: String,
    pub is_draft: bool,
    pub head_sha: String,
    pub base_branch: String,
}

pub(crate) fn iso8601_utc(ms: i64) -> String {
    let total_secs = ms.div_euclid(1000);
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    let hh = secs_of_day / 3600;
    let mm = (secs_of_day % 3600) / 60;
    let ss = secs_of_day % 60;
    format!("{year:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

pub fn is_valid_branch_name(branch: &str) -> bool {
    let b = branch.trim();
    !b.is_empty()
        && b.len() <= 250
        && !b.starts_with('-')
        && !b.starts_with('/')
        && !b.ends_with('/')
        && !b.ends_with(".lock")
        && !b.contains("..")
        && !b.contains("//")
        && !b.contains("@{")
        && !b.contains(' ')
        && !b.contains('~')
        && !b.contains('^')
        && !b.contains(':')
        && !b.contains('?')
        && !b.contains('*')
        && !b.contains('[')
        && !b.chars().any(|c| c.is_control() || c == '\\')
}

pub fn is_own_upstream_for_remote(
    branch: &str,
    upstream: Option<&str>,
    expected_remote: &str,
) -> bool {
    let Some(upstream) = upstream.map(str::trim).filter(|u| !u.is_empty()) else {
        return true;
    };
    let Some((remote, remote_branch)) = upstream.split_once('/') else {
        return false;
    };
    let expected = expected_remote.trim();
    !expected.is_empty() && remote == expected && remote_branch == branch
}

#[cfg(test)]
pub fn is_own_upstream(branch: &str, upstream: Option<&str>) -> bool {
    is_own_upstream_for_remote(branch, upstream, "origin")
}

fn git_command() -> Command {
    let mut cmd = Command::new("git");
    crate::hide_window_console(&mut cmd);
    cmd.env("PATH", crate::harness::cached_gui_search_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_PAGER", "cat");
    cmd
}

pub fn git_output(cwd: &Path, args: &[&str]) -> Result<Output, String> {
    git_command()
        .arg("--no-pager")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|e| format!("Could not run git: {e}"))
}

fn output_error(out: &Output, fallback: &str) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if !stderr.is_empty() {
        return stderr;
    }
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !stdout.is_empty() {
        return stdout;
    }
    fallback.to_string()
}

pub fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = git_output(cwd, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(output_error(
            &out,
            &format!("git {} failed", args.join(" ")),
        ))
    }
}

pub fn run_git_raw(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = git_output(cwd, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(output_error(
            &out,
            &format!("git {} failed", args.join(" ")),
        ))
    }
}

fn gh_command() -> Result<Command, String> {
    let program = crate::harness::resolve_gui_binary("gh")
        .ok_or_else(|| "GitHub CLI (`gh`) is not installed.".to_string())?;
    let mut cmd = Command::new(program);
    crate::harness::apply_gui_env(&mut cmd);
    crate::hide_window_console(&mut cmd);
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_PAGER", "cat")
        .env("GIT_PAGER", "cat");
    Ok(cmd)
}

pub fn gh_output(cwd: &Path, args: &[&str]) -> Result<Output, String> {
    let mut cmd = gh_command()?;
    cmd.current_dir(cwd).args(args);
    cmd.output()
        .map_err(|e| format!("Could not run GitHub CLI (`gh`): {e}"))
}

pub fn gh_run(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = gh_output(cwd, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(output_error(&out, &format!("gh {} failed", args.join(" "))))
    }
}

pub fn gh_run_raw(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = gh_output(cwd, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(output_error(&out, &format!("gh {} failed", args.join(" "))))
    }
}

fn detect_default_branch(cwd: &Path, current_branch: Option<&str>) -> String {
    if let Ok(head) = run_git(
        cwd,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    ) {
        if let Some(name) = head.strip_prefix("origin/") {
            if !name.trim().is_empty() {
                return name.trim().to_string();
            }
        }
    }
    for candidate in ["main", "master"] {
        if run_git(
            cwd,
            &[
                "show-ref",
                "--verify",
                "--quiet",
                &format!("refs/heads/{candidate}"),
            ],
        )
        .is_ok()
        {
            return candidate.to_string();
        }
        if run_git(
            cwd,
            &[
                "show-ref",
                "--verify",
                "--quiet",
                &format!("refs/remotes/origin/{candidate}"),
            ],
        )
        .is_ok()
        {
            return candidate.to_string();
        }
    }
    current_branch.unwrap_or("main").to_string()
}

fn commits_ahead_of_base(cwd: &Path, default_branch: &str) -> i64 {
    let remote_ref = format!("origin/{default_branch}");
    let base = if run_git(cwd, &["rev-parse", "--verify", "--quiet", &remote_ref]).is_ok() {
        Some(remote_ref)
    } else if run_git(cwd, &["rev-parse", "--verify", "--quiet", default_branch]).is_ok() {
        Some(default_branch.to_string())
    } else {
        None
    };
    let range = match base {
        Some(b) => format!("{b}..HEAD"),
        None => "HEAD".to_string(),
    };
    run_git(cwd, &["rev-list", "--count", &range])
        .ok()
        .and_then(|s| s.trim().parse::<i64>().ok())
        .unwrap_or(0)
}

pub fn inspect_ship_git_state(cwd: &Path) -> Result<ShipGitState, String> {
    let inside = run_git(cwd, &["rev-parse", "--is-inside-work-tree"]).unwrap_or_default();
    if inside.trim() != "true" {
        return Err(format!("{} is not inside a git work tree", cwd.display()));
    }
    let branch = run_git(cwd, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let default_branch = detect_default_branch(cwd, branch.as_deref());
    let is_default_branch = branch
        .as_deref()
        .map(|b| {
            b == default_branch
                || b == "main" && default_branch == "master"
                || b == "master" && default_branch == "main"
        })
        .unwrap_or(true);
    let clean = run_git(cwd, &["status", "--porcelain"])
        .map(|s| s.trim().is_empty())
        .unwrap_or(false);
    let remotes_text = run_git(cwd, &["remote"]).unwrap_or_default();
    let remote_name = if remotes_text.lines().any(|l| l.trim() == "origin") {
        Some("origin".to_string())
    } else {
        remotes_text
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(str::to_string)
    };
    let has_remote = remote_name.is_some();
    let has_github_remote = remote_name
        .as_deref()
        .and_then(|r| run_git(cwd, &["remote", "get-url", r]).ok())
        .map(|url| url.contains("github.com"))
        .unwrap_or(false)
        || vibegrid_app::scm::github_repo(cwd).is_ok();
    let upstream = run_git(
        cwd,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .ok()
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());
    let expected_remote = remote_name.as_deref().unwrap_or("origin");
    let own_upstream = branch
        .as_deref()
        .map(|b| is_own_upstream_for_remote(b, upstream.as_deref(), expected_remote))
        .unwrap_or(false);
    let commits_ahead = commits_ahead_of_base(cwd, &default_branch);
    let gh_authenticated = gh_output(cwd, &["auth", "status"])
        .map(|out| out.status.success())
        .unwrap_or(false);
    Ok(ShipGitState {
        branch,
        default_branch,
        is_default_branch,
        clean,
        has_remote,
        remote_name,
        has_github_remote,
        commits_ahead,
        upstream,
        own_upstream,
        gh_authenticated,
    })
}

pub fn ship_state_safety_refusal(state: &ShipGitState) -> Option<String> {
    if state.is_default_branch || state.branch.as_deref().unwrap_or("").is_empty() {
        return Some("Refusing to open a PR from the default branch or a detached HEAD. Switch to a task branch first.".to_string());
    }
    if !state.clean {
        return Some(
            "The worktree has uncommitted changes. Commit or clean them before opening a PR."
                .to_string(),
        );
    }
    if !state.has_remote {
        return Some("This repository has no git remote to push to.".to_string());
    }
    if !state.has_github_remote {
        return Some("The git remote does not point to GitHub.".to_string());
    }
    if state.commits_ahead <= 0 {
        return Some(format!(
            "The branch has no commits ahead of {}.",
            state.default_branch
        ));
    }
    if !state.own_upstream {
        return Some(
            "This branch tracks a foreign upstream. Refusing to push to someone else's branch."
                .to_string(),
        );
    }
    if !state.gh_authenticated {
        return Some("GitHub CLI is not signed in. Run `gh auth login` and try again.".to_string());
    }
    None
}

pub fn ship_pr_window_refusal(
    state: &ShipGitState,
    completed_at_ms: i64,
    now_ms: i64,
) -> Option<String> {
    let elapsed = now_ms - completed_at_ms;
    if !(0..=SHIP_WINDOW_MS).contains(&elapsed) {
        return Some("The 1-hour window after task completion has passed.".to_string());
    }
    ship_state_safety_refusal(state)
}

pub fn find_branch_pr(cwd: &Path, branch: &str) -> Result<Option<PrDetail>, String> {
    if !is_valid_branch_name(branch) {
        return Err("Invalid branch name".to_string());
    }
    let raw = gh_run(
        cwd,
        &[
            "pr", "list", "--head", branch, "--state", "all", "--limit", "10", "--json", "number",
        ],
    )?;
    let arr: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
    for item in arr {
        if let Some(number) = item.get("number").and_then(Value::as_i64) {
            if let Ok(detail) = fetch_pr_detail(cwd, number) {
                return Ok(Some(detail));
            }
        }
    }
    Ok(None)
}

fn normalize_gh_state(raw: &str) -> String {
    match raw.trim().to_uppercase().as_str() {
        "MERGED" => "merged".to_string(),
        "CLOSED" => "closed".to_string(),
        _ => "open".to_string(),
    }
}

fn normalize_check_item(entry: &Value) -> Option<PrCheckItem> {
    let obj = entry.as_object()?;
    let name = obj
        .get("name")
        .and_then(Value::as_str)
        .or_else(|| obj.get("context").and_then(Value::as_str))
        .unwrap_or("check")
        .to_string();
    let workflow = obj
        .get("workflowName")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let url = obj
        .get("detailsUrl")
        .and_then(Value::as_str)
        .or_else(|| obj.get("targetUrl").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let status_raw = obj
        .get("conclusion")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| obj.get("state").and_then(Value::as_str))
        .or_else(|| obj.get("status").and_then(Value::as_str))
        .unwrap_or("")
        .to_uppercase();
    let status = match status_raw.as_str() {
        "SUCCESS" | "NEUTRAL" | "SKIPPED" => "success",
        "FAILURE" | "TIMED_OUT" | "ACTION_REQUIRED" | "ERROR" => "failure",
        "CANCELLED" => "cancelled",
        "IN_PROGRESS" => "in_progress",
        "QUEUED" | "PENDING" | "EXPECTED" | "WAITING" | "REQUESTED" => "pending",
        _ => {
            let run_status = obj
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_uppercase();
            if run_status == "IN_PROGRESS" {
                "in_progress"
            } else if run_status == "QUEUED" {
                "queued"
            } else {
                "pending"
            }
        }
    };
    Some(PrCheckItem {
        name,
        status: status.to_string(),
        url,
        workflow,
    })
}

pub fn fetch_pr_detail(cwd: &Path, pr_number: i64) -> Result<PrDetail, String> {
    if pr_number <= 0 {
        return Err("Invalid pull request number".to_string());
    }
    let raw = gh_run(
        cwd,
        &[
            "pr",
            "view",
            &pr_number.to_string(),
            "--json",
            "number,url,state,isDraft,headRefOid,baseRefName,mergeStateStatus,mergeable,statusCheckRollup,additions,deletions,changedFiles",
        ],
    )?;
    let v: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Could not parse PR detail from gh: {e}"))?;
    let checks = v
        .get("statusCheckRollup")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(normalize_check_item).collect())
        .unwrap_or_default();
    Ok(PrDetail {
        number: v.get("number").and_then(Value::as_i64).unwrap_or(pr_number),
        url: v
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        state: normalize_gh_state(v.get("state").and_then(Value::as_str).unwrap_or("OPEN")),
        is_draft: v.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
        head_sha: v
            .get("headRefOid")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        base_branch: v
            .get("baseRefName")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_string(),
        merge_state_status: v
            .get("mergeStateStatus")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        mergeable: v
            .get("mergeable")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        checks,
        additions: v.get("additions").and_then(Value::as_i64).unwrap_or(0),
        deletions: v.get("deletions").and_then(Value::as_i64).unwrap_or(0),
        changed_files: v.get("changedFiles").and_then(Value::as_i64).unwrap_or(0),
    })
}

pub fn build_merge_proof_for(
    cwd: &Path,
    detail: &PrDetail,
    scope_paths: Option<Vec<String>>,
) -> MergeProof {
    let diff_result = gh_run_raw(cwd, &["pr", "diff", &detail.number.to_string()]);
    let (patch, patch_complete) = match diff_result {
        Ok(text) => (text, true),
        Err(_) => (String::new(), false),
    };
    let scoped = scope_paths.filter(|p| !p.is_empty());
    evaluate_merge_proof(&MergeProofInput {
        pr_number: detail.number,
        pr_url: detail.url.clone(),
        head_sha: detail.head_sha.clone(),
        base_branch: detail.base_branch.clone(),
        state: detail.state.clone(),
        is_draft: detail.is_draft,
        checks: detail.checks.clone(),
        merge_state_status: detail.merge_state_status.clone(),
        mergeability: detail.mergeable.clone(),
        patch,
        patch_complete,
        scope_paths: scoped,
        additions: detail.additions,
        deletions: detail.deletions,
        changed_files: detail.changed_files,
        checked_at: iso8601_utc(now_ms()),
    })
}

pub(crate) fn task_cwd(task: &vibegrid_app::teammates::TeammateTask) -> PathBuf {
    task.worktree_cwd
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(&task.target_project_cwd))
}

pub(crate) fn task_pr_number(task: &vibegrid_app::teammates::TeammateTask) -> Option<i64> {
    task.progress
        .as_ref()
        .and_then(|p| p.get("pr"))
        .and_then(|pr| pr.get("number"))
        .and_then(Value::as_i64)
        .filter(|n| *n > 0)
}

fn scope_paths_for_task(
    conn: &rusqlite::Connection,
    task: &vibegrid_app::teammates::TeammateTask,
) -> Option<Vec<String>> {
    let profile = load_profile_by_id_db(conn, None, &task.teammate_id)
        .ok()
        .flatten()?;
    if profile.scope.paths.is_empty() {
        None
    } else {
        Some(profile.scope.paths)
    }
}

#[cfg(test)]
pub fn verify_merge_preconditions(
    proof: &MergeProof,
    expected_head_sha: &str,
    human_rooted: bool,
) -> Result<(), String> {
    verify_merge_preconditions_with_mode(proof, expected_head_sha, human_rooted, true)
}

pub fn verify_merge_preconditions_with_mode(
    proof: &MergeProof,
    expected_head_sha: &str,
    human_rooted: bool,
    strict_proof: bool,
) -> Result<(), String> {
    vibegrid_app::teammates::authorize_human_rooted(human_rooted, "merge a pull request")?;
    if proof.head_sha.trim().is_empty()
        || proof.head_sha == "unknown"
        || proof.head_sha != expected_head_sha.trim()
    {
        return Err(format!(
            "Merge refused: pull request head is {} but you reviewed {}. Refresh merge proof and try again.",
            short_sha(&proof.head_sha),
            short_sha(expected_head_sha)
        ));
    }
    if proof.state != "open" {
        return Err(format!(
            "Merge refused: pull request is {} (not open).",
            proof.state
        ));
    }
    if proof.conflicts {
        return Err(
            "Merge refused: pull request has merge conflicts with its base branch.".to_string(),
        );
    }
    if proof.behind {
        return Err("Merge refused: pull request branch is behind its base branch. Use Update branch first.".to_string());
    }
    if strict_proof && !proof.ready {
        return Err(
            "Merge refused: merge proof is not ready (checks must pass on the current head and the full diff must be readable)."
                .to_string(),
        );
    }
    Ok(())
}

fn short_sha(sha: &str) -> String {
    sha.chars().take(10).collect()
}

pub fn merge_method_order(requested: &str) -> Vec<&'static str> {
    let first = match requested.trim().to_lowercase().as_str() {
        "merge" | "merge-commit" => "--merge",
        "rebase" => "--rebase",
        _ => "--squash",
    };
    let mut out = vec![first];
    for candidate in ["--squash", "--merge", "--rebase"] {
        if candidate != first {
            out.push(candidate);
        }
    }
    out
}

pub fn should_fallback_merge_method(message: &str) -> bool {
    let m = message.to_lowercase();
    if m.contains("head") && (m.contains("changed") || m.contains("modified")) {
        return false;
    }
    m.contains("not allowed")
        || m.contains("not enabled")
        || m.contains("disabled")
        || m.contains("merge method")
        || m.contains("rebase and merge")
        || m.contains("squash and merge")
}

pub fn is_merge_queue_error(message: &str) -> bool {
    let m = message.to_lowercase();
    m.contains("merge queue")
        || m.contains("merge_queue")
        || m.contains("required by branch protection")
        || m.contains("auto-merge")
        || m.contains("automerge")
}

pub fn merge_pr_with_proof(
    cwd: &Path,
    pr_number: i64,
    expected_head_sha: &str,
    method: &str,
    strict_proof: bool,
    check_fresh_proof: impl FnOnce() -> Result<MergeProof, String>,
) -> Result<MergeActionResult, String> {
    let fresh = check_fresh_proof()?;
    verify_merge_preconditions_with_mode(&fresh, expected_head_sha, true, strict_proof)?;
    let mut last_err = String::new();
    for flag in merge_method_order(method) {
        let num = pr_number.to_string();
        let args = [
            "pr",
            "merge",
            &num,
            flag,
            "--match-head-commit",
            expected_head_sha,
        ];
        let out = gh_output(cwd, &args)?;
        if out.status.success() {
            let state = fetch_pr_detail(cwd, pr_number)
                .map(|d| d.state)
                .unwrap_or_else(|_| "merged".to_string());
            if state == "merged" {
                return Ok(MergeActionResult {
                    merged: true,
                    message: format!("Merged PR #{pr_number} ({flag})."),
                });
            }
            let queue_args = [
                "pr",
                "merge",
                &num,
                flag,
                "--auto",
                "--match-head-commit",
                expected_head_sha,
            ];
            let queued = gh_output(cwd, &queue_args)?;
            if queued.status.success() {
                return Ok(MergeActionResult {
                    merged: false,
                    message: format!("Enabled auto-merge / merge queue for PR #{pr_number}."),
                });
            }
            return Ok(MergeActionResult {
                merged: false,
                message: format!("PR #{pr_number} merge was accepted and is finishing on GitHub."),
            });
        }
        let detail = output_error(&out, "gh pr merge failed");
        let num = pr_number.to_string();
        if is_merge_queue_error(&detail)
            || fresh.checks == "passing" && detail.to_lowercase().contains("blocked")
        {
            let auto_args = [
                "pr",
                "merge",
                &num,
                flag,
                "--auto",
                "--match-head-commit",
                expected_head_sha,
            ];
            let auto_out = gh_output(cwd, &auto_args)?;
            if auto_out.status.success() {
                return Ok(MergeActionResult {
                    merged: false,
                    message: format!(
                        "Queued PR #{pr_number} on the merge queue (auto-merge enabled)."
                    ),
                });
            }
            let auto_err = output_error(&auto_out, "gh pr merge --auto failed");
            last_err = format!("{detail}\n{auto_err}");
            if !should_fallback_merge_method(&auto_err) && !is_merge_queue_error(&auto_err) {
                return Err(last_err);
            }
            continue;
        }
        last_err = detail;
        if !should_fallback_merge_method(&last_err) {
            return Err(format!("Merge refused by GitHub: {last_err}"));
        }
    }
    Err(format!("No allowed merge method succeeded: {last_err}"))
}

pub fn apply_local_branch(main_cwd: &Path, branch: &str) -> Result<ApplyLocalResult, String> {
    if !is_valid_branch_name(branch) {
        return Err("Invalid or unsafe branch name.".to_string());
    }
    let inside = run_git(main_cwd, &["rev-parse", "--is-inside-work-tree"])?;
    if inside.trim() != "true" {
        return Err("Target checkout is not a git repository.".to_string());
    }
    run_git(main_cwd, &["check-ref-format", "--branch", branch])?;
    run_git(main_cwd, &["rev-parse", "--verify", "--quiet", branch]).map_err(|_| {
        format!(
            "Branch '{branch}' does not exist in {}.",
            main_cwd.display()
        )
    })?;
    let status = run_git_raw(main_cwd, &["status", "--porcelain"])?;
    if !status.trim().is_empty() {
        return Ok(ApplyLocalResult {
            merged: false,
            conflicts: Vec::new(),
            message: Some(
                "Local checkout is not clean. Commit or stash its changes before applying a task branch."
                    .to_string(),
            ),
        });
    }
    let ancestor = git_output(main_cwd, &["merge-base", "--is-ancestor", branch, "HEAD"])?;
    if ancestor.status.success() {
        return Ok(ApplyLocalResult {
            merged: false,
            conflicts: Vec::new(),
            message: Some(format!(
                "Branch '{branch}' is already applied to this checkout."
            )),
        });
    }
    if ancestor.status.code() != Some(1) {
        return Err(output_error(&ancestor, "git merge-base failed"));
    }
    let merge_out = git_output(main_cwd, &["merge", "--no-edit", branch])?;
    if merge_out.status.success() {
        return Ok(ApplyLocalResult {
            merged: true,
            conflicts: Vec::new(),
            message: Some(format!(
                "Merged '{branch}' into this checkout with git merge --no-edit."
            )),
        });
    }
    let merge_detail = output_error(&merge_out, "git merge failed");
    let mut conflicts: Vec<String> =
        run_git_raw(main_cwd, &["diff", "--name-only", "--diff-filter=U"])
            .unwrap_or_default()
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_string)
            .collect();
    if conflicts.is_empty() {
        if let Ok(porcelain) = run_git_raw(main_cwd, &["status", "--porcelain"]) {
            for line in porcelain.lines() {
                if line.len() > 3 {
                    let code = &line[..2];
                    if matches!(code, "UU" | "AA" | "DD" | "AU" | "UA" | "DU" | "UD") {
                        let path = line[3..].trim().to_string();
                        if !path.is_empty() && !conflicts.contains(&path) {
                            conflicts.push(path);
                        }
                    }
                }
            }
        }
    }
    let _ = git_output(main_cwd, &["merge", "--abort"]);
    Ok(ApplyLocalResult {
        merged: false,
        conflicts: conflicts.clone(),
        message: Some(if conflicts.is_empty() {
            format!("Merge aborted: {merge_detail}")
        } else {
            format!(
                "Merge conflicted in {} file(s); ran git merge --abort.",
                conflicts.len()
            )
        }),
    })
}

pub fn ship_task_pr(
    cwd: &Path,
    branch: &str,
    title: &str,
    body: &str,
) -> Result<ShippedPr, String> {
    if !is_valid_branch_name(branch) {
        return Err("Invalid branch name.".to_string());
    }
    let state = inspect_ship_git_state(cwd)?;
    if state.branch.as_deref() != Some(branch) {
        return Err(format!(
            "Worktree is on branch '{}', expected '{branch}'.",
            state.branch.unwrap_or_else(|| "detached".to_string())
        ));
    }
    if let Some(refusal) = ship_state_safety_refusal(&state) {
        return Err(refusal);
    }
    if let Some(existing) = find_branch_pr(cwd, branch)? {
        return Ok(ShippedPr {
            number: existing.number,
            url: existing.url,
            state: existing.state,
            is_draft: existing.is_draft,
            head_sha: existing.head_sha.unwrap_or_default(),
            base_branch: existing.base_branch,
        });
    }
    let remote = state.remote_name.as_deref().unwrap_or("origin");
    run_git(cwd, &["push", "--set-upstream", remote, branch])?;
    let base = state.default_branch.clone();
    let clean_title = if title.trim().is_empty() {
        branch
    } else {
        title.trim()
    };
    let url = match vibegrid_app::scm::pr_create(cwd, clean_title, body, &base, branch) {
        Ok(url) => url,
        Err(err) => {
            if let Some(existing) = find_branch_pr(cwd, branch)? {
                return Ok(ShippedPr {
                    number: existing.number,
                    url: existing.url,
                    state: existing.state,
                    is_draft: existing.is_draft,
                    head_sha: existing.head_sha.unwrap_or_default(),
                    base_branch: existing.base_branch,
                });
            }
            return Err(err);
        }
    };
    let number = url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .and_then(|s| s.parse::<i64>().ok())
        .or_else(|| find_branch_pr(cwd, branch).ok().flatten().map(|d| d.number))
        .ok_or_else(|| {
            format!("Pull request was created ({url}) but its number could not be read.")
        })?;
    let detail = fetch_pr_detail(cwd, number)?;
    Ok(ShippedPr {
        number: detail.number,
        url: if detail.url.is_empty() {
            url
        } else {
            detail.url
        },
        state: detail.state,
        is_draft: detail.is_draft,
        head_sha: detail.head_sha.unwrap_or_default(),
        base_branch: detail.base_branch,
    })
}

pub(crate) fn update_task_pr_progress(
    conn: &rusqlite::Connection,
    task_id: &str,
    patch: Value,
) -> Result<Option<vibegrid_app::teammates::TeammateTask>, String> {
    let Some(mut task) = load_task_by_id_db(conn, task_id)? else {
        return Ok(None);
    };
    let mut progress = task.progress.clone().unwrap_or_else(|| json!({}));
    if !progress.is_object() {
        progress = json!({});
    }
    if let (Some(dst), Some(src)) = (progress.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            if v.is_null() {
                dst.remove(k);
            } else if k == "pr" {
                let mut merged_pr = dst
                    .get("pr")
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default();
                if let Some(src_pr) = v.as_object() {
                    for (pk, pv) in src_pr {
                        merged_pr.insert(pk.clone(), pv.clone());
                    }
                }
                dst.insert("pr".to_string(), Value::Object(merged_pr));
            } else {
                dst.insert(k.clone(), v.clone());
            }
        }
    }
    task.progress = Some(progress);
    task.updated_at = now_ms();
    let (saved, _) = upsert_task_db(conn, &task)?;
    Ok(Some(saved))
}

fn resolve_cards_for_task_db(
    conn: &rusqlite::Connection,
    task_id: &str,
    kind: &str,
    option_id: &str,
    label: &str,
) -> Result<Vec<TeammateCard>, String> {
    let mut changed = Vec::new();
    for mut card in load_cards_db(conn) {
        if card.kind != kind || card.resolved_at.is_some() {
            continue;
        }
        if card.payload.get("taskId").and_then(Value::as_str) != Some(task_id) {
            continue;
        }
        card.option_id = Some(option_id.to_string());
        card.label = Some(label.to_string());
        card.resolved_at = Some(now_ms());
        card.outcome = Some(json!({ "taskId": task_id, "optionId": option_id }));
        let saved = upsert_card_db(conn, &card)?;
        changed.push(saved);
    }
    Ok(changed)
}

pub(crate) fn ship_task_pr_from_card_blocking(
    app: &AppHandle,
    card_id: &str,
    human_rooted: bool,
) -> Result<TeammateCard, String> {
    vibegrid_app::teammates::authorize_human_rooted(
        human_rooted,
        "push a branch and open a pull request",
    )?;
    let (card, task, cwd, branch) = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        let card = load_cards_db(&conn)
            .into_iter()
            .find(|c| c.card_id == card_id)
            .ok_or_else(|| format!("Card not found: {card_id}"))?;
        if card.kind != "ship-pr" {
            return Err("Only ship-pr cards can be shipped.".to_string());
        }
        if card.resolved_at.is_some() {
            return Ok(card);
        }
        let task_id = card
            .payload
            .get("taskId")
            .and_then(Value::as_str)
            .ok_or_else(|| "This ship-pr card has no taskId.".to_string())?;
        let task = load_task_by_id_db(&conn, task_id)?
            .ok_or_else(|| format!("Task not found: {task_id}"))?;
        let branch = task
            .branch
            .clone()
            .or_else(|| {
                card.payload
                    .get("branch")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .ok_or_else(|| "This task has no branch to push.".to_string())?;
        let cwd = task
            .worktree_cwd
            .clone()
            .or_else(|| {
                card.payload
                    .get("worktreeCwd")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(&task.target_project_cwd));
        (card, task, cwd, branch)
    };

    let shipped = ship_task_pr(
        &cwd,
        &branch,
        &task.title,
        &format!("Opened by Crew for task `{}`.", task.task_id),
    )?;

    let (saved_card, task_now, merge_card_opt) = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        let task_now = update_task_pr_progress(
            &conn,
            &task.task_id,
            json!({
                "pr": {
                    "number": shipped.number,
                    "url": shipped.url,
                    "state": shipped.state,
                    "isDraft": shipped.is_draft,
                    "headSha": shipped.head_sha,
                    "baseBranch": shipped.base_branch,
                }
            }),
        )?;
        let mut resolved = card;
        resolved.option_id = Some("ship".to_string());
        resolved.label = Some(format!("Opened PR #{}", shipped.number));
        resolved.outcome = Some(json!({
            "prNumber": shipped.number,
            "prUrl": shipped.url,
            "headSha": shipped.head_sha,
        }));
        resolved.resolved_at = Some(now_ms());
        let saved = upsert_card_db(&conn, &resolved)?;
        let merge_card = maybe_insert_merge_card_db(&conn, &task.task_id, &shipped)?;
        (saved, task_now, merge_card)
    };

    emit_teammate_event(
        app,
        json!({ "kind": "card-upserted", "card": saved_card, "at": now_ms() }),
    );
    if let Some(t) = task_now {
        emit_teammate_event(
            app,
            json!({ "kind": "task-upserted", "task": t, "at": now_ms() }),
        );
    }
    if let Some(mc) = merge_card_opt {
        emit_teammate_event(
            app,
            json!({ "kind": "card-upserted", "card": mc, "at": now_ms() }),
        );
    }
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    load_cards_db(&conn)
        .into_iter()
        .find(|c| c.card_id == card_id)
        .ok_or_else(|| format!("Card not found: {card_id}"))
}

pub(crate) fn maybe_insert_merge_card_db(
    conn: &rusqlite::Connection,
    task_id: &str,
    shipped: &ShippedPr,
) -> Result<Option<TeammateCard>, String> {
    if shipped.state != "open" || shipped.is_draft || shipped.head_sha.is_empty() {
        return Ok(None);
    }
    let Some(task) = load_task_by_id_db(conn, task_id)? else {
        return Ok(None);
    };
    let Some(profile) = load_profile_by_id_db(conn, None, &task.teammate_id)? else {
        return Ok(None);
    };
    let already = load_cards_db(conn).into_iter().any(|c| {
        c.kind == "merge-pr"
            && (c.payload.get("taskId").and_then(Value::as_str) == Some(task_id)
                || c.payload.get("prNumber").and_then(Value::as_i64) == Some(shipped.number))
            && c.payload.get("headSha").and_then(Value::as_str) == Some(shipped.head_sha.as_str())
    });
    if already {
        return Ok(None);
    }
    let now = now_ms();
    let card = TeammateCard {
        card_id: uuid::Uuid::new_v4().to_string(),
        session_id: profile.session_id,
        teammate_id: Some(profile.id),
        kind: "merge-pr".to_string(),
        payload: json!({
            "taskId": task_id,
            "prNumber": shipped.number,
            "prUrl": shipped.url,
            "headSha": shipped.head_sha,
            "baseBranch": shipped.base_branch,
            "branch": task.branch,
        }),
        option_id: None,
        label: None,
        outcome: None,
        resolved_at: None,
        message_id: None,
        created_at: now,
        updated_at: now,
    };
    upsert_card_db(conn, &card).map(Some)
}

pub(crate) fn merge_task_from_card_blocking(
    app: &AppHandle,
    card_id: &str,
    human_rooted: bool,
) -> Result<TeammateCard, String> {
    vibegrid_app::teammates::authorize_human_rooted(human_rooted, "merge a pull request")?;
    let (task_id, head_sha, mut card) = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        let card = load_cards_db(&conn)
            .into_iter()
            .find(|c| c.card_id == card_id)
            .ok_or_else(|| format!("Card not found: {card_id}"))?;
        if card.kind != "merge-pr" {
            return Err("Only merge-pr cards can merge a pull request.".to_string());
        }
        if card.resolved_at.is_some() {
            return Ok(card);
        }
        let task_id = card
            .payload
            .get("taskId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "This merge-pr card has no taskId.".to_string())?;
        let head_sha = card
            .payload
            .get("headSha")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "This merge-pr card is missing its locked headSha.".to_string())?;
        (task_id, head_sha, card)
    };
    let result = merge_task_core(app, &task_id, &head_sha, "squash", human_rooted)?;
    let updated = if result.merged {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        load_cards_db(&conn)
            .into_iter()
            .find(|c| c.card_id == card_id)
            .unwrap_or(card)
    } else {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        card.outcome = Some(json!({ "note": result.message }));
        upsert_card_db(&conn, &card)?
    };
    emit_teammate_event(
        app,
        json!({ "kind": "card-upserted", "card": updated, "at": now_ms() }),
    );
    Ok(updated)
}

fn merge_task_core(
    app: &AppHandle,
    task_id: &str,
    expected_head_sha: &str,
    method: &str,
    human_rooted: bool,
) -> Result<MergeActionResult, String> {
    vibegrid_app::teammates::authorize_human_rooted(human_rooted, "merge a pull request")?;
    let (cwd, initial_number, card_pr_number, branch) = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        let task = load_task_by_id_db(&conn, task_id)?
            .ok_or_else(|| format!("Task not found: {task_id}"))?;
        let cwd = task_cwd(&task);
        let card_pr = load_cards_db(&conn)
            .into_iter()
            .filter(|c| {
                c.kind == "merge-pr"
                    && c.payload.get("taskId").and_then(Value::as_str) == Some(task_id)
            })
            .filter_map(|c| c.payload.get("prNumber").and_then(Value::as_i64))
            .next();
        (cwd, task_pr_number(&task), card_pr, task.branch)
    };
    let pr_number = match initial_number.or(card_pr_number) {
        Some(n) => n,
        None => {
            let b = branch
                .as_deref()
                .ok_or_else(|| "Task has no linked pull request to merge.".to_string())?;
            find_branch_pr(&cwd, b)?
                .map(|d| d.number)
                .ok_or_else(|| "Task has no linked pull request to merge.".to_string())?
        }
    };

    let strict_proof = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        crate::teammates::load_settings_db(&conn).merge_proof_enabled
    };
    let outcome = merge_pr_with_proof(
        &cwd,
        pr_number,
        expected_head_sha,
        method,
        strict_proof,
        || {
            let store = app.state::<SessionStore>();
            let conn = store.lock_conn()?;
            let task = load_task_by_id_db(&conn, task_id)?
                .ok_or_else(|| format!("Task not found: {task_id}"))?;
            let scope = scope_paths_for_task(&conn, &task);
            drop(conn);
            let detail = fetch_pr_detail(&cwd, pr_number)?;
            Ok(build_merge_proof_for(&cwd, &detail, scope))
        },
    )?;

    if outcome.merged {
        let (task_opt, cards) = {
            let store = app.state::<SessionStore>();
            let conn = store.lock_conn()?;
            let mut patch_pr = json!({ "state": "merged" });
            if let Some(obj) = patch_pr.as_object_mut() {
                obj.insert("number".to_string(), json!(pr_number));
            }
            let task = update_task_pr_progress(&conn, task_id, json!({ "pr": patch_pr }))?;
            let mut cards = resolve_cards_for_task_db(
                &conn,
                task_id,
                "merge-pr",
                "merge",
                &format!("Merged PR #{pr_number}"),
            )?;
            for mut card in load_cards_db(&conn) {
                if card.kind == "merge-pr" && card.resolved_at.is_none() {
                    let same_pr =
                        card.payload.get("prNumber").and_then(Value::as_i64) == Some(pr_number);
                    if same_pr && card.payload.get("taskId").is_none() {
                        card.option_id = Some("merge".to_string());
                        card.label = Some(format!("Merged PR #{pr_number}"));
                        card.resolved_at = Some(now_ms());
                        if let Ok(saved) = upsert_card_db(&conn, &card) {
                            cards.push(saved);
                        }
                    }
                }
            }
            (task, cards)
        };
        if let Some(t) = task_opt {
            emit_teammate_event(
                app,
                json!({ "kind": "task-upserted", "task": t, "at": now_ms() }),
            );
        }
        for c in cards {
            emit_teammate_event(
                app,
                json!({ "kind": "card-upserted", "card": c, "at": now_ms() }),
            );
        }
    }
    Ok(outcome)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGitInfo {
    pub path: String,
    pub root: String,
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub dirty: bool,
    pub upstream: Option<String>,
    pub remote: Option<String>,
}

fn clean_git_path(raw: &str) -> String {
    raw.strip_prefix(r"\\?\").unwrap_or(raw).to_string()
}

pub fn inspect_workspace_git(cwd: &Path) -> Result<WorkspaceGitInfo, String> {
    if !cwd.is_dir() {
        return Err(format!("Folder does not exist: {}", cwd.display()));
    }
    let canonical = cwd
        .canonicalize()
        .map_err(|e| format!("Cannot resolve {}: {e}", cwd.display()))?;
    let canonical_text = clean_git_path(&canonical.to_string_lossy());
    let inside = run_git(&canonical, &["rev-parse", "--is-inside-work-tree"])
        .map(|v| v.trim() == "true")
        .unwrap_or(false);
    if !inside {
        return Ok(WorkspaceGitInfo {
            path: canonical_text.clone(),
            root: canonical_text,
            is_git_repo: false,
            branch: None,
            dirty: false,
            upstream: None,
            remote: None,
        });
    }
    let root = run_git(&canonical, &["rev-parse", "--show-toplevel"])
        .map(|s| clean_git_path(&s))
        .unwrap_or_else(|_| canonical_text.clone());
    let branch = run_git(&canonical, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let dirty = run_git(&canonical, &["status", "--porcelain"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let upstream = run_git(
        &canonical,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());
    let remote = run_git(&canonical, &["remote"]).ok().and_then(|remotes| {
        let names: Vec<&str> = remotes
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        let chosen = if names.contains(&"origin") {
            Some("origin")
        } else {
            names.first().copied()
        }?;
        run_git(&canonical, &["remote", "get-url", chosen])
            .ok()
            .map(|url| url.trim().to_string())
            .filter(|url| !url.is_empty())
    });
    Ok(WorkspaceGitInfo {
        path: canonical_text,
        root,
        is_git_repo: true,
        branch,
        dirty,
        upstream,
        remote,
    })
}

#[tauri::command]
pub async fn teammates_workspace_git_info(cwd: String) -> Result<WorkspaceGitInfo, String> {
    let trimmed = cwd.trim().to_string();
    if trimmed.is_empty() {
        return Err("Working directory is required.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let expanded = crate::fs::expand_home(&trimmed);
        inspect_workspace_git(&expanded)
    })
    .await
    .map_err(|e| format!("Workspace git worker failed: {e}"))?
}

#[tauri::command]
pub async fn teammates_merge_proof(app: AppHandle, task_id: String) -> Result<MergeProof, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (cwd, number_opt, branch, scope) = {
            let store = app.state::<SessionStore>();
            let conn = store.lock_conn()?;
            let task = load_task_by_id_db(&conn, &task_id)?
                .ok_or_else(|| format!("Task not found: {task_id}"))?;
            let scope = scope_paths_for_task(&conn, &task);
            (
                task_cwd(&task),
                task_pr_number(&task),
                task.branch.clone(),
                scope,
            )
        };
        let number = match number_opt {
            Some(n) => n,
            None => {
                let b = branch
                    .as_deref()
                    .ok_or_else(|| "Task has no branch or linked pull request yet.".to_string())?;
                find_branch_pr(&cwd, b)?
                    .map(|d| d.number)
                    .ok_or_else(|| "Task has no linked pull request yet.".to_string())?
            }
        };
        let detail = fetch_pr_detail(&cwd, number)?;
        Ok(build_merge_proof_for(&cwd, &detail, scope))
    })
    .await
    .map_err(|e| format!("Merge proof worker failed: {e}"))?
}

#[tauri::command]
pub async fn teammates_merge(
    app: AppHandle,
    task_id: String,
    expected_head_sha: String,
    method: String,
) -> Result<MergeActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        merge_task_core(&app, &task_id, &expected_head_sha, &method, true)
    })
    .await
    .map_err(|e| format!("Merge worker failed: {e}"))?
}

#[tauri::command]
pub async fn teammates_update_branch(
    app: AppHandle,
    task_id: String,
) -> Result<UpdateBranchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (cwd, branch, number) = {
            let store = app.state::<SessionStore>();
            let conn = store.lock_conn()?;
            let task = load_task_by_id_db(&conn, &task_id)?
                .ok_or_else(|| format!("Task not found: {task_id}"))?;
            (task_cwd(&task), task.branch.clone(), task_pr_number(&task))
        };
        let number = match number {
            Some(n) => n,
            None => {
                let b = branch.ok_or_else(|| "Task has no branch or linked PR.".to_string())?;
                find_branch_pr(&cwd, &b)?
                    .map(|d| d.number)
                    .ok_or_else(|| "Task has no linked pull request yet.".to_string())?
            }
        };
        let repo = vibegrid_app::scm::github_repo(&cwd)?;
        let endpoint = format!("repos/{repo}/pulls/{number}/update-branch");
        match gh_run(&cwd, &["api", &endpoint, "--method", "PUT"]) {
            Ok(_) => Ok(UpdateBranchResult {
                updated: true,
                message: Some(format!(
                    "Updating PR #{number} branch from its base on GitHub."
                )),
            }),
            Err(err)
                if err.to_lowercase().contains("up to date")
                    || err.to_lowercase().contains("up-to-date") =>
            {
                Ok(UpdateBranchResult {
                    updated: false,
                    message: Some("Branch is already up to date with its base.".to_string()),
                })
            }
            Err(err) => Err(format!("Could not update branch: {err}")),
        }
    })
    .await
    .map_err(|e| format!("Update branch worker failed: {e}"))?
}

#[tauri::command]
pub async fn teammates_apply_local(
    app: AppHandle,
    task_id: String,
) -> Result<ApplyLocalResult, String> {
    let result = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        let task_id = task_id.clone();
        move || {
            let (main_cwd, branch) = {
                let store = app.state::<SessionStore>();
                let conn = store.lock_conn()?;
                let task = load_task_by_id_db(&conn, &task_id)?
                    .ok_or_else(|| format!("Task not found: {task_id}"))?;
                let branch = task
                    .branch
                    .clone()
                    .ok_or_else(|| "Task has no branch to apply.".to_string())?;
                (PathBuf::from(&task.target_project_cwd), branch)
            };
            apply_local_branch(&main_cwd, &branch)
        }
    })
    .await
    .map_err(|e| format!("Apply local worker failed: {e}"))??;

    if result.merged {
        let saved = {
            let store = app.state::<SessionStore>();
            let conn = store.lock_conn()?;
            update_task_pr_progress(&conn, &task_id, json!({ "appliedLocalAt": now_ms() }))?
        };
        if let Some(t) = saved {
            emit_teammate_event(
                &app,
                json!({ "kind": "task-upserted", "task": t, "at": now_ms() }),
            );
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command as StdCommand;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("vg-tm-git-{tag}-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn inspect_workspace_git_reports_repo_state_and_plain_folders() {
        let dir = temp_dir("wsinfo");
        let plain = inspect_workspace_git(&dir).unwrap();
        assert!(!plain.is_git_repo);
        assert!(!plain.dirty);

        assert!(StdCommand::new("git")
            .args(["init", "-q", "-b", "main"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());
        assert!(StdCommand::new("git")
            .args(["config", "user.email", "test@example.com"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());
        assert!(StdCommand::new("git")
            .args(["config", "user.name", "Test"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());
        fs::write(dir.join("a.txt"), "one").unwrap();
        assert!(StdCommand::new("git")
            .args(["add", "a.txt"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());
        assert!(StdCommand::new("git")
            .args(["commit", "-q", "-m", "init"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());
        assert!(StdCommand::new("git")
            .args([
                "remote",
                "add",
                "origin",
                "https://example.com/org/repo.git"
            ])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success());

        let clean = inspect_workspace_git(&dir).unwrap();
        assert!(clean.is_git_repo);
        assert_eq!(clean.branch.as_deref(), Some("main"));
        assert!(!clean.dirty);
        assert_eq!(clean.upstream, None);
        assert_eq!(
            clean.remote.as_deref(),
            Some("https://example.com/org/repo.git")
        );

        fs::write(dir.join("a.txt"), "two").unwrap();
        let dirty = inspect_workspace_git(&dir).unwrap();
        assert!(dirty.dirty);
        assert!(inspect_workspace_git(&dir.join("nope")).is_err());
        fs::remove_dir_all(&dir).ok();
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = StdCommand::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init_repo() -> PathBuf {
        let dir = temp_dir("repo");
        git(&dir, &["init", "-b", "main"]);
        git(&dir, &["config", "user.name", "Test"]);
        git(&dir, &["config", "user.email", "test@example.com"]);
        git(&dir, &["config", "commit.gpgsign", "false"]);
        // EXTERNAL(Git for Windows): the system config enables core.autocrlf, which
        // rewrites LF fixtures to CRLF on checkout and breaks byte-exact assertions.
        git(&dir, &["config", "core.autocrlf", "false"]);
        fs::write(dir.join("file.txt"), "base line\nkeep\n").unwrap();
        git(&dir, &["add", "file.txt"]);
        git(&dir, &["commit", "-m", "init"]);
        dir
    }

    fn sample_ship_state() -> ShipGitState {
        ShipGitState {
            branch: Some("mate/feature".to_string()),
            default_branch: "main".to_string(),
            is_default_branch: false,
            clean: true,
            has_remote: true,
            remote_name: Some("origin".to_string()),
            has_github_remote: true,
            commits_ahead: 2,
            upstream: None,
            own_upstream: true,
            gh_authenticated: true,
        }
    }

    fn sample_proof(head: &str) -> MergeProof {
        evaluate_merge_proof(&MergeProofInput {
            pr_number: 7,
            pr_url: "https://github.com/o/r/pull/7".to_string(),
            head_sha: Some(head.to_string()),
            base_branch: "main".to_string(),
            state: "open".to_string(),
            is_draft: false,
            checks: vec![PrCheckItem {
                name: "ci".to_string(),
                status: "success".to_string(),
                url: None,
                workflow: None,
            }],
            merge_state_status: Some("CLEAN".to_string()),
            mergeability: Some("MERGEABLE".to_string()),
            patch: "diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -1 +1 @@\n-a\n+b\n"
                .to_string(),
            patch_complete: true,
            scope_paths: None,
            additions: 1,
            deletions: 1,
            changed_files: 1,
            checked_at: iso8601_utc(1_700_000_000_000),
        })
    }

    #[test]
    fn ship_refusal_covers_window_dirty_default_branch_foreign_upstream_and_remote() {
        let now = 10_000_000i64;
        let clean_state = sample_ship_state();
        assert_eq!(
            ship_pr_window_refusal(&clean_state, now - 10_000, now),
            None
        );
        assert!(
            ship_pr_window_refusal(&clean_state, now - SHIP_WINDOW_MS - 1, now)
                .unwrap()
                .contains("1-hour")
        );

        let mut s = clean_state.clone();
        s.clean = false;
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        let mut s = clean_state.clone();
        s.is_default_branch = true;
        s.branch = Some("main".to_string());
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        let mut s = clean_state.clone();
        s.upstream = Some("someone-else/mate/feature".to_string());
        s.own_upstream = is_own_upstream(s.branch.as_deref().unwrap(), s.upstream.as_deref());
        assert!(!s.own_upstream);
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        let mut s = clean_state.clone();
        s.has_remote = false;
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        let mut s = clean_state.clone();
        s.commits_ahead = 0;
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        let mut s = clean_state;
        s.gh_authenticated = false;
        assert!(ship_pr_window_refusal(&s, now - 1_000, now).is_some());

        assert!(is_own_upstream("feat", None));
        assert!(is_own_upstream("feat", Some("origin/feat")));
        assert!(!is_own_upstream("feat", Some("fork/feat")));
        assert!(!is_own_upstream("feat", Some("origin/other")));
        assert!(is_own_upstream_for_remote(
            "feat",
            Some("upstream/feat"),
            "upstream"
        ));
        assert!(!is_own_upstream_for_remote(
            "feat",
            Some("fork/feat"),
            "upstream"
        ));
    }

    #[test]
    fn merge_pr_card_posts_even_when_merge_proof_is_disabled() {
        let (store, root) = crate::teammates::test_store_with_root();
        let conn = store.lock_conn().unwrap();
        let main = crate::teammates::ensure_main_db(&conn, &root, None).unwrap();
        assert!(!crate::teammates::load_settings_db(&conn).merge_proof_enabled);
        let task = vibegrid_app::teammates::TeammateTask {
            task_id: "t-merge-card".into(),
            teammate_id: main.id.clone(),
            source_message_id: None,
            delegation_turn_id: None,
            target_project_cwd: root.to_string_lossy().to_string(),
            worker_session_id: None,
            title: "Ship fix".into(),
            task_key: None,
            branch: Some("mate/fix".into()),
            worktree_cwd: None,
            state: "completed".into(),
            queue_reason: None,
            queue_reason_code: None,
            holder_teammate_id: None,
            progress: None,
            result_summary: None,
            stopped_by_user: false,
            revision: 0,
            created_at: now_ms(),
            updated_at: now_ms(),
        };
        crate::teammates::upsert_task_db(&conn, &task).unwrap();
        let shipped = ShippedPr {
            number: 42,
            url: "https://github.com/o/r/pull/42".into(),
            state: "open".into(),
            is_draft: false,
            head_sha: "abc123456789".into(),
            base_branch: "main".into(),
        };
        let card = maybe_insert_merge_card_db(&conn, &task.task_id, &shipped)
            .unwrap()
            .expect("merge-pr card should post when merge_proof_enabled is false");
        assert_eq!(card.kind, "merge-pr");
        assert_eq!(card.payload["prNumber"], json!(42));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn branch_validation_rejects_flag_injection() {
        assert!(is_valid_branch_name("mate/fix-123"));
        assert!(!is_valid_branch_name("--no-verify"));
        assert!(!is_valid_branch_name("main;rm -rf"));
        assert!(!is_valid_branch_name("a..b"));
        assert!(!is_valid_branch_name("a b"));
    }

    #[test]
    fn merge_sha_mismatch_blocked_dirty_patch_and_non_human_refused() {
        let proof = sample_proof("abc123def456");
        assert!(proof.ready);
        assert!(verify_merge_preconditions(&proof, "abc123def456", true).is_ok());
        let mismatch = verify_merge_preconditions(&proof, "0000deadbeef", true);
        assert!(mismatch.is_err());
        assert!(mismatch.unwrap_err().contains("head"));

        let non_human = verify_merge_preconditions(&proof, "abc123def456", false);
        assert!(non_human.is_err());

        let mut behind = proof.clone();
        behind.behind = true;
        behind.ready = false;
        assert!(verify_merge_preconditions(&behind, "abc123def456", true).is_err());

        assert_eq!(
            merge_method_order("rebase"),
            vec!["--rebase", "--squash", "--merge"]
        );
        assert_eq!(
            merge_method_order("merge"),
            vec!["--merge", "--squash", "--rebase"]
        );
        assert!(should_fallback_merge_method(
            "Squash merges are not allowed on this repository"
        ));
        assert!(!should_fallback_merge_method(
            "Head branch was modified. Review and try the merge again."
        ));
        assert!(is_merge_queue_error(
            "Changes must be made through a merge queue."
        ));
    }

    #[test]
    fn iso8601_utc_epoch_is_exact() {
        assert_eq!(iso8601_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso8601_utc(1_700_000_000_000), "2023-11-14T22:13:20Z");
    }

    #[test]
    fn apply_local_clean_merge_and_already_ancestor() {
        let dir = init_repo();
        git(&dir, &["checkout", "-b", "mate/feat"]);
        fs::write(dir.join("feature.txt"), "hello feature\n").unwrap();
        git(&dir, &["add", "feature.txt"]);
        git(&dir, &["commit", "-m", "add feature"]);
        git(&dir, &["checkout", "main"]);

        let first = apply_local_branch(&dir, "mate/feat").unwrap();
        assert!(first.merged, "{:?}", first);
        assert_eq!(
            fs::read_to_string(dir.join("feature.txt")).unwrap(),
            "hello feature\n"
        );

        let second = apply_local_branch(&dir, "mate/feat").unwrap();
        assert!(!second.merged);
        assert!(second.message.unwrap().contains("already applied"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_local_refuses_dirty_checkout_without_touching_head() {
        let dir = init_repo();
        git(&dir, &["checkout", "-b", "mate/dirty-test"]);
        fs::write(dir.join("clean.txt"), "from branch\n").unwrap();
        git(&dir, &["add", "clean.txt"]);
        git(&dir, &["commit", "-m", "branch file"]);
        git(&dir, &["checkout", "main"]);

        let head_before = git(&dir, &["rev-parse", "HEAD"]);
        fs::write(dir.join("file.txt"), "uncommitted local edit\n").unwrap();

        let res = apply_local_branch(&dir, "mate/dirty-test").unwrap();
        assert!(!res.merged);
        assert!(res.message.as_deref().unwrap_or("").contains("not clean"));
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]), head_before);
        assert!(!dir.join("clean.txt").exists());
        assert_eq!(
            fs::read_to_string(dir.join("file.txt")).unwrap(),
            "uncommitted local edit\n"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_local_conflict_aborts_and_lists_conflict_files() {
        let dir = init_repo();
        git(&dir, &["checkout", "-b", "mate/conflict"]);
        fs::write(dir.join("file.txt"), "branch version\nkeep\n").unwrap();
        git(&dir, &["commit", "-am", "branch change"]);
        git(&dir, &["checkout", "main"]);
        fs::write(dir.join("file.txt"), "main version\nkeep\n").unwrap();
        git(&dir, &["commit", "-am", "main change"]);

        let head_before = git(&dir, &["rev-parse", "HEAD"]);
        let res = apply_local_branch(&dir, "mate/conflict").unwrap();
        assert!(!res.merged);
        assert!(res.conflicts.contains(&"file.txt".to_string()), "{:?}", res);
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]), head_before);
        assert_eq!(
            fs::read_to_string(dir.join("file.txt")).unwrap(),
            "main version\nkeep\n"
        );
        let merge_head = git_output(&dir, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).unwrap();
        assert!(
            !merge_head.status.success(),
            "merge was not aborted cleanly"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspect_ship_git_state_flags_default_and_dirty_and_commits_ahead() {
        let dir = init_repo();
        let default_state = inspect_ship_git_state(&dir).unwrap();
        assert!(default_state.is_default_branch);
        assert!(default_state.branch.as_deref() == Some("main"));

        git(&dir, &["checkout", "-b", "mate/ahead"]);
        fs::write(dir.join("new.txt"), "1\n").unwrap();
        git(&dir, &["add", "new.txt"]);
        git(&dir, &["commit", "-m", "one"]);

        fs::write(dir.join("dirty.txt"), "dirty\n").unwrap();
        let dirty_state = inspect_ship_git_state(&dir).unwrap();
        assert!(!dirty_state.clean);
        assert!(!dirty_state.is_default_branch);
        assert_eq!(dirty_state.commits_ahead, 1);
        assert!(ship_state_safety_refusal(&dirty_state).is_some());

        fs::remove_file(dir.join("dirty.txt")).unwrap();
        let clean_feature = inspect_ship_git_state(&dir).unwrap();
        assert!(clean_feature.clean);
        assert_eq!(clean_feature.commits_ahead, 1);
        let mut s = clean_feature;
        s.has_remote = true;
        s.has_github_remote = true;
        s.gh_authenticated = true;
        assert!(ship_state_safety_refusal(&s).is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}
