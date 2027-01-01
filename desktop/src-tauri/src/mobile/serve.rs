use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

const COMMAND_TIME: Duration = Duration::from_secs(8);
const VERIFY_TIME: Duration = Duration::from_secs(20);
pub const PORTS: [u16; 3] = [443, 8443, 10000];

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl Problem {
    const fn new(code: &'static str) -> Self {
        Self { code, detail: None }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub host: String,
    pub https: bool,
}

pub trait Tailscale: Send + Sync {
    fn output(&self, args: &[&str]) -> Result<String, Problem>;
    fn serve(&self, args: &[String]) -> Result<Child, Problem>;
}

pub struct Cli(PathBuf);

pub fn candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    let paths = [
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/usr/local/bin/tailscale",
        "/opt/homebrew/bin/tailscale",
    ];
    #[cfg(target_os = "linux")]
    let paths = [
        "/usr/bin/tailscale",
        "/usr/sbin/tailscale",
        "/usr/local/bin/tailscale",
    ];
    #[cfg(windows)]
    let paths = [r"C:\Program Files\Tailscale\tailscale.exe"];
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    let paths: [&str; 0] = [];
    paths.iter().map(PathBuf::from).collect()
}

impl Cli {
    pub fn detect() -> Result<Self, Problem> {
        candidates()
            .into_iter()
            .find(|path| path.is_file())
            .map(Self)
            .ok_or(Problem::new("tailscale_missing"))
    }

    fn command(&self) -> Command {
        let mut command = Command::new(&self.0);
        crate::hide_window_console(&mut command);
        command.env("TAILSCALE_BE_CLI", "1").stdin(Stdio::null());
        command
    }
}

impl Tailscale for Cli {
    fn output(&self, args: &[&str]) -> Result<String, Problem> {
        let mut child = self
            .command()
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| Problem::new("tailscale_failed"))?;
        let mut stdout = child.stdout.take();
        let reader = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(stdout) = stdout.as_mut() {
                let _ = stdout.take(4 * 1024 * 1024).read_to_string(&mut text);
            }
            text
        });
        let deadline = Instant::now() + COMMAND_TIME;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(Problem::new("tailscale_timeout"));
                }
            }
        }
        reader.join().map_err(|_| Problem::new("tailscale_failed"))
    }

    fn serve(&self, args: &[String]) -> Result<Child, Problem> {
        self.command()
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| Problem::new("serve_failed"))
    }
}

pub fn identity(tailscale: &dyn Tailscale) -> Result<Identity, Problem> {
    let raw = tailscale.output(&["status", "--json"])?;
    let status: Value =
        serde_json::from_str(&raw).map_err(|_| Problem::new("tailscale_unreadable"))?;
    match status["BackendState"].as_str() {
        Some("Running") => {}
        Some("NeedsLogin" | "NeedsMachineAuth") => {
            return Err(Problem::new("tailscale_signed_out"))
        }
        Some("Stopped" | "Starting" | "NoState") => return Err(Problem::new("tailscale_stopped")),
        _ => return Err(Problem::new("tailscale_unreadable")),
    }
    let host = status["Self"]["DNSName"]
        .as_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_lowercase();
    if !valid_host(&host) {
        return Err(Problem::new("dns_missing"));
    }
    let https = status["CertDomains"].as_array().is_some_and(|domains| {
        domains.iter().any(|domain| {
            domain
                .as_str()
                .is_some_and(|name| name.eq_ignore_ascii_case(&host))
        })
    });
    Ok(Identity { host, https })
}

pub fn valid_host(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    host.ends_with(".ts.net")
        && labels.len() >= 4
        && host.len() <= 253
        && labels.iter().all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

fn configs(status: &Value) -> Result<Vec<&Value>, Problem> {
    const UNKNOWN: Problem = Problem::new("serve_unreadable");
    let object = status.as_object().ok_or(UNKNOWN)?;
    let mut found = vec![status];
    for (key, value) in object {
        match key.as_str() {
            "TCP" | "Web" | "AllowFunnel" | "Services" | "ETag" => {}
            "Foreground" => {
                if let Some(sessions) = value.as_object() {
                    for session in sessions.values() {
                        found.extend(configs(session)?);
                    }
                } else if !value.is_null() {
                    return Err(UNKNOWN);
                }
            }
            _ => return Err(UNKNOWN),
        }
    }
    Ok(found)
}

fn entries<'a>(config: &'a Value, key: &str) -> Vec<(&'a String, &'a Value)> {
    config[key]
        .as_object()
        .map(|map| map.iter().collect())
        .unwrap_or_default()
}

fn on_port(key: &str, port: u16) -> bool {
    key.rsplit(':').next() == Some(port.to_string().as_str())
}

