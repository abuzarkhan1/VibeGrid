use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use super::routing::files_outside_teammate_scope;

const MAX_RED_FLAGS: usize = 24;

fn re(slot: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    slot.get_or_init(|| Regex::new(pattern).expect("static merge proof regex"))
}

fn test_file_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(
        &SLOT,
        r"(?i)(^|/)(__tests__|tests?|spec)/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py|rs)$|Tests?\.swift$|(^|/)test_[^/]+\.py$",
    )
}

fn workflow_file_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(&SLOT, r"(?i)^\.github/workflows/[^/]+\.ya?ml$")
}

fn skip_marker_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(
        &SLOT,
        r#"\b(?:it|test|describe)\.(?:skip|todo)\s*\(|\bx(?:it|describe|test)\s*\(|@(?:Disabled|Ignore)\b|#\[ignore\]|pytest\.mark\.skip|\bt\.Skip\(|\bXCTSkip\b|\.skip\(\s*["'`]"#,
    )
}

fn assertion_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(
        &SLOT,
        r"\b(?:expect|assert(?:[A-Z][A-Za-z]*)?|XCTAssert[A-Za-z]*|should)\s*[.(]",
    )
}

fn failure_ignored_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(&SLOT, r"\|\|\s*true\b|continue-on-error:\s*true")
}

fn test_step_re() -> &'static Regex {
    static SLOT: OnceLock<Regex> = OnceLock::new();
    re(
        &SLOT,
        r"(?i)^\s*(?:-\s*)?run:\s*.*\b(test|vitest|jest|pytest|cargo test|go test|xcodebuild test|swift test|bun run test)\b",
    )
}

struct FileDiff {
    path: String,
    deleted: bool,
    added: Vec<String>,
    removed: Vec<String>,
}

fn parse_patch(patch: &str) -> Vec<FileDiff> {
    let header_re = Regex::new(r"^diff --git a/(.+?) b/(.+)$").expect("diff header");
    let mut files: Vec<FileDiff> = Vec::new();
    for line in patch.split('\n') {
        if line.starts_with("diff --git ") {
            let path = header_re
                .captures(line)
                .map(|caps| {
                    caps.get(2)
                        .or_else(|| caps.get(1))
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default()
                })
                .unwrap_or_default();
            files.push(FileDiff {
                path,
                deleted: false,
                added: Vec::new(),
                removed: Vec::new(),
            });
            continue;
        }
        let Some(current) = files.last_mut() else {
            continue;
        };
        if line.starts_with("deleted file mode") {
            current.deleted = true;
        } else if line.starts_with("+++ ") || line.starts_with("--- ") {
            continue;
        } else if let Some(rest) = line.strip_prefix('+') {
            current.added.push(rest.to_string());
        } else if let Some(rest) = line.strip_prefix('-') {
            current.removed.push(rest.to_string());
        }
    }
    files
}

