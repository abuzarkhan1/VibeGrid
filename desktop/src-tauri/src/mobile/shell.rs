use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::auth::{random_id, Sealer};
use super::protocol::Failure;

pub const LEASE_MS: i64 = 15 * 60 * 1000;
pub const RING: usize = 256 * 1024;
const INPUT: usize = 16 * 1024;
const UNREAD: usize = 256 * 1024;
const SEQUENCE_CAP: usize = 64 * 1024;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub lease_id: String,
    pub sequence: u64,
    pub data: String,
    #[serde(default)]
    pub cols: Option<u16>,
    #[serde(default)]
    pub rows: Option<u16>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lease {
    pub id: String,
    pub device: String,
    pub project: String,
    pub expires: i64,
    pub open: bool,
}

#[derive(Default)]
struct Ring {
    start: u64,
    bytes: std::collections::VecDeque<u8>,
    closed: bool,
}

impl Ring {
    fn push(&mut self, bytes: &[u8]) {
        self.bytes.extend(bytes);
        let extra = self.bytes.len().saturating_sub(RING);
        self.bytes.drain(..extra);
        self.start += extra as u64;
    }

    fn end(&self) -> u64 {
        self.start + self.bytes.len() as u64
    }
}

#[derive(Default)]
pub struct Filter {
    held: Vec<u8>,
}

impl Filter {
    pub fn pass(&mut self, input: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(input.len());
        for byte in input {
            if self.held.is_empty() {
                if *byte == 0x1b {
                    self.held.push(*byte);
                } else {
                    out.push(*byte);
                }
                continue;
            }
            self.held.push(*byte);
            if self.held.len() == 2 && *byte != b']' {
                if *byte == 0x1b {
                    out.push(0x1b);
                    self.held.truncate(1);
                } else {
                    out.append(&mut self.held);
                }
                continue;
            }
            let ended = self.held.len() > 2 && (*byte == 0x07 || self.held.ends_with(b"\x1b\\"));
            if ended {
                let safe = [&b"\x1b]0;"[..], b"\x1b]1;", b"\x1b]2;"]
                    .iter()
                    .any(|prefix| self.held.starts_with(prefix));
                if safe {
                    out.append(&mut self.held);
                } else {
                    self.held.clear();
                }
            } else if self.held.len() > SEQUENCE_CAP {
                self.held.truncate(2);
            }
        }
        out
    }
}

const CURSOR_QUERY: &[u8] = b"\x1b[6n";
const CURSOR_REPLY: &[u8] = b"\x1b[1;1R";

fn take_cursor_query(output: &mut Vec<u8>) -> bool {
    let Some(at) = output
        .windows(CURSOR_QUERY.len())
        .position(|part| part == CURSOR_QUERY)
    else {
        return false;
    };
    output.drain(at..at + CURSOR_QUERY.len());
    true
}

struct Pty {
    master: Option<Box<dyn portable_pty::MasterPty + Send>>,
    keys: Sender<Vec<u8>>,
    unread: Arc<AtomicUsize>,
    ring: Arc<Mutex<Ring>>,
    pid: u32,
    last: u64,
}

impl Drop for Pty {
    fn drop(&mut self) {
        end_session(self.pid);
        if !ring(&self.ring).closed {
            crate::harness::terminate_all(&[self.pid]);
        }
        // EXTERNAL(ConPTY): closing the console waits for its host process, and the gateway
        // holds its shell lock here, so the wait must happen on another thread.
        #[cfg(windows)]
        if let Some(master) = self.master.take() {
            std::thread::spawn(move || drop(master));
        }
    }
}

#[cfg(unix)]
fn end_session(leader: u32) {
    let Ok(listed) = std::process::Command::new("ps")
        .args(["-A", "-o", "pid="])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
    else {
        return;
    };
    let leader = leader as i32;
    for pid in String::from_utf8_lossy(&listed.stdout)
        .split_whitespace()
        .filter_map(|pid| pid.parse::<i32>().ok())
        .filter(|pid| *pid > 1 && *pid != leader)
    {
        // SAFETY: only processes that still belong to the shell's own session are signalled.
        unsafe {
            if libc::getsid(pid) == leader {
                libc::kill(pid, libc::SIGKILL);
            }
        }
    }
}

#[cfg(not(unix))]
fn end_session(_leader: u32) {}

struct Entry {
    lease: Lease,
    ring: Arc<Mutex<Ring>>,
    pty: Option<Pty>,
}

pub struct Shells {
    entries: HashMap<String, Entry>,
    changed: Arc<dyn Fn() + Send + Sync>,
    program: fn() -> (String, Vec<String>),
}

