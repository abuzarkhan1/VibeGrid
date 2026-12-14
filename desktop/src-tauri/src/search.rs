use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::fs::{expand_home, list_project_files_sync_cancellable, MAX_TEXT_FILE_BYTES};

/// Default page size per mode. Kept at the historical 500 so callers that do
/// not page keep the same first-page behavior.
const DEFAULT_MATCH_LIMIT: usize = 500;
const DEFAULT_FILE_LIMIT: usize = 500;

/// Bounded scan ceiling per search: collect at most this many items before
/// paging. Paging can reach the whole collected set; `truncated` reports when
/// the ceiling or an output cap stopped the scan early.
const DEFAULT_SEARCH_ITEMS: usize = 5_000;
const MAX_SEARCH_ITEMS: usize = 10_000;
/// Environment override for the hard item ceiling (clamped to MAX_SEARCH_ITEMS).
const SEARCH_CEILING_ENV: &str = "VIBEGRID_SEARCH_ITEM_CEILING";

/// Raised from 512 KiB: 4 MiB covers normal source files while keeping each
/// file read bounded.
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
/// Raised from 4 MiB: 32 MiB holds thousands of match previews and files/count
/// rows while staying bounded; git grep stops reading at this cap.
const MAX_GIT_GREP_BYTES: usize = 32 * 1024 * 1024;
/// Bounded stdout budget for `rg --json`; the child is killed past this cap.
const MAX_RG_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SearchMode {
    #[default]
    Content,
    #[serde(alias = "files", alias = "files-with-matches")]
    FilesWithMatches,
    Count,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub cwd: String,
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
    pub include: Option<String>,
    pub exclude: Option<String>,
    #[serde(default)]
    pub search_id: String,
    #[serde(default)]
    pub mode: SearchMode,
    #[serde(default)]
    pub offset: Option<usize>,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub relative: String,
    pub line: u32,
    pub column: u32,
    pub preview: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub path: String,
    pub relative: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileCount {
    pub path: String,
    pub relative: String,
    pub count: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    /// Content mode page: matches ordered by (relative, line, column).
    pub matches: Vec<SearchMatch>,
    /// files_with_matches page: files ordered by relative path.
    pub files: Vec<SearchFile>,
    /// count mode page: per-file match counts ordered by relative path.
    pub counts: Vec<SearchFileCount>,
    /// Total items for the active mode before paging: matches in content
    /// mode, files in files_with_matches mode, and total matching lines across
    /// all collected files in count mode.
    pub total: usize,
    /// Distinct matching files across the whole collected result (useful in
    /// every mode; in count mode it is the number of count entries).
    pub file_count: usize,
    pub has_more: bool,
    pub next_offset: Option<usize>,
    /// True when the scan hit the item ceiling/output cap, so the collected
    /// set (and therefore `total`) is incomplete. Paging state is reported
    /// separately through `has_more`/`next_offset`.
    pub truncated: bool,
}

#[derive(Default)]
struct Collected {
    matches: Vec<SearchMatch>,
    files: BTreeMap<String, SearchFile>,
    counts: BTreeMap<String, SearchFileCount>,
    truncated: bool,
}

type SearchKey = (PathBuf, String);
static ACTIVE_SEARCHES: Mutex<Option<HashMap<SearchKey, Arc<AtomicBool>>>> = Mutex::new(None);

fn begin_search(root: &Path, search_id: &str) -> Arc<AtomicBool> {
    let token = Arc::new(AtomicBool::new(false));
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        let searches = active.get_or_insert_with(HashMap::new);
        if let Some(previous) =
            searches.insert((root.to_path_buf(), search_id.to_string()), token.clone())
        {
            previous.store(true, Ordering::Release);
        }
    }
    token
}

fn finish_search(root: &Path, search_id: &str, token: &Arc<AtomicBool>) {
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        if let Some(searches) = active.as_mut() {
            let key = (root.to_path_buf(), search_id.to_string());
            if searches
                .get(&key)
                .is_some_and(|current| Arc::ptr_eq(current, token))
            {
                searches.remove(&key);
            }
        }
    }
}

fn cancel_search(root: &Path, search_id: &str) {
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        if let Some(searches) = active.as_mut() {
            if let Some(token) = searches.remove(&(root.to_path_buf(), search_id.to_string())) {
                token.store(true, Ordering::Release);
            }
        }
    }
}

#[tauri::command]
pub fn cancel_project_search(cwd: String, search_id: String) {
    cancel_search(&expand_home(&cwd), &search_id);
}

fn empty_result() -> SearchResult {
    SearchResult::default()
}

fn default_limit(mode: SearchMode) -> usize {
    match mode {
        SearchMode::Content => DEFAULT_MATCH_LIMIT,
        SearchMode::FilesWithMatches | SearchMode::Count => DEFAULT_FILE_LIMIT,
    }
}

fn search_item_ceiling() -> usize {
    std::env::var(SEARCH_CEILING_ENV)
        .ok()
        .and_then(|value| value.trim().parse::<usize>().ok())
        .filter(|value| *value > 0)
        .map(|value| value.min(MAX_SEARCH_ITEMS))
        .unwrap_or(DEFAULT_SEARCH_ITEMS)
}

#[tauri::command]
pub async fn search_project(options: SearchOptions) -> Result<SearchResult, String> {
    if options.query.trim().is_empty() {
        return Ok(empty_result());
    }
    let root = expand_home(&options.cwd);
    if !root.is_dir() {
        return Err(format!("{}: Not a directory", root.display()));
    }
    let search_id = options.search_id.clone();
    let token = begin_search(&root, &search_id);
    let result = match tauri::async_runtime::spawn_blocking({
        let root = root.clone();
        let token = token.clone();
        move || search_project_sync(&root, &options, &token)
    })
    .await
    {
        Ok(result) => result,
        Err(error) => {
            finish_search(&root, &search_id, &token);
            return Err(error.to_string());
        }
    };
    finish_search(&root, &search_id, &token);
    result
}

fn resolve_rg_binary() -> Option<PathBuf> {
    if let Ok(value) = std::env::var("VIBEGRID_RG_PATH") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            return path.is_file().then_some(path);
        }
    }
    let status = Command::new("rg")
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?;
    status.success().then(|| PathBuf::from("rg"))
}

fn search_project_sync(
    root: &Path,
    options: &SearchOptions,
    cancel: &AtomicBool,
) -> Result<SearchResult, String> {
    let rg = resolve_rg_binary();
    search_project_sync_with_ceiling(
        root,
        options,
        cancel,
        rg.as_deref(),
        search_item_ceiling(),
    )
}

/// Testable entry point with an explicit ripgrep binary (or `None` to force
/// the git grep / filesystem fallback).
#[cfg_attr(not(test), allow(dead_code))]
fn search_project_sync_with(
    root: &Path,
    options: &SearchOptions,
    cancel: &AtomicBool,
    rg: Option<&Path>,
) -> Result<SearchResult, String> {
    search_project_sync_with_ceiling(root, options, cancel, rg, search_item_ceiling())
}

