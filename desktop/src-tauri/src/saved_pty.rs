//! CLI agent PTYs run in a child process of their own, so closing the GUI only
//! detaches the view. The worker listens on loopback and authenticates every
//! request with a random token stored in the application's private data folder.
use std::collections::{HashMap, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Arc, Condvar, Mutex, OnceLock,
};
use std::thread;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{CommandBuilder, PtySize};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::AppHandle;
use uuid::Uuid;

const WORKER_ARG: &str = "--vibegrid-terminal-worker";
const REPLAY_LIMIT: usize = 1024 * 1024;
const POLL_LIMIT: usize = 32 * 1024;
const MAX_MESSAGE: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(2);
const POLL_WAIT: Duration = Duration::from_millis(200);

#[derive(Deserialize, Serialize)]
struct Launch {
    cwd: PathBuf,
    cols: u16,
    rows: u16,
    input: String,
}

#[derive(Deserialize, Serialize)]
struct Endpoint {
    port: u16,
    token: String,
    cwd: PathBuf,
}

#[derive(Deserialize, Serialize)]
struct Request {
    token: String,
    action: Action,
}

#[derive(Deserialize, Serialize)]
enum Action {
    Read(u64),
    Write(String),
    Resize(u16, u16),
    Info,
    Stop,
}

#[derive(Default, Deserialize, Serialize)]
struct Response {
    error: Option<String>,
    offset: u64,
    data: String,
    ended: bool,
    code: Option<i32>,
    foreground: Option<String>,
}

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    start: u64,
    closed: bool,
    code: Option<i32>,
}

impl Output {
    fn append(&mut self, bytes: &[u8]) {
        self.bytes.extend(bytes);
        let trim = self.bytes.len().saturating_sub(REPLAY_LIMIT);
        self.bytes.drain(..trim);
        self.start += trim as u64;
    }

    fn end(&self) -> u64 {
        self.start + self.bytes.len() as u64
    }

    fn read_after(&self, offset: u64) -> Response {
        let first = offset.clamp(self.start, self.end());
        let start = (first - self.start) as usize;
        let bytes: Vec<u8> = self
            .bytes
            .iter()
            .skip(start)
            .take(POLL_LIMIT)
            .copied()
            .collect();
        let offset = first + bytes.len() as u64;
        Response {
            data: STANDARD.encode(bytes),
            offset,
            ended: self.closed && offset == self.end(),
            code: self.code,
            ..Response::default()
        }
    }
}

struct Terminal {
    master: Mutex<Box<dyn portable_pty::MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    output: Mutex<Output>,
    changed: Condvar,
    stop: AtomicBool,
    #[cfg(unix)]
    pid: u32,
}