pub fn port_free(status: &Value, port: u16) -> Result<bool, Problem> {
    Ok(configs(status)?.into_iter().all(|config| {
        entries(config, "TCP")
            .iter()
            .chain(&entries(config, "Web"))
            .all(|(key, _)| !on_port(key, port))
    }))
}

pub fn verify(status: &Value, host: &str, port: u16, local: u16) -> Result<(), Problem> {
    let configs = configs(status)?;
    for config in &configs {
        for (key, allowed) in entries(config, "AllowFunnel") {
            if on_port(key, port) && allowed.as_bool() != Some(false) {
                return Err(Problem::new("public_funnel"));
            }
        }
    }
    let site = format!("{host}:{port}");
    let wanted = format!("http://127.0.0.1:{local}");
    let mut matches = 0;
    for config in &configs {
        for (key, web) in entries(config, "Web") {
            if !on_port(key, port) {
                continue;
            }
            let handlers = entries(web, "Handlers");
            let exact = key.eq_ignore_ascii_case(&site)
                && handlers.len() == 1
                && handlers[0].0 == "/"
                && handlers[0].1["Proxy"]
                    .as_str()
                    .map(|proxy| proxy.trim_end_matches('/'))
                    == Some(wanted.as_str());
            if !exact {
                return Err(Problem::new("serve_conflict"));
            }
            matches += 1;
        }
    }
    let https = configs.iter().any(|config| {
        entries(config, "TCP")
            .iter()
            .any(|(key, tcp)| on_port(key, port) && tcp["HTTPS"].as_bool() == Some(true))
    });
    match (matches, https) {
        (1, true) => Ok(()),
        (0, _) => Err(Problem::new("serve_missing")),
        _ => Err(Problem::new("serve_conflict")),
    }
}

pub fn serve_status(tailscale: &dyn Tailscale) -> Result<Value, Problem> {
    let raw = tailscale.output(&["serve", "status", "--json"])?;
    if raw.trim().is_empty() || raw.trim() == "null" {
        return Ok(serde_json::json!({}));
    }
    serde_json::from_str(&raw).map_err(|_| Problem::new("serve_unreadable"))
}

pub fn arguments(port: u16, local: u16) -> Vec<String> {
    vec![
        "serve".into(),
        format!("--https={port}"),
        format!("http://127.0.0.1:{local}"),
    ]
}

#[cfg(unix)]
pub fn reap(note: &Path) {
    let Some(pid) = std::fs::read_to_string(note)
        .ok()
        .and_then(|text| text.trim().parse::<i32>().ok())
        .filter(|pid| *pid > 1)
    else {
        return;
    };
    let _ = std::fs::remove_file(note);
    let ours = Command::new("ps")
        .args(["-o", "command=", "-p", &pid.to_string()])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .is_ok_and(|output| left_behind(&String::from_utf8_lossy(&output.stdout)));
    if ours {
        // SAFETY: the process was just matched to the exact command VibeGrid starts.
        unsafe { libc::kill(pid, libc::SIGINT) };
    }
}

#[cfg(not(unix))]
pub fn reap(note: &Path) {
    let _ = std::fs::remove_file(note);
}

#[cfg(any(unix, test))]
fn left_behind(command: &str) -> bool {
    let words: Vec<&str> = command.split_whitespace().rev().take(3).collect();
    matches!(words[..], [target, port, "serve"]
        if target.starts_with("http://127.0.0.1:")
            && PORTS.iter().any(|allowed| port == format!("--https={allowed}")))
        && command.to_lowercase().contains("tailscale")
}

pub struct Route {
    child: Child,
    pub identity: Identity,
    pub port: u16,
    pub local: u16,
    said: Arc<Mutex<String>>,
}

fn explain(said: &str) -> Problem {
    let lower = said.to_lowercase();
    if lower.contains("not enabled on your tailnet") {
        let detail = said
            .split_whitespace()
            .find(|word| word.starts_with("https://login.tailscale.com/"))
            .map(str::to_string);
        return Problem {
            code: "serve_not_enabled",
            detail,
        };
    }
    if lower.contains("access denied") || lower.contains("permission") || lower.contains("operator")
    {
        return Problem::new("serve_needs_operator");
    }
    Problem::new("serve_failed")
}

