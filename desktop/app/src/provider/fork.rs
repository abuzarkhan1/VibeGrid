//! Provider-native fork at a chosen turn. Never mutates the original session:
//! the fork runs on a disposable process/connection resuming the original, and
//! only the new forked binding is returned for a new VibeGrid thread.
use super::*;

/// How a provider forks. Native providers have a verified fork primitive in
/// this codebase. Claude and Codex expose none, so their fork seeds a new
/// thread from the prefix transcript plus a one-shot handoff recap.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ForkMode {
    Native,
    Seeded,
}

pub fn fork_mode(kind: Kind) -> Option<ForkMode> {
    match kind {
        Kind::Pi | Kind::Omp | Kind::OpenCode => Some(ForkMode::Native),
        Kind::Claude | Kind::Codex => Some(ForkMode::Seeded),
        _ => None,
    }
}

/// Any fork at all, native or seeded; surfaces gate the action on this.
pub fn supports_fork(kind: Kind) -> bool {
    fork_mode(kind).is_some()
}

/// The provider's own fork primitive; only the native path may call it.
pub fn supports_native_fork(kind: Kind) -> bool {
    fork_mode(kind) == Some(ForkMode::Native)
}

pub fn fork_disabled_reason(kind: Kind) -> Option<&'static str> {
    if fork_mode(kind).is_some() {
        return None;
    }
    Some("Forking is not supported by this provider.")
}

/// Match the chosen user turn to a provider fork entry by text. The last
/// matching entry wins, so a repeated prompt forks at its latest occurrence.
pub(super) fn match_fork_entry<'a>(
    entries: &'a [(String, String)],
    turn_text: &str,
) -> Option<&'a str> {
    let needle = turn_text.trim();
    if needle.is_empty() {
        return None;
    }
    entries
        .iter()
        .rev()
        .find(|(_, text)| text.trim() == needle)
        .map(|(id, _)| id.as_str())
}

/// Pi exposes its forkable user messages as `{entryId, text}` rows.
pub(super) fn fork_entries(data: &Value) -> Vec<(String, String)> {
    data["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = row["entryId"].as_str()?.trim();
            if id.is_empty() {
                return None;
            }
            Some((id.to_owned(), row["text"].as_str().unwrap_or("").to_owned()))
        })
        .collect()
}

