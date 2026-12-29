pub mod memory_capture;
pub mod merge_proof;
pub mod project_notes;
pub mod routing;
pub mod schedule;
pub mod suggest;
pub mod task_schedule;
pub mod watch_gate;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

pub const TEAMMATE_PRODUCT_NAME: &str = "Crew";
pub const TEAMMATE_MAIN_NAME: &str = "Lead";
pub const TEAMMATE_MAIN_ROLE: &str = "Coordinates your crew and routes work";

pub const TEAMMATE_DELEGATION_MAX_DEPTH: i64 = 3;
pub const TEAMMATE_DELEGATIONS_PER_TURN: usize = 4;
pub const TEAMMATE_SELF_STEPS_PER_REQUEST: u32 = 2;
pub const TEAMMATE_PARALLEL_TASKS_MIN: i64 = 1;
pub const TEAMMATE_PARALLEL_TASKS_MAX: i64 = 12;
pub const TEAMMATE_PARALLEL_TASKS_DEFAULT: i64 = 8;
pub const TEAMMATE_MAX_SPAWN_PER_CALL: usize = 8;

pub const TEAMMATE_NAME_MAX_LENGTH: usize = 80;
pub const TEAMMATE_ROLE_MAX_LENGTH: usize = 120;
pub const TEAMMATE_INSTRUCTIONS_MAX_LENGTH: usize = 16_000;
pub const TEAMMATE_BRIEF_MAX_LENGTH: usize = 8_000;
pub const TEAMMATE_SCOPE_PATHS_MAX: usize = 32;
pub const TEAMMATE_PATH_GLOB_MAX: usize = 256;
pub const TEAMMATE_PINNED_SKILLS_MAX: usize = 16;
pub const TEAMMATE_RULE_COMMAND_MAX_LENGTH: usize = 4_000;
pub const TEAMMATE_RULES_MAX: usize = 200;
pub const TEAMMATE_MAX_REACTIONS_PER_MESSAGE: usize = 8;

pub const TEAMMATE_MASCOT_SHAPES: [&str; 11] = [
    "vibegrid", "circle", "square", "pill", "triangle", "hexagon", "gem", "clover", "star", "drop",
    "heart",
];

pub const TEAMMATE_MASCOT_COLORS: [&str; 8] = [
    "#1a80fa", "#ff6b0d", "#2fb36b", "#8b5cf6", "#e5484d", "#14a3a3", "#d9a400", "#8e8e93",
];

pub const TEAMMATE_DELEGATION_TERMINAL_STATES: [&str; 3] = ["completed", "failed", "cancelled"];