impl Terminal {
    fn handle(&self, action: Action) -> io::Result<Response> {
        let mut response = Response::default();
        match action {
            Action::Read(offset) => {
                let output = self.output.lock().unwrap();
                let (output, _) = self
                    .changed
                    .wait_timeout_while(output, POLL_WAIT, |state| {
                        !state.closed && offset >= state.end()
                    })
                    .unwrap();
                response = output.read_after(offset);
            }
            Action::Write(data) => {
                let mut writer = self.writer.lock().unwrap();
                writer.write_all(data.as_bytes())?;
                writer.flush()?;
            }
            Action::Resize(cols, rows) => {
                self.master
                    .lock()
                    .unwrap()
                    .resize(size(cols, rows))
                    .map_err(io::Error::other)?;
            }
            Action::Info => {
                let output = self.output.lock().unwrap();
                response.ended = output.closed;
                response.code = output.code;
                drop(output);
                #[cfg(unix)]
                {
                    if let Some(fd) = self.master.lock().unwrap().as_raw_fd() {
                        response.foreground = crate::pty::foreground_label(fd, self.pid);
                    }
                }
            }
            Action::Stop => self.stop.store(true, Ordering::Release),
        }
        Ok(response)
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(2),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn terminal(
    launch: Launch,
) -> io::Result<(Arc<Terminal>, Box<dyn portable_pty::Child + Send + Sync>)> {
    let pair = portable_pty::native_pty_system()
        .openpty(size(launch.cols, launch.rows))
        .map_err(io::Error::other)?;
    let (shell, args) = crate::pty::default_shell();
    let mut command = CommandBuilder::new(shell);
    command.args(args);
    // A saved agent terminal starts a known command, so let the shell execute
    // it directly instead of typing the line into an echoing interactive PTY.
    #[cfg(unix)]
    {
        command.arg("-i");
        command.arg("-c");
        command.arg(launch.input.trim_end_matches(['\r', '\n']));
    }
    command.cwd(&launch.cwd);
    command.env("PWD", &launch.cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command.env("COLORFGBG", "15;0");
    command.env("TERM_PROGRAM", "VibeGrid");
    #[cfg(windows)]
    let mut child =
        crate::windows::spawn_pty(pair.slave.as_ref(), command).map_err(io::Error::other)?;
    #[cfg(unix)]
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(io::Error::other)?;
    drop(pair.slave);

    #[cfg(unix)]
    let pid = child.process_id().unwrap_or(0);
    let started = (|| {
        let mut reader = pair.master.try_clone_reader().map_err(io::Error::other)?;
        let writer = pair.master.take_writer().map_err(io::Error::other)?;
        let terminal = Arc::new(Terminal {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            output: Mutex::new(Output::default()),
            changed: Condvar::new(),
            stop: AtomicBool::new(false),
            #[cfg(unix)]
            pid,
        });
        let reading = terminal.clone();
        thread::spawn(move || {
            let mut buffer = [0; POLL_LIMIT];
            while let Ok(count) = reader.read(&mut buffer) {
                if count == 0 {
                    break;
                }
                reading.output.lock().unwrap().append(&buffer[..count]);
                reading.changed.notify_all();
            }
        });
        #[cfg(windows)]
        terminal.handle(Action::Write(launch.input))?;
        Ok(terminal)
    })();
    match started {
        Ok(terminal) => Ok((terminal, child)),
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(error)
        }
    }
}

fn read_message<T: DeserializeOwned>(reader: &mut impl BufRead) -> io::Result<T> {
    let mut text = Vec::new();
    let count = reader
        .take(MAX_MESSAGE as u64)
        .read_until(b'\n', &mut text)?;
    if count == 0 || text.last() != Some(&b'\n') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid terminal message",
        ));
    }
    serde_json::from_slice(&text).map_err(io::Error::other)
}

fn write_message(stream: &mut impl Write, message: &impl Serialize) -> io::Result<()> {
    let mut data = serde_json::to_vec(message).map_err(io::Error::other)?;
    data.push(b'\n');
    stream.write_all(&data)
}

fn serve(stream: &mut TcpStream, token: &str, terminal: &Terminal) -> io::Result<()> {
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    stream.set_nodelay(true)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request: Request = read_message(&mut reader)?;
    // An attached view may pause between reads while the UI is under load.
    // Do not mistake that idle interval for an exited terminal.
    if matches!(request.action, Action::Read(_)) {
        stream.set_read_timeout(None)?;
    }
    loop {
        if request.token != token {
            return Ok(());
        }
        let continue_reading = matches!(request.action, Action::Read(_));
        let response = terminal
            .handle(request.action)
            .unwrap_or_else(|error| Response {
                error: Some(error.to_string()),
                ..Response::default()
            });
        write_message(stream, &response)?;
        if !continue_reading || response.ended {
            return Ok(());
        }
        request = read_message(&mut reader)?;
    }
}

fn endpoint_path(root: &Path, id: &str) -> io::Result<PathBuf> {
    if Uuid::parse_str(id).is_err() || id.len() != 36 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid saved terminal ID",
        ));
    }
    Ok(root.join(format!("{id}.json")))
}

fn ensure_root(root: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true).mode(0o700).create(root)?;
        let info = fs::symlink_metadata(root)?;
        if !info.is_dir() || info.permissions().mode() & 0o077 != 0 {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Saved terminal directory must be private",
            ));
        }
        Ok(())
    }
    #[cfg(not(unix))]
    fs::create_dir_all(root)
}