/// Fork the conversation at the chosen user turn and return the new provider
/// binding. The original session is never mutated: Pi/Omp fork on a disposable
/// process resuming the original, and OpenCode forks a copy then reverts it.
pub fn fork_at_turn(request: Request, turn_text: &str) -> Result<String, String> {
    if request.settings.text_only {
        return Err("This conversation cannot fork".into());
    }
    if !supports_native_fork(request.kind) {
        return Err(fork_disabled_reason(request.kind)
            .unwrap_or("This provider forks by seeding a new thread, not natively")
            .to_owned());
    }
    if request.kind == Kind::OpenCode {
        return super::opencode::fork(&request, turn_text);
    }
    let session = request
        .provider_id
        .as_deref()
        .filter(|id| !id.trim().is_empty())
        .ok_or("The conversation has no saved provider session to fork")?;
    if turn_text.trim().is_empty() {
        return Err("Choose a user turn to fork from".into());
    }
    let mut command = Command::new(&request.binary);
    crate::scm::shell::apply_gui_env(&mut command);
    command.envs(&request.settings.environment);
    request.settings.account.apply(request.kind, &mut command)?;
    pi::configure(&mut command, &request, false);
    command
        .current_dir(&request.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    process::isolate(&mut command);
    // Dropped at the end of this call, so the disposable child never lingers
    // and the user's warm process for the original binding stays untouched.
    let mut wire = parked::Wire::spawn(&mut command, &request)?;
    let mut rpc = Rpc {
        wire: &mut wire,
        serial: 200,
    };
    let state = rpc.call("get_state", json!({}))?;
    if super::rewind::pi_binding(&state).as_deref() != Some(session) {
        return Err("Pi resumed a different session; the original was preserved".into());
    }
    if state["isStreaming"] == true || state["isCompacting"] == true {
        return Err("Stop the current turn before forking".into());
    }
    let messages = rpc.call("get_fork_messages", json!({}))?;
    let entries = fork_entries(&messages);
    let entry = match_fork_entry(&entries, turn_text)
        .ok_or("Could not locate this turn in the provider history")?;
    let fork = rpc.call("fork", json!({"entryId": entry}))?;
    if fork["cancelled"] == true {
        return Err("Fork cancelled".into());
    }
    let state = rpc.call("get_state", json!({}))?;
    let forked = super::rewind::pi_binding(&state).ok_or("Pi did not expose the forked session")?;
    if forked == session {
        return Err("Pi did not create a new forked session".into());
    }
    Ok(forked)
}

struct Rpc<'a> {
    wire: &'a mut parked::Wire,
    serial: u64,
}
impl Rpc<'_> {
    fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.serial += 1;
        let id = json!(format!("native-fork-{}", self.serial));
        let mut message = params;
        message["id"] = id.clone();
        message["type"] = method.into();
        write_json(&mut self.wire.stdin, message)?;
        let started = Instant::now();
        let timeout = Duration::from_secs(if method == "get_state" { 45 } else { 15 });
        loop {
            if started.elapsed() > timeout {
                return Err(format!(
                    "Provider did not confirm {method}; the original was preserved"
                ));
            }
            match self.wire.rx.recv_timeout(TICK) {
                Ok(Ok(line)) => {
                    let Ok(value) = serde_json::from_slice::<Value>(&line) else {
                        continue;
                    };
                    if value["id"] != id || value["type"] != "response" {
                        continue;
                    }
                    if value["success"] != true {
                        return Err(value["error"]
                            .as_str()
                            .unwrap_or("Provider rejected fork")
                            .to_owned());
                    }
                    return Ok(value["data"].clone());
                }
                Ok(Err(error)) => return Err(error),
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(format!(
                        "Provider exited before confirming {method}; the original was preserved"
                    ));
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fork_modes_cover_native_and_seeded_providers() {
        for kind in [Kind::Pi, Kind::Omp, Kind::OpenCode] {
            assert_eq!(fork_mode(kind), Some(ForkMode::Native), "{}", kind.id());
        }
        for kind in [Kind::Claude, Kind::Codex] {
            assert_eq!(fork_mode(kind), Some(ForkMode::Seeded), "{}", kind.id());
        }
        for kind in Kind::ALL {
            assert_eq!(
                fork_mode(kind).is_some(),
                matches!(
                    kind,
                    Kind::Pi | Kind::Omp | Kind::OpenCode | Kind::Claude | Kind::Codex
                ),
                "fork support drifted for {}",
                kind.id()
            );
        }
    }

    #[test]
    fn native_fork_support_stays_with_the_verified_primitive() {
        for kind in Kind::ALL {
            assert_eq!(
                supports_native_fork(kind),
                matches!(kind, Kind::Pi | Kind::Omp | Kind::OpenCode),
                "native fork support drifted for {}",
                kind.id()
            );
        }
    }

    #[test]
    fn every_forkable_provider_has_no_disabled_reason() {
        for kind in Kind::ALL {
            if fork_mode(kind).is_some() {
                assert_eq!(fork_disabled_reason(kind), None, "{}", kind.id());
            }
        }
    }

    #[test]
    fn providers_without_a_fork_carry_an_honest_disabled_reason() {
        for kind in [
            Kind::Cursor,
            Kind::Grok,
            Kind::Fx,
            Kind::Hermes,
            Kind::Devin,
            Kind::Antigravity,
        ] {
            assert_eq!(
                fork_disabled_reason(kind),
                Some("Forking is not supported by this provider."),
                "{}",
                kind.id()
            );
        }
        for kind in Kind::ALL {
            if fork_mode(kind).is_some() {
                continue;
            }
            assert!(
                fork_disabled_reason(kind).is_some(),
                "{} must explain why fork is disabled",
                kind.id()
            );
        }
    }

    #[test]
    fn matching_forks_at_the_latest_occurrence_of_a_repeated_prompt() {
        let entries = vec![
            ("first".to_string(), "build the app".to_string()),
            ("second".to_string(), "add tests".to_string()),
            ("third".to_string(), "build the app".to_string()),
        ];
        assert_eq!(match_fork_entry(&entries, "build the app"), Some("third"));
        assert_eq!(match_fork_entry(&entries, "add tests"), Some("second"));
    }

    #[test]
    fn matching_trims_whitespace_on_both_sides() {
        let entries = vec![("only".to_string(), "  ship it  ".to_string())];
        assert_eq!(match_fork_entry(&entries, "ship it"), Some("only"));
    }

    #[test]
    fn matching_returns_none_when_the_turn_is_absent_or_blank() {
        let entries = vec![("only".to_string(), "ship it".to_string())];
        assert_eq!(match_fork_entry(&entries, "something else"), None);
        assert_eq!(match_fork_entry(&entries, "   "), None);
        assert_eq!(match_fork_entry(&[], "ship it"), None);
    }

    #[test]
    fn fork_entries_keep_only_rows_with_an_entry_id() {
        let data = json!({"messages":[
            {"entryId":"a","text":"first"},
            {"text":"no id"},
            {"entryId":"  ","text":"blank id"},
            {"entryId":"b","text":"second"},
        ]});
        assert_eq!(
            fork_entries(&data),
            vec![
                ("a".to_string(), "first".to_string()),
                ("b".to_string(), "second".to_string()),
            ]
        );
        assert!(fork_entries(&json!({})).is_empty());
        assert!(fork_entries(&json!([])).is_empty());
    }

    fn request(kind: Kind, provider_id: Option<&str>) -> Request {
        Request {
            kind,
            binary: "unused".into(),
            cwd: "/tmp".into(),
            prompt: String::new(),
            provider_id: provider_id.map(str::to_owned),
            model: None,
            settings: Default::default(),
        }
    }

    #[test]
    fn native_fork_refuses_seeded_providers_without_spawning() {
        for kind in [Kind::Codex, Kind::Claude] {
            let error = fork_at_turn(request(kind, Some("thread")), "build the app").unwrap_err();
            assert_eq!(
                error,
                "This provider forks by seeding a new thread, not natively",
                "{}",
                kind.id()
            );
        }
    }

    #[test]
    fn fork_refuses_unsupported_providers_without_spawning() {
        let error =
            fork_at_turn(request(Kind::Cursor, Some("thread")), "build the app").unwrap_err();
        assert_eq!(error, "Forking is not supported by this provider.");
    }

    #[test]
    fn fork_refuses_text_only_sessions() {
        let mut req = request(Kind::Pi, Some("sess"));
        req.settings.text_only = true;
        assert!(fork_at_turn(req, "build the app").is_err());
    }

    #[test]
    fn fork_refuses_a_conversation_without_a_saved_session() {
        let error = fork_at_turn(request(Kind::Pi, None), "build the app").unwrap_err();
        assert_eq!(
            error,
            "The conversation has no saved provider session to fork"
        );
    }

    #[test]
    fn fork_refuses_a_blank_turn() {
        let error = fork_at_turn(request(Kind::Pi, Some("sess")), "  ").unwrap_err();
        assert_eq!(error, "Choose a user turn to fork from");
    }
}
