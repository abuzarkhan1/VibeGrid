// EXTERNAL(Provider CLIs): Unrelated programs also install `pi`, `omp`, `fx`, and `grok`
// binaries, so discovery must verify their CLI contract before marking them installed.
use super::*;
use std::sync::OnceLock;
type IdentityCache = HashMap<(Kind, PathBuf), (Option<std::time::SystemTime>, bool)>;
pub(super) fn matches(kind: Kind, path: &Path) -> bool {
    if kind == Kind::Codebuddy {
        return !inside_mac_app(&path.canonicalize().unwrap_or_else(|_| path.to_path_buf()));
    }
    if kind == Kind::Cursor {
        if path.components().any(|p| p.as_os_str() == ".grok") {
            return false;
        }
        if path.file_stem().is_some_and(|name| name == "agent") {
            // EXTERNAL(Cursor / Grok CLI): Grok installs an unrelated `agent` shim, so
            // discovery checks one symlink hop to avoid mistaking Grok for Cursor.
            return std::fs::read_link(path).ok().is_some_and(|target| {
                target
                    .to_string_lossy()
                    .to_lowercase()
                    .contains("cursor-agent")
            });
        }
    }
    if !matches!(
        kind,
        Kind::Pi | Kind::Omp | Kind::Fx | Kind::Grok | Kind::Alysis | Kind::Stepcode
    ) {
        return true;
    }
    if kind == Kind::Stepcode && path.components().any(|p| p.as_os_str() == ".stepcode") {
        return true;
    }
    static CACHE: OnceLock<Mutex<IdentityCache>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let key = (kind, path.to_path_buf());
    let modified = path.metadata().ok().and_then(|m| m.modified().ok());
    if let Some((cached_modified, valid)) = cache.lock().unwrap().get(&key).copied() {
        if cached_modified == modified {
            return valid;
        }
    }
    if kind == Kind::Alysis && file_mentions_alysis(path) {
        cache.lock().unwrap().insert(key, (modified, true));
        return true;
    }
    let mut command = Command::new(path);
    command
        .arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::scm::shell::apply_gui_env(&mut command);
    process::isolate(&mut command);
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    let _registration = process::register(child.id());
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take();
    let stderr_reader = thread::spawn(move || {
        let mut text = String::new();
        if let Some(stderr) = stderr {
            let _ = stderr.take(4 * 1024 * 1024).read_to_string(&mut text);
        }
        text
    });
    let (tx, rx) = mpsc::sync_channel(1);
    let reader = thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.take(4 * 1024 * 1024).read_to_string(&mut text);
        let _ = tx.send(text);
    });
    let stdout_text = rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
    process::terminate(&mut child);
    drop(rx);
    let _ = reader.join();
    let stderr_text = stderr_reader.join().unwrap_or_default();
    let text = format!("{stdout_text}{stderr_text}").to_lowercase();
    let valid = help_matches(kind, &text);
    cache.lock().unwrap().insert(key, (modified, valid));
    valid
}
// EXTERNAL(WorkBuddy desktop app): The app bundles its own `codebuddy` with a separate sign-in, so a
// link to that copy is not the standalone CLI.
fn inside_mac_app(path: &Path) -> bool {
    path.components().any(|part| {
        Path::new(part.as_os_str())
            .extension()
            .is_some_and(|extension| extension == "app")
    })
}
fn help_matches(kind: Kind, text: &str) -> bool {
    match kind {
        Kind::Pi | Kind::Omp => text.contains("--mode") && text.contains("rpc"),
        Kind::Fx => {
            text.contains("acp") && (text.contains("fx.sh") || text.contains("coding agent"))
        }
        Kind::Grok => text.contains("agent") && (text.contains("x.ai") || text.contains("grok")),
        Kind::Alysis => text.contains("alysis") && text.contains("acp"),
        // EXTERNAL(Step Code): Smallstep's certificate CLI also installs a `step` binary.
        Kind::Stepcode => text.contains("coding assistant") && text.contains("--approval-mode"),
        _ => true,
    }
}
fn file_mentions_alysis(path: &Path) -> bool {
    const MARKERS: [&str; 4] = ["alysis_code", "alysis-code", "alysis code", "alysis acp"];
    const CHUNK: usize = 1024 * 1024;
    const OVERLAP: usize = 64;
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut reader = std::io::BufReader::new(file);
    let mut buf = vec![0u8; CHUNK + OVERLAP];
    let mut carry = 0usize;
    let mut scanned = 0usize;
    loop {
        let Ok(n) = reader.read(&mut buf[carry..]) else {
            return false;
        };
        if n == 0 {
            return false;
        }
        scanned += n;
        let filled = carry + n;
        let text = String::from_utf8_lossy(&buf[..filled]).to_ascii_lowercase();
        if MARKERS.iter().any(|marker| text.contains(marker)) {
            return true;
        }
        if scanned >= 4 * 1024 * 1024 {
            return false;
        }
        carry = filled.min(OVERLAP);
        buf.copy_within(filled - carry..filled, 0);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn skips_the_codebuddy_bundled_in_the_workbuddy_app() {
        assert!(!matches(
            Kind::Codebuddy,
            Path::new("/Applications/WorkBuddy AI.app/Contents/Resources/cli/bin/codebuddy")
        ));
        assert!(matches(
            Kind::Codebuddy,
            Path::new("/opt/homebrew/bin/codebuddy-missing")
        ));
    }
    #[test]
    fn rejects_unrelated_binaries_with_the_same_name() {
        assert!(!help_matches(
            Kind::Fx,
            "fx: command-line json processing tool"
        ));
        assert!(help_matches(
            Kind::Fx,
            "fx: coding agent. acp stdio. https://fx.sh"
        ));
        assert!(!help_matches(
            Kind::Pi,
            "pi: print digits of pi --precision"
        ));
        assert!(help_matches(Kind::Pi, "pi --mode rpc"));
        assert!(help_matches(Kind::Grok, "grok build: x.ai agent stdio"));
        assert!(!help_matches(Kind::Alysis, "alysis: unrelated cli tool"));
        assert!(!help_matches(
            Kind::Stepcode,
            "step -- plumbing for distributed systems"
        ));
        assert!(help_matches(
            Kind::Stepcode,
            "step - ai coding assistant with read, bash, edit, write tools --approval-mode"
        ));
        assert!(help_matches(
            Kind::Alysis,
            "usage: alysis [options] command\n  acp  run alysis code as an acp agent"
        ));
    }
}