fn worker(root: &Path, id: &str) -> io::Result<()> {
    let endpoint = endpoint_path(root, id)?;
    ensure_root(root)?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(endpoint.with_extension("lock"))?;
    let deadline = Instant::now() + TIMEOUT + Duration::from_millis(500);
    loop {
        match lock.try_lock() {
            Ok(()) => break,
            Err(fs::TryLockError::WouldBlock) => {
                let alive = read_endpoint(root, id)
                    .ok()
                    .flatten()
                    .is_some_and(|current| {
                        call(&current, Action::Info).is_ok_and(|response| !response.ended)
                    });
                if alive || Instant::now() >= deadline {
                    return Ok(());
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(fs::TryLockError::Error(error)) => return Err(error),
        }
    }

    let launch: Launch = read_message(&mut io::stdin().lock())?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    listener.set_nonblocking(true)?;
    let descriptor = Endpoint {
        port: listener.local_addr()?.port(),
        token: Uuid::new_v4().to_string(),
        cwd: launch.cwd.clone(),
    };
    // Publish only after the shell can accept input. The lock remains held
    // until the worker exits so concurrent app windows never launch it twice.
    let result = (|| {
        let (terminal, mut child) = terminal(launch)?;
        if let Err(error) = publish(&endpoint, &descriptor) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        let requests = Arc::new(AtomicUsize::new(0));
        let mut ended_at: Option<Instant> = None;
        loop {
            if terminal.stop.load(Ordering::Acquire) {
                #[cfg(unix)]
                crate::harness::terminate_all(&[terminal.pid]);
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
            if ended_at.is_none() {
                if let Some(status) = child.try_wait()? {
                    let mut output = terminal.output.lock().unwrap();
                    output.closed = true;
                    output.code = Some(status.exit_code() as i32);
                    terminal.changed.notify_all();
                    ended_at = Some(Instant::now());
                }
            }
            if ended_at.is_some_and(|time| time.elapsed() >= TIMEOUT) {
                break;
            }
            match listener.accept() {
                Ok((mut stream, _)) => {
                    if requests.fetch_add(1, Ordering::AcqRel) >= 16 {
                        requests.fetch_sub(1, Ordering::AcqRel);
                        continue;
                    }
                    let terminal = terminal.clone();
                    let token = descriptor.token.clone();
                    let requests = requests.clone();
                    thread::spawn(move || {
                        let _ = serve(&mut stream, &token, &terminal);
                        requests.fetch_sub(1, Ordering::AcqRel);
                    });
                }
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(5));
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    })();
    let _ = fs::remove_file(endpoint);
    result
}

fn publish(path: &Path, endpoint: &Endpoint) -> io::Result<()> {
    let pending = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = File::create_new(&pending)?;
        write_message(&mut file, endpoint)?;
        drop(file);
        #[cfg(windows)]
        if path.exists() {
            fs::remove_file(path)?;
        }
        fs::rename(&pending, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(pending);
    }
    result
}

pub fn maybe_run() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()?.to_str()? != WORKER_ARG {
        return None;
    }
    let result = args
        .next()
        .zip(args.next())
        .ok_or_else(|| io::Error::other("Missing saved terminal arguments"))
        .and_then(|(root, id)| worker(Path::new(&root), &id.to_string_lossy()));
    Some(if result.is_ok() { 0 } else { 1 })
}

struct Connection<'a> {
    reader: BufReader<TcpStream>,
    endpoint: &'a Endpoint,
}

impl<'a> Connection<'a> {
    fn open(endpoint: &'a Endpoint) -> io::Result<Self> {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, endpoint.port));
        let stream = TcpStream::connect_timeout(&addr, TIMEOUT)?;
        stream.set_read_timeout(Some(Duration::from_secs(15)))?;
        stream.set_write_timeout(Some(TIMEOUT))?;
        stream.set_nodelay(true)?;
        Ok(Self {
            reader: BufReader::new(stream),
            endpoint,
        })
    }

    fn call(&mut self, action: Action) -> io::Result<Response> {
        write_message(
            self.reader.get_mut(),
            &Request {
                token: self.endpoint.token.clone(),
                action,
            },
        )?;
        let response: Response = read_message(&mut self.reader)?;
        if let Some(error) = response.error {
            return Err(io::Error::other(error));
        }
        Ok(response)
    }
}

fn call(endpoint: &Endpoint, action: Action) -> io::Result<Response> {
    Connection::open(endpoint)?.call(action)
}

fn read_endpoint(root: &Path, id: &str) -> io::Result<Option<Endpoint>> {
    let path = endpoint_path(root, id)?;
    match File::open(path) {
        Ok(file) => read_message(&mut BufReader::new(file)).map(Some),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn launch_worker(root: &Path, id: &str, path: &str, launch: Launch) -> io::Result<()> {
    ensure_root(root)?;
    let mut command = Command::new(std::env::current_exe()?);
    command
        .arg(WORKER_ARG)
        .arg(root)
        .arg(id)
        .env("PATH", path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() < 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS};
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS);
    }
    let mut child = command.spawn()?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| io::Error::other("Saved terminal worker has no input"))?;
    let result = write_message(&mut stdin, &launch);
    drop(stdin);
    thread::spawn(move || {
        let _ = child.wait();
    });
    result
}

struct Attachment {
    endpoint: Endpoint,
    active: AtomicBool,
}

#[derive(Default)]
pub(crate) struct Attachments {
    root: OnceLock<PathBuf>,
    views: Mutex<HashMap<String, Arc<Attachment>>>,
}

impl Attachments {
    pub(crate) fn set_root(&self, root: PathBuf) {
        let _ = self.root.set(root);
    }

    fn root(&self) -> Result<&Path, String> {
        self.root
            .get()
            .map(PathBuf::as_path)
            .ok_or_else(|| "Saved terminals are unavailable.".into())
    }

    fn find_running(&self, id: &str) -> Result<Option<Endpoint>, String> {
        let Some(endpoint) = read_endpoint(self.root()?, id).map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        match call(&endpoint, Action::Info) {
            Ok(status) if !status.ended => Ok(Some(endpoint)),
            Ok(_) => Ok(None),
            Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    pub(crate) fn running(&self, id: &str) -> Result<bool, String> {
        self.find_running(id).map(|endpoint| endpoint.is_some())
    }

    pub(crate) fn stop(&self, id: &str) -> Result<(), String> {
        if let Some(endpoint) = self.find_running(id)? {
            call(&endpoint, Action::Stop).map_err(|e| e.to_string())?;
            let deadline = Instant::now() + Duration::from_secs(3);
            while read_endpoint(self.root()?, id)
                .is_ok_and(|item| item.is_some_and(|current| current.token == endpoint.token))
            {
                if Instant::now() >= deadline {
                    return Err("The saved terminal did not stop.".into());
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn attach(
        &self,
        app: &AppHandle,
        view_id: &str,
        saved_id: &str,
        cwd: PathBuf,
        cols: u16,
        rows: u16,
        input: Option<String>,
    ) -> Result<(), String> {
        let endpoint = if let Some(endpoint) = self.find_running(saved_id)? {
            endpoint
        } else if let Some(input) = input {
            launch_worker(
                self.root()?,
                saved_id,
                &crate::harness::terminal_search_path(app),
                Launch {
                    cwd,
                    cols,
                    rows,
                    input,
                },
            )
            .map_err(|e| e.to_string())?;
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                if let Some(endpoint) = self.find_running(saved_id)? {
                    break endpoint;
                }
                if Instant::now() >= deadline {
                    return Err("The saved terminal could not start.".into());
                }
                thread::sleep(Duration::from_millis(25));
            }
        } else {
            return Err("This CLI session has ended.".into());
        };

        call(&endpoint, Action::Resize(cols, rows)).map_err(|e| e.to_string())?;
        let view = Arc::new(Attachment {
            endpoint,
            active: AtomicBool::new(true),
        });
        if let Some(prior) = self
            .views
            .lock()
            .unwrap()
            .insert(view_id.into(), view.clone())
        {
            prior.active.store(false, Ordering::Release);
        }
        let app = app.clone();
        let id = view_id.to_owned();
        thread::spawn(move || {
            let mut connection = match Connection::open(&view.endpoint) {
                Ok(connection) => connection,
                Err(_) => {
                    if view.active.swap(false, Ordering::AcqRel) {
                        crate::pty::emit_pty_exit(&app, &id, None);
                    }
                    return;
                }
            };
            let mut offset = 0;
            while view.active.load(Ordering::Acquire) {
                let response = connection.call(Action::Read(offset));
                if !view.active.load(Ordering::Acquire) {
                    return;
                }
                match response {
                    Ok(response) => {
                        offset = response.offset;
                        if let Ok(data) = STANDARD.decode(response.data) {
                            crate::pty::emit_pty_data(&app, &id, &data);
                        }
                        if response.ended {
                            crate::pty::emit_pty_exit(&app, &id, response.code);
                            break;
                        }
                    }
                    Err(_) => {
                        // A transient socket failure is not proof that the
                        // worker exited. Reattach at the last delivered offset.
                        let mut recovered = None;
                        for _ in 0..3 {
                            if !view.active.load(Ordering::Acquire) {
                                return;
                            }
                            if call(&view.endpoint, Action::Info).is_ok() {
                                if let Ok(next) = Connection::open(&view.endpoint) {
                                    recovered = Some(next);
                                    break;
                                }
                            }
                            thread::sleep(Duration::from_millis(100));
                        }
                        if let Some(next) = recovered {
                            connection = next;
                        } else {
                            crate::pty::emit_pty_exit(&app, &id, None);
                            break;
                        }
                    }
                }
            }
            view.active.store(false, Ordering::Release);
        });
        Ok(())
    }

    fn request(&self, id: &str, action: Action) -> Option<Result<Response, String>> {
        let view = self.views.lock().unwrap().get(id)?.clone();
        Some(call(&view.endpoint, action).map_err(|e| e.to_string()))
    }

    pub(crate) fn write(&self, id: &str, data: &str) -> Option<Result<(), String>> {
        self.request(id, Action::Write(data.to_owned()))
            .map(|result| result.map(|_| ()))
    }

    pub(crate) fn resize(&self, id: &str, cols: u16, rows: u16) -> Option<Result<(), String>> {
        self.request(id, Action::Resize(cols, rows))
            .map(|result| result.map(|_| ()))
    }

    pub(crate) fn status(&self, id: &str) -> Option<Result<Option<String>, String>> {
        self.request(id, Action::Info)
            .map(|result| result.map(|response| response.foreground))
    }

    pub(crate) fn detach(&self, id: &str) {
        if let Some(view) = self.views.lock().unwrap().remove(id) {
            view.active.store(false, Ordering::Release);
        }
    }

    pub(crate) fn detach_all(&self) {
        for (_, view) in self.views.lock().unwrap().drain() {
            view.active.store(false, Ordering::Release);
        }
    }

    pub(crate) fn has_working_dir(&self, dir: &Path) -> bool {
        let Ok(root) = self.root() else {
            return false;
        };
        let Ok(files) = fs::read_dir(root) else {
            return false;
        };
        files.flatten().any(|file| {
            let path = file.path();
            path.extension()
                .is_some_and(|extension| extension == "json")
                && path
                    .file_stem()
                    .and_then(|id| id.to_str())
                    .is_some_and(|id| {
                        read_endpoint(root, id)
                            .ok()
                            .flatten()
                            .is_some_and(|endpoint| {
                                crate::worktrees::contains_working_dir(dir, &endpoint.cwd)
                                    && OpenOptions::new()
                                        .read(true)
                                        .write(true)
                                        .open(path.with_extension("lock"))
                                        .is_ok_and(|lock| {
                                            matches!(
                                                lock.try_lock(),
                                                Err(fs::TryLockError::WouldBlock)
                                            )
                                        })
                            })
                    })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn saved_terminal_runs_launch_without_echoing_the_command() {
        let launch = Launch {
            cwd: std::env::temp_dir(),
            cols: 80,
            rows: 24,
            input: "printf VIBEGRID_START_MARKER; sleep 0.2\r".into(),
        };
        let (terminal, mut child) = terminal(launch).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let bytes: Vec<_> = terminal
                .output
                .lock()
                .unwrap()
                .bytes
                .iter()
                .copied()
                .collect();
            let output = String::from_utf8_lossy(&bytes);
            if output.contains("VIBEGRID_START_MARKER") {
                assert!(
                    !output.contains("printf VIBEGRID_START_MARKER"),
                    "launch command echoed: {output:?}"
                );
                break;
            }
            assert!(
                Instant::now() < deadline,
                "command did not start: {output:?}"
            );
            thread::sleep(Duration::from_millis(20));
        }
        let _ = child.wait();
    }

    #[cfg(unix)]
    #[test]
    fn attached_read_connection_survives_idle_polling() {
        let launch = Launch {
            cwd: std::env::temp_dir(),
            cols: 80,
            rows: 24,
            input: "printf READY; sleep 4\r".into(),
        };
        let (terminal, mut child) = terminal(launch).unwrap();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            serve(&mut stream, "test-token", &terminal)
        });
        let stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream);
        let request = |offset| Request {
            token: "test-token".into(),
            action: Action::Read(offset),
        };
        write_message(reader.get_mut(), &request(0)).unwrap();
        let first: Response = read_message(&mut reader).unwrap();
        thread::sleep(TIMEOUT + Duration::from_millis(250));
        write_message(reader.get_mut(), &request(first.offset)).unwrap();
        let _: Response = read_message(&mut reader).expect("idle read connection must remain open");
        drop(reader);
        let _ = child.kill();
        let _ = child.wait();
        let _ = server.join();
    }

    #[test]
    fn replay_keeps_recent_output_and_resumes_by_offset() {
        let mut output = Output::default();
        output.append(&vec![b'a'; REPLAY_LIMIT]);
        output.append(b"tail");
        assert_eq!(output.start, 4);
        assert_eq!(output.read_after(0).offset, 4 + POLL_LIMIT as u64);
        let tail = output.read_after(REPLAY_LIMIT as u64);
        assert_eq!(STANDARD.decode(tail.data).unwrap(), b"tail");
        assert_eq!(tail.offset, REPLAY_LIMIT as u64 + 4);
        output.closed = true;
        assert!(output.read_after(tail.offset).ended);
    }
}
