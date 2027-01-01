use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use similar::{ChangeTag, TextDiff};

use super::auth::{sha256_hex, Ids, Sealer};
use super::protocol::{Failure, Receipt, ReceiptState};
use super::redact::clip;
use super::resources::permitted;

const FILES: usize = 500;
const LINES: usize = 5000;
const DIFF_TEXT: usize = 1024 * 1024;
const COMMAND_TIME: Duration = Duration::from_secs(45);

struct Ran {
    ok: bool,
    stdout: String,
    timed_out: bool,
}

fn git(root: &Path, args: &[&str]) -> Ran {
    let failed = |timed_out| Ran {
        ok: false,
        stdout: String::new(),
        timed_out,
    };
    let mut command: Command = crate::fs::git_cmd();
    command
        .current_dir(root)
        .args(["--literal-pathspecs", "-c", "core.quotepath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_ASKPASS", "")
        .env("SSH_ASKPASS", "")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .env("GIT_SSH_COMMAND", "ssh -oBatchMode=yes")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let Ok(mut child) = command.spawn() else {
        return failed(false);
    };
    let reader = child.stdout.take().map(|mut stdout| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stdout.read_to_end(&mut bytes);
            bytes
        })
    });
    let deadline = Instant::now() + COMMAND_TIME;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                crate::harness::terminate_all(&[child.id()]);
                let _ = child.kill();
                let _ = child.wait();
                return failed(true);
            }
        }
    };
    let bytes = reader
        .and_then(|reader| reader.join().ok())
        .unwrap_or_default();
    Ran {
        ok: status.success(),
        stdout: String::from_utf8_lossy(&bytes).trim_end().to_string(),
        timed_out: false,
    }
}

fn line(root: &Path, args: &[&str]) -> Option<String> {
    let ran = git(root, args);
    (ran.ok && !ran.stdout.is_empty()).then_some(ran.stdout)
}

fn head(root: &Path) -> Option<String> {
    line(root, &["rev-parse", "--verify", "HEAD"])
}

fn index_tree(root: &Path) -> Option<String> {
    line(root, &["write-tree"])
}

fn staged_paths(root: &Path, has_head: bool) -> Result<Vec<String>, Failure> {
    let listed = if has_head {
        git(
            root,
            &[
                "diff-index",
                "--cached",
                "--name-only",
                "--no-renames",
                "-z",
                "HEAD",
            ],
        )
    } else {
        git(root, &["ls-files", "--cached", "-z"])
    };
    if !listed.ok {
        return Err(Failure::new(409, "git_refused"));
    }
    Ok(listed
        .stdout
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect())
}

struct Upstream {
    remote: String,
    branch: String,
}

fn upstream(root: &Path) -> Option<Upstream> {
    let branch = line(root, &["symbolic-ref", "--short", "HEAD"])?;
    let remote = line(root, &["config", &format!("branch.{branch}.remote")])?;
    let merge = line(root, &["config", &format!("branch.{branch}.merge")])?;
    if remote == "." || remote.starts_with('-') {
        return None;
    }
    Some(Upstream {
        remote,
        branch: merge.strip_prefix("refs/heads/")?.to_string(),
    })
}

fn upstream_id(sealer: &Sealer, root: &Path, upstream: &Upstream) -> String {
    let url = line(root, &["remote", "get-url", "--push", &upstream.remote]).unwrap_or_default();
    sealer.id(
        "upstream",
        &format!("{}\n{}\n{url}", upstream.remote, upstream.branch),
    )
}

