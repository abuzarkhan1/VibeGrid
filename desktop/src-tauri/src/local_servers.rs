//! Lists local development servers listening on TCP ports and stops one after
//! re-validating it is still a listener. The scanning shells out to `lsof` and
//! `ps`; classification and ignore rules live in the frontend model, so this
//! module only parses process tables and reports raw candidates.

use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
#[cfg(any(windows, test))]
use std::io::Read;
use std::process::Command;
use std::thread;
use std::time::Duration;

/// One candidate listener pid with its command context, before classification.
#[derive(Debug, Clone, Serialize)]
pub struct LocalServerCandidate {
    pub pid: u32,
    pub ppid: Option<u32>,
    pub command: String,
    /// This process's own command line, capped to keep payloads bounded.
    pub args: String,
    /// Ancestor command lines joined, so a generic child that owns the port can
    /// still be classified from the dev tool that spawned it.
    pub lineage_command: String,
    pub cwd: Option<String>,
    pub ports: Vec<u16>,
    pub addresses: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalServerStopResult {
    pub terminated: bool,
    pub alive: bool,
}

struct Listener {
    pid: u32,
    command: String,
    host: String,
    port: u16,
}

#[cfg(not(windows))]
fn run_text(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

#[cfg(any(windows, test))]
fn read_text_capped(reader: &mut impl Read, max_bytes: usize) -> Option<String> {
    let mut bytes = Vec::new();
    reader
        .take(max_bytes.saturating_add(1) as u64)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > max_bytes {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(windows)]
fn run_windows_text(program: &str, args: &[&str]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    use std::sync::mpsc;
    use std::time::Instant;

    const MAX_OUTPUT_BYTES: usize = 4 * 1024 * 1024;
    // PowerShell and the CIM service can take well over five seconds to answer
    // on a cold or busy machine, so leave room before treating the scan as hung.
    const COMMAND_TIMEOUT: Duration = Duration::from_secs(30);
    let deadline = Instant::now() + COMMAND_TIMEOUT;

    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not run {program}: {error}"))?;
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("Could not read {program} output"));
    };
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut stdout = stdout;
        let output = read_text_capped(&mut stdout, MAX_OUTPUT_BYTES);
        let _ = sender.send(output);
    });

    let output = match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        Ok(Some(output)) => output,
        Ok(None) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{program} output exceeded the size limit"));
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{program} timed out"));
        }
    };
    // The output pipe can close before the process exits. Use the same deadline
    // to reap the process without killing a successful helper mid-exit.
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match result {
                    Err(error) => format!("Could not wait for {program}: {error}"),
                    _ => format!("{program} timed out"),
                });
            }
        }
    };
    if !status.success() {
        return Err(format!("{program} failed"));
    }
    Ok(output)
}

#[cfg(any(not(windows), test))]
fn parse_lsof_listeners(output: &str) -> Vec<Listener> {
    let mut listeners = Vec::new();
    let mut current_pid: Option<u32> = None;
    let mut current_command = String::new();

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.len() < 2 {
            continue;
        }
        let field = line.as_bytes()[0] as char;
        let value = &line[1..];
        match field {
            'p' => {
                current_pid = value.trim().parse::<u32>().ok();
                current_command.clear();
            }
            'c' => current_command = value.trim().to_string(),
            'n' => {
                let Some(pid) = current_pid else {
                    continue;
                };
                if let Some((host, port)) = parse_lsof_endpoint(value) {
                    listeners.push(Listener {
                        pid,
                        command: if current_command.is_empty() {
                            "unknown".to_string()
                        } else {
                            current_command.clone()
                        },
                        host,
                        port,
                    });
                }
            }
            _ => {}
        }
    }
    listeners
}

/// `n*:3000 (LISTEN)`, `n127.0.0.1:3000`, `n[::]:3000` → host + port.
fn parse_lsof_endpoint(name: &str) -> Option<(String, u16)> {
    let cleaned = name.trim().trim_end_matches("(LISTEN)").trim();
    // IPv6 literal: [::]:3000
    if let Some(bracket_end) = cleaned.find(']') {
        let host = cleaned
            .get(..=bracket_end)?
            .trim_matches(|c| c == '[' || c == ']');
        let port_part = cleaned.get(bracket_end + 1..)?;
        let port = port_part
            .trim_start_matches(':')
            .trim()
            .parse::<u16>()
            .ok()?;
        return Some((host.to_string(), port));
    }
    let separator = cleaned.rfind(':')?;
    let host = cleaned.get(..separator)?.trim();
    let port = cleaned.get(separator + 1..)?.trim().parse::<u16>().ok()?;
    let host = if host.is_empty() { "*" } else { host };
    Some((host.to_string(), port))
}

struct ProcessRow {
    ppid: u32,
    name: Option<String>,
    command_line: String,
}

const SENSITIVE_ENV_NAMES: [&str; 17] = [
    "API_KEY",
    "APIKEY",
    "ACCESS_TOKEN",
    "AUTH",
    "AUTH_TOKEN",
    "AUTHORIZATION",
    "CREDENTIALS",
    "KEY",
    "MYSQL_PWD",
    "PASS",
    "PASSWORD",
    "PASSPHRASE",
    "PGPASSWORD",
    "REDISCLI_AUTH",
    "SECRET",
    "TOKEN",
    "CREDENTIAL",
];