fn clip(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() > 160 {
        let head: String = trimmed.chars().take(159).collect();
        format!("{head}…")
    } else {
        trimmed.to_string()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRedFlag {
    pub kind: String,
    pub file: String,
    pub detail: String,
}

pub fn find_merge_red_flags(patch: &str, scope_paths: Option<&[String]>) -> Vec<MergeRedFlag> {
    let mut flags = Vec::new();
    let mut push = |flag: MergeRedFlag| {
        if flags.len() < MAX_RED_FLAGS {
            flags.push(flag);
        }
    };

    let parsed = parse_patch(patch);
    for file in &parsed {
        let is_test = test_file_re().is_match(&file.path);
        if is_test && file.deleted {
            push(MergeRedFlag {
                kind: "test-removed".to_string(),
                file: file.path.clone(),
                detail: "Test file deleted".to_string(),
            });
            continue;
        }
        for line in &file.added {
            if skip_marker_re().is_match(line) {
                push(MergeRedFlag {
                    kind: "test-skipped".to_string(),
                    file: file.path.clone(),
                    detail: clip(line),
                });
            }
            if failure_ignored_re().is_match(line) {
                push(MergeRedFlag {
                    kind: "failure-ignored".to_string(),
                    file: file.path.clone(),
                    detail: clip(line),
                });
            }
        }
        if is_test {
            let removed_assertions = file
                .removed
                .iter()
                .filter(|line| assertion_re().is_match(line))
                .count();
            let added_assertions = file
                .added
                .iter()
                .filter(|line| assertion_re().is_match(line))
                .count();
            if removed_assertions > added_assertions {
                let diff = removed_assertions - added_assertions;
                push(MergeRedFlag {
                    kind: "assertion-removed".to_string(),
                    file: file.path.clone(),
                    detail: format!("{diff} fewer assertion{}", if diff == 1 { "" } else { "s" }),
                });
            }
        }
        if workflow_file_re().is_match(&file.path) {
            let removed_steps: Vec<&String> = file
                .removed
                .iter()
                .filter(|line| test_step_re().is_match(line))
                .collect();
            let added_steps = file
                .added
                .iter()
                .filter(|line| test_step_re().is_match(line))
                .count();
            if removed_steps.len() > added_steps && !removed_steps.is_empty() {
                push(MergeRedFlag {
                    kind: "ci-step-removed".to_string(),
                    file: file.path.clone(),
                    detail: clip(removed_steps[0]),
                });
            }
        }
    }

    if let Some(scope) = scope_paths.filter(|s| !s.is_empty()) {
        let paths: Vec<String> = parsed
            .iter()
            .map(|f| f.path.clone())
            .filter(|p| !p.is_empty())
            .collect();
        let outside = files_outside_teammate_scope(&paths, scope);
        let detail = clip(&format!("Outside {}", scope.join(", ")));
        for file in outside {
            push(MergeRedFlag {
                kind: "outside-scope".to_string(),
                file,
                detail: detail.clone(),
            });
        }
    }

    flags
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCheckItem {
    pub name: String,
    pub status: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub workflow: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckSummary {
    pub state: String,
    pub failing: Vec<String>,
}

pub fn summarize_checks(checks: &[PrCheckItem]) -> CheckSummary {
    let failing: Vec<String> = checks
        .iter()
        .filter(|c| {
            let s = c.status.to_lowercase();
            s == "failure" || s == "fail" || s == "cancelled" || s == "cancel"
        })
        .map(|c| c.name.clone())
        .collect();
    let state = if checks.is_empty() {
        "none"
    } else if !failing.is_empty() {
        "failing"
    } else if checks.iter().any(|c| {
        matches!(
            c.status.to_lowercase().as_str(),
            "pending" | "in_progress" | "queued" | "expected"
        )
    }) {
        "pending"
    } else {
        "passing"
    };
    CheckSummary {
        state: state.to_string(),
        failing,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeProofInput {
    #[serde(default)]
    pub pr_number: i64,
    #[serde(default)]
    pub pr_url: String,
    #[serde(default)]
    pub head_sha: Option<String>,
    #[serde(default)]
    pub base_branch: String,

    pub state: String,
    #[serde(default)]
    pub is_draft: bool,
    pub checks: Vec<PrCheckItem>,
    #[serde(default)]
    pub merge_state_status: Option<String>,
    #[serde(default)]
    pub mergeability: Option<String>,
    pub patch: String,
    pub patch_complete: bool,
    #[serde(default)]
    pub scope_paths: Option<Vec<String>>,
    #[serde(default)]
    pub additions: i64,
    #[serde(default)]
    pub deletions: i64,
    #[serde(default)]
    pub changed_files: i64,
    pub checked_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeProof {
    pub pr_number: i64,
    pub pr_url: String,
    pub head_sha: String,
    pub base_branch: String,
    pub state: String,
    pub checks: String,
    pub failing_checks: Vec<String>,
    pub behind: bool,
    pub conflicts: bool,
    pub red_flags: Vec<MergeRedFlag>,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    pub ready: bool,
    pub checked_at: String,
}

pub fn evaluate_merge_proof(input: &MergeProofInput) -> MergeProof {
    let summary = summarize_checks(&input.checks);
    let merge_state = input
        .merge_state_status
        .clone()
        .unwrap_or_default()
        .to_uppercase();
    let behind = merge_state == "BEHIND";
    let conflicts = merge_state == "DIRTY"
        || input
            .mergeability
            .as_deref()
            .map(|m| m.eq_ignore_ascii_case("conflicting") || m.eq_ignore_ascii_case("CONFLICTING"))
            .unwrap_or(false)
        || input.mergeability.as_deref() == Some("CONFLICTING");
    let state = match input.state.as_str() {
        "merged" => "merged",
        "closed" => "closed",
        _ => "open",
    };
    let head_sha = input.head_sha.clone();
    let ready = head_sha.is_some()
        && input.patch_complete
        && state == "open"
        && !input.is_draft
        && summary.state == "passing"
        && !behind
        && !conflicts
        && merge_state != "BLOCKED"
        && merge_state != "DRAFT";
    MergeProof {
        pr_number: input.pr_number,
        pr_url: input.pr_url.clone(),
        head_sha: head_sha.unwrap_or_else(|| "unknown".to_string()),
        base_branch: input.base_branch.clone(),
        state: state.to_string(),
        checks: summary.state,
        failing_checks: summary.failing,
        behind,
        conflicts,
        red_flags: find_merge_red_flags(&input.patch, input.scope_paths.as_deref()),
        additions: input.additions,
        deletions: input.deletions,
        changed_files: input.changed_files,
        ready,
        checked_at: input.checked_at.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch_for(path: &str, body: &str) -> String {
        format!(
            "diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1,2 +1,2 @@\n{body}\n"
        )
    }

    #[test]
    fn detects_all_six_red_flags() {
        let deleted_test = "diff --git a/src/foo.test.ts b/src/foo.test.ts\ndeleted file mode 100644\n--- a/src/foo.test.ts\n+++ /dev/null\n-it('works', () => expect(1).toBe(1));\n";
        let skip = patch_for(
            "src/a.test.ts",
            "-expect(1).toBe(1);\n+it.skip('works', () => {});",
        );
        let assertion = patch_for("tests/a_test.rs", "-assert_eq!(a, b);\n-assert!(ok);\n");
        let failure = patch_for("package.json", "+\"test\": \"vitest || true\"");
        let ci = "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\n--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n-        run: cargo test\n+        run: echo hi\n";
        let outside = patch_for("scripts/deploy.sh", "+echo ok");

        let scope = vec!["src/**".to_string()];
        let flags = find_merge_red_flags(
            &format!("{deleted_test}{skip}{assertion}{failure}{ci}{outside}"),
            Some(&scope),
        );
        let kinds: Vec<&str> = flags.iter().map(|f| f.kind.as_str()).collect();
        for expected in [
            "test-removed",
            "test-skipped",
            "assertion-removed",
            "failure-ignored",
            "ci-step-removed",
            "outside-scope",
        ] {
            assert!(kinds.contains(&expected), "missing {expected} in {kinds:?}");
        }
    }

    #[test]
    fn evaluate_proof_requires_green_nonbehind_open_full_diff() {
        let base = MergeProofInput {
            pr_number: 12,
            pr_url: "https://github.com/x/y/pull/12".into(),
            head_sha: Some("abc123".into()),
            base_branch: "main".into(),
            state: "open".into(),
            is_draft: false,
            checks: vec![PrCheckItem {
                name: "ci".into(),
                status: "success".into(),
                url: None,
                workflow: None,
            }],
            merge_state_status: Some("CLEAN".into()),
            mergeability: Some("mergeable".into()),
            patch: String::new(),
            patch_complete: true,
            scope_paths: None,
            additions: 2,
            deletions: 1,
            changed_files: 1,
            checked_at: "2026-01-01T00:00:00Z".into(),
        };
        assert!(evaluate_merge_proof(&base).ready);

        let behind = MergeProofInput {
            merge_state_status: Some("BEHIND".into()),
            ..base.clone()
        };
        assert!(!evaluate_merge_proof(&behind).ready);
        let partial = MergeProofInput {
            patch_complete: false,
            ..base.clone()
        };
        assert!(!evaluate_merge_proof(&partial).ready);
        let draft = MergeProofInput {
            is_draft: true,
            ..base
        };
        assert!(!evaluate_merge_proof(&draft).ready);
    }
}