impl Route {
    pub fn open(
        tailscale: &dyn Tailscale,
        port: u16,
        local: u16,
        note: &Path,
        cancelled: &AtomicBool,
    ) -> Result<Self, Problem> {
        if !PORTS.contains(&port) {
            return Err(Problem::new("port_not_allowed"));
        }
        let identity = identity(tailscale)?;
        if !identity.https {
            return Err(Problem::new("https_disabled"));
        }
        if !port_free(&serve_status(tailscale)?, port)? {
            return Err(Problem::new("port_in_use"));
        }
        let mut child = tailscale.serve(&arguments(port, local))?;
        let _ = std::fs::write(note, child.id().to_string());
        let said: Arc<Mutex<String>> = Arc::default();
        let pipes: [Option<Box<dyn Read + Send>>; 2] = [
            child.stdout.take().map(|pipe| Box::new(pipe) as _),
            child.stderr.take().map(|pipe| Box::new(pipe) as _),
        ];
        for pipe in pipes.into_iter().flatten() {
            let said = said.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                    let mut said = said.lock().unwrap_or_else(|error| error.into_inner());
                    if said.len() < 8192 {
                        said.push_str(&line);
                        said.push('\n');
                    }
                }
            });
        }
        let mut route = Self {
            child,
            identity,
            port,
            local,
            said,
        };
        let deadline = Instant::now() + VERIFY_TIME;
        loop {
            if cancelled.load(Ordering::Acquire) {
                return Err(Problem::new("cancelled"));
            }
            if !route.running() {
                std::thread::sleep(Duration::from_millis(100));
                return Err(explain(&route.heard()));
            }
            let problem = match serve_status(tailscale)
                .and_then(|status| verify(&status, &route.identity.host, port, local))
            {
                Ok(()) => return Ok(route),
                Err(problem) => problem,
            };
            if problem.code == "public_funnel" || problem.code == "serve_conflict" {
                return Err(problem);
            }
            if Instant::now() > deadline {
                let heard = explain(&route.heard());
                return Err(if heard.code == "serve_failed" {
                    problem
                } else {
                    heard
                });
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }

    fn heard(&self) -> String {
        self.said
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub fn origin(&self) -> String {
        format!("https://{}:{}", self.identity.host, self.port)
    }

    pub fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn check(&mut self, tailscale: &dyn Tailscale) -> Result<(), Problem> {
        if !self.running() {
            return Err(explain(&self.heard()));
        }
        if identity(tailscale)?.host != self.identity.host {
            return Err(Problem::new("identity_changed"));
        }
        verify(
            &serve_status(tailscale)?,
            &self.identity.host,
            self.port,
            self.local,
        )
    }

    pub fn close(mut self, tailscale: &dyn Tailscale) -> Result<(), Problem> {
        let (host, port, local) = (self.identity.host.clone(), self.port, self.local);
        self.stop();
        for _ in 0..12 {
            match serve_status(tailscale) {
                Ok(status) if verify(&status, &host, port, local).is_err() => return Ok(()),
                Err(problem) if problem.code == "tailscale_failed" => return Ok(()),
                Err(problem) if problem.code == "tailscale_timeout" => return Err(problem),
                _ => std::thread::sleep(Duration::from_millis(250)),
            }
        }
        Err(Problem::new("serve_still_present"))
    }

    fn stop(&mut self) {
        #[cfg(unix)]
        {
            if matches!(self.child.try_wait(), Ok(None)) {
                // SAFETY: the child has not been reaped, so its process ID is still ours.
                unsafe { libc::kill(self.child.id() as i32, libc::SIGINT) };
            }
            for _ in 0..20 {
                if !matches!(self.child.try_wait(), Ok(None)) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Route {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const HOST: &str = "studio.tail1234.ts.net";

    fn route(port: u16, proxy: &str) -> Value {
        json!({
            "TCP": {port.to_string(): {"HTTPS": true}},
            "Web": {format!("{HOST}:{port}"): {"Handlers": {"/": {"Proxy": proxy}}}},
        })
    }

    #[test]
    fn a_foreground_mapping_is_verified_exactly() {
        let status = json!({"Foreground": {"s1": route(8443, "http://127.0.0.1:43127")}});
        assert_eq!(verify(&status, HOST, 8443, 43127), Ok(()));
        assert_eq!(
            verify(&status, HOST, 8443, 5000).unwrap_err().code,
            "serve_conflict"
        );
        assert_eq!(
            verify(&status, "other.tail1234.ts.net", 8443, 43127)
                .unwrap_err()
                .code,
            "serve_conflict"
        );
        assert_eq!(
            verify(&json!({}), HOST, 8443, 43127).unwrap_err().code,
            "serve_missing"
        );
    }

    #[test]
    fn a_public_funnel_and_an_unknown_format_are_refused() {
        let mut status = route(8443, "http://127.0.0.1:43127");
        status["AllowFunnel"] = json!({format!("{HOST}:8443"): true});
        assert_eq!(
            verify(&status, HOST, 8443, 43127).unwrap_err().code,
            "public_funnel"
        );
        let future = json!({"Routes": []});
        assert_eq!(
            verify(&future, HOST, 8443, 43127).unwrap_err().code,
            "serve_unreadable"
        );
        assert!(port_free(&future, 8443).is_err());
    }

    #[test]
    fn another_service_on_the_port_blocks_setup_but_other_ports_do_not() {
        let status = route(443, "http://127.0.0.1:3000");
        assert!(!port_free(&status, 443).unwrap());
        assert!(port_free(&status, 8443).unwrap());
        assert!(!port_free(&json!({"Foreground": {"x": status}}), 443).unwrap());
    }

    #[test]
    fn hosts_must_sit_inside_a_tailnet() {
        assert!(valid_host(HOST));
        for host in [
            "ts.net",
            "a.ts.net",
            "evil.com",
            "a.b.ts.net.evil.com",
            "a_b.c.ts.net",
            "-a.b.ts.net",
        ] {
            assert!(!valid_host(host), "{host}");
        }
    }

    struct Fake {
        status: &'static str,
        serve: Value,
    }

    impl Tailscale for Fake {
        fn output(&self, args: &[&str]) -> Result<String, Problem> {
            Ok(if args[0] == "status" {
                self.status.into()
            } else {
                self.serve.to_string()
            })
        }
        fn serve(&self, _: &[String]) -> Result<Child, Problem> {
            Err(Problem::new("must_not_start"))
        }
    }

    #[test]
    fn setup_stops_at_the_first_missing_step_without_starting_serve() {
        let on = r#"{"BackendState":"Running","Self":{"DNSName":"studio.tail1234.ts.net."},"CertDomains":["studio.tail1234.ts.net"]}"#;
        let cases = [
            (
                r#"{"BackendState":"Stopped"}"#,
                json!({}),
                "tailscale_stopped",
            ),
            (
                r#"{"BackendState":"NeedsLogin"}"#,
                json!({}),
                "tailscale_signed_out",
            ),
            (
                r#"{"BackendState":"Running","Self":{"DNSName":""}}"#,
                json!({}),
                "dns_missing",
            ),
            (
                r#"{"BackendState":"Running","Self":{"DNSName":"studio.tail1234.ts.net."}}"#,
                json!({}),
                "https_disabled",
            ),
            ("not json", json!({}), "tailscale_unreadable"),
            (on, route(8443, "http://127.0.0.1:1"), "port_in_use"),
            (on, json!({}), "must_not_start"),
        ];
        for (status, serve, code) in cases {
            let error = Route::open(
                &Fake { status, serve },
                8443,
                43127,
                Path::new("unused"),
                &AtomicBool::new(false),
            )
            .err()
            .unwrap();
            assert_eq!(error.code, code);
        }
    }

    #[cfg(unix)]
    #[test]
    fn closing_gives_up_when_tailscale_stops_answering() {
        struct Hung(std::sync::atomic::AtomicUsize);
        impl Tailscale for Hung {
            fn output(&self, _: &[&str]) -> Result<String, Problem> {
                self.0.fetch_add(1, Ordering::SeqCst);
                Err(Problem::new("tailscale_timeout"))
            }
            fn serve(&self, _: &[String]) -> Result<Child, Problem> {
                Err(Problem::new("must_not_start"))
            }
        }
        let route = Route {
            child: Command::new("sleep").arg("300").spawn().unwrap(),
            identity: Identity {
                host: HOST.into(),
                https: true,
            },
            port: 8443,
            local: 43127,
            said: Arc::default(),
        };
        let hung = Hung(Default::default());
        assert_eq!(route.close(&hung).unwrap_err().code, "tailscale_timeout");
        assert_eq!(hung.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_command_is_fixed_and_never_public() {
        assert_eq!(
            arguments(8443, 43127),
            ["serve", "--https=8443", "http://127.0.0.1:43127"]
        );
    }

    #[test]
    fn only_a_leftover_vibegrid_mapping_is_ever_stopped() {
        assert!(left_behind(
            "/usr/local/bin/tailscale serve --https=8443 http://127.0.0.1:43127"
        ));
        for other in [
            "",
            "/usr/bin/vim notes",
            "tailscale serve --https=8443 http://10.0.0.2:80",
            "tailscale serve --https=9999 http://127.0.0.1:43127",
            "tailscale funnel --https=8443 http://127.0.0.1:43127",
        ] {
            assert!(!left_behind(other), "{other}");
        }
    }

    #[test]
    fn tailscale_messages_become_repair_steps() {
        let off = "Serve is not enabled on your tailnet.\nTo enable, visit:\n https://login.tailscale.com/f/serve?node=x";
        let problem = explain(off);
        assert_eq!(problem.code, "serve_not_enabled");
        assert!(problem
            .detail
            .unwrap()
            .starts_with("https://login.tailscale.com/"));
        assert_eq!(
            explain("Access denied: serve config denied").code,
            "serve_needs_operator"
        );
    }
}