fn ring(ring: &Mutex<Ring>) -> std::sync::MutexGuard<'_, Ring> {
    ring.lock().unwrap_or_else(|error| error.into_inner())
}

impl Shells {
    pub fn new(changed: Arc<dyn Fn() + Send + Sync>) -> Self {
        Self {
            entries: HashMap::new(),
            changed,
            program: crate::pty::default_shell,
        }
    }

    pub fn grant(&mut self, device: &str, project: &str, now: i64) -> Lease {
        self.close_where(|lease| lease.device == device && lease.project == project);
        let lease = Lease {
            id: random_id(18),
            device: device.into(),
            project: project.into(),
            expires: now + LEASE_MS,
            open: false,
        };
        self.entries.insert(
            lease.id.clone(),
            Entry {
                lease: lease.clone(),
                ring: Arc::default(),
                pty: None,
            },
        );
        lease
    }

    pub fn leases(&self, now: i64) -> Vec<Lease> {
        self.entries
            .values()
            .filter(|entry| entry.lease.expires > now)
            .map(|entry| entry.lease.clone())
            .collect()
    }

    fn entry(&mut self, device: &str, id: &str, now: i64) -> Result<&mut Entry, Failure> {
        self.expire(now);
        self.entries
            .get_mut(id)
            .filter(|entry| entry.lease.device == device)
            .ok_or(Failure::new(403, "lease_expired"))
    }

    pub fn project(&self, device: &str, id: &str) -> Option<String> {
        self.entries
            .get(id)
            .filter(|entry| entry.lease.device == device)
            .map(|entry| entry.lease.project.clone())
    }

    pub fn open(
        &mut self,
        device: &str,
        project: &str,
        id: &str,
        cwd: &Path,
        now: i64,
    ) -> Result<(), Failure> {
        let changed = self.changed.clone();
        let program = self.program;
        let entry = self.entry(device, id, now)?;
        if entry.lease.project != project {
            return Err(Failure::FORBIDDEN);
        }
        if entry.pty.is_some() {
            return Ok(());
        }
        entry.pty = Some(spawn(program(), cwd, entry.ring.clone(), changed)?);
        entry.lease.open = true;
        Ok(())
    }

    pub fn close(&mut self, device: &str, id: &str) -> Result<(), Failure> {
        self.project(device, id)
            .ok_or(Failure::new(403, "lease_expired"))?;
        self.entries.remove(id);
        (self.changed)();
        Ok(())
    }

    pub fn input(&mut self, device: &str, input: &Input, now: i64) -> Result<Value, Failure> {
        let entry = self.entry(device, &input.lease_id, now)?;
        let pty = entry
            .pty
            .as_mut()
            .ok_or(Failure::new(409, "shell_closed"))?;
        if input.data.len() > INPUT {
            return Err(Failure::TOO_LARGE);
        }
        if input.sequence <= pty.last {
            return Ok(json!({"acknowledged": pty.last}));
        }
        if input.sequence != pty.last + 1 {
            return Err(Failure::new(409, "sequence_gap"));
        }
        if let (Some(cols), Some(rows)) = (input.cols, input.rows) {
            if let Some(master) = &pty.master {
                let _ = master.resize(size(cols, rows));
            }
        }
        if !input.data.is_empty() {
            let size = input.data.len();
            if pty.unread.load(Ordering::Acquire) + size > UNREAD {
                return Err(Failure::new(429, "shell_busy").retry(1000));
            }
            pty.unread.fetch_add(size, Ordering::AcqRel);
            pty.keys
                .send(input.data.clone().into_bytes())
                .map_err(|_| Failure::new(409, "shell_closed"))?;
        }
        pty.last = input.sequence;
        Ok(json!({"acknowledged": pty.last}))
    }

    pub fn output(
        &mut self,
        sealer: &Sealer,
        device: &str,
        id: &str,
        after: Option<&str>,
        now: i64,
    ) -> Result<(Value, bool), Failure> {
        let entry = self.entry(device, id, now)?;
        let scope = format!("terminal:{id}");
        let ring = ring(&entry.ring);
        let from = match after {
            Some(cursor) => sealer
                .open(&scope, cursor)
                .and_then(|value| value.parse::<u64>().ok())
                .filter(|at| *at <= ring.end())
                .ok_or(Failure::RESET)?,
            None => ring.start,
        };
        let gap = from < ring.start;
        let from = from.max(ring.start);
        let bytes: Vec<u8> = ring
            .bytes
            .iter()
            .skip((from - ring.start) as usize)
            .copied()
            .collect();
        let news = !bytes.is_empty() || ring.closed || gap;
        Ok((
            json!({
                "data": STANDARD.encode(bytes),
                "cursor": sealer.seal(&scope, &ring.end().to_string()),
                "gap": gap,
                "closed": ring.closed,
                "expiresAt": entry.lease.expires,
            }),
            news,
        ))
    }