fn search_project_sync_with_ceiling(
    root: &Path,
    options: &SearchOptions,
    cancel: &AtomicBool,
    rg: Option<&Path>,
    ceiling: usize,
) -> Result<SearchResult, String> {
    let query = options.query.trim();
    if query.is_empty() || cancel.load(Ordering::Acquire) {
        return Ok(empty_result());
    }
    let ceiling = ceiling.max(1);
    let offset = options.offset.unwrap_or(0).min(ceiling);
    let limit = options
        .limit
        .unwrap_or_else(|| default_limit(options.mode))
        .clamp(1, ceiling);
    // Compile the matcher once up front so an invalid regular expression is
    // reported to the caller instead of every engine silently returning empty.
    let matcher = LineMatcher::new(options, query)?;
    let include = glob_tokens(&options.include);
    let exclude = glob_tokens(&options.exclude);

    if let Some(rg) = rg {
        let run = rg_search(
            root, rg, options, query, &matcher, &include, &exclude, cancel, ceiling,
        );
        if run.cancelled {
            return Ok(empty_result());
        }
        if let Some(collected) = run.collected {
            return Ok(build_result(options.mode, collected, offset, limit));
        }
        if cancel.load(Ordering::Acquire) {
            return Ok(empty_result());
        }
    }

    if let Some(collected) = git_grep_collect(
        root,
        options,
        query,
        &matcher,
        &include,
        &exclude,
        ceiling,
        MAX_GIT_GREP_BYTES,
        cancel,
    ) {
        if cancel.load(Ordering::Acquire) {
            return Ok(empty_result());
        }
        return Ok(build_result(options.mode, collected, offset, limit));
    }
    if cancel.load(Ordering::Acquire) {
        return Ok(empty_result());
    }

    let collected = scan_files_collect(
        root, options, &matcher, &include, &exclude, ceiling, cancel,
    )?;
    if cancel.load(Ordering::Acquire) {
        return Ok(empty_result());
    }
    Ok(build_result(options.mode, collected, offset, limit))
}

fn build_result(
    mode: SearchMode,
    mut collected: Collected,
    offset: usize,
    limit: usize,
) -> SearchResult {
    collected.matches.sort_by(|a, b| {
        a.relative
            .cmp(&b.relative)
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
    });
    match mode {
        SearchMode::Content => {
            let file_count = collected
                .matches
                .iter()
                .map(|found| found.relative.as_str())
                .collect::<BTreeSet<_>>()
                .len();
            let total = collected.matches.len();
            let start = offset.min(total);
            let end = start.saturating_add(limit).min(total);
            let matches = collected.matches[start..end].to_vec();
            let has_more = end < total;
            SearchResult {
                matches,
                files: Vec::new(),
                counts: Vec::new(),
                total,
                file_count,
                has_more,
                next_offset: has_more.then_some(end),
                truncated: collected.truncated,
            }
        }
        SearchMode::FilesWithMatches => {
            let items: Vec<SearchFile> = collected.files.into_values().collect();
            let total = items.len();
            let start = offset.min(total);
            let end = start.saturating_add(limit).min(total);
            let files = items[start..end].to_vec();
            let has_more = end < total;
            SearchResult {
                matches: Vec::new(),
                files,
                counts: Vec::new(),
                total,
                file_count: total,
                has_more,
                next_offset: has_more.then_some(end),
                truncated: collected.truncated,
            }
        }
        SearchMode::Count => {
            let items: Vec<SearchFileCount> = collected.counts.into_values().collect();
            let file_total = items.len();
            let total: usize = items.iter().map(|item| item.count).sum();
            let start = offset.min(file_total);
            let end = start.saturating_add(limit).min(file_total);
            let counts = items[start..end].to_vec();
            let has_more = end < file_total;
            SearchResult {
                matches: Vec::new(),
                files: Vec::new(),
                counts,
                total,
                file_count: file_total,
                has_more,
                next_offset: has_more.then_some(end),
                truncated: collected.truncated,
            }
        }
    }
}

struct RgRun {
    cancelled: bool,
    /// `None` when ripgrep could not run or exited with an error, so the
    /// caller falls back to git grep / filesystem scanning.
    collected: Option<Collected>,
}

enum RgLine {
    Continue,
    Ignore,
    LimitReached,
}