fn sensitive_env_name(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    SENSITIVE_ENV_NAMES.contains(&name.as_str())
        || SENSITIVE_ENV_NAMES
            .iter()
            .any(|suffix| name.ends_with(&format!("_{suffix}")))
}

fn sensitive_flag(flag: &str) -> bool {
    let flag = flag
        .trim_start_matches('-')
        .replace(['-', '_'], "")
        .to_ascii_lowercase();
    matches!(
        flag.as_str(),
        "apikey" | "auth" | "authorization" | "key" | "password" | "secret" | "token"
    )
}

/// Redacts credentials that ride on a command line before the text reaches
/// the UI. Compact port of the reference's processArgumentRedaction intent:
/// `scheme://user:pass@host` loses its credentials, sensitive flag values
/// (`--api-key …`) become `[redacted]`, and a `SECRET=…` assignment fails
/// closed at the value start — a process table may have flattened the quotes,
/// so the value boundary is unknowable.
pub fn redact_sensitive_process_args(args: &str) -> String {
    let without_url_credentials = redact_url_credentials(args);

    let mut words: Vec<String> = Vec::new();
    let mut pending_value = false;
    for word in without_url_credentials.split_whitespace() {
        if pending_value {
            words.push("[redacted]".into());
            pending_value = false;
            continue;
        }
        // `NAME=value` with a sensitive name: the remainder is secret.
        if let Some(eq) = word.find('=') {
            let dashes = word[..eq].len() - word[..eq].trim_start_matches('-').len();
            let name = word[..eq].trim_start_matches('-');
            let name = name.rsplit('/').next().unwrap_or(name);
            if !name.is_empty() && sensitive_env_name(name) {
                // Fail closed: nothing after the assignment survives.
                let mut result = words.join(" ");
                if !result.is_empty() {
                    result.push(' ');
                }
                result.push_str(&format!("{}{}=[redacted]", &word[..dashes], name));
                return result;
            }
            // `--flag=value` with a sensitive flag.
            if sensitive_flag(name) {
                words.push(format!("{}{}=[redacted]", &word[..dashes], name));
                continue;
            }
        }
        // `--flag value` with a sensitive flag.
        if word.starts_with('-') && word.len() > 2 && sensitive_flag(word) {
            words.push(word.to_string());
            pending_value = true;
            continue;
        }
        words.push(word.to_string());
    }
    words.join(" ")
}

/// Replaces `user:password@` inside every scheme authority with `[redacted]`.
fn redact_url_credentials(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(separator) = rest.find("://") {
        // The scheme is the word right before `://` — only that segment (not
        // the whole prefix) must be scheme-shaped.
        let scheme_start = rest[..separator]
            .rfind(char::is_whitespace)
            .map(|space| space + 1)
            .unwrap_or(0);
        let scheme = &rest[scheme_start..separator];
        let scheme_ok = !scheme.is_empty()
            && scheme
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'));
        if !scheme_ok {
            // Not a scheme; keep scanning after this occurrence.
            let boundary = separator + 3;
            out.push_str(&rest[..boundary]);
            rest = &rest[boundary..];
            continue;
        }
        let authority_start = separator + 3;
        let authority_end = rest[authority_start..]
            .find(['/', '?', '#'])
            .map(|offset| authority_start + offset)
            .unwrap_or(rest.len());
        let authority = &rest[authority_start..authority_end];
        out.push_str(&rest[..authority_start]);
        match authority.rfind('@') {
            Some(at) if !authority[..at].is_empty() => {
                // Only the credentials vanish; the host part stays visible.
                out.push_str("[redacted]");
                out.push('@');
                out.push_str(&authority[at + 1..]);
            }
            _ => out.push_str(authority),
        }
        rest = &rest[authority_end..];
    }
    out.push_str(rest);
    out
}

#[cfg(any(not(windows), test))]
fn parse_ps_processes(output: &str) -> BTreeMap<u32, ProcessRow> {
    let mut rows = BTreeMap::new();
    for line in output.lines() {
        let trimmed = line.trim_start();
        let Some(pid_end) = trimmed.find(char::is_whitespace) else {
            continue;
        };
        let Ok(pid) = trimmed[..pid_end].parse::<u32>() else {
            continue;
        };
        let rest = trimmed[pid_end..].trim_start();
        let Some(ppid_end) = rest.find(char::is_whitespace) else {
            continue;
        };
        let Ok(ppid) = rest[..ppid_end].parse::<u32>() else {
            continue;
        };
        let command_line = rest[ppid_end..].trim_start();
        if command_line.is_empty() {
            continue;
        }
        rows.insert(
            pid,
            ProcessRow {
                ppid,
                name: None,
                // Redact credentials first, then cap like the frontend
                // contract: the process table can carry very long tool
                // invocation lines with secrets on them.
                command_line: redact_sensitive_process_args(command_line)
                    .chars()
                    .take(1_000)
                    .collect(),
            },
        );
    }
    rows
}