pub fn changes(ids: &Ids, root: &Path) -> Result<Value, Failure> {
    if line(root, &["rev-parse", "--is-inside-work-tree"]).as_deref() != Some("true") {
        return Err(Failure::new(404, "not_a_repository"));
    }
    let index = crate::fs::git_diff_index_for(root);
    let tree = index_tree(root);
    let mut files = Vec::new();
    let mut seed = format!(
        "{}\n{}",
        index.head.clone().unwrap_or_default(),
        tree.clone().unwrap_or_default()
    );
    let mut shown = 0;
    for file in &index.files {
        let relative = file.relative.replace('\\', "/");
        if !permitted(&relative) {
            continue;
        }
        shown += 1;
        if shown > FILES {
            continue;
        }
        let stamp = std::fs::symlink_metadata(root.join(&relative))
            .map(|meta| {
                format!(
                    "{}:{:?}",
                    meta.len(),
                    meta.modified()
                        .ok()
                        .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
                )
            })
            .unwrap_or_default();
        seed.push_str(&format!(
            "\n{relative}:{}:{}:{}:{stamp}",
            file.status, file.staged, file.unstaged
        ));
        files.push(json!({
            "fileId": ids.seal(&relative),
            "path": relative,
            "status": match file.status.as_str() {
                status @ ("added" | "deleted" | "untracked") => status,
                _ => "modified",
            },
            "additions": file.additions.max(0),
            "deletions": file.deletions.max(0),
            "staged": file.staged,
            "unstaged": file.unstaged,
        }));
    }
    let mut answer = json!({
        "scope": "workingTree",
        "revision": sha256_hex(seed.as_bytes()),
        "files": files,
        "truncated": shown > FILES,
        "ahead": index.ahead.max(0),
        "behind": index.behind.max(0),
    });
    if let Some(branch) = index.branch {
        answer["branch"] = json!(clip(&branch, 300).0);
    }
    if let Some(head) = head(root) {
        answer["head"] = json!(head);
    }
    if let Some(tree) = tree {
        answer["indexId"] = json!(tree);
    }
    if let Some(found) = upstream(root) {
        answer["upstreamId"] = json!(upstream_id(ids.sealer, root, &found));
        answer["upstream"] = json!(format!("{}/{}", found.remote, found.branch));
    }
    Ok(answer)
}

pub fn diff(ids: &Ids, root: &Path, relative: &str, staged: bool) -> Result<Value, Failure> {
    if !permitted(relative) {
        return Err(Failure::FORBIDDEN);
    }
    if std::fs::symlink_metadata(root.join(relative))
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err(Failure::FORBIDDEN);
    }
    if root.join(relative).exists() {
        super::resources::read_bytes(root, relative, 1)?;
    }
    let file =
        crate::fs::git_file_diff_for(root, relative, staged).map_err(|_| Failure::MISSING)?;
    let large = file.original.len() + file.current.len() > DIFF_TEXT;
    let mut hunks = Vec::new();
    let mut truncated = file.too_large || large;
    if !file.binary && !truncated {
        let diff = TextDiff::from_lines(&file.original, &file.current);
        let mut total = 0;
        for group in diff.grouped_ops(3) {
            let mut lines = Vec::new();
            for change in group.iter().flat_map(|op| diff.iter_changes(op)) {
                if total >= LINES {
                    truncated = true;
                    break;
                }
                total += 1;
                let (text, cut) = clip(change.value().trim_end_matches(['\n', '\r']), 5000);
                truncated |= cut;
                let mut entry = json!({
                    "kind": match change.tag() {
                        ChangeTag::Equal => "context",
                        ChangeTag::Insert => "add",
                        ChangeTag::Delete => "del",
                    },
                    "text": text,
                });
                if let Some(at) = change.old_index() {
                    entry["old"] = json!(at + 1);
                }
                if let Some(at) = change.new_index() {
                    entry["new"] = json!(at + 1);
                }
                lines.push(entry);
            }
            let (Some(first), Some(last)) = (group.first(), group.last()) else {
                continue;
            };
            let old = first.old_range().start..last.old_range().end;
            let new = first.new_range().start..last.new_range().end;
            hunks.push(json!({
                "header": format!(
                    "@@ -{},{} +{},{} @@",
                    old.start + 1, old.len(), new.start + 1, new.len()
                ),
                "lines": lines,
            }));
            if total >= LINES {
                break;
            }
        }
    }
    Ok(json!({
        "fileId": ids.seal(relative),
        "path": relative,
        "status": file.status,
        "revision": sha256_hex(format!("{}\0{}", file.original, file.current).as_bytes()),
        "binary": file.binary,
        "truncated": truncated,
        "hunks": hunks,
    }))
}