#[allow(clippy::too_many_arguments)]
fn rg_search(
    root: &Path,
    rg: &Path,
    options: &SearchOptions,
    query: &str,
    matcher: &LineMatcher,
    include: &[String],
    exclude: &[String],
    cancel: &AtomicBool,
    ceiling: usize,
) -> RgRun {
    let mut args: Vec<String> = vec!["--json".into(), "--sort".into(), "path".into()];
    if !options.case_sensitive {
        args.push("-i".into());
    }
    if options.whole_word {
        args.push("-w".into());
    }
    if !options.regex {
        args.push("-F".into());
    }
    // Include/exclude globs are applied by the shared matcher below rather
    // than passed to ripgrep, so every engine searches the same file set even
    // when their glob dialects differ (for example brace expansion).
    args.push("-e".into());
    args.push(query.to_string());
    args.push("--".into());
    args.push(".".into());

    let Ok(mut child) = Command::new(rg)
        .args(&args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return RgRun {
            cancelled: false,
            collected: None,
        };
    };
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return RgRun {
            cancelled: false,
            collected: None,
        };
    };
    let (tx, rx) = mpsc::sync_channel::<Result<String, std::io::Error>>(64);
    let reader = std::thread::Builder::new()
        .name("rg-json-reader".into())
        .spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        if tx.send(Ok(std::mem::take(&mut line))).is_err() {
                            break;
                        }
                    }
                    Err(error) => {
                        let _ = tx.send(Err(error));
                        break;
                    }
                }
            }
        });
    let mut reader = match reader {
        Ok(reader) => Some(reader),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return RgRun {
                cancelled: false,
                collected: None,
            };
        }
    };
    let stop = |child: &mut Child, reader: &mut Option<std::thread::JoinHandle<()>>| {
        let _ = child.kill();
        let _ = child.wait();
        // A killed ripgrep can leave a descendant holding stdout open, so the
        // reader is detached instead of joined.
        reader.take();
    };

    let mut collected = Collected::default();
    let mut bytes = 0usize;
    let mut stopped_early = false;
    let mut reader_failed = false;
    loop {
        if cancel.load(Ordering::Acquire) {
            stop(&mut child, &mut reader);
            return RgRun {
                cancelled: true,
                collected: None,
            };
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(line)) => {
                bytes = bytes.saturating_add(line.len());
                if bytes > MAX_RG_BYTES {
                    collected.truncated = true;
                    stop(&mut child, &mut reader);
                    stopped_early = true;
                    break;
                }
                match parse_rg_line(
                    &line,
                    root,
                    options,
                    query,
                    matcher,
                    include,
                    exclude,
                    &mut collected,
                    ceiling,
                ) {
                    RgLine::Continue | RgLine::Ignore => {}
                    RgLine::LimitReached => {
                        collected.truncated = true;
                        stop(&mut child, &mut reader);
                        stopped_early = true;
                        break;
                    }
                }
            }
            Ok(Err(_)) => {
                stop(&mut child, &mut reader);
                reader_failed = true;
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if cancel.load(Ordering::Acquire) {
                    stop(&mut child, &mut reader);
                    return RgRun {
                        cancelled: true,
                        collected: None,
                    };
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    if reader_failed {
        return RgRun {
            cancelled: false,
            collected: None,
        };
    }
    if stopped_early {
        return RgRun {
            cancelled: false,
            collected: Some(collected),
        };
    }
    let _ = reader.take().map(|handle| handle.join());
    let status = match child.wait() {
        Ok(status) => status,
        Err(_) => {
            return RgRun {
                cancelled: false,
                collected: None,
            }
        }
    };
    if status.success() || status.code() == Some(1) {
        RgRun {
            cancelled: false,
            collected: Some(collected),
        }
    } else {
        RgRun {
            cancelled: false,
            collected: None,
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn parse_rg_line(
    line: &str,
    root: &Path,
    options: &SearchOptions,
    _query: &str,
    matcher: &LineMatcher,
    include: &[String],
    exclude: &[String],
    collected: &mut Collected,
    ceiling: usize,
) -> RgLine {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
        return RgLine::Ignore;
    };
    if value.get("type").and_then(|v| v.as_str()) != Some("match") {
        return RgLine::Ignore;
    }
    let Some(data) = value.get("data") else {
        return RgLine::Ignore;
    };
    let Some(raw_path) = data.pointer("/path/text").and_then(|v| v.as_str()) else {
        return RgLine::Ignore;
    };
    let path = Path::new(raw_path);
    let relative = if path.is_absolute() {
        path.strip_prefix(root)
            .map(crate::fs::path_to_js)
            .unwrap_or_default()
    } else {
        raw_path
            .replace('\\', "/")
            .trim_start_matches("./")
            .to_string()
    };
    if relative.is_empty() || !matches_pathspec(&relative, include, exclude) {
        return RgLine::Ignore;
    }
    let full_path = crate::fs::path_to_js(&root.join(&relative));
    match options.mode {
        SearchMode::Content => {
            if collected.matches.len() >= ceiling {
                return RgLine::LimitReached;
            }
            let line_number = data
                .get("line_number")
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .min(u32::MAX as u64) as u32;
            let preview = data
                .pointer("/lines/text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim_end_matches(['\r', '\n'])
                .to_string();
            let column = data
                .pointer("/submatches/0/start")
                .and_then(|v| v.as_u64())
                .map(|start| column_of_byte(&preview, start.min(u32::MAX as u64) as usize))
                .unwrap_or_else(|| matcher.find(&preview).unwrap_or(1));
            collected.matches.push(SearchMatch {
                path: full_path,
                relative,
                line: line_number,
                column,
                preview,
            });
            RgLine::Continue
        }
        SearchMode::FilesWithMatches => {
            if collected.files.contains_key(&relative) {
                return RgLine::Continue;
            }
            if collected.files.len() >= ceiling {
                return RgLine::LimitReached;
            }
            collected.files.insert(
                relative.clone(),
                SearchFile {
                    path: full_path,
                    relative,
                },
            );
            RgLine::Continue
        }
        SearchMode::Count => {
            if let Some(entry) = collected.counts.get_mut(&relative) {
                entry.count += 1;
                return RgLine::Continue;
            }
            if collected.counts.len() >= ceiling {
                return RgLine::LimitReached;
            }
            collected.counts.insert(
                relative.clone(),
                SearchFileCount {
                    path: full_path,
                    relative,
                    count: 1,
                },
            );
            RgLine::Continue
        }
    }
}

#[cfg_attr(not(test), allow(dead_code))]
fn git_grep(
    root: &Path,
    options: &SearchOptions,
    query: &str,
    cancel: &AtomicBool,
) -> Option<SearchResult> {
    git_grep_capped(root, options, query, MAX_GIT_GREP_BYTES, cancel)
}

#[cfg_attr(not(test), allow(dead_code))]
fn git_grep_capped(
    root: &Path,
    options: &SearchOptions,
    query: &str,
    max_bytes: usize,
    cancel: &AtomicBool,
) -> Option<SearchResult> {
    if cancel.load(Ordering::Acquire) {
        return Some(empty_result());
    }
    let matcher = LineMatcher::new(options, query).ok()?;
    let include = glob_tokens(&options.include);
    let exclude = glob_tokens(&options.exclude);
    let collected = git_grep_collect(
        root,
        options,
        query,
        &matcher,
        &include,
        &exclude,
        search_item_ceiling(),
        max_bytes,
        cancel,
    )?;
    if cancel.load(Ordering::Acquire) {
        return Some(empty_result());
    }
    Some(build_result(
        options.mode,
        collected,
        options.offset.unwrap_or(0),
        options
            .limit
            .unwrap_or_else(|| default_limit(options.mode)),
    ))
}

#[allow(clippy::too_many_arguments)]
fn git_grep_collect(
    root: &Path,
    options: &SearchOptions,
    query: &str,
    matcher: &LineMatcher,
    include: &[String],
    exclude: &[String],
    ceiling: usize,
    max_bytes: usize,
    cancel: &AtomicBool,
) -> Option<Collected> {
    let mut args = vec!["grep".to_string(), "-z".to_string()];
    match options.mode {
        SearchMode::Content => args.push("-n".to_string()),
        SearchMode::FilesWithMatches => args.push("-l".to_string()),
        SearchMode::Count => args.push("-c".to_string()),
    }
    if !options.case_sensitive {
        args.push("-i".to_string());
    }
    if options.whole_word {
        args.push("-w".to_string());
    }
    args.push(if options.regex { "-E" } else { "-F" }.to_string());
    args.push("-e".to_string());
    args.push(query.to_string());
    // Globs are applied by the shared matcher while parsing results, so a
    // file name such as `-l` can never be mistaken for a git grep flag and
    // every engine applies identical include/exclude semantics.

    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (mut raw, truncated) =
        match crate::fs::git_output_capped(root, &args, max_bytes, Some(cancel)) {
            Some(output) => output,
            None => return None,
        };
    if truncated {
        // The cap can land inside a record. Keep only complete records so the
        // parser never invents a match from a partial path, number, or preview.
        match options.mode {
            SearchMode::FilesWithMatches => {
                if let Some(index) = raw.iter().rposition(|byte| *byte == 0) {
                    raw.truncate(index + 1);
                } else {
                    raw.clear();
                }
            }
            SearchMode::Content | SearchMode::Count => {
                if let Some(index) = raw.iter().rposition(|byte| *byte == b'\n') {
                    raw.truncate(index + 1);
                } else {
                    raw.clear();
                }
            }
        }
    }

    let mut collected = Collected::default();
    match options.mode {
        SearchMode::Content => {
            let mut offset = 0;
            while offset < raw.len() {
                let Some((path_bytes, next)) = read_until(&raw[offset..], 0) else {
                    break;
                };
                offset += next;
                if path_bytes.is_empty() {
                    continue;
                }
                let Some((line_bytes, next)) = read_until(&raw[offset..], 0) else {
                    break;
                };
                offset += next;
                let line_end = raw[offset..]
                    .iter()
                    .position(|byte| *byte == b'\n')
                    .map(|index| offset + index)
                    .unwrap_or(raw.len());
                let preview_bytes = &raw[offset..line_end];
                offset = line_end + usize::from(line_end < raw.len());
                let relative = String::from_utf8_lossy(path_bytes).replace('\\', "/");
                if !matches_pathspec(&relative, include, exclude) {
                    continue;
                }
                let line = std::str::from_utf8(line_bytes)
                    .ok()
                    .and_then(|value| value.parse::<u32>().ok())
                    .unwrap_or(1);
                let preview = String::from_utf8_lossy(preview_bytes).to_string();
                let column = matcher.find(&preview).unwrap_or(1);
                if collected.matches.len() >= ceiling {
                    collected.truncated = true;
                    break;
                }
                collected.matches.push(SearchMatch {
                    path: crate::fs::path_to_js(&root.join(&relative)),
                    relative,
                    line,
                    column,
                    preview,
                });
            }
        }
        SearchMode::FilesWithMatches => {
            for part in raw.split(|byte| *byte == 0) {
                if part.is_empty() {
                    continue;
                }
                let relative = String::from_utf8_lossy(part).replace('\\', "/");
                if !matches_pathspec(&relative, include, exclude)
                    || collected.files.contains_key(&relative)
                {
                    continue;
                }
                if collected.files.len() >= ceiling {
                    collected.truncated = true;
                    break;
                }
                collected.files.insert(
                    relative.clone(),
                    SearchFile {
                        path: crate::fs::path_to_js(&root.join(&relative)),
                        relative,
                    },
                );
            }
        }
        SearchMode::Count => {
            let mut offset = 0;
            while offset < raw.len() {
                let Some((path_bytes, next)) = read_until(&raw[offset..], 0) else {
                    break;
                };
                offset += next;
                if path_bytes.is_empty() {
                    continue;
                }
                let line_end = raw[offset..]
                    .iter()
                    .position(|byte| *byte == b'\n')
                    .map(|index| offset + index)
                    .unwrap_or(raw.len());
                let count_bytes = &raw[offset..line_end];
                offset = line_end + usize::from(line_end < raw.len());
                let relative = String::from_utf8_lossy(path_bytes).replace('\\', "/");
                if !matches_pathspec(&relative, include, exclude) {
                    continue;
                }
                let count = std::str::from_utf8(count_bytes)
                    .ok()
                    .and_then(|value| value.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                if count == 0 || collected.counts.contains_key(&relative) {
                    continue;
                }
                if collected.counts.len() >= ceiling {
                    collected.truncated = true;
                    break;
                }
                collected.counts.insert(
                    relative.clone(),
                    SearchFileCount {
                        path: crate::fs::path_to_js(&root.join(&relative)),
                        relative,
                        count,
                    },
                );
            }
        }
    }
    collected.truncated |= truncated;
    Some(collected)
}

fn read_until(bytes: &[u8], delimiter: u8) -> Option<(&[u8], usize)> {
    let end = bytes.iter().position(|byte| *byte == delimiter)?;
    Some((&bytes[..end], end + 1))
}

#[cfg_attr(not(test), allow(dead_code))]
fn scan_files(
    root: &Path,
    options: &SearchOptions,
    query: &str,
    cancel: &AtomicBool,
) -> Result<SearchResult, String> {
    let matcher = LineMatcher::new(options, query)?;
    let include = glob_tokens(&options.include);
    let exclude = glob_tokens(&options.exclude);
    let collected = scan_files_collect(
        root,
        options,
        &matcher,
        &include,
        &exclude,
        search_item_ceiling(),
        cancel,
    )?;
    Ok(build_result(
        options.mode,
        collected,
        options.offset.unwrap_or(0),
        options
            .limit
            .unwrap_or_else(|| default_limit(options.mode)),
    ))
}

fn scan_files_collect(
    root: &Path,
    options: &SearchOptions,
    matcher: &LineMatcher,
    include: &[String],
    exclude: &[String],
    ceiling: usize,
    cancel: &AtomicBool,
) -> Result<Collected, String> {
    let mut collected = Collected::default();
    if cancel.load(Ordering::Acquire) {
        return Ok(collected);
    }

    let mut files = list_project_files_sync_cancellable(&root.to_string_lossy(), Some(cancel))?;
    if cancel.load(Ordering::Acquire) {
        return Ok(Collected::default());
    }
    files.sort_by(|a, b| a.relative.cmp(&b.relative));

    'files: for file in files {
        if cancel.load(Ordering::Acquire) {
            return Ok(Collected::default());
        }
        if !matches_pathspec(&file.relative, include, exclude) {
            continue;
        }
        let path = PathBuf::from(&file.path);
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_FILE_BYTES.min(MAX_TEXT_FILE_BYTES) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if bytes.contains(&0) {
            continue;
        }
        let Ok(content) = String::from_utf8(bytes) else {
            continue;
        };

        match options.mode {
            SearchMode::Content => {
                for (index, line) in content.lines().enumerate() {
                    if let Some(column) = matcher.find(line) {
                        if collected.matches.len() >= ceiling {
                            collected.truncated = true;
                            break 'files;
                        }
                        collected.matches.push(SearchMatch {
                            path: file.path.clone(),
                            relative: file.relative.clone(),
                            line: (index + 1) as u32,
                            column,
                            preview: line.to_string(),
                        });
                    }
                }
            }
            SearchMode::FilesWithMatches => {
                if content
                    .lines()
                    .any(|line| matcher.find(line).is_some())
                {
                    if collected.files.len() >= ceiling {
                        collected.truncated = true;
                        break 'files;
                    }
                    collected.files.insert(
                        file.relative.clone(),
                        SearchFile {
                            path: file.path.clone(),
                            relative: file.relative.clone(),
                        },
                    );
                }
            }
            SearchMode::Count => {
                let count = content
                    .lines()
                    .filter(|line| matcher.find(line).is_some())
                    .count();
                if count > 0 {
                    if collected.counts.len() >= ceiling {
                        collected.truncated = true;
                        break 'files;
                    }
                    collected.counts.insert(
                        file.relative.clone(),
                        SearchFileCount {
                            path: file.path.clone(),
                            relative: file.relative.clone(),
                            count,
                        },
                    );
                }
            }
        }
    }

    Ok(collected)
}

/// Compiled per-search line matcher shared by every engine so literal and
/// regular-expression searches report the same match columns and the same
/// Unicode/word-boundary behavior. Columns are 1-based Unicode scalar offsets
/// (not raw UTF-8 byte offsets), matching the UI's column contract.
struct LineMatcher {
    regex: regex::Regex,
    whole_word: bool,
}

impl LineMatcher {
    fn new(options: &SearchOptions, query: &str) -> Result<Self, String> {
        let pattern = if options.regex {
            query.to_string()
        } else {
            regex::escape(query)
        };
        let regex = regex::RegexBuilder::new(&pattern)
            .case_insensitive(!options.case_sensitive)
            .build()
            .map_err(|error| format!("Invalid regular expression: {error}"))?;
        Ok(Self {
            regex,
            whole_word: options.whole_word,
        })
    }

    fn find(&self, line: &str) -> Option<u32> {
        let mut from = 0usize;
        loop {
            let matched = self.regex.find_at(line, from)?;
            if !self.whole_word || is_word_bounded(line, matched.start(), matched.end()) {
                return Some(column_of_byte(line, matched.start()));
            }
            if matched.start() >= line.len() {
                return None;
            }
            // Advance one whole character so the next search starts on a valid
            // UTF-8 boundary even when case folding changes byte lengths.
            let step = line[matched.start()..]
                .chars()
                .next()
                .map(char::len_utf8)
                .unwrap_or(1);
            from = matched.start() + step;
            if from > line.len() {
                return None;
            }
        }
    }
}

fn column_of_byte(line: &str, byte_offset: usize) -> u32 {
    let mut end = byte_offset.min(line.len());
    while end > 0 && !line.is_char_boundary(end) {
        end -= 1;
    }
    (line[..end].chars().count() + 1).min(u32::MAX as usize) as u32
}

fn is_word_bounded(line: &str, start: usize, end: usize) -> bool {
    let before = line[..start].chars().next_back();
    let after = line[end..].chars().next();
    let word = |ch: char| ch.is_alphanumeric() || ch == '_';
    !before.is_some_and(word) && !after.is_some_and(word)
}

fn split_top_level_commas(value: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (index, ch) in value.char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                parts.push(&value[start..index]);
                start = index + 1;
            }
            _ => {}
        }
    }
    parts.push(&value[start..]);
    parts
}

/// Splits a comma-separated glob list without breaking brace alternations
/// such as `*.{ts,tsx}`.
fn split_glob_tokens(value: &str) -> Vec<String> {
    split_top_level_commas(value)
        .into_iter()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(ToString::to_string)
        .collect()
}

const MAX_BRACE_EXPANSIONS: usize = 64;

/// Expands `{a,b}` alternations into separate globs so engines without brace
/// support (git pathspecs) and engines with it (ripgrep) search the same set.
fn expand_braces(pattern: &str, depth: usize) -> Vec<String> {
    if depth >= 8 {
        return vec![pattern.to_string()];
    }
    let Some(open) = pattern.find('{') else {
        return vec![pattern.to_string()];
    };
    let mut level = 0usize;
    let mut close = None;
    for (index, ch) in pattern[open..].char_indices() {
        match ch {
            '{' => level += 1,
            '}' => {
                level = level.saturating_sub(1);
                if level == 0 {
                    close = Some(open + index);
                    break;
                }
            }
            _ => {}
        }
    }
    let Some(close) = close else {
        return vec![pattern.to_string()];
    };
    let alternatives = split_top_level_commas(&pattern[open + 1..close]);
    let prefix = &pattern[..open];
    let suffix = &pattern[close + 1..];
    if alternatives.len() < 2 {
        let mut out = Vec::new();
        for expanded in expand_braces(suffix, depth + 1) {
            out.push(format!("{prefix}{{{}}}{expanded}", &pattern[open + 1..close]));
            if out.len() >= MAX_BRACE_EXPANSIONS {
                break;
            }
        }
        return out;
    }
    let mut out: Vec<String> = Vec::new();
    for alternative in alternatives {
        let combined = format!("{prefix}{alternative}{suffix}");
        for expanded in expand_braces(&combined, depth + 1) {
            if !out.contains(&expanded) {
                out.push(expanded);
            }
            if out.len() >= MAX_BRACE_EXPANSIONS {
                return out;
            }
        }
    }
    out
}

fn glob_tokens(value: &Option<String>) -> Vec<String> {
    let raw = value.as_deref().unwrap_or_default();
    let mut tokens: Vec<String> = Vec::new();
    for token in split_glob_tokens(raw) {
        for expanded in expand_braces(&token, 0) {
            let trimmed = expanded.trim().to_string();
            if !trimmed.is_empty() && !tokens.contains(&trimmed) {
                tokens.push(trimmed);
            }
        }
    }
    tokens
}

fn matches_pathspec(relative: &str, include: &[String], exclude: &[String]) -> bool {
    if !include.is_empty() && !include.iter().any(|glob| glob_match(glob, relative)) {
        return false;
    }
    !exclude.iter().any(|glob| glob_match(glob, relative))
}

fn glob_match(glob: &str, path: &str) -> bool {
    let glob = glob.replace('\\', "/");
    let glob = glob.trim_start_matches("./");
    if glob.is_empty() {
        return false;
    }
    if glob.contains('{') {
        return expand_braces(glob, 0)
            .iter()
            .any(|expanded| glob_match(expanded, path));
    }
    if !glob.contains(['*', '?', '[']) {
        return path == glob || path.starts_with(&format!("{glob}/"));
    }
    let Some(body) = glob_pattern_to_regex(glob) else {
        return path == glob || path.starts_with(&format!("{glob}/"));
    };
    let expression = if glob.contains('/') {
        format!("^{body}$")
    } else {
        format!("^(?:.*/)?{body}$")
    };
    regex::Regex::new(&expression)
        .map(|regex| regex.is_match(path))
        .unwrap_or(false)
}

fn glob_pattern_to_regex(pattern: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = pattern.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '*' => {
                let mut stars = 1usize;
                while chars.peek() == Some(&'*') {
                    chars.next();
                    stars += 1;
                }
                if stars >= 2 {
                    if chars.peek() == Some(&'/') {
                        chars.next();
                        out.push_str("(?:.*/)?");
                    } else {
                        out.push_str(".*");
                    }
                } else {
                    out.push_str("[^/]*");
                }
            }
            '?' => out.push_str("[^/]"),
            '[' => {
                let mut inner = String::new();
                let mut closed = false;
                let mut negate = false;
                let mut first = true;
                while let Some(c) = chars.next() {
                    if c == ']' && !first {
                        closed = true;
                        break;
                    }
                    if first && (c == '!' || c == '^') {
                        negate = true;
                        first = false;
                        continue;
                    }
                    first = false;
                    inner.push(c);
                }
                if !closed || inner.is_empty() {
                    return None;
                }
                out.push('[');
                if negate {
                    out.push('^');
                }
                for c in inner.chars() {
                    if matches!(c, '\\' | ']' | '^') {
                        out.push('\\');
                    }
                    out.push(c);
                }
                out.push(']');
            }
            '\\' => {
                if let Some(next) = chars.next() {
                    out.push_str(&regex::escape(&next.to_string()));
                }
            }
            other => out.push_str(&regex::escape(&other.to_string())),
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::ErrorKind;
    use std::process::Command;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

    struct Tmp(PathBuf);

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn tmp(label: &str) -> Tmp {
        loop {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "vibegrid-search-{label}-{}-{stamp}-{seq}",
                std::process::id()
            ));
            match std::fs::create_dir(&dir) {
                Ok(()) => return Tmp(dir),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("{error}"),
            }
        }
    }

    fn git(dir: &Path, args: &[&str]) -> bool {
        Command::new("git")
            .args(args)
            .current_dir(dir)
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    fn options(dir: &Path, query: &str) -> SearchOptions {
        SearchOptions {
            cwd: dir.to_string_lossy().into_owned(),
            query: query.to_string(),
            case_sensitive: true,
            whole_word: false,
            regex: false,
            include: None,
            exclude: None,
            search_id: String::new(),
            mode: SearchMode::Content,
            offset: None,
            limit: None,
        }
    }

    #[test]
    fn a_cancelled_fallback_scan_returns_no_matches() {
        // No git index, so the search has to enumerate the tree itself.
        let dir = tmp("scan-files-cancelled");
        std::fs::write(dir.0.join("app.ts"), "const needle = 1;\n").unwrap();

        // Cancelled before the scan starts: the up-front guard in
        // `scan_files` answers, and the listing is never touched.
        let cancelled = AtomicBool::new(true);
        let result = scan_files(&dir.0, &options(&dir.0, "needle"), "needle", &cancelled).unwrap();
        assert!(result.matches.is_empty());
        assert!(!result.truncated);

        // Same tree, not cancelled: the scan does find the match, so the
        // assertions above are about cancellation and not an empty directory.
        let live = AtomicBool::new(false);
        let found = scan_files(&dir.0, &options(&dir.0, "needle"), "needle", &live).unwrap();
        assert_eq!(found.matches.len(), 1);
        assert!(!found.truncated);
    }

    #[test]
    fn the_cancellable_listing_reports_nothing_once_cancelled() {
        let dir = tmp("listing-cancelled");
        std::fs::write(dir.0.join("app.ts"), "x\n").unwrap();
        let cancel = AtomicBool::new(true);

        let files =
            crate::fs::list_project_files_sync_cancellable(&dir.0.to_string_lossy(), Some(&cancel))
                .unwrap();

        assert!(files.is_empty());
    }

    #[test]
    fn a_cancelled_git_listing_does_not_scan_the_index() {
        let dir = tmp("listing-git-cancelled");
        if !git(&dir.0, &["init", "--quiet"]) {
            return;
        }
        std::fs::write(dir.0.join("app.ts"), "const needle = 1;\n").unwrap();
        assert!(git(&dir.0, &["add", "app.ts"]));

        let cancel = AtomicBool::new(true);
        let files =
            crate::fs::list_project_files_sync_cancellable(&dir.0.to_string_lossy(), Some(&cancel))
                .unwrap();
        assert!(files.is_empty());

        let live = AtomicBool::new(false);
        let listed =
            crate::fs::list_project_files_sync_cancellable(&dir.0.to_string_lossy(), Some(&live))
                .unwrap();
        assert!(listed.iter().any(|file| file.relative == "app.ts"));
    }

    #[test]
    fn git_grep_stops_reading_at_the_output_cap() {
        let dir = tmp("git-grep-cap");
        if !git(&dir.0, &["init", "--quiet"]) {
            return;
        }
        let body = "find me\n".repeat(2_000);
        std::fs::write(dir.0.join("many.txt"), &body).unwrap();
        assert!(git(&dir.0, &["add", "many.txt"]));

        let result = git_grep_capped(
            &dir.0,
            &options(&dir.0, "find me"),
            "find me",
            256,
            &AtomicBool::new(false),
        )
        .unwrap();

        assert!(result.truncated);
        assert!(!result.matches.is_empty());
        assert!(result.matches.len() < 2_000);
        assert!(result
            .matches
            .iter()
            .all(|found| found.preview == "find me" && found.line > 0));
    }

    #[test]
    fn git_grep_no_match_is_still_an_empty_success() {
        let dir = tmp("git-grep-empty");
        if !git(&dir.0, &["init", "--quiet"]) {
            return;
        }
        std::fs::write(dir.0.join("empty.txt"), "nothing here\n").unwrap();
        assert!(git(&dir.0, &["add", "empty.txt"]));

        let result = git_grep_capped(
            &dir.0,
            &options(&dir.0, "absent"),
            "absent",
            256,
            &AtomicBool::new(false),
        )
        .unwrap();

        assert!(result.matches.is_empty());
        assert!(!result.truncated);
    }

    #[test]
    fn git_grep_cancelled_search_returns_empty_instead_of_falling_back() {
        let dir = tmp("git-grep-cancelled");
        if !git(&dir.0, &["init", "--quiet"]) {
            return;
        }
        std::fs::write(dir.0.join("many.txt"), "find me\n".repeat(100)).unwrap();
        assert!(git(&dir.0, &["add", "many.txt"]));

        let result = git_grep_capped(
            &dir.0,
            &options(&dir.0, "find me"),
            "find me",
            256,
            &AtomicBool::new(true),
        )
        .unwrap();

        assert!(result.matches.is_empty());
        assert!(!result.truncated);
    }

    #[test]
    fn a_new_search_cancels_the_previous_owner() {
        let dir = tmp("search-cancel-owner");
        let first = begin_search(&dir.0, "owner");
        let second = begin_search(&dir.0, "owner");

        assert!(first.load(Ordering::Acquire));
        assert!(!second.load(Ordering::Acquire));

        cancel_search(&dir.0, "owner");
        assert!(second.load(Ordering::Acquire));

        finish_search(&dir.0, "owner", &first);
        finish_search(&dir.0, "owner", &second);
    }

    #[test]
    fn cancelling_one_project_search_does_not_cancel_another() {
        let dir = tmp("search-cancel-isolated");
        let first = begin_search(&dir.0, "first");
        let second = begin_search(&dir.0, "second");

        cancel_search(&dir.0, "first");

        assert!(first.load(Ordering::Acquire));
        assert!(!second.load(Ordering::Acquire));
        finish_search(&dir.0, "first", &first);
        finish_search(&dir.0, "second", &second);
    }

    #[test]
    fn git_grep_treats_hyphen_prefixed_include_as_pathspec() {
        let dir = tmp("hyphen-pathspec");
        if !git(&dir.0, &["init", "--quiet"]) {
            return;
        }
        // `-l` is both a valid file name and git grep's files-with-matches flag.
        std::fs::write(dir.0.join("-l"), "find me\n").unwrap();
        std::fs::write(dir.0.join("other.txt"), "find me too\n").unwrap();
        assert!(git(&dir.0, &["add", "--", "-l", "other.txt"]));

        let result = git_grep(
            &dir.0,
            &SearchOptions {
                include: Some("-l".to_string()),
                ..options(&dir.0, "find me")
            },
            "find me",
            &AtomicBool::new(false),
        )
        .unwrap();

        assert_eq!(result.matches.len(), 1);
        assert_eq!(result.matches[0].relative, "-l");
        assert_eq!(result.matches[0].preview, "find me");
    }

    fn repo(label: &str, files: &[(&str, &str)]) -> Option<Tmp> {
        let dir = tmp(label);
        if !git(&dir.0, &["init", "--quiet"]) {
            return None;
        }
        for (name, body) in files {
            let path = dir.0.join(name);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(path, body).unwrap();
        }
        let mut add = vec!["add", "--"];
        add.extend(files.iter().map(|(name, _)| *name));
        if !git(&dir.0, &add) {
            return None;
        }
        Some(dir)
    }

    fn page(
        root: &Path,
        options: &SearchOptions,
        cancel: &AtomicBool,
        rg: Option<&Path>,
        ceiling: usize,
    ) -> SearchResult {
        search_project_sync_with_ceiling(root, options, cancel, rg, ceiling).unwrap()
    }

    #[test]
    fn content_mode_pages_matches_in_path_line_column_order() {
        let Some(dir) = repo(
            "search-content-pages",
            &[
                ("a.txt", "foo one\nfoo two\nfoo three\n"),
                ("b.txt", "xx foo yy\nfoo\n"),
                ("sub/c.txt", "foo foo\n"),
            ],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);

        let first = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::Content,
                limit: Some(2),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            first
                .matches
                .iter()
                .map(|found| (found.relative.as_str(), found.line, found.column))
                .collect::<Vec<_>>(),
            vec![("a.txt", 1, 1), ("a.txt", 2, 1)]
        );
        assert_eq!(first.total, 6);
        assert_eq!(first.file_count, 3);
        assert!(first.has_more);
        assert_eq!(first.next_offset, Some(2));
        assert!(!first.truncated);
        assert!(first.files.is_empty());
        assert!(first.counts.is_empty());

        let second = page(
            &dir.0,
            &SearchOptions {
                offset: Some(2),
                limit: Some(2),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            second
                .matches
                .iter()
                .map(|found| (found.relative.as_str(), found.line, found.column))
                .collect::<Vec<_>>(),
            vec![("a.txt", 3, 1), ("b.txt", 1, 4)]
        );
        assert_eq!(second.total, 6);
        assert!(second.has_more);
        assert_eq!(second.next_offset, Some(4));
        assert!(!second.truncated);

        let third = page(
            &dir.0,
            &SearchOptions {
                offset: Some(4),
                limit: Some(2),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            third
                .matches
                .iter()
                .map(|found| (found.relative.as_str(), found.line, found.column))
                .collect::<Vec<_>>(),
            vec![("b.txt", 2, 1), ("sub/c.txt", 1, 1)]
        );
        assert_eq!(third.total, 6);
        assert_eq!(third.file_count, 3);
        assert!(!third.has_more);
        assert_eq!(third.next_offset, None);
        assert!(!third.truncated);

        let beyond = page(
            &dir.0,
            &SearchOptions {
                offset: Some(99),
                limit: Some(2),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert!(beyond.matches.is_empty());
        assert_eq!(beyond.total, 6);
        assert!(!beyond.has_more);
        assert_eq!(beyond.next_offset, None);
        assert!(!beyond.truncated);
    }

    #[test]
    fn files_with_matches_mode_lists_unique_sorted_files_and_pages() {
        let Some(dir) = repo(
            "search-files-pages",
            &[
                ("a.txt", "foo\nfoo\n"),
                ("b.txt", "nothing\n"),
                ("sub/c.txt", "foo\n"),
            ],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);

        let first = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::FilesWithMatches,
                limit: Some(1),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert!(first.matches.is_empty());
        assert_eq!(
            first
                .files
                .iter()
                .map(|file| file.relative.as_str())
                .collect::<Vec<_>>(),
            vec!["a.txt"]
        );
        assert_eq!(first.total, 2);
        assert_eq!(first.file_count, 2);
        assert!(first.has_more);
        assert_eq!(first.next_offset, Some(1));
        assert!(!first.truncated);

        let second = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::FilesWithMatches,
                offset: Some(1),
                limit: Some(1),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            second
                .files
                .iter()
                .map(|file| file.relative.as_str())
                .collect::<Vec<_>>(),
            vec!["sub/c.txt"]
        );
        assert_eq!(second.total, 2);
        assert_eq!(second.file_count, 2);
        assert!(!second.has_more);
        assert_eq!(second.next_offset, None);
        assert!(!second.truncated);
    }

    #[test]
    fn count_mode_reports_per_file_counts_and_pages_over_files() {
        let Some(dir) = repo(
            "search-count-pages",
            &[
                ("a.txt", "foo one\nfoo two\nfoo three\n"),
                ("b.txt", "nothing\n"),
                ("sub/c.txt", "foo foo\nfoo\n"),
            ],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);

        let first = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::Count,
                limit: Some(1),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert!(first.matches.is_empty());
        assert!(first.files.is_empty());
        assert_eq!(
            first
                .counts
                .iter()
                .map(|entry| (entry.relative.as_str(), entry.count))
                .collect::<Vec<_>>(),
            vec![("a.txt", 3)]
        );
        assert_eq!(first.total, 5);
        assert_eq!(first.file_count, 2);
        assert!(first.has_more);
        assert_eq!(first.next_offset, Some(1));
        assert!(!first.truncated);

        let second = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::Count,
                offset: Some(1),
                limit: Some(1),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            second
                .counts
                .iter()
                .map(|entry| (entry.relative.as_str(), entry.count))
                .collect::<Vec<_>>(),
            vec![("sub/c.txt", 2)]
        );
        assert_eq!(second.total, 5);
        assert_eq!(second.file_count, 2);
        assert!(!second.has_more);
        assert_eq!(second.next_offset, None);
        assert!(!second.truncated);
    }

    #[test]
    fn item_ceiling_stops_collection_and_reports_truncated() {
        let Some(dir) = repo(
            "search-ceiling",
            &[("a.txt", "foo\nfoo\nfoo\n"), ("b.txt", "foo\nfoo\n")],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);

        let result = page(&dir.0, &options(&dir.0, "foo"), &cancel, None, 3);
        assert_eq!(result.matches.len(), 3);
        assert_eq!(result.total, 3);
        assert_eq!(result.file_count, 1);
        assert!(!result.has_more);
        assert_eq!(result.next_offset, None);
        assert!(result.truncated);

        // A page starting inside the collected ceiling is still served.
        let paged = page(
            &dir.0,
            &SearchOptions {
                offset: Some(2),
                limit: Some(50),
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            3,
        );
        assert_eq!(paged.matches.len(), 1);
        assert_eq!(paged.matches[0].line, 3);
        assert_eq!(paged.total, 3);
        assert!(paged.truncated);
        assert!(!paged.has_more);
    }

    #[test]
    fn cancelled_paging_request_returns_empty_result() {
        let Some(dir) = repo("search-cancel-page", &[("a.txt", "foo\nfoo\n")]) else {
            return;
        };
        for mode in [
            SearchMode::Content,
            SearchMode::FilesWithMatches,
            SearchMode::Count,
        ] {
            let cancel = AtomicBool::new(true);
            let result = page(
                &dir.0,
                &SearchOptions {
                    mode,
                    offset: Some(1),
                    limit: Some(1),
                    ..options(&dir.0, "foo")
                },
                &cancel,
                None,
                100,
            );
            assert!(result.matches.is_empty());
            assert!(result.files.is_empty());
            assert!(result.counts.is_empty());
            assert_eq!(result.total, 0);
            assert!(!result.truncated);
        }
    }

    #[test]
    fn filesystem_fallback_supports_all_modes_without_git() {
        let dir = tmp("fs-search-modes");
        std::fs::write(dir.0.join("a.txt"), "foo one\nfoo two\n").unwrap();
        std::fs::write(dir.0.join("b.txt"), "nothing\n").unwrap();
        let cancel = AtomicBool::new(false);

        let content = page(&dir.0, &options(&dir.0, "foo"), &cancel, None, 100);
        assert_eq!(content.matches.len(), 2);
        assert_eq!(content.matches[0].relative, "a.txt");
        assert_eq!(content.total, 2);
        assert_eq!(content.file_count, 1);

        let files = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::FilesWithMatches,
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            files
                .files
                .iter()
                .map(|file| file.relative.as_str())
                .collect::<Vec<_>>(),
            vec!["a.txt"]
        );
        assert_eq!(files.total, 1);

        let counts = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::Count,
                ..options(&dir.0, "foo")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(
            counts
                .counts
                .iter()
                .map(|entry| (entry.relative.as_str(), entry.count))
                .collect::<Vec<_>>(),
            vec![("a.txt", 2)]
        );
        assert_eq!(counts.total, 2);
    }

    #[test]
    fn missing_ripgrep_falls_back_to_git_grep() {
        let Some(dir) = repo(
            "rg-fallback",
            &[("a.txt", "foo one\nfoo two\n"), ("b.txt", "foo\n")],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);
        let missing = Path::new("/nonexistent/vibegrid-rg");
        let result = page(&dir.0, &options(&dir.0, "foo"), &cancel, Some(missing), 100);
        assert_eq!(result.matches.len(), 3);
        assert_eq!(result.total, 3);
        assert_eq!(result.file_count, 2);

        #[cfg(unix)]
        {
            let bin = tmp("rg-fallback-bin");
            let rg = script(&bin.0, "rg", "echo 'not json' >&2\nexit 2\n");
            let failed = page(
                &dir.0,
                &SearchOptions {
                    mode: SearchMode::Count,
                    ..options(&dir.0, "foo")
                },
                &cancel,
                Some(&rg),
                100,
            );
            assert_eq!(
                failed
                    .counts
                    .iter()
                    .map(|entry| (entry.relative.as_str(), entry.count))
                    .collect::<Vec<_>>(),
                vec![("a.txt", 2), ("b.txt", 1)]
            );
        }
    }

    #[cfg(unix)]
    fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn ripgrep_json_drives_content_files_and_count_modes() {
        let dir = tmp("rg-modes");
        std::fs::create_dir_all(dir.0.join("sub")).unwrap();
        std::fs::write(dir.0.join("a.txt"), "foo here\nmore foo\n").unwrap();
        std::fs::write(dir.0.join("sub/b.txt"), "xx foo\n").unwrap();
        let bin = tmp("rg-modes-bin");
        let args_file = bin.0.join("args.txt");
        let events = [
            r#"{"type":"begin","data":{"path":{"text":"./sub/b.txt"}}}"#,
            r#"{"type":"match","data":{"path":{"text":"./sub/b.txt"},"line_number":2,"lines":{"text":"xx foo\n"},"submatches":[{"start":3}]}}"#,
            r#"{"type":"match","data":{"path":{"text":"./a.txt"},"line_number":1,"lines":{"text":"foo here\n"},"submatches":[{"start":0}]}}"#,
            r#"{"type":"match","data":{"path":{"text":"./a.txt"},"line_number":2,"lines":{"text":"more foo\n"},"submatches":[{"start":5}]}}"#,
            r#"{"type":"summary","data":{}}"#,
        ]
        .join("\n");
        let body = format!(
            "printf '%s\\n' \"$@\" > '{}'\ncat <<'JSON'\n{events}\nJSON\n",
            args_file.display()
        );
        let rg = script(&bin.0, "rg", &body);
        let cancel = AtomicBool::new(false);

        let content = page(&dir.0, &options(&dir.0, "foo"), &cancel, Some(&rg), 100);
        assert_eq!(
            content
                .matches
                .iter()
                .map(|found| (
                    found.relative.as_str(),
                    found.line,
                    found.column,
                    found.preview.as_str()
                ))
                .collect::<Vec<_>>(),
            vec![
                ("a.txt", 1, 1, "foo here"),
                ("a.txt", 2, 6, "more foo"),
                ("sub/b.txt", 2, 4, "xx foo"),
            ]
        );
        assert_eq!(content.total, 3);
        assert_eq!(content.file_count, 2);
        assert_eq!(
            content.matches[0].path,
            crate::fs::path_to_js(&dir.0.join("a.txt"))
        );
        assert!(!content.has_more);
        assert!(!content.truncated);

        let args = std::fs::read_to_string(&args_file).unwrap();
        let args: Vec<&str> = args.lines().collect();
        assert_eq!(&args[..3], ["--json", "--sort", "path"]);
        assert!(args.contains(&"-F"));
        assert!(args.windows(2).any(|pair| pair == ["-e", "foo"]));
        assert!(args.windows(2).any(|pair| pair == ["--", "."]));

        let files = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::FilesWithMatches,
                ..options(&dir.0, "foo")
            },
            &cancel,
            Some(&rg),
            100,
        );
        assert_eq!(
            files
                .files
                .iter()
                .map(|file| file.relative.as_str())
                .collect::<Vec<_>>(),
            vec!["a.txt", "sub/b.txt"]
        );
        assert_eq!(files.total, 2);
        assert_eq!(files.file_count, 2);
        assert!(files.matches.is_empty());

        let counts = page(
            &dir.0,
            &SearchOptions {
                mode: SearchMode::Count,
                ..options(&dir.0, "foo")
            },
            &cancel,
            Some(&rg),
            100,
        );
        assert_eq!(
            counts
                .counts
                .iter()
                .map(|entry| (entry.relative.as_str(), entry.count))
                .collect::<Vec<_>>(),
            vec![("a.txt", 2), ("sub/b.txt", 1)]
        );
        assert_eq!(counts.total, 3);
        assert_eq!(counts.file_count, 2);
    }

    #[cfg(unix)]
    #[test]
    fn ripgrep_stops_at_the_item_ceiling() {
        let dir = tmp("rg-ceiling");
        std::fs::write(dir.0.join("a.txt"), "foo\n").unwrap();
        let bin = tmp("rg-ceiling-bin");
        let lines = (1..=6)
            .map(|line| {
                format!(
                    r#"{{"type":"match","data":{{"path":{{"text":"./a.txt"}},"line_number":{line},"lines":{{"text":"foo\n"}},"submatches":[{{"start":0}}]}}}}"#
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        let rg = script(&bin.0, "rg", &format!("cat <<'JSON'\n{lines}\nJSON\n"));
        let cancel = AtomicBool::new(false);

        let result = page(&dir.0, &options(&dir.0, "foo"), &cancel, Some(&rg), 2);
        assert_eq!(result.matches.len(), 2);
        assert_eq!(result.total, 2);
        assert!(result.truncated);
        assert!(!result.has_more);
    }

    #[cfg(unix)]
    #[test]
    fn cancelling_a_running_ripgrep_search_stops_it_and_returns_empty() {
        let dir = tmp("rg-cancel");
        std::fs::write(dir.0.join("a.txt"), "foo\n").unwrap();
        let bin = tmp("rg-cancel-bin");
        let rg = script(
            &bin.0,
            "rg",
            "cat <<'JSON'\n{\"type\":\"match\",\"data\":{\"path\":{\"text\":\"./a.txt\"},\"line_number\":1,\"lines\":{\"text\":\"foo\\n\"},\"submatches\":[{\"start\":0}]}}\nJSON\nsleep 5\n",
        );
        let root = dir.0.clone();
        let search = options(&root, "foo");
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_thread = cancel.clone();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let result =
                search_project_sync_with_ceiling(&root, &search, &cancel_thread, Some(&rg), 100);
            let _ = tx.send(result);
        });
        std::thread::sleep(Duration::from_millis(200));
        cancel.store(true, Ordering::Release);

        let result = rx
            .recv_timeout(Duration::from_secs(2))
            .expect("cancelled search should return promptly")
            .unwrap();
        assert!(result.matches.is_empty());
        assert!(!result.truncated);
    }

    #[test]
    fn invalid_regex_is_reported_instead_of_returning_empty() {
        let dir = tmp("search-invalid-regex");
        std::fs::write(dir.0.join("a.txt"), "foo\n").unwrap();
        let cancel = AtomicBool::new(false);
        let error = search_project_sync_with_ceiling(
            &dir.0,
            &SearchOptions {
                regex: true,
                ..options(&dir.0, "(")
            },
            &cancel,
            None,
            100,
        )
        .expect_err("invalid regex must fail");
        assert!(error.contains("Invalid regular expression"), "{error}");
    }

    #[test]
    fn brace_globs_match_the_same_files_in_every_engine() {
        let Some(dir) = repo(
            "search-brace-globs",
            &[
                ("a.ts", "needle\n"),
                ("b.tsx", "needle\n"),
                ("c.js", "needle\n"),
                ("sub/d.ts", "needle\n"),
            ],
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);
        let with_glob = SearchOptions {
            mode: SearchMode::FilesWithMatches,
            include: Some("*.{ts,tsx}".to_string()),
            ..options(&dir.0, "needle")
        };
        let git_result = page(&dir.0, &with_glob, &cancel, None, 100);
        let mut relative: Vec<&str> = git_result
            .files
            .iter()
            .map(|file| file.relative.as_str())
            .collect();
        relative.sort_unstable();
        assert_eq!(relative, vec!["a.ts", "b.tsx", "sub/d.ts"]);

        let plain = tmp("search-brace-globs-plain");
        for name in ["a.ts", "b.tsx", "c.js"] {
            std::fs::write(plain.0.join(name), "needle\n").unwrap();
        }
        let fallback = page(
            &plain.0,
            &SearchOptions {
                mode: SearchMode::FilesWithMatches,
                include: Some("*.{ts,tsx}".to_string()),
                ..options(&plain.0, "needle")
            },
            &cancel,
            None,
            100,
        );
        let mut plain_relative: Vec<&str> = fallback
            .files
            .iter()
            .map(|file| file.relative.as_str())
            .collect();
        plain_relative.sort_unstable();
        assert_eq!(plain_relative, vec!["a.ts", "b.tsx"]);
    }

    #[test]
    fn regex_matches_report_the_real_column_in_git_grep_and_fallback() {
        let Some(dir) = repo("search-regex-column", &[("a.txt", "xx foo123 yy\n")]) else {
            return;
        };
        let cancel = AtomicBool::new(false);
        let regex_options = SearchOptions {
            regex: true,
            ..options(&dir.0, "foo[0-9]+")
        };
        let git_result = page(&dir.0, &regex_options, &cancel, None, 100);
        assert_eq!(git_result.matches.len(), 1);
        assert_eq!(git_result.matches[0].column, 4);

        let plain = tmp("search-regex-column-plain");
        std::fs::write(plain.0.join("a.txt"), "xx foo123 yy\n").unwrap();
        let fallback = page(
            &plain.0,
            &SearchOptions {
                regex: true,
                ..options(&plain.0, "foo[0-9]+")
            },
            &cancel,
            None,
            100,
        );
        assert_eq!(fallback.matches.len(), 1);
        assert_eq!(fallback.matches[0].column, 4);
    }

    #[test]
    fn case_folding_unicode_lines_does_not_panic() {
        let line = "\u{130}\u{130} foo\n";
        let dir = tmp("search-unicode-fold");
        std::fs::write(dir.0.join("a.txt"), line).unwrap();
        let cancel = AtomicBool::new(false);
        let result = page(&dir.0, &options(&dir.0, "foo"), &cancel, None, 100);
        assert_eq!(result.matches.len(), 1);
        // Two characters plus a space precede the match.
        assert_eq!(result.matches[0].column, 4);
    }

    #[test]
    fn glob_tokens_keep_brace_alternations_and_expand_them() {
        assert_eq!(
            glob_tokens(&Some("*.{ts,tsx}, *.md".to_string())),
            vec!["*.ts", "*.tsx", "*.md"]
        );
        assert_eq!(
            glob_tokens(&Some("src/{a,b}/{x,y}.ts".to_string())),
            vec!["src/a/x.ts", "src/a/y.ts", "src/b/x.ts", "src/b/y.ts"]
        );
    }

    #[test]
    fn glob_match_supports_double_star_question_and_basename_patterns() {
        assert!(glob_match("*.ts", "src/a.ts"));
        assert!(!glob_match("*.ts", "src/a.tsx"));
        assert!(glob_match("src/**/*.ts", "src/a/b.ts"));
        assert!(glob_match("src/**/*.ts", "src/b.ts"));
        assert!(!glob_match("src/*.ts", "src/a/b.ts"));
        assert!(glob_match("a?.ts", "ab.ts"));
        assert!(!glob_match("a?.ts", "abc.ts"));
        assert!(glob_match("src", "src/a.ts"));
        assert!(glob_match("**/test/*.ts", "test/a.ts"));
        assert!(glob_match("**/test/*.ts", "pkg/test/a.ts"));
    }
}