#[cfg(any(windows, test))]
fn parse_windows_netstat_listeners(output: &str) -> Vec<Listener> {
    let mut listeners = Vec::new();
    for line in output.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() != 5
            || !fields[0].eq_ignore_ascii_case("TCP")
            || !fields[3].eq_ignore_ascii_case("LISTENING")
        {
            continue;
        }
        let Ok(pid) = fields[4].parse::<u32>() else {
            continue;
        };
        if pid == 0 {
            continue;
        }
        let Some((host, port)) = parse_lsof_endpoint(fields[1]) else {
            continue;
        };
        listeners.push(Listener {
            pid,
            command: "unknown".into(),
            host,
            port,
        });
    }
    listeners
}

#[cfg(any(windows, test))]
fn parse_windows_processes(output: &str) -> BTreeMap<u32, ProcessRow> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(output) else {
        return BTreeMap::new();
    };
    let objects: Vec<&serde_json::Value> = match &value {
        serde_json::Value::Array(objects) => objects.iter().collect(),
        serde_json::Value::Object(_) => vec![&value],
        _ => return BTreeMap::new(),
    };

    let mut rows = BTreeMap::new();
    for object in objects {
        let Some(pid) = object
            .get("ProcessId")
            .and_then(serde_json::Value::as_u64)
            .and_then(|pid| u32::try_from(pid).ok())
        else {
            continue;
        };
        let Some(ppid) = object
            .get("ParentProcessId")
            .and_then(serde_json::Value::as_u64)
            .and_then(|ppid| u32::try_from(ppid).ok())
        else {
            continue;
        };
        let name = object
            .get("Name")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string);
        let raw_command_line = object
            .get("CommandLine")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let command_line = if raw_command_line.is_empty() {
            name.clone().unwrap_or_default()
        } else {
            raw_command_line.to_string()
        };
        if command_line.is_empty() {
            continue;
        }
        rows.insert(
            pid,
            ProcessRow {
                ppid,
                name,
                // CIM can flatten quoting just like `ps`; redact before the
                // existing 1,000-character payload cap.
                command_line: redact_sensitive_process_args(&command_line)
                    .chars()
                    .take(1_000)
                    .collect(),
            },
        );
    }
    rows
}

#[cfg(any(windows, test))]
fn collect_windows_process_rows(
    mut pending: BTreeSet<u32>,
    mut query: impl FnMut(&[u32]) -> Result<String, String>,
) -> Result<BTreeMap<u32, ProcessRow>, String> {
    const BATCH_SIZE: usize = 32;
    const MAX_DEPTH: usize = 4;

    let mut rows = BTreeMap::new();
    for _depth in 0..MAX_DEPTH {
        let batch: Vec<u32> = pending
            .iter()
            .filter(|pid| **pid > 1 && !rows.contains_key(*pid))
            .copied()
            .collect();
        if batch.is_empty() {
            break;
        }
        pending.clear();
        for chunk in batch.chunks(BATCH_SIZE) {
            let requested: BTreeSet<u32> = chunk.iter().copied().collect();
            for (pid, row) in parse_windows_processes(&query(chunk)?) {
                if !requested.contains(&pid) {
                    continue;
                }
                if row.ppid > 1 && !rows.contains_key(&row.ppid) {
                    pending.insert(row.ppid);
                }
                rows.insert(pid, row);
            }
        }
        if pending.is_empty() {
            break;
        }
    }
    Ok(rows)
}