fn current(ids: &Ids, root: &Path, expected: &str) -> Result<Value, Failure> {
    let now = changes(ids, root)?;
    if now["revision"].as_str() == Some(expected) {
        Ok(now)
    } else {
        Err(Failure::STALE)
    }
}

pub fn stage(
    ids: &Ids,
    root: &Path,
    paths: &[String],
    staging: bool,
    expected: &str,
) -> Result<(), Failure> {
    let now = current(ids, root, expected)?;
    let known: Vec<&str> = now["files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|file| file["path"].as_str())
        .collect();
    if !paths
        .iter()
        .all(|path| permitted(path) && known.contains(&path.as_str()))
    {
        return Err(Failure::FORBIDDEN);
    }
    let mut args = match (staging, head(root)) {
        (true, _) => vec!["add", "--"],
        (false, Some(_)) => vec!["reset", "-q", "HEAD", "--"],
        (false, None) => vec!["rm", "-q", "--cached", "--"],
    };
    args.extend(paths.iter().map(String::as_str));
    if git(root, &args).ok {
        Ok(())
    } else {
        Err(Failure::new(409, "git_refused"))
    }
}

pub fn commit(
    ids: &Ids,
    root: &Path,
    action: &str,
    message: &str,
    index: &str,
    expected: &str,
) -> Result<Receipt, Failure> {
    current(ids, root, expected)?;
    let before = head(root);
    let tree = index_tree(root).ok_or(Failure::new(409, "conflicts"))?;
    if tree != index {
        return Err(Failure::STALE);
    }
    let unchanged = match before {
        Some(_) => line(root, &["rev-parse", "HEAD^{tree}"]).as_deref() == Some(index),
        None => git(root, &["ls-files", "--cached"]).stdout.is_empty(),
    };
    if unchanged {
        return Err(Failure::new(409, "nothing_staged"));
    }
    if !staged_paths(root, before.is_some())?
        .iter()
        .all(|path| permitted(path))
    {
        return Err(Failure::new(409, "hidden_file_staged"));
    }
    let ran = git(root, &["commit", "-q", "-m", message]);
    let after = head(root);
    match after {
        Some(commit) if Some(&commit) != before.as_ref() => {
            let mut receipt = Receipt::result(action, commit);
            if line(root, &["rev-parse", "HEAD^{tree}"]).as_deref() != Some(index) {
                receipt.code = Some("hook_changed_commit".into());
            }
            Ok(receipt)
        }
        _ if ran.timed_out => Ok(Receipt::rejected(action, "hook_timed_out")),
        _ => Ok(Receipt::rejected(action, "commit_failed")),
    }
}

pub fn push(
    ids: &Ids,
    root: &Path,
    action: &str,
    upstream_expected: &str,
    head_expected: &str,
) -> Result<Receipt, Failure> {
    let found = upstream(root).ok_or(Failure::new(409, "no_upstream"))?;
    if upstream_id(ids.sealer, root, &found) != upstream_expected
        || head(root).as_deref() != Some(head_expected)
    {
        return Err(Failure::STALE);
    }
    let target = format!("{head_expected}:refs/heads/{}", found.branch);
    let ran = git(
        root,
        &["push", "--porcelain", "--no-force", &found.remote, &target],
    );
    let mut receipt = if ran.ok {
        Receipt::new(action, ReceiptState::Applied)
    } else if ran.timed_out {
        Receipt {
            code: Some("push_timed_out".into()),
            ..Receipt::new(action, ReceiptState::Unknown)
        }
    } else if ran.stdout.contains("[rejected]") || ran.stdout.contains("[remote rejected]") {
        Receipt::rejected(action, "push_rejected")
    } else {
        Receipt::rejected(action, "push_failed")
    };
    receipt.result_id = Some(head_expected.into());
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(sealer: &Sealer) -> Ids<'_> {
        Ids::new(sealer, "p", None)
    }

    const ACTION: &str = "11111111-2222-4333-8444-555555555555";

    fn run(root: &Path, args: &[&str]) {
        let ran = Command::new("git")
            .current_dir(root)
            .args(args)
            .output()
            .unwrap();
        assert!(
            ran.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    fn repo() -> (tempfile::TempDir, std::path::PathBuf, Sealer) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("work");
        std::fs::create_dir(&root).unwrap();
        run(&root, &["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.email", "t@example.com"),
            ("user.name", "T"),
            ("commit.gpgsign", "false"),
        ] {
            run(&root, &["config", key, value]);
        }
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(root.join("b.txt"), "one\n").unwrap();
        run(&root, &["add", "."]);
        run(&root, &["commit", "-q", "-m", "first"]);
        (dir, root, Sealer::new(b"k"))
    }

    fn revision(sealer: &Sealer, root: &Path) -> (String, String) {
        let now = changes(&ids(sealer), root).unwrap();
        (
            now["revision"].as_str().unwrap().into(),
            now["indexId"].as_str().unwrap().into(),
        )
    }

    #[test]
    fn a_diff_carries_line_numbers_and_hides_secrets() {
        let (_dir, root, sealer) = repo();
        std::fs::write(root.join("a.txt"), "one\n2\n").unwrap();
        std::fs::write(root.join(".env"), "KEY=1").unwrap();
        let listed = changes(&ids(&sealer), &root).unwrap();
        assert_eq!(listed["files"].as_array().unwrap().len(), 1);
        let shown = diff(&ids(&sealer), &root, "a.txt", false).unwrap();
        let lines = shown["hunks"][0]["lines"].as_array().unwrap();
        assert_eq!(lines[1], json!({"kind": "del", "text": "two", "old": 2}));
        assert_eq!(lines[2], json!({"kind": "add", "text": "2", "new": 2}));
        assert!(diff(&ids(&sealer), &root, ".env", false).is_err());
    }

    #[test]
    fn a_commit_holds_exactly_the_previewed_index() {
        let (_dir, root, sealer) = repo();
        std::fs::write(root.join("a.txt"), "changed\n").unwrap();
        std::fs::write(root.join("b.txt"), "unrelated\n").unwrap();
        let (seen, _) = revision(&sealer, &root);
        stage(&ids(&sealer), &root, &["a.txt".into()], true, &seen).unwrap();
        let (seen, index) = revision(&sealer, &root);
        run(&root, &["add", "b.txt"]);
        let raced = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen);
        assert_eq!(raced.unwrap_err(), Failure::STALE);
        run(&root, &["reset", "-q", "HEAD", "--", "b.txt"]);
        let (seen, index) = revision(&sealer, &root);
        let receipt = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen).unwrap();
        assert_eq!(receipt.state, ReceiptState::Applied);
        assert_eq!(receipt.result_id, head(&root));
        assert_eq!(
            git(&root, &["show", "--name-only", "--format=", "HEAD"]).stdout,
            "a.txt"
        );
    }

    #[test]
    fn nothing_staged_and_a_stale_list_are_refused() {
        let (_dir, root, sealer) = repo();
        let (seen, index) = revision(&sealer, &root);
        let empty = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen);
        assert_eq!(empty.unwrap_err().code, "nothing_staged");
        std::fs::write(root.join("a.txt"), "x\n").unwrap();
        let stale = stage(&ids(&sealer), &root, &["a.txt".into()], true, &seen);
        assert_eq!(stale.unwrap_err(), Failure::STALE);
        let (seen, _) = revision(&sealer, &root);
        let unknown = stage(&ids(&sealer), &root, &["b.txt".into()], true, &seen);
        assert_eq!(unknown.unwrap_err(), Failure::FORBIDDEN);
    }

    #[test]
    fn a_staged_secret_the_phone_cannot_see_stops_the_commit() {
        let (_dir, root, sealer) = repo();
        std::fs::write(root.join("a.txt"), "x\n").unwrap();
        std::fs::write(root.join(".env"), "KEY=1").unwrap();
        run(&root, &["add", "a.txt", ".env"]);
        let before = head(&root);
        let (seen, index) = revision(&sealer, &root);
        let refused = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen);
        assert_eq!(refused.unwrap_err().code, "hidden_file_staged");
        assert_eq!(head(&root), before);
        run(&root, &["reset", "-q", "HEAD", "--", ".env"]);
        run(&root, &["mv", "b.txt", ".env.local"]);
        let (seen, index) = revision(&sealer, &root);
        let renamed = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen);
        assert_eq!(renamed.unwrap_err().code, "hidden_file_staged");
        run(&root, &["mv", ".env.local", "b.txt"]);
        let (seen, index) = revision(&sealer, &root);
        let receipt = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen).unwrap();
        assert_eq!(receipt.state, ReceiptState::Applied);
    }

    #[test]
    fn a_first_commit_with_a_staged_secret_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let sealer = Sealer::new(b"k");
        run(&root, &["init", "-q", "-b", "main"]);
        std::fs::write(root.join(".env"), "KEY=1").unwrap();
        run(&root, &["add", ".env"]);
        let (seen, index) = revision(&sealer, &root);
        let refused = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen);
        assert_eq!(refused.unwrap_err().code, "hidden_file_staged");
        assert_eq!(head(&root), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_failing_hook_reports_that_nothing_was_committed() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, root, sealer) = repo();
        let hook = root.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(root.join("a.txt"), "x\n").unwrap();
        run(&root, &["add", "a.txt"]);
        let before = head(&root);
        let (seen, index) = revision(&sealer, &root);
        let receipt = commit(&ids(&sealer), &root, ACTION, "m", &index, &seen).unwrap();
        assert_eq!(receipt.code.as_deref(), Some("commit_failed"));
        assert_eq!(head(&root), before);
    }

    #[test]
    fn a_push_needs_the_previewed_upstream_and_keeps_the_commit_when_rejected() {
        let (dir, root, sealer) = repo();
        let nothing = push(&ids(&sealer), &root, ACTION, "u", &head(&root).unwrap());
        assert_eq!(nothing.unwrap_err().code, "no_upstream");
        let remote = dir.path().join("remote.git");
        run(
            dir.path(),
            &["init", "-q", "--bare", remote.to_str().unwrap()],
        );
        run(
            &root,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        run(&root, &["push", "-q", "-u", "origin", "main"]);
        std::fs::write(root.join("a.txt"), "x\n").unwrap();
        run(&root, &["commit", "-qam", "second"]);
        let listed = changes(&ids(&sealer), &root).unwrap();
        assert_eq!(listed["upstream"], "origin/main");
        let id = listed["upstreamId"].as_str().unwrap();
        let commit = head(&root).unwrap();
        assert_eq!(
            push(&ids(&sealer), &root, ACTION, "wrong", &commit).unwrap_err(),
            Failure::STALE
        );
        assert_eq!(
            push(&ids(&sealer), &root, ACTION, id, &commit)
                .unwrap()
                .state,
            ReceiptState::Applied
        );
        run(&root, &["reset", "-q", "--hard", "HEAD~1"]);
        std::fs::write(root.join("a.txt"), "diverged\n").unwrap();
        run(&root, &["commit", "-qam", "diverged"]);
        let commit = head(&root).unwrap();
        let rejected = push(&ids(&sealer), &root, ACTION, id, &commit).unwrap();
        assert_eq!(rejected.code.as_deref(), Some("push_rejected"));
        assert_eq!(rejected.result_id.as_deref(), Some(commit.as_str()));
        assert_eq!(head(&root).unwrap(), commit);
    }
}
