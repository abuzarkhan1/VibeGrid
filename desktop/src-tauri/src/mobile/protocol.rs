use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAJOR: u64 = 1;
pub const MINOR: u64 = 0;
pub const JSON_LIMIT: usize = 64 * 1024;
pub const SAVE_LIMIT: usize = 2 * 1024 * 1024;
pub const SAVE_TEXT: usize = 256 * 1024;
const TEXT: usize = 48_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Failure {
    pub status: u16,
    pub code: &'static str,
    pub retry_after_ms: Option<u64>,
}

impl Failure {
    pub const fn new(status: u16, code: &'static str) -> Self {
        Self {
            status,
            code,
            retry_after_ms: None,
        }
    }

    pub fn retry(mut self, millis: u64) -> Self {
        self.retry_after_ms = Some(millis);
        self
    }

    pub const INVALID: Self = Self::new(400, "invalid_request");
    pub const UNAUTHORIZED: Self = Self::new(401, "unauthorized");
    pub const FORBIDDEN: Self = Self::new(403, "forbidden");
    pub const MISSING: Self = Self::new(404, "not_found");
    pub const STALE: Self = Self::new(409, "stale_revision");
    pub const RESET: Self = Self::new(410, "cursor_reset");
    pub const TOO_LARGE: Self = Self::new(413, "too_large");
    pub const UPGRADE: Self = Self::new(426, "unsupported_version");
    pub const INTERNAL: Self = Self::new(500, "internal");
    pub const OWNER: Self = Self::new(503, "owner_unavailable");
    pub const DISABLED: Self = Self::new(503, "disabled");
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let mut body = json!({
            "code": self.code,
            "requestId": uuid::Uuid::new_v4().simple().to_string(),
        });
        if let Some(wait) = self.retry_after_ms {
            body["retryAfterMs"] = json!(wait);
        }
        if self.status == 426 {
            body["supported"] = json!({"min": MAJOR, "max": MAJOR});
        }
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, axum::Json(body)).into_response()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Answer {
    Once,
    Deny,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GoalAction {
    Set,
    Pause,
    Resume,
    Clear,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Operation {
    Create {
        project_id: String,
        provider: String,
        model: String,
        prompt: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resource_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        context_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        skill_ids: Vec<String>,
    },
    Send {
        project_id: String,
        session_id: String,
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resource_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply_block_id: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        context_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        skill_ids: Vec<String>,
    },
    Stop {
        project_id: String,
        session_id: String,
        run_id: String,
    },
    Decide {
        project_id: String,
        session_id: String,
        decision_id: String,
        run_id: String,
        answer: Answer,
    },
    Answer {
        project_id: String,
        session_id: String,
        question_id: String,
        run_id: String,
        values: Vec<String>,
    },
    Save {
        project_id: String,
        file_id: String,
        text: String,
    },
    Stage {
        project_id: String,
        file_ids: Vec<String>,
    },
    Unstage {
        project_id: String,
        file_ids: Vec<String>,
    },
    Commit {
        project_id: String,
        message: String,
        index_id: String,
    },
    Push {
        project_id: String,
        upstream_id: String,
        head: String,
    },
    OpenShell {
        project_id: String,
        lease_id: String,
    },
    CloseShell {
        project_id: String,
        lease_id: String,
    },
    Steer {
        project_id: String,
        session_id: String,
        run_id: String,
        text: String,
    },
    QueueEdit {
        project_id: String,
        session_id: String,
        message_id: String,
        text: String,
    },
    QueueMove {
        project_id: String,
        session_id: String,
        message_id: String,
        to_index: u32,
    },
    QueueCancel {
        project_id: String,
        session_id: String,
        message_id: String,
    },
    QueueResume {
        project_id: String,
        session_id: String,
    },
    Fork {
        project_id: String,
        session_id: String,
        block_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    Regenerate {
        project_id: String,
        session_id: String,
        block_id: String,
    },
    Compact {
        project_id: String,
        session_id: String,
    },
    Rename {
        project_id: String,
        session_id: String,
        title: String,
    },
    Pin {
        project_id: String,
        session_id: String,
        pinned: bool,
    },
    Archive {
        project_id: String,
        session_id: String,
    },
    RestoreSession {
        project_id: String,
        session_id: String,
    },
    DeleteSession {
        project_id: String,
        session_id: String,
        confirm_title: String,
    },
    UpdateGoal {
        project_id: String,
        session_id: String,
        goal_action: GoalAction,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        goal: Option<String>,
    },
    CreateCheckpoint {
        project_id: String,
        session_id: String,
    },
    RestoreCheckpoint {
        project_id: String,
        session_id: String,
        checkpoint_id: String,
    },
    CreateWorktree {
        project_id: String,
        name: String,
    },
    Delegate {
        project_id: String,
        teammate_id: String,
        task: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Action {
    pub id: String,
    pub epoch: String,
    pub expected_revision: String,
    pub op: Operation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReceiptState {
    Accepted,
    Applied,
    Rejected,
    Unknown,
}

impl ReceiptState {
    pub fn key(self) -> &'static str {
        match self {
            Self::Accepted => "accepted",
            Self::Applied => "applied",
            Self::Rejected => "rejected",
            Self::Unknown => "unknown",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "accepted" => Self::Accepted,
            "applied" => Self::Applied,
            "rejected" => Self::Rejected,
            _ => Self::Unknown,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub id: String,
    pub state: ReceiptState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_id: Option<String>,
}

impl Receipt {
    pub fn new(id: &str, state: ReceiptState) -> Self {
        Self {
            id: id.into(),
            state,
            session_id: None,
            run_id: None,
            code: None,
            result_id: None,
        }
    }

    pub fn rejected(id: &str, code: &str) -> Self {
        Self {
            code: Some(code.into()),
            ..Self::new(id, ReceiptState::Rejected)
        }
    }

    pub fn result(id: &str, result: impl Into<String>) -> Self {
        Self {
            result_id: Some(result.into()),
            ..Self::new(id, ReceiptState::Applied)
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublicJwk {
    pub kty: String,
    pub crv: String,
    pub x: String,
    pub y: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairStart {
    pub invite_id: Option<String>,
    pub secret: Option<String>,
    pub code: Option<String>,
    pub public_jwk: PublicJwk,
    pub label: String,
    pub protocol: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairPoll {
    pub pending_id: String,
    pub poll_secret: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChallengeRequest {
    pub device_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Prove {
    pub device_id: String,
    pub nonce: String,
    pub signature: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenUpload {
    pub project_id: String,
    pub name: String,
    pub mime_type: String,
    pub size: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FinishUpload {
    pub sha256: String,
}

pub fn opaque(value: &str) -> bool {
    (1..=512).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:~=-".contains(&b))
}

fn chars(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.chars().count())
}

fn b64(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn ids(values: &[String], min: usize, max: usize) -> bool {
    (min..=max).contains(&values.len()) && values.iter().all(|value| opaque(value))
}

fn check(valid: bool) -> Result<(), Failure> {
    if valid {
        Ok(())
    } else {
        Err(Failure::INVALID)
    }
}

impl PairStart {
    pub fn validate(&self) -> Result<(), Failure> {
        let qr = self.invite_id.as_deref().is_some_and(opaque)
            && self
                .secret
                .as_deref()
                .is_some_and(|secret| b64(secret, 16, 1024));
        let code = self.code.as_deref().is_some_and(|code| {
            code.len() == 10
                && code
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b))
        });
        check(
            (qr || code)
                && self.code.is_some() == code
                && self.public_jwk.kty == "EC"
                && self.public_jwk.crv == "P-256"
                && b64(&self.public_jwk.x, 43, 43)
                && b64(&self.public_jwk.y, 43, 43)
                && chars(&self.label, 1, 60),
        )
    }
}

impl FinishUpload {
    pub fn validate(&self) -> Result<(), Failure> {
        check(
            self.sha256.len() == 64
                && self
                    .sha256
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
        )
    }
}

impl OpenUpload {
    pub fn validate(&self) -> Result<(), Failure> {
        check(
            opaque(&self.project_id)
                && chars(&self.name, 1, 255)
                && chars(&self.mime_type, 1, 120)
                && (1..=10 * 1024 * 1024).contains(&self.size),
        )
    }
}

impl Operation {
    pub fn kind(&self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|value| value["kind"].as_str().map(str::to_string))
            .unwrap_or_default()
    }

    pub fn project(&self) -> &str {
        use Operation::*;
        match self {
            Create { project_id, .. }
            | Send { project_id, .. }
            | Stop { project_id, .. }
            | Decide { project_id, .. }
            | Answer { project_id, .. }
            | Save { project_id, .. }
            | Stage { project_id, .. }
            | Unstage { project_id, .. }
            | Commit { project_id, .. }
            | Push { project_id, .. }
            | OpenShell { project_id, .. }
            | CloseShell { project_id, .. }
            | Steer { project_id, .. }
            | QueueEdit { project_id, .. }
            | QueueMove { project_id, .. }
            | QueueCancel { project_id, .. }
            | QueueResume { project_id, .. }
            | Fork { project_id, .. }
            | Regenerate { project_id, .. }
            | Compact { project_id, .. }
            | Rename { project_id, .. }
            | Pin { project_id, .. }
            | Archive { project_id, .. }
            | RestoreSession { project_id, .. }
            | DeleteSession { project_id, .. }
            | UpdateGoal { project_id, .. }
            | CreateCheckpoint { project_id, .. }
            | RestoreCheckpoint { project_id, .. }
            | CreateWorktree { project_id, .. }
            | Delegate { project_id, .. } => project_id,
        }
    }

    pub fn session(&self) -> Option<&str> {
        use Operation::*;
        match self {
            Send { session_id, .. }
            | Stop { session_id, .. }
            | Decide { session_id, .. }
            | Answer { session_id, .. }
            | Steer { session_id, .. }
            | QueueEdit { session_id, .. }
            | QueueMove { session_id, .. }
            | QueueCancel { session_id, .. }
            | QueueResume { session_id, .. }
            | Fork { session_id, .. }
            | Regenerate { session_id, .. }
            | Compact { session_id, .. }
            | Rename { session_id, .. }
            | Pin { session_id, .. }
            | Archive { session_id, .. }
            | RestoreSession { session_id, .. }
            | DeleteSession { session_id, .. }
            | UpdateGoal { session_id, .. }
            | CreateCheckpoint { session_id, .. }
            | RestoreCheckpoint { session_id, .. } => Some(session_id),
            _ => None,
        }
    }

    pub fn resources(&self) -> &[String] {
        match self {
            Self::Create { resource_ids, .. } | Self::Send { resource_ids, .. } => resource_ids,
            _ => &[],
        }
    }

    pub fn context(&self) -> &[String] {
        match self {
            Self::Create { context_ids, .. } | Self::Send { context_ids, .. } => context_ids,
            _ => &[],
        }
    }

    fn valid(&self) -> bool {
        use Operation::*;
        if !opaque(self.project()) || !self.session().is_none_or(opaque) {
            return false;
        }
        match self {
            Create {
                provider,
                model,
                prompt,
                effort,
                resource_ids,
                context_ids,
                skill_ids,
                ..
            } => {
                chars(provider, 1, 64)
                    && chars(model, 1, 256)
                    && chars(prompt, 1, TEXT)
                    && effort.as_deref().is_none_or(|value| chars(value, 1, 64))
                    && ids(resource_ids, 0, 4)
                    && ids(context_ids, 0, 20)
                    && ids(skill_ids, 0, 20)
            }
            Send {
                text,
                resource_ids,
                reply_block_id,
                context_ids,
                skill_ids,
                ..
            } => {
                chars(text, 1, TEXT)
                    && ids(resource_ids, 0, 4)
                    && reply_block_id.as_deref().is_none_or(opaque)
                    && ids(context_ids, 0, 20)
                    && ids(skill_ids, 0, 20)
            }
            Stop { run_id, .. } => opaque(run_id),
            Decide {
                decision_id,
                run_id,
                ..
            } => opaque(decision_id) && opaque(run_id),
            Answer {
                question_id,
                run_id,
                values,
                ..
            } => {
                opaque(question_id)
                    && opaque(run_id)
                    && (1..=64).contains(&values.len())
                    && values.iter().all(|value| chars(value, 1, 10_200))
            }
            Save { file_id, text, .. } => opaque(file_id) && chars(text, 0, SAVE_TEXT),
            Stage { file_ids, .. } | Unstage { file_ids, .. } => ids(file_ids, 1, 100),
            Commit {
                message, index_id, ..
            } => chars(message, 1, 8000) && opaque(index_id),
            Push {
                upstream_id, head, ..
            } => {
                opaque(upstream_id)
                    && (40..=64).contains(&head.len())
                    && head
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }
            OpenShell { lease_id, .. } | CloseShell { lease_id, .. } => opaque(lease_id),
            Steer { run_id, text, .. } => opaque(run_id) && chars(text, 1, TEXT),
            QueueEdit {
                message_id, text, ..
            } => opaque(message_id) && chars(text, 1, TEXT),
            QueueMove { message_id, .. } | QueueCancel { message_id, .. } => opaque(message_id),
            Fork {
                block_id, title, ..
            } => opaque(block_id) && title.as_deref().is_none_or(|title| chars(title, 1, 200)),
            Regenerate { block_id, .. } => opaque(block_id),
            Rename { title, .. } => chars(title, 1, 200),
            DeleteSession { confirm_title, .. } => chars(confirm_title, 1, 200),
            UpdateGoal { goal, .. } => goal.as_deref().is_none_or(|goal| chars(goal, 1, 4000)),
            RestoreCheckpoint { checkpoint_id, .. } => opaque(checkpoint_id),
            CreateWorktree { name, .. } => chars(name, 1, 80),
            Delegate {
                teammate_id, task, ..
            } => opaque(teammate_id) && chars(task, 1, 8000),
            QueueResume { .. }
            | Compact { .. }
            | Pin { .. }
            | Archive { .. }
            | RestoreSession { .. }
            | CreateCheckpoint { .. } => true,
        }
    }
}

impl Action {
    pub fn parse(body: &[u8]) -> Result<Self, Failure> {
        let action: Self = serde_json::from_slice(body).map_err(|_| Failure::INVALID)?;
        let id_ok = (16..=64).contains(&action.id.len())
            && action
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-');
        check(
            id_ok
                && opaque(&action.epoch)
                && chars(&action.expected_revision, 0, 512)
                && action.op.valid(),
        )?;
        if body.len() > JSON_LIMIT && !matches!(action.op, Operation::Save { .. }) {
            return Err(Failure::TOO_LARGE);
        }
        Ok(action)
    }
}

pub fn major_supported(header: Option<&str>) -> bool {
    header.is_none_or(|value| {
        value.split('.').next().and_then(|major| major.parse().ok()) == Some(MAJOR)
    })
}

pub fn parse<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, Failure> {
    if body.len() > JSON_LIMIT {
        return Err(Failure::TOO_LARGE);
    }
    serde_json::from_slice(body).map_err(|_| Failure::INVALID)
}

pub fn health(available: bool) -> Value {
    json!({"protocol": {"min": MAJOR, "max": MAJOR}, "available": available})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn accepts(schema: &str, value: &Value) -> Option<bool> {
        let body = serde_json::to_vec(value).unwrap();
        Some(match schema {
            "action" => Action::parse(&body).is_ok(),
            "pair#/$defs/PairStart" => {
                parse::<PairStart>(&body).is_ok_and(|start| start.validate().is_ok())
            }
            "media#/$defs/OpenUpload" => {
                parse::<OpenUpload>(&body).is_ok_and(|open| open.validate().is_ok())
            }
            "media#/$defs/FinishUpload" => {
                parse::<FinishUpload>(&body).is_ok_and(|finish| finish.validate().is_ok())
            }
            "receipt" => serde_json::from_slice::<Receipt>(&body).is_ok(),
            _ => return None,
        })
    }

    #[test]
    fn shared_fixtures_are_accepted_and_rejected_like_the_schema() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/mobile/v1/fixtures");
        let mut checked = 0;
        for (kind, expected) in [("valid", true), ("invalid", false)] {
            for entry in std::fs::read_dir(root.join(kind)).unwrap() {
                let path = entry.unwrap().path();
                let fixture: Value =
                    serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
                let schema = fixture["schema"].as_str().unwrap();
                if let Some(result) = accepts(schema, &fixture["value"]) {
                    assert_eq!(result, expected, "{}", path.display());
                    checked += 1;
                }
            }
        }
        assert!(checked >= 50, "only {checked} fixtures were checked");
    }

    #[test]
    fn an_unknown_major_is_refused() {
        assert!(major_supported(Some("1.4")));
        assert!(major_supported(None));
        assert!(!major_supported(Some("2.0")));
        assert!(!major_supported(Some("latest")));
    }
}