#[cfg(any(not(windows), test))]
fn parse_lsof_cwd(output: &str) -> BTreeMap<u32, String> {
    let mut cwd_by_pid = BTreeMap::new();
    let mut current_pid: Option<u32> = None;
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.len() < 2 {
            continue;
        }
        let field = line.as_bytes()[0] as char;
        let value = &line[1..];
        match field {
            'p' => current_pid = value.trim().parse::<u32>().ok(),
            'n' => {
                if let Some(pid) = current_pid {
                    let cwd = value.trim();
                    if !cwd.is_empty() {
                        cwd_by_pid.entry(pid).or_insert_with(|| cwd.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    cwd_by_pid
}

fn listener_url(host: &str, port: u16) -> String {
    if host == "*" || host == "0.0.0.0" || host == "::" {
        format!("http://localhost:{port}")
    } else if host.contains(':') {
        format!("http://[{host}]:{port}")
    } else {
        format!("http://{host}:{port}")
    }
}

fn build_local_server_candidates(
    listeners: &[Listener],
    process_rows: &BTreeMap<u32, ProcessRow>,
    cwd_by_pid: &BTreeMap<u32, String>,
    own_pid: u32,
) -> Vec<LocalServerCandidate> {
    let mut grouped: BTreeMap<u32, Vec<&Listener>> = BTreeMap::new();
    for listener in listeners {
        grouped.entry(listener.pid).or_default().push(listener);
    }

    let mut candidates = Vec::new();
    for (pid, group) in grouped {
        if pid == own_pid {
            continue;
        }
        let ports: BTreeSet<u16> = group.iter().map(|listener| listener.port).collect();
        let mut addresses: BTreeSet<String> = BTreeSet::new();
        for listener in &group {
            addresses.insert(listener_url(&listener.host, listener.port));
        }
        let row = process_rows.get(&pid);
        let command = row
            .and_then(|row| row.name.clone())
            .unwrap_or_else(|| group[0].command.clone());
        let args = row
            .map(|row| row.command_line.clone())
            .unwrap_or_else(|| command.clone());

        // Ancestor lineage, joined for classification (depth 4).
        let mut lineage_parts: Vec<String> = Vec::new();
        let mut seen = BTreeSet::new();
        let mut current = Some(pid);
        let mut inherited_cwd: Option<String> = None;
        for _depth in 0..4 {
            let Some(step) = current else { break };
            if !seen.insert(step) {
                break;
            }
            if inherited_cwd.is_none() {
                inherited_cwd = cwd_by_pid.get(&step).cloned();
            }
            let Some(row) = process_rows.get(&step) else {
                break;
            };
            lineage_parts.push(row.command_line.clone());
            current = (row.ppid > 1).then_some(row.ppid);
        }

        candidates.push(LocalServerCandidate {
            pid,
            ppid: row.map(|row| row.ppid).filter(|ppid| *ppid > 0),
            command,
            args,
            lineage_command: lineage_parts.join(" "),
            cwd: inherited_cwd,
            ports: ports.into_iter().collect(),
            addresses: addresses.into_iter().collect(),
        });
    }
    candidates
        .sort_by_key(|candidate| (candidate.ports.first().copied().unwrap_or(0), candidate.pid));
    candidates
}

/// Collect listener candidates using each platform's native process tools.
pub fn scan_local_servers() -> Result<Vec<LocalServerCandidate>, String> {
    #[cfg(windows)]
    {
        scan_windows_local_servers()
    }
    #[cfg(not(windows))]
    {
        Ok(scan_unix_local_servers())
    }
}

#[cfg(windows)]
fn scan_windows_local_servers() -> Result<Vec<LocalServerCandidate>, String> {
    scan_windows_local_servers_with(
        run_windows_text("netstat", &["-ano", "-p", "tcp"]),
        |pids| {
            // PIDs are numeric, so the WQL filter cannot contain process-supplied
            // text. Small batches keep the PowerShell command line bounded.
            let filter = pids
                .iter()
                .map(|pid| format!("ProcessId = {pid}"))
                .collect::<Vec<_>>()
                .join(" OR ");
            let script = format!(
                "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -Filter \"{filter}\" | Select-Object ProcessId, ParentProcessId, Name, CommandLine | ConvertTo-Json -Compress -Depth 2"
            );
            run_windows_text(
                "powershell.exe",
                &[
                    "-NoLogo",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    &script,
                ],
            )
        },
        std::process::id(),
    )
}

#[cfg(any(windows, test))]
fn scan_windows_local_servers_with(
    netstat: Result<String, String>,
    mut query: impl FnMut(&[u32]) -> Result<String, String>,
    own_pid: u32,
) -> Result<Vec<LocalServerCandidate>, String> {
    let listeners = parse_windows_netstat_listeners(&netstat?);
    if listeners.is_empty() {
        return Ok(Vec::new());
    }

    let pending: BTreeSet<u32> = listeners.iter().map(|listener| listener.pid).collect();
    let process_rows = collect_windows_process_rows(pending, &mut query)?;

    // Win32_Process does not expose cwd. Keep the optional schema field rather
    // than guessing a directory from a possibly quoted command line.
    Ok(build_local_server_candidates(
        &listeners,
        &process_rows,
        &BTreeMap::new(),
        own_pid,
    ))
}

#[cfg(not(windows))]
fn scan_unix_local_servers() -> Vec<LocalServerCandidate> {
    let listeners = parse_lsof_listeners(&run_text(
        "lsof",
        &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcPn"],
    ));
    if listeners.is_empty() {
        return Vec::new();
    }

    // Group addresses per pid, then walk ancestor lineages so classification
    // can see the dev tool behind a generic child.
    let mut grouped: BTreeMap<u32, Vec<&Listener>> = BTreeMap::new();
    for listener in &listeners {
        grouped.entry(listener.pid).or_default().push(listener);
    }

    let mut pending: BTreeSet<u32> = grouped.keys().copied().collect();
    let mut process_rows: BTreeMap<u32, ProcessRow> = BTreeMap::new();
    for _depth in 0..4 {
        let batch: Vec<u32> = pending
            .iter()
            .filter(|pid| **pid > 1 && !process_rows.contains_key(pid))
            .copied()
            .collect();
        if batch.is_empty() {
            break;
        }
        pending.clear();
        let pid_list = batch
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        for (pid, row) in parse_ps_processes(&run_text(
            "ps",
            &[
                "-ww", "-o", "pid=", "-o", "ppid=", "-o", "command=", "-p", &pid_list,
            ],
        )) {
            if row.ppid > 1 && !process_rows.contains_key(&row.ppid) {
                pending.insert(row.ppid);
            }
            process_rows.insert(pid, row);
        }
        if pending.is_empty() {
            break;
        }
    }

    // Resolve cwd across the full lineage: a generic port-holding child falls
    // back to its dev-tool parent's directory (the reference does the same).
    let mut cwd_targets: BTreeSet<u32> = grouped.keys().copied().collect();
    for pid in grouped.keys() {
        let mut current = Some(*pid);
        let mut seen = std::collections::BTreeSet::new();
        for _depth in 0..4 {
            let Some(step) = current else { break };
            if !seen.insert(step) {
                break;
            }
            let Some(row) = process_rows.get(&step) else {
                break;
            };
            if row.ppid > 1 {
                cwd_targets.insert(row.ppid);
                current = Some(row.ppid);
            } else {
                break;
            }
        }
    }
    let cwd_by_pid = parse_lsof_cwd(&run_text(
        "lsof",
        &[
            "-a",
            "-d",
            "cwd",
            "-Fn",
            "-p",
            &cwd_targets
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(","),
        ],
    ));

    build_local_server_candidates(&listeners, &process_rows, &cwd_by_pid, std::process::id())
}

/// Stop one server after re-validating it still listens, then report whether it
/// exited within the settle window.
pub fn stop_local_server(pid: u32, port: u16) -> Result<LocalServerStopResult, String> {
    if pid == 0 {
        return Err("Invalid pid".to_string());
    }
    // Re-validate against BOTH the pid and the port, like the reference: a
    // dead dev server whose pid got recycled to another listener must not be
    // signalled off a stale row.
    let still_listening = scan_local_servers()?
        .iter()
        .any(|candidate| candidate.pid == pid && candidate.ports.contains(&port));
    if !still_listening {
        return Ok(LocalServerStopResult {
            terminated: false,
            alive: process_alive(pid),
        });
    }
    let terminated = request_stop(pid);
    thread::sleep(Duration::from_millis(450));
    Ok(LocalServerStopResult {
        terminated,
        alive: process_alive(pid),
    })
}

/// SIGTERM the listener; the settle window decides whether it left.
#[cfg(not(windows))]
fn request_stop(pid: u32) -> bool {
    let mut command = Command::new("kill");
    command.args(["-TERM", &pid.to_string()]);
    command
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

/// Windows offers a console process no SIGTERM equivalent, so the stop is
/// forced; `/T` takes the dev server's own workers with it.
#[cfg(windows)]
fn request_stop(pid: u32) -> bool {
    let mut command = Command::new("taskkill");
    command.args(["/PID", &pid.to_string(), "/T", "/F"]);
    crate::hide_window_console(&mut command);
    command
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn process_alive(pid: u32) -> bool {
    let mut command = Command::new("kill");
    command.args(["-0", &pid.to_string()]);
    command
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    // STILL_ACTIVE: the process has not exited yet.
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let raw = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if raw.is_null() {
            return false;
        }
        let process = OwnedHandle::from_raw_handle(raw);
        let mut code = 0_u32;
        GetExitCodeProcess(process.as_raw_handle(), &mut code) != 0 && code == STILL_ACTIVE
    }
}

#[tauri::command(async)]
pub fn local_servers_list() -> Result<Vec<LocalServerCandidate>, String> {
    scan_local_servers()
}

#[tauri::command(async)]
pub fn local_servers_stop(pid: u32, port: u16) -> Result<LocalServerStopResult, String> {
    stop_local_server(pid, port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(target_os = "macos", windows))]
    const LISTENER_CHILD_ENV: &str = "VIBEGRID_LOCAL_SERVER_LISTENER_CHILD";
    #[cfg(any(target_os = "macos", windows))]
    const LISTENER_PORT_PREFIX: &str = "VIBEGRID_LOCAL_SERVER_LISTENER_PORT=";

    #[test]
    fn parses_lsof_listener_records() {
        let output = "\
p501
cnode
n*:3000 (LISTEN)
p777
cvite
n127.0.0.1:5173 (LISTEN)
p777
n[::1]:5173 (LISTEN)
p999
cpostgres
nnot-a-port
";
        let listeners = parse_lsof_listeners(output);
        assert_eq!(listeners.len(), 3);
        assert_eq!(listeners[0].pid, 501);
        assert_eq!(listeners[0].port, 3000);
        assert_eq!(listeners[0].host, "*");
        assert_eq!(listeners[1].host, "127.0.0.1");
        assert_eq!(listeners[2].host, "::1");
        assert_eq!(listeners[2].port, 5173);
    }

    #[test]
    fn parses_endpoint_shapes() {
        assert_eq!(
            parse_lsof_endpoint("*:3000 (LISTEN)"),
            Some(("*".to_string(), 3000))
        );
        assert_eq!(
            parse_lsof_endpoint("[::]:8080"),
            Some(("::".to_string(), 8080))
        );
        assert_eq!(
            parse_lsof_endpoint("192.168.0.4:9000"),
            Some(("192.168.0.4".to_string(), 9000))
        );
        assert_eq!(parse_lsof_endpoint("garbage"), None);
        assert_eq!(parse_lsof_endpoint("*:99999"), None);
    }

    #[test]
    fn redacts_sensitive_env_assignments_fail_closed() {
        assert_eq!(
            redact_sensitive_process_args("node server.js OPENAI_API_KEY=sk-secret123 --port 3000"),
            "node server.js OPENAI_API_KEY=[redacted]"
        );
        assert_eq!(
            redact_sensitive_process_args("serve DB_PASSWORD=hunter2"),
            "serve DB_PASSWORD=[redacted]"
        );
        // Non-sensitive assignments survive.
        assert_eq!(
            redact_sensitive_process_args("vite --port PORT=3000"),
            "vite --port PORT=3000"
        );
    }

    #[test]
    fn redacts_sensitive_flag_values() {
        assert_eq!(
            redact_sensitive_process_args("kubectl --token abc123 get pods"),
            "kubectl --token [redacted] get pods"
        );
        assert_eq!(
            redact_sensitive_process_args("curl -H --api-key=xyz https://x"),
            "curl -H --api-key=[redacted] https://x"
        );
    }

    #[test]
    fn redacts_url_credentials() {
        assert_eq!(
            redact_sensitive_process_args("postgres postgresql://admin:hunter2@db.local:5432/app"),
            "postgres postgresql://[redacted]@db.local:5432/app"
        );
        assert_eq!(
            redact_sensitive_process_args("serve https://example.com/path?token=x"),
            "serve https://example.com/path?token=x"
        );
    }

    #[test]
    fn parses_ps_rows_with_spaces_in_commands() {
        let rows = parse_ps_processes(
            "  501    1 /usr/local/bin/node vite --port 3000\n  777  501 sh -c npm run dev",
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[&501].ppid, 1);
        assert_eq!(
            rows[&501].command_line,
            "/usr/local/bin/node vite --port 3000"
        );
        assert_eq!(rows[&777].command_line, "sh -c npm run dev");
    }

    #[test]
    fn parses_cwd_records() {
        let cwd = parse_lsof_cwd("p501\nn/Users/me/app\np777\nn/tmp\nn/other");
        assert_eq!(cwd.get(&501).map(String::as_str), Some("/Users/me/app"));
        assert_eq!(cwd.get(&777).map(String::as_str), Some("/tmp"));
    }

    #[test]
    fn builds_listener_urls() {
        assert_eq!(listener_url("*", 3000), "http://localhost:3000");
        assert_eq!(listener_url("::", 3000), "http://localhost:3000");
        assert_eq!(listener_url("127.0.0.1", 3000), "http://127.0.0.1:3000");
    }

    const WINDOWS_NETSTAT_FIXTURE: &str = "\
Active Connections

  Proto Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       501
  TCP    [::]:3000              [::]:0                 LISTENING       501
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       777
  TCP    127.0.0.1:5174         0.0.0.0:0              LISTENING       777
  TCP    127.0.0.1:4000         0.0.0.0:0              LISTENING       999
  TCP    127.0.0.1:9000         127.0.0.1:1234         ESTABLISHED     501
  UDP    127.0.0.1:5353         *:*                                    501
  TCP    not-an-endpoint       0.0.0.0:0              LISTENING       501
  TCP    127.0.0.1:70000        0.0.0.0:0              LISTENING       501
  TCP    127.0.0.1:7000         0.0.0.0:0              LISTENING       0
";

    const WINDOWS_PROCESS_FIXTURE: &str = r#"[
      {"ProcessId":501,"ParentProcessId":502,"Name":"node.exe","CommandLine":"\"C:\\Program Files\\nodejs\\node.exe\" \"C:\\work\\vite.js\" --port 3000 OPENAI_API_KEY=sk-secret"},
      {"ProcessId":502,"ParentProcessId":503,"Name":"powershell.exe","CommandLine":"powershell.exe -NoProfile -Command npm run dev"},
      {"ProcessId":503,"ParentProcessId":504,"Name":"cmd.exe","CommandLine":"cmd.exe /c npm run dev"},
      {"ProcessId":504,"ParentProcessId":505,"Name":"node.exe","CommandLine":"\"C:\\tools\\pnpm.exe\" dev"},
      {"ProcessId":505,"ParentProcessId":1,"Name":"explorer.exe","CommandLine":"explorer.exe"},
      {"ProcessId":777,"ParentProcessId":0,"Name":"python.exe","CommandLine":"python.exe -m http.server 5173"},
      {"ProcessId":999,"ParentProcessId":1,"Name":"vibegrid.exe","CommandLine":"vibegrid.exe"},
      {"ProcessId":1000,"ParentProcessId":1,"Name":"protected.exe","CommandLine":null},
      {"ProcessId":"bad","ParentProcessId":1,"Name":"bad.exe","CommandLine":"bad.exe"}
    ]"#;

    #[test]
    fn parses_only_windows_tcp_listeners() {
        let listeners = parse_windows_netstat_listeners(WINDOWS_NETSTAT_FIXTURE);
        assert_eq!(listeners.len(), 5);
        assert_eq!(listeners[0].pid, 501);
        assert_eq!(listeners[0].host, "0.0.0.0");
        assert_eq!(listeners[0].port, 3000);
        assert_eq!(listeners[1].host, "::");
        assert_eq!(listeners[2].port, 5173);
        assert_eq!(listeners[3].port, 5174);
        assert_eq!(listeners[4].pid, 999);
        assert!(listeners
            .iter()
            .all(|listener| listener.command == "unknown"));
    }

    #[test]
    fn parses_windows_process_json_and_redacts_credentials() {
        let rows = parse_windows_processes(WINDOWS_PROCESS_FIXTURE);
        assert_eq!(rows.len(), 8);
        assert_eq!(rows[&501].ppid, 502);
        assert_eq!(rows[&501].name.as_deref(), Some("node.exe"));
        assert_eq!(
            rows[&501].command_line,
            "\"C:\\Program Files\\nodejs\\node.exe\" \"C:\\work\\vite.js\" --port 3000 OPENAI_API_KEY=[redacted]"
        );
        assert_eq!(rows[&777].ppid, 0);
        assert_eq!(rows[&1000].command_line, "protected.exe");
        assert!(parse_windows_processes("not json").is_empty());
    }

    #[test]
    fn caps_windows_process_args_after_redaction() {
        let output = format!(
            r#"{{"ProcessId":42,"ParentProcessId":1,"Name":"node.exe","CommandLine":"node.exe --token topsecret {}"}}"#,
            "x".repeat(1_100)
        );
        let rows = parse_windows_processes(&output);
        let args = &rows[&42].command_line;
        assert_eq!(args.chars().count(), 1_000);
        assert!(args.starts_with("node.exe --token [redacted] "));
        assert!(!args.contains("topsecret"));
    }

    #[test]
    fn parses_single_windows_process_json_object() {
        let rows = parse_windows_processes(
            r#"{"ProcessId":42,"ParentProcessId":1,"Name":"node.exe","CommandLine":"node.exe dev"}"#,
        );
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[&42].command_line, "node.exe dev");
    }

    #[test]
    fn builds_windows_candidates_with_bounded_lineage_and_existing_schema() {
        let listeners = parse_windows_netstat_listeners(WINDOWS_NETSTAT_FIXTURE);
        let rows = parse_windows_processes(WINDOWS_PROCESS_FIXTURE);
        let candidates = build_local_server_candidates(&listeners, &rows, &BTreeMap::new(), 999);

        assert_eq!(candidates.len(), 2);
        let vite = &candidates[0];
        assert_eq!(vite.pid, 501);
        assert_eq!(vite.ppid, Some(502));
        assert_eq!(vite.command, "node.exe");
        assert_eq!(
            vite.args,
            "\"C:\\Program Files\\nodejs\\node.exe\" \"C:\\work\\vite.js\" --port 3000 OPENAI_API_KEY=[redacted]"
        );
        assert_eq!(
            vite.lineage_command,
            "\"C:\\Program Files\\nodejs\\node.exe\" \"C:\\work\\vite.js\" --port 3000 OPENAI_API_KEY=[redacted] powershell.exe -NoProfile -Command npm run dev cmd.exe /c npm run dev \"C:\\tools\\pnpm.exe\" dev"
        );
        assert!(!vite.lineage_command.contains("explorer.exe"));
        assert_eq!(vite.cwd, None);
        assert_eq!(vite.ports, vec![3000]);
        assert_eq!(vite.addresses, vec!["http://localhost:3000"]);

        let python = &candidates[1];
        assert_eq!(python.pid, 777);
        assert_eq!(python.ppid, None);
        assert_eq!(python.command, "python.exe");
        assert_eq!(python.args, "python.exe -m http.server 5173");
        assert_eq!(python.lineage_command, python.args);
        assert_eq!(python.ports, vec![5173, 5174]);
        assert_eq!(
            python.addresses,
            vec!["http://127.0.0.1:5173", "http://127.0.0.1:5174"]
        );
    }

    #[test]
    fn candidate_builder_preserves_unix_command_and_inherited_cwd() {
        let listeners = vec![Listener {
            pid: 501,
            command: "node".into(),
            host: "127.0.0.1".into(),
            port: 3000,
        }];
        let rows = parse_ps_processes("501 502 /usr/local/bin/node vite --port 3000");
        let cwd = BTreeMap::from([(502, "/work/app".to_string())]);
        let candidates = build_local_server_candidates(&listeners, &rows, &cwd, 0);
        assert_eq!(candidates[0].command, "node");
        assert_eq!(candidates[0].args, "/usr/local/bin/node vite --port 3000");
        assert_eq!(
            candidates[0].lineage_command,
            "/usr/local/bin/node vite --port 3000"
        );
        assert_eq!(candidates[0].cwd.as_deref(), Some("/work/app"));
    }

    #[test]
    fn windows_candidate_lineage_stops_at_cycles() {
        let listeners = vec![Listener {
            pid: 501,
            command: "unknown".into(),
            host: "127.0.0.1".into(),
            port: 3000,
        }];
        let rows = parse_windows_processes(
            r#"[
              {"ProcessId":501,"ParentProcessId":502,"Name":"node.exe","CommandLine":"node.exe dev"},
              {"ProcessId":502,"ParentProcessId":501,"Name":"cmd.exe","CommandLine":"cmd.exe /c dev"}
            ]"#,
        );
        let candidates = build_local_server_candidates(&listeners, &rows, &BTreeMap::new(), 0);
        assert_eq!(candidates[0].lineage_command, "node.exe dev cmd.exe /c dev");
    }

    #[test]
    fn windows_process_collection_stops_after_four_rounds() {
        let mut queried = Vec::new();
        let rows = collect_windows_process_rows(BTreeSet::from([501, 777]), |pids| {
            queried.push(pids.to_vec());
            let objects: Vec<_> = pids
                .iter()
                .map(|pid| {
                    let ppid = match pid {
                        501 => 502,
                        502 => 503,
                        503 => 504,
                        504 => 505,
                        _ => 0,
                    };
                    serde_json::json!({
                        "ProcessId": pid,
                        "ParentProcessId": ppid,
                        "Name": "node.exe",
                        "CommandLine": format!("node.exe dev-{pid}")
                    })
                })
                .collect();
            Ok(serde_json::Value::Array(objects).to_string())
        })
        .unwrap();

        assert_eq!(
            queried,
            vec![vec![501, 777], vec![502], vec![503], vec![504]]
        );
        assert_eq!(rows.len(), 5);
        assert!(!rows.contains_key(&505));
    }

    #[test]
    fn windows_process_queries_are_batched() {
        let mut batch_sizes = Vec::new();
        let rows = collect_windows_process_rows((100..165).collect(), |pids| {
            batch_sizes.push(pids.len());
            Ok("[]".to_string())
        })
        .unwrap();
        assert!(rows.is_empty());
        assert_eq!(batch_sizes, vec![32, 32, 1]);
    }

    #[test]
    fn windows_scan_surfaces_netstat_failure() {
        let error = scan_windows_local_servers_with(
            Err("netstat unavailable".to_string()),
            |_| Ok("[]".to_string()),
            0,
        )
        .unwrap_err();
        assert_eq!(error, "netstat unavailable");
    }

    #[test]
    fn windows_scan_surfaces_process_lookup_failure() {
        let error = scan_windows_local_servers_with(
            Ok(WINDOWS_NETSTAT_FIXTURE.to_string()),
            |_| Err("process lookup unavailable".to_string()),
            0,
        )
        .unwrap_err();
        assert_eq!(error, "process lookup unavailable");
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn discovers_live_child_listener() {
        use std::io::{BufRead, BufReader};
        use std::process::{Child, Stdio};
        use std::sync::mpsc;

        struct ChildGuard(Child);

        impl Drop for ChildGuard {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        let mut child = ChildGuard(
            Command::new(std::env::current_exe().expect("current test executable"))
                .args([
                    "--exact",
                    "local_servers::tests::listener_child",
                    "--ignored",
                    "--nocapture",
                ])
                .env(LISTENER_CHILD_ENV, "1")
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit())
                .spawn()
                .expect("spawn listener child"),
        );
        let child_pid = child.0.id();
        let stdout = child.0.stdout.take().expect("listener child stdout");
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(line) if line.starts_with(LISTENER_PORT_PREFIX) => {
                        let _ = sender.send(line);
                        return;
                    }
                    Ok(_) => {}
                    Err(error) => {
                        let _ = sender.send(format!("listener child output failed: {error}"));
                        return;
                    }
                }
            }
            let _ = sender.send(String::new());
        });

        let line = receiver
            .recv_timeout(Duration::from_secs(30))
            .expect("listener child port");
        let port = line
            .strip_prefix(LISTENER_PORT_PREFIX)
            .and_then(|port| port.parse::<u16>().ok())
            .filter(|port| *port != 0)
            .unwrap_or_else(|| panic!("invalid listener child port output: {line}"));

        let candidates = scan_local_servers().expect("scan live listeners");
        assert!(
            candidates
                .iter()
                .any(|candidate| candidate.pid == child_pid && candidate.ports.contains(&port)),
            "listener child pid {child_pid} port {port} was not discovered"
        );
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    #[ignore]
    fn listener_child() {
        use std::io::Write;
        use std::net::TcpListener;

        if std::env::var_os(LISTENER_CHILD_ENV).is_none() {
            return;
        }
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind loopback listener");
        let port = listener.local_addr().expect("listener address").port();
        println!("{LISTENER_PORT_PREFIX}{port}");
        std::io::stdout().flush().expect("flush listener port");
        thread::sleep(Duration::from_secs(60));
    }

    #[test]
    fn process_output_is_capped_before_decoding() {
        let mut exact: &[u8] = b"12345678";
        assert_eq!(read_text_capped(&mut exact, 8).as_deref(), Some("12345678"));
        let mut over: &[u8] = b"123456789";
        assert_eq!(read_text_capped(&mut over, 8), None);
    }
}