    pub fn close_where(&mut self, gone: impl Fn(&Lease) -> bool) -> bool {
        let before = self.entries.len();
        self.entries.retain(|_, entry| !gone(&entry.lease));
        let closed = before != self.entries.len();
        if closed {
            (self.changed)();
        }
        closed
    }

    pub fn expire(&mut self, now: i64) -> bool {
        self.close_where(|lease| lease.expires <= now)
    }
}

fn size(cols: u16, rows: u16) -> portable_pty::PtySize {
    portable_pty::PtySize {
        cols: cols.clamp(2, 500),
        rows: rows.clamp(2, 300),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn spawn(
    (shell, args): (String, Vec<String>),
    cwd: &Path,
    ring_out: Arc<Mutex<Ring>>,
    changed: Arc<dyn Fn() + Send + Sync>,
) -> Result<Pty, Failure> {
    const FAILED: Failure = Failure::new(500, "shell_failed");
    let pair = portable_pty::native_pty_system()
        .openpty(size(80, 24))
        .map_err(|_| FAILED)?;
    let mut command = portable_pty::CommandBuilder::new(&shell);
    command.args(&args);
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("TERM_PROGRAM", "VibeGrid");
    command.env("PATH", crate::harness::cached_gui_search_path());
    #[cfg(windows)]
    let mut child = crate::windows::spawn_pty(pair.slave.as_ref(), command).map_err(|_| FAILED)?;
    #[cfg(not(windows))]
    let mut child = pair.slave.spawn_command(command).map_err(|_| FAILED)?;
    let pid = child.process_id().ok_or(FAILED)?;
    let reader = pair.master.try_clone_reader();
    let writer = pair.master.take_writer();
    let (Ok(mut reader), Ok(mut writer)) = (reader, writer) else {
        let _ = child.kill();
        return Err(FAILED);
    };
    drop(pair.slave);
    let (keys, typed) = channel::<Vec<u8>>();
    let unread = Arc::new(AtomicUsize::new(0));
    let waiting = unread.clone();
    std::thread::spawn(move || {
        for data in typed {
            if writer
                .write_all(&data)
                .and_then(|_| writer.flush())
                .is_err()
            {
                break;
            }
            waiting.fetch_sub(data.len(), Ordering::AcqRel);
        }
    });
    let ring_in = ring_out.clone();
    // EXTERNAL(ConPTY): Windows asks for the cursor position at startup and blocks startup and
    // shutdown until it is answered. The phone may leave first, so the desktop answers.
    let mut answer = cfg!(windows).then(|| (keys.clone(), unread.clone()));
    std::thread::spawn(move || {
        let mut buffer = vec![0u8; 16 * 1024];
        let mut filter = Filter::default();
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0 {
                break;
            }
            let mut safe = filter.pass(&buffer[..count]);
            if answer.is_some() && take_cursor_query(&mut safe) {
                if let Some((keys, unread)) = answer.take() {
                    unread.fetch_add(CURSOR_REPLY.len(), Ordering::AcqRel);
                    let _ = keys.send(CURSOR_REPLY.to_vec());
                }
            }
            ring(&ring_out).push(&safe);
            changed();
        }
        let _ = child.wait();
        ring(&ring_out).closed = true;
        changed();
    });
    Ok(Pty {
        master: Some(pair.master),
        keys,
        unread,
        ring: ring_in,
        pid,
        last: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_and_link_sequences_never_reach_the_phone() {
        let mut filter = Filter::default();
        let mut out = filter.pass(b"a\x1b]52;c;c2Vj");
        out.extend(filter.pass(b"cmV0\x07b\x1b]8;;https://x\x1b\\c\x1b]0;title\x07\x1b[31md"));
        assert_eq!(out, b"abc\x1b]0;title\x07\x1b[31md");
    }

    #[test]
    fn the_cursor_query_is_answered_here_and_kept_from_the_phone() {
        let mut output = b"a\x1b[6nb".to_vec();
        assert!(take_cursor_query(&mut output));
        assert_eq!(output, b"ab");
        assert!(!take_cursor_query(&mut output));
    }

    #[test]
    fn the_ring_marks_a_gap_and_keeps_the_newest_bytes() {
        let mut shells = Shells::new(Arc::new(|| {}));
        let sealer = Sealer::new(b"k");
        let lease = shells.grant("d", "p", 0);
        let (first, _) = shells.output(&sealer, "d", &lease.id, None, 1).unwrap();
        ring(&shells.entries[&lease.id].ring).push(&vec![b'x'; RING + 5]);
        let cursor = first["cursor"].as_str().unwrap();
        let (page, news) = shells
            .output(&sealer, "d", &lease.id, Some(cursor), 1)
            .unwrap();
        assert!(news);
        assert_eq!(page["gap"], true);
        assert_eq!(
            STANDARD
                .decode(page["data"].as_str().unwrap())
                .unwrap()
                .len(),
            RING
        );
    }

    #[test]
    fn an_expired_lease_or_another_device_is_refused() {
        let mut shells = Shells::new(Arc::new(|| {}));
        let lease = shells.grant("d", "p", 0);
        let input = Input {
            lease_id: lease.id.clone(),
            sequence: 1,
            data: String::new(),
            cols: None,
            rows: None,
        };
        assert_eq!(
            shells.input("other", &input, 1).unwrap_err().code,
            "lease_expired"
        );
        assert_eq!(
            shells.input("d", &input, 1).unwrap_err().code,
            "shell_closed"
        );
        assert_eq!(
            shells.input("d", &input, LEASE_MS).unwrap_err().code,
            "lease_expired"
        );
        assert!(shells.leases(LEASE_MS).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_program_that_ignores_its_input_never_blocks_the_gateway() {
        let (done, finished) = channel();
        std::thread::spawn(move || {
            let dir = tempfile::tempdir().unwrap();
            let mut shells = Shells::new(Arc::new(|| {}));
            shells.program = || ("/bin/sleep".into(), vec!["300".into()]);
            let lease = shells.grant("d", "p", 0);
            shells.open("d", "p", &lease.id, dir.path(), 1).unwrap();
            let mut refused = None;
            for sequence in 1..=40 {
                let input = Input {
                    lease_id: lease.id.clone(),
                    sequence,
                    data: "a\n".repeat(INPUT / 2),
                    cols: None,
                    rows: None,
                };
                if let Err(error) = shells.input("d", &input, 1) {
                    refused = Some(error.code);
                    break;
                }
            }
            assert!(shells.close_where(|_| true));
            done.send(refused).unwrap();
        });
        let refused = finished
            .recv_timeout(std::time::Duration::from_secs(20))
            .expect("typing into a busy program blocked the gateway");
        assert_eq!(refused, Some("shell_busy"));
    }

    #[cfg(unix)]
    #[test]
    fn a_shell_runs_once_per_sequence_and_its_process_tree_dies_on_revoke() {
        let dir = tempfile::tempdir().unwrap();
        let mut shells = Shells::new(Arc::new(|| {}));
        shells.program = || ("/bin/sh".into(), Vec::new());
        let sealer = Sealer::new(b"k");
        let lease = shells.grant("d", "p", 0);
        assert_eq!(
            shells
                .open("d", "other", &lease.id, dir.path(), 1)
                .unwrap_err(),
            Failure::FORBIDDEN
        );
        shells.open("d", "p", &lease.id, dir.path(), 1).unwrap();
        let mut send = |sequence, data: &str| {
            shells.input(
                "d",
                &Input {
                    lease_id: lease.id.clone(),
                    sequence,
                    data: data.into(),
                    cols: Some(100),
                    rows: Some(30),
                },
                1,
            )
        };
        let line = "echo run >> count.txt; sleep 300 & echo $! > pid.txt\n";
        send(1, line).unwrap();
        send(1, line).unwrap();
        assert_eq!(send(3, "x").unwrap_err().code, "sequence_gap");
        let pid_file = dir.path().join("pid.txt");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        let pid: i32 = loop {
            if let Ok(pid) = std::fs::read_to_string(&pid_file)
                .unwrap_or_default()
                .trim()
                .parse()
            {
                break pid;
            }
            assert!(std::time::Instant::now() < deadline, "the shell never ran");
            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert_eq!(
            std::fs::read_to_string(dir.path().join("count.txt")).unwrap(),
            "run\n"
        );
        assert!(shells.close_where(|lease| lease.device == "d"));
        assert!(shells.output(&sealer, "d", &lease.id, None, 1).is_err());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        // SAFETY: signal 0 only checks whether the process exists.
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(std::time::Instant::now() < deadline, "a child survived");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}