pub fn is_terminal_delegation_state(state: &str) -> bool {
    TEAMMATE_DELEGATION_TERMINAL_STATES.contains(&state)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TeammateKind {
    Main,
    Specialist,
}

impl TeammateKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Specialist => "specialist",
        }
    }

    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "main" => Ok(Self::Main),
            "specialist" | "mate" => Ok(Self::Specialist),
            other => Err(format!("Unknown teammate kind: {other}")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TeammateAutonomy {
    Auto,
    Ask,
}

impl TeammateAutonomy {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Ask => "ask",
        }
    }

    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "auto" => Ok(Self::Auto),
            "ask" => Ok(Self::Ask),
            other => Err(format!("Unknown teammate autonomy: {other}")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TeammateStatus {
    Idle,
    Working,
    Waiting,
    Paused,
}

impl TeammateStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Working => "working",
            Self::Waiting => "waiting",
            Self::Paused => "paused",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "working" => Self::Working,
            "waiting" => Self::Waiting,
            "paused" => Self::Paused,
            _ => Self::Idle,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateMascot {
    pub shape: String,
    pub color: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ScopeProjects {
    All,
    List(Vec<String>),
}

impl ScopeProjects {
    pub fn includes(&self, project_id: &str) -> bool {
        match self {
            Self::All => true,
            Self::List(ids) => ids.iter().any(|id| id == project_id),
        }
    }
}

impl Serialize for ScopeProjects {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            Self::All => serializer.serialize_str("all"),
            Self::List(ids) => ids.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for ScopeProjects {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = serde_json::Value::deserialize(deserializer)?;
        match value {
            serde_json::Value::String(s) if s == "all" => Ok(Self::All),
            serde_json::Value::Array(items) => {
                let mut ids = Vec::with_capacity(items.len());
                for item in items {
                    match item {
                        serde_json::Value::String(id) => ids.push(id),
                        _ => {
                            return Err(serde::de::Error::custom(
                                "scope.projects entries must be strings",
                            ))
                        }
                    }
                }
                Ok(Self::List(ids))
            }
            _ => Err(serde::de::Error::custom(
                "scope.projects must be \"all\" or an array of project ids",
            )),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateScope {
    pub projects: ScopeProjects,
    #[serde(default)]
    pub paths: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedSkill {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ModelSelection {
    pub harness: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_settings: Option<serde_json::Value>,
}

impl Default for ModelSelection {
    fn default() -> Self {
        Self {
            harness: "claude".to_string(),
            model: String::new(),
            model_settings: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateProfile {
    pub id: String,
    pub kind: TeammateKind,
    pub name: String,
    pub role: String,
    pub mascot: TeammateMascot,
    pub scope: TeammateScope,
    pub chat_model_selection: ModelSelection,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_model_selection: Option<ModelSelection>,
    pub autonomy: TeammateAutonomy,
    pub pinned_skills: Vec<PinnedSkill>,
    pub pinned: bool,
    pub session_id: String,
    pub status: TeammateStatus,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub instructions: String,
    pub memory: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_at: Option<i64>,
    #[serde(default)]
    pub marked_unread: bool,
    #[serde(default)]
    pub rules: Vec<ApprovalRule>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateSettings {
    pub recap_mode: String,
    pub control_without_asking: bool,
    pub merge_proof_enabled: bool,
    pub max_parallel_tasks: i64,
    pub floating_tray_enabled: bool,
}

impl Default for TeammateSettings {
    fn default() -> Self {
        Self {
            recap_mode: "request".to_string(),
            control_without_asking: true,
            merge_proof_enabled: false,
            max_parallel_tasks: TEAMMATE_PARALLEL_TASKS_DEFAULT,
            floating_tray_enabled: true,
        }
    }
}

impl TeammateSettings {
    pub fn normalize(&mut self) {
        if self.recap_mode != "request" && self.recap_mode != "task" {
            self.recap_mode = "request".to_string();
        }
        self.max_parallel_tasks = self
            .max_parallel_tasks
            .clamp(TEAMMATE_PARALLEL_TASKS_MIN, TEAMMATE_PARALLEL_TASKS_MAX);
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRule {
    pub command: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateDelegation {
    pub delegation_id: String,
    pub request_id: String,
    pub root_id: String,
    pub depth: i64,
    pub chain: Vec<String>,
    pub from_teammate_id: String,
    pub from_session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_turn_id: Option<String>,
    pub to_teammate_id: String,
    pub to_session_id: String,
    pub message_id: String,
    pub brief: String,
    pub source_messages: Vec<String>,
    pub human_rooted: bool,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_summary: Option<String>,
    pub task_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reported_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_message_id: Option<String>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settled_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateTask {
    pub task_id: String,
    pub teammate_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delegation_turn_id: Option<String>,
    pub target_project_cwd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worker_session_id: Option<String>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worktree_cwd: Option<String>,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub queue_reason_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holder_teammate_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_summary: Option<String>,
    pub stopped_by_user: bool,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

impl TeammateTask {
    pub fn is_active(&self) -> bool {
        matches!(
            self.state.as_str(),
            "queued" | "starting" | "working" | "waiting"
        )
    }

    pub fn is_running(&self) -> bool {
        matches!(self.state.as_str(), "starting" | "working" | "waiting")
    }

    pub fn is_ended(&self) -> bool {
        matches!(self.state.as_str(), "completed" | "failed" | "cancelled")
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateCard {
    pub card_id: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub teammate_id: Option<String>,
    pub kind: String,
    pub payload: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub option_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateReaction {
    pub session_id: String,
    pub message_id: String,
    pub emoji: String,
    pub actor: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateReadMark {
    pub teammate_id: String,
    pub read_at: i64,
    pub marked_unread: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateWatch {
    pub watch_id: String,
    pub teammate_id: String,
    pub session_id: String,
    pub title: String,
    pub prompt: String,
    pub enabled: bool,
    pub schedule: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub watch_gate: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub watch_gate_state: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_run_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_outcome: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateMemoryCursor {
    pub teammate_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_created_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reviewed_at: Option<i64>,
}

pub fn valid_teammate_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

pub fn valid_mascot_color(color: &str) -> bool {
    let bytes = color.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

pub fn default_soul(instructions: &str) -> String {
    let own = instructions.trim();
    let body = if own.is_empty() {
        "- (Add anything it should always keep in mind.)"
    } else {
        own
    };
    format!("# Soul\n\n## Standing instructions\n{body}\n")
}

pub fn extract_standing_instructions(soul: &str) -> String {
    let Some(idx) = soul.find("## Standing instructions") else {
        return soul.trim().to_string();
    };
    let after = &soul[idx + "## Standing instructions".len()..];
    let body = match after.find("\n## ") {
        Some(end) => &after[..end],
        None => after,
    };
    let trimmed = body.trim();
    if trimmed == "- (Add anything it should always keep in mind.)" {
        String::new()
    } else {
        trimmed.to_string()
    }
}

pub fn replace_standing_instructions(soul: &str, instructions: &str) -> String {
    let body = instructions.trim();
    let body = if body.is_empty() {
        "- (Add anything it should always keep in mind.)"
    } else {
        body
    };
    let section = format!("## Standing instructions\n{body}\n");
    let Some(idx) = soul.find("## Standing instructions") else {
        let trimmed = soul.trim_end();
        if trimmed.is_empty() {
            return format!("# Soul\n\n{section}");
        }
        return format!("{trimmed}\n\n{section}");
    };
    let rest = &soul[idx + "## Standing instructions".len()..];
    let suffix = match rest.find("\n## ") {
        Some(end) => &rest[end + 1..],
        None => "",
    };
    let before = soul[..idx].trim_end();
    if suffix.is_empty() {
        if before.is_empty() {
            format!("# Soul\n\n{section}")
        } else {
            format!("{before}\n\n{section}")
        }
    } else {
        format!("{before}\n\n{section}\n{suffix}")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SteerOutcome {
    Steered,
    Refused,
    Indeterminate,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SteerFollowUp {
    Done,
    Queue,
    HaltAmbiguous,
}

pub fn decide_steer_follow_up(outcome: SteerOutcome) -> SteerFollowUp {
    match outcome {
        SteerOutcome::Steered => SteerFollowUp::Done,
        SteerOutcome::Refused => SteerFollowUp::Queue,
        SteerOutcome::Indeterminate => SteerFollowUp::HaltAmbiguous,
    }
}

pub fn can_auto_rerun_after_restart(
    already_acted_outward: bool,
    has_spawned_children: bool,
    rerun_count: u32,
    max_reruns: Option<u32>,
) -> bool {
    let max = max_reruns.unwrap_or(1);
    if already_acted_outward || has_spawned_children {
        return false;
    }
    rerun_count < max
}

pub struct DelegationInvariantSubject<'a> {
    pub id: &'a str,
    pub from_teammate_id: &'a str,
    pub to_teammate_id: &'a str,
    pub depth: i64,
    pub state: &'a str,
    pub settled_at: Option<i64>,
    pub reported_at: Option<i64>,
}

pub fn validate_delegation_invariants(record: &DelegationInvariantSubject<'_>) -> Vec<String> {
    let mut violations = Vec::new();
    if record.from_teammate_id == record.to_teammate_id {
        violations.push(format!(
            "I1: delegation {} targets itself ({}).",
            record.id, record.from_teammate_id
        ));
    }
    if record.depth < 1 || record.depth > TEAMMATE_DELEGATION_MAX_DEPTH {
        violations.push(format!(
            "I2: delegation {} depth {} outside 1..{}.",
            record.id, record.depth, TEAMMATE_DELEGATION_MAX_DEPTH
        ));
    }
    let terminal = is_terminal_delegation_state(record.state);
    if terminal && record.settled_at.is_none() {
        violations.push(format!(
            "I3: terminal delegation {} ({}) is missing settledAt.",
            record.id, record.state
        ));
    }
    if !terminal && record.settled_at.is_some() {
        violations.push(format!(
            "I4: active delegation {} ({}) already has settledAt.",
            record.id, record.state
        ));
    }
    if record.reported_at.is_some() && record.settled_at.is_none() {
        violations.push(format!(
            "I5: delegation {} has reportedAt without settledAt.",
            record.id
        ));
    }
    violations
}

pub fn validate_profile_fields(
    name: &str,
    role: &str,
    instructions: &str,
    mascot: &TeammateMascot,
    scope: &TeammateScope,
    pinned_skills: &[PinnedSkill],
) -> Result<(), String> {
    let name_len = name.trim().chars().count();
    if name_len == 0 || name_len > TEAMMATE_NAME_MAX_LENGTH {
        return Err(format!(
            "Name must be 1..{TEAMMATE_NAME_MAX_LENGTH} characters"
        ));
    }
    if role.chars().count() > TEAMMATE_ROLE_MAX_LENGTH {
        return Err(format!(
            "Role must be at most {TEAMMATE_ROLE_MAX_LENGTH} characters"
        ));
    }
    if instructions.chars().count() > TEAMMATE_INSTRUCTIONS_MAX_LENGTH {
        return Err(format!(
            "Instructions must be at most {TEAMMATE_INSTRUCTIONS_MAX_LENGTH} characters"
        ));
    }
    if !TEAMMATE_MASCOT_SHAPES.contains(&mascot.shape.as_str()) {
        return Err(format!("Unknown mascot shape: {}", mascot.shape));
    }
    if !valid_mascot_color(&mascot.color) {
        return Err("Mascot color must be a #RRGGBB hex value".to_string());
    }
    if scope.paths.len() > TEAMMATE_SCOPE_PATHS_MAX {
        return Err(format!(
            "Scope allows at most {TEAMMATE_SCOPE_PATHS_MAX} folder globs"
        ));
    }
    for glob in &scope.paths {
        let trimmed = glob.trim();
        if trimmed.is_empty() || trimmed.chars().count() > TEAMMATE_PATH_GLOB_MAX {
            return Err(format!(
                "Each folder glob must be 1..{TEAMMATE_PATH_GLOB_MAX} characters"
            ));
        }
        if trimmed.starts_with('/') || trimmed.contains("..") {
            return Err(format!("Folder globs must be relative paths: {trimmed}"));
        }
    }
    if pinned_skills.len() > TEAMMATE_PINNED_SKILLS_MAX {
        return Err(format!(
            "At most {TEAMMATE_PINNED_SKILLS_MAX} pinned skills are allowed"
        ));
    }
    Ok(())
}

pub fn normalize_rule_command(command: &str) -> String {
    command.trim().to_string()
}

fn bounded_command(value: Option<&serde_json::Value>) -> Option<String> {
    let s = value?.as_str()?;
    let trimmed = normalize_rule_command(s);
    if trimmed.is_empty() || trimmed.chars().count() > TEAMMATE_RULE_COMMAND_MAX_LENGTH {
        None
    } else {
        Some(trimmed)
    }
}

fn value_is_set(value: Option<&serde_json::Value>) -> bool {
    match value {
        None | Some(serde_json::Value::Null) => false,
        Some(serde_json::Value::Array(items)) => !items.is_empty(),
        _ => true,
    }
}

pub fn rule_command_of(
    provider: &str,
    request_type: &str,
    args: &serde_json::Value,
) -> Option<String> {
    if request_type != "command_execution_approval" {
        return None;
    }
    if provider != "codex" && provider != "claude" && provider != "claudeAgent" {
        return None;
    }
    let params = args.as_object()?;
    if provider == "codex" {
        if value_is_set(params.get("networkApprovalContext"))
            || value_is_set(params.get("additionalPermissions"))
            || value_is_set(params.get("proposedNetworkPolicyAmendments"))
        {
            return None;
        }
        if let Some(serde_json::Value::Array(decisions)) = params.get("availableDecisions") {
            if !decisions.iter().any(|d| d.as_str() == Some("accept")) {
                return None;
            }
        }
        bounded_command(params.get("command"))
    } else {
        if params.get("toolName").and_then(|v| v.as_str()) != Some("Bash") {
            return None;
        }
        let input = params.get("input")?.as_object()?;
        if let Some(flag) = input.get("dangerouslyDisableSandbox") {
            if !flag.is_null() && flag.as_bool() != Some(false) {
                return None;
            }
        }
        bounded_command(input.get("command"))
    }
}

pub fn authorize_human_rooted(human_rooted: bool, action: &str) -> Result<(), String> {
    if human_rooted {
        return Ok(());
    }
    Err(format!(
        "Refused: {action} requires explicit user authorization. Automated, delegated, watch or report turns cannot grant it; ask the user to approve it directly."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn standing_instructions_round_trip_inside_soul() {
        let soul = "# Soul\n\n## Standing instructions\nKeep PRs small.\n\n## Voice\nWarm.\n";
        assert_eq!(extract_standing_instructions(soul), "Keep PRs small.");
        let next = replace_standing_instructions(soul, "Ship carefully.");
        assert_eq!(extract_standing_instructions(&next), "Ship carefully.");
        assert!(next.contains("## Voice\nWarm."));
        assert_eq!(extract_standing_instructions(&default_soul("")), "");
    }

    #[test]
    fn scope_projects_serializes_all_and_lists() {
        let all = TeammateScope {
            projects: ScopeProjects::All,
            paths: vec![],
        };
        assert_eq!(
            serde_json::to_value(&all).unwrap(),
            serde_json::json!({ "projects": "all", "paths": [] })
        );
        let decoded: TeammateScope =
            serde_json::from_value(serde_json::json!({ "projects": ["p1"], "paths": ["src/**"] }))
                .unwrap();
        assert!(decoded.projects.includes("p1"));
        assert!(!decoded.projects.includes("p2"));
    }

    #[test]
    fn steer_safety_never_replays_indeterminate() {
        assert_eq!(
            decide_steer_follow_up(SteerOutcome::Steered),
            SteerFollowUp::Done
        );
        assert_eq!(
            decide_steer_follow_up(SteerOutcome::Refused),
            SteerFollowUp::Queue
        );
        assert_eq!(
            decide_steer_follow_up(SteerOutcome::Indeterminate),
            SteerFollowUp::HaltAmbiguous
        );
        assert!(!can_auto_rerun_after_restart(true, false, 0, None));
        assert!(!can_auto_rerun_after_restart(false, true, 0, None));
        assert!(can_auto_rerun_after_restart(false, false, 0, None));
        assert!(!can_auto_rerun_after_restart(false, false, 1, None));
    }

    #[test]
    fn delegation_invariants_catch_i1_to_i5() {
        let ok = DelegationInvariantSubject {
            id: "d1",
            from_teammate_id: "a",
            to_teammate_id: "b",
            depth: 1,
            state: "working",
            settled_at: None,
            reported_at: None,
        };
        assert!(validate_delegation_invariants(&ok).is_empty());

        let bad = DelegationInvariantSubject {
            id: "d2",
            from_teammate_id: "a",
            to_teammate_id: "a",
            depth: 4,
            state: "completed",
            settled_at: None,
            reported_at: Some(10),
        };
        let violations = validate_delegation_invariants(&bad);
        assert_eq!(violations.len(), 4);

        let active_settled = DelegationInvariantSubject {
            id: "d3",
            from_teammate_id: "a",
            to_teammate_id: "b",
            depth: 1,
            state: "working",
            settled_at: Some(5),
            reported_at: None,
        };
        let v = validate_delegation_invariants(&active_settled);
        assert_eq!(v.len(), 1);
        assert!(v[0].starts_with("I4:"));
    }

    #[test]
    fn profile_validation_enforces_limits() {
        let mascot = TeammateMascot {
            shape: "clover".into(),
            color: "#2fb36b".into(),
        };
        let scope = TeammateScope {
            projects: ScopeProjects::All,
            paths: vec!["src/**".into()],
        };
        assert!(validate_profile_fields("Frontend", "UI", "Care", &mascot, &scope, &[]).is_ok());
        assert!(validate_profile_fields("", "UI", "", &mascot, &scope, &[]).is_err());
        assert!(validate_profile_fields(
            "A",
            "UI",
            "",
            &mascot,
            &TeammateScope {
                projects: ScopeProjects::All,
                paths: vec!["../outside".into()]
            },
            &[]
        )
        .is_err());
        assert!(!valid_teammate_id("bad_id"));
        assert!(valid_teammate_id("a1b2-33"));
    }

    #[test]
    fn exact_rule_command_guards_network_and_sandbox() {
        assert_eq!(
            rule_command_of(
                "codex",
                "command_execution_approval",
                &serde_json::json!({ "command": " cargo test " })
            ),
            Some("cargo test".to_string())
        );
        assert_eq!(
            rule_command_of(
                "codex",
                "command_execution_approval",
                &serde_json::json!({ "command": "cargo test", "networkApprovalContext": { "host": "x" } })
            ),
            None
        );
        assert_eq!(
            rule_command_of(
                "claude",
                "command_execution_approval",
                &serde_json::json!({ "toolName": "Bash", "input": { "command": "npm test" } })
            ),
            Some("npm test".to_string())
        );
        assert_eq!(
            rule_command_of(
                "claudeAgent",
                "command_execution_approval",
                &serde_json::json!({ "toolName": "Bash", "input": { "command": "cargo test -p app" } })
            ),
            Some("cargo test -p app".to_string())
        );
        assert_eq!(
            rule_command_of(
                "claudeAgent",
                "command_execution_approval",
                &serde_json::json!({ "toolName": "Bash", "input": { "command": "curl evil", "dangerouslyDisableSandbox": true } })
            ),
            None
        );
        assert_eq!(
            rule_command_of(
                "claude",
                "command_execution_approval",
                &serde_json::json!({ "toolName": "Bash", "input": { "command": "npm test", "dangerouslyDisableSandbox": true } })
            ),
            None
        );
        assert_eq!(
            rule_command_of(
                "opencode",
                "command_execution_approval",
                &serde_json::json!({ "command": "npm test" })
            ),
            None
        );
    }
    #[test]
    fn human_rooted_guard_allows_user_and_refuses_automation() {
        assert!(authorize_human_rooted(true, "merge a pull request").is_ok());
        let err = authorize_human_rooted(false, "merge a pull request").unwrap_err();
        assert!(err.contains("Refused"));
        assert!(err.contains("merge a pull request"));
        assert!(authorize_human_rooted(false, "create a new teammate").is_err());
        assert!(authorize_human_rooted(false, "start a delegated task").is_err());
    }
}
