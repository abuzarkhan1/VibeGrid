use std::collections::hash_map::DefaultHasher;
use std::collections::BTreeSet;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use vibegrid_app::provider::Kind;

use crate::dirs_home;
use crate::jsonc::strip_jsonc_comments;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EnforcementMode {
    Native,
    IsolatedConfig,
    Blocked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EnforcementSpec {
    pub kind: Kind,
    pub provider: &'static str,
    pub mode: EnforcementMode,
    pub mechanism: &'static str,
    pub source: &'static str,
    pub checked_date: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpEnforcementInfo {
    pub provider: String,
    pub mode: EnforcementMode,
    pub mechanism: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConfigFileFormat {
    JsonMcpServers,
    TomlMcpServers,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IsolatedConfigPlan {
    DevinConfigFile {
        path: PathBuf,
        denied_servers: Vec<String>,
        ask_edits: bool,
    },
    EnvConfigDir {
        env_vars: Vec<(&'static str, PathBuf)>,
        config_rel_path: &'static str,
        format: ConfigFileFormat,
        denied_servers: Vec<String>,
        project_rel_path: &'static str,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PlanContext {
    pub teammate_id: Option<String>,
    pub existing_opencode_config: Option<String>,
    pub configured_codex_servers: Option<BTreeSet<String>>,
    pub devin_ask_edits: bool,
    pub isolated_config_root: Option<PathBuf>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct McpEnforcementPlan {
    pub mode: Option<EnforcementMode>,
    pub prepend_args: Vec<String>,
    pub append_args: Vec<String>,
    pub extra_env: Vec<(String, String)>,
    pub isolated_config: Option<IsolatedConfigPlan>,
}

pub const ENFORCEMENT_SPECS: &[EnforcementSpec] = &[
    EnforcementSpec {
        kind: Kind::Claude,
        provider: "claude",
        mode: EnforcementMode::Native,
        mechanism: "--disallowedTools mcp__<server>__*",
        source: "Claude Code CLI docs + desktop/src-tauri/src/harness.rs",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Codex,
        provider: "codex",
        mode: EnforcementMode::Native,
        mechanism: "-c mcp_servers={\"<server>\"={enabled=false}}",
        source: "codex-cli 0.171.0 live check + codex --help",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::OpenCode,
        provider: "opencode",
        mode: EnforcementMode::Native,
        mechanism: "OPENCODE_CONFIG_CONTENT JSON override (mcp.<server>.enabled=false)",
        source: "opencode 1.18.33 debug config live check + rate_limits.rs",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Devin,
        provider: "devin",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "--config <isolated-config.json> (filtered mcpServers + permissions.deny mcp__<server>__*)",
        source: "Devin CLI docs + desktop/src-tauri/src/devin_config.rs",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Cursor,
        provider: "cursor",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "CURSOR_CONFIG_DIR isolated copy with filtered mcp.json (fail-closed on project .cursor/mcp.json conflict)",
        source: "Cursor CLI docs (CURSOR_CONFIG_DIR + ~/.cursor/mcp.json)",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Grok,
        provider: "grok",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "GROK_HOME isolated copy with filtered config.toml (fail-closed on project .grok/config.toml conflict)",
        source: "Grok CLI docs + desktop/app/src/accounts.rs (GROK_HOME)",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Kimi,
        provider: "kimi",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "KIMI_CODE_HOME isolated copy with filtered mcp.json (fail-closed on project .kimi-code/mcp.json conflict)",
        source: "Kimi Code CLI docs + desktop/app/src/accounts.rs (KIMI_CODE_HOME)",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Minimax,
        provider: "minimax",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "MINIMAX_DATA_DIR/MAVIS_DATA_DIR isolated copy with filtered mcp.json (fail-closed on project .mcp.json conflict)",
        source: "MiniMax Code CLI docs + desktop/app/src/accounts.rs",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Fx,
        provider: "fx",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "FX_HOME isolated copy with filtered mcp.json (fail-closed on project .mcp.json conflict)",
        source: "fx.sh CLI docs (FX_HOME + ~/.fx/mcp.json)",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Pi,
        provider: "pi",
        mode: EnforcementMode::IsolatedConfig,
        mechanism: "PI_CODING_AGENT_DIR isolated copy with filtered mcp.json (fail-closed on project .pi/mcp.json conflict)",
        source: "pi-coding-agent docs (PI_CODING_AGENT_DIR + mcp.json)",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Omp,
        provider: "omp",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: omp auto-imports ~/.omp/mcp.json and third-party MCP configs outside PI_CODING_AGENT_DIR without a CLI deny flag",
        source: "omp v18.8.7 --help + omp config list live check",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Hermes,
        provider: "hermes",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: hermes acp has no MCP deny flag and config.yaml cannot be safely rewritten without mutating runtime home",
        source: "Hermes Agent docs + desktop/src-tauri/src/hermes_usage.rs",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Antigravity,
        provider: "antigravity",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: agy acp lacks --settings and per-session MCP server deny flags",
        source: "agy acp --help live check",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Commandcode,
        provider: "commandcode",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: commandcode acp accepts no config/MCP flags and has no documented config-dir override",
        source: "commandcode v1.100.3 acp --help + config list live check",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Alysis,
        provider: "alysis",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: alysis acp accepts no config/MCP flags and always uses local user settings",
        source: "alysis acp --help + alysis config show live check",
        checked_date: "2026-12-26",
    },
    EnforcementSpec {
        kind: Kind::Stepcode,
        provider: "stepcode",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: step --mode acp rejects session MCP servers and has no MCP deny flag",
        source: "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
        checked_date: "2026-12-31",
    },
    EnforcementSpec {
        kind: Kind::Codebuddy,
        provider: "codebuddy",
        mode: EnforcementMode::Blocked,
        mechanism: "Fail-closed: codebuddy --acp has no verified per-server MCP deny flag",
        source: "https://www.codebuddy.ai/docs/cli/cli-reference",
        checked_date: "2026-12-31",
    },
];

pub fn enforcement_spec(kind: Kind) -> Option<&'static EnforcementSpec> {
    ENFORCEMENT_SPECS.iter().find(|spec| spec.kind == kind)
}

pub fn enforcement_info_list() -> Vec<McpEnforcementInfo> {
    ENFORCEMENT_SPECS
        .iter()
        .map(|spec| McpEnforcementInfo {
            provider: spec.provider.to_string(),
            mode: spec.mode,
            mechanism: spec.mechanism.to_string(),
        })
        .collect()
}

pub fn enforceable_harness_ids() -> Vec<&'static str> {
    ENFORCEMENT_SPECS
        .iter()
        .filter(|spec| spec.mode != EnforcementMode::Blocked)
        .map(|spec| spec.provider)
        .collect()
}

pub fn extract_base_server_name(raw: &str) -> Result<Option<String>, String> {
    let base = raw.split('#').next().unwrap_or(raw).trim();
    if base.is_empty() {
        return Ok(None);
    }
    if base.chars().any(char::is_control) {
        return Err(format!(
            "Invalid denied MCP server key containing control characters: {base:?}"
        ));
    }
    Ok(Some(base.to_string()))
}

fn normalize_denied_servers(denied_server_keys: &[String]) -> Result<BTreeSet<String>, String> {
    let mut normalized = BTreeSet::new();
    for raw in denied_server_keys {
        if let Some(base) = extract_base_server_name(raw)? {
            normalized.insert(base);
        }
    }
    Ok(normalized)
}

// EXTERNAL(Claude CLI): Claude Code normalizes characters outside [A-Za-z0-9_-]
// (including dots and spaces) to underscores in `mcp__<server>__<tool>` identifiers.
pub fn claude_disallowed_tool_pattern(server_name: &str) -> String {
    let sanitized: String = server_name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    format!("mcp__{sanitized}__*")
}

fn toml_basic_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn codex_inline_disable_override(servers: &BTreeSet<String>) -> String {
    let entries: Vec<String> = servers
        .iter()
        .map(|name| format!("{}={{enabled=false}}", toml_basic_string(name)))
        .collect();
    format!("mcp_servers={{{}}}", entries.join(","))
}

fn has_flag_pair(args: &[String], flag: &str, value: &str) -> bool {
    args.windows(2)
        .any(|pair| pair[0] == flag && pair[1] == value)
}

fn strip_jsonc_trailing_commas(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    let mut in_string = false;
    let mut escaped = false;

    while let Some(ch) = chars.next() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
            continue;
        }
        if ch == ',' {
            let mut lookahead = chars.clone();
            let mut next_non_ws = None;
            for candidate in lookahead.by_ref() {
                if !candidate.is_whitespace() {
                    next_non_ws = Some(candidate);
                    break;
                }
            }
            if matches!(next_non_ws, Some('}') | Some(']')) {
                continue;
            }
        }
        out.push(ch);
    }
    out
}

fn parse_jsonc_object(raw: &str, label: &str) -> Result<Value, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(json!({}));
    }
    let parsed = match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => value,
        Err(_) => {
            let without_comments = strip_jsonc_comments(trimmed)
                .ok_or_else(|| format!("{label} has an unterminated comment"))?;
            let cleaned = strip_jsonc_trailing_commas(&without_comments);
            serde_json::from_str::<Value>(&cleaned)
                .map_err(|e| format!("{label} is not valid JSON: {e}"))?
        }
    };
    if !parsed.is_object() {
        return Err(format!("{label} must be a JSON object"));
    }
    Ok(parsed)
}

// EXTERNAL(OpenCode): OPENCODE_CONFIG_CONTENT deep-merges over global and project
// opencode.json files, allowing per-session `mcp.<server>.enabled=false` overrides.
fn build_opencode_config_content(
    existing: Option<&str>,
    denied_servers: &BTreeSet<String>,
) -> Result<String, String> {
    let mut root = match existing {
        Some(raw) if !raw.trim().is_empty() => {
            parse_jsonc_object(raw, "Existing OPENCODE_CONFIG_CONTENT")?
        }
        _ => json!({}),
    };
    let object = root
        .as_object_mut()
        .ok_or_else(|| "Existing OPENCODE_CONFIG_CONTENT must be a JSON object".to_string())?;
    let mcp = object
        .entry("mcp".to_string())
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| {
            "Existing OPENCODE_CONFIG_CONTENT `mcp` field must be an object".to_string()
        })?;
    for server in denied_servers {
        let entry = mcp
            .entry(server.clone())
            .or_insert_with(|| json!({}))
            .as_object_mut()
            .ok_or_else(|| {
                format!("Existing OPENCODE_CONFIG_CONTENT `mcp.{server}` entry must be an object")
            })?;
        entry.insert("enabled".to_string(), Value::Bool(false));
    }
    serde_json::to_string(&root).map_err(|e| e.to_string())
}

fn isolated_digest(provider: &str, denied: &BTreeSet<String>, extra: &str) -> String {
    let mut hasher = DefaultHasher::new();
    provider.hash(&mut hasher);
    for server in denied {
        server.hash(&mut hasher);
    }
    extra.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn isolated_dir_spec(
    kind: Kind,
) -> Option<(
    &'static [&'static str],
    &'static str,
    ConfigFileFormat,
    &'static str,
)> {
    match kind {
        Kind::Cursor => Some((
            &["CURSOR_CONFIG_DIR"],
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            ".cursor/mcp.json",
        )),
        Kind::Grok => Some((
            &["GROK_HOME"],
            "config.toml",
            ConfigFileFormat::TomlMcpServers,
            ".grok/config.toml",
        )),
        Kind::Kimi => Some((
            &["KIMI_CODE_HOME"],
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            ".kimi-code/mcp.json",
        )),
        Kind::Minimax => Some((
            &["MINIMAX_DATA_DIR", "MAVIS_DATA_DIR"],
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            ".mcp.json",
        )),
        Kind::Fx => Some((
            &["FX_HOME"],
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            ".mcp.json",
        )),
        Kind::Pi => Some((
            &["PI_CODING_AGENT_DIR"],
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            ".pi/mcp.json",
        )),
        _ => None,
    }
}

fn format_teammate_label(teammate_id: Option<&str>) -> &str {
    teammate_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("restricted teammate")
}

fn blocked_spawn_error(
    teammate_id: Option<&str>,
    provider_label: &str,
    denied: &BTreeSet<String>,
    reason: &str,
) -> String {
    let teammate = format_teammate_label(teammate_id);
    let denied_list: Vec<&str> = denied.iter().map(String::as_str).collect();
    let enforceable = enforceable_harness_ids().join(", ");
    format!(
        "Refused spawn for teammate '{teammate}' on harness '{provider_label}': MCP ACL denies [{}], and this harness cannot safely enforce per-teammate MCP restrictions ({reason}). Switch to an enforceable harness ({enforceable}) or grant access in Crew Integrations.",
        denied_list.join(", ")
    )
}

pub fn plan_mcp_enforcement(
    provider: Option<&str>,
    denied_server_keys: &[String],
    existing_args: &[String],
    ctx: &PlanContext,
) -> Result<McpEnforcementPlan, String> {
    let normalized = normalize_denied_servers(denied_server_keys)?;
    if normalized.is_empty() {
        return Ok(McpEnforcementPlan::default());
    }

    let Some(provider_id) = provider.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(blocked_spawn_error(
            ctx.teammate_id.as_deref(),
            "unknown",
            &normalized,
            "missing harness provider identifier",
        ));
    };

    let Some(kind) = Kind::parse(provider_id) else {
        return Err(blocked_spawn_error(
            ctx.teammate_id.as_deref(),
            provider_id,
            &normalized,
            "unrecognized harness provider",
        ));
    };

    let Some(spec) = enforcement_spec(kind) else {
        return Err(blocked_spawn_error(
            ctx.teammate_id.as_deref(),
            provider_id,
            &normalized,
            "unclassified harness provider",
        ));
    };

    let root = ctx
        .isolated_config_root
        .clone()
        .unwrap_or_else(|| PathBuf::from("teammates-mcp"));

    match kind {
        Kind::Claude => {
            let mut patterns = BTreeSet::new();
            for server in &normalized {
                patterns.insert(claude_disallowed_tool_pattern(server));
            }
            let mut append_args = Vec::new();
            for pattern in patterns {
                if !has_flag_pair(existing_args, "--disallowedTools", &pattern) {
                    append_args.push("--disallowedTools".to_string());
                    append_args.push(pattern);
                }
            }
            Ok(McpEnforcementPlan {
                mode: Some(EnforcementMode::Native),
                append_args,
                ..Default::default()
            })
        }
        Kind::Codex => {
            // EXTERNAL(Codex CLI): `-c mcp_servers.<name>.enabled=false` fails on dotted server
            // names and unconfigured servers; inline-table TOML keys (`mcp_servers={"<name>"={enabled=false}}`)
            // handle dots/spaces/hyphens across stdio and HTTP transports.
            let target_servers: BTreeSet<String> = match &ctx.configured_codex_servers {
                Some(configured) => normalized
                    .iter()
                    .filter(|name| configured.contains(*name))
                    .cloned()
                    .collect(),
                None => normalized,
            };
            let mut append_args = Vec::new();
            if !target_servers.is_empty() {
                let override_arg = codex_inline_disable_override(&target_servers);
                if !has_flag_pair(existing_args, "-c", &override_arg) {
                    append_args.push("-c".to_string());
                    append_args.push(override_arg);
                }
            }
            Ok(McpEnforcementPlan {
                mode: Some(EnforcementMode::Native),
                append_args,
                ..Default::default()
            })
        }
        Kind::OpenCode => {
            let content = build_opencode_config_content(
                ctx.existing_opencode_config.as_deref(),
                &normalized,
            )?;
            Ok(McpEnforcementPlan {
                mode: Some(EnforcementMode::Native),
                extra_env: vec![("OPENCODE_CONFIG_CONTENT".to_string(), content)],
                ..Default::default()
            })
        }
        Kind::Devin => {
            let digest = isolated_digest(
                "devin",
                &normalized,
                if ctx.devin_ask_edits { "ask" } else { "std" },
            );
            let path = root
                .join("devin")
                .join(format!("mcp-enforce-{digest}.json"));
            let denied_servers: Vec<String> = normalized.into_iter().collect();
            Ok(McpEnforcementPlan {
                mode: Some(EnforcementMode::IsolatedConfig),
                prepend_args: vec!["--config".to_string(), path.to_string_lossy().into_owned()],
                isolated_config: Some(IsolatedConfigPlan::DevinConfigFile {
                    path,
                    denied_servers,
                    ask_edits: ctx.devin_ask_edits,
                }),
                ..Default::default()
            })
        }
        Kind::Cursor | Kind::Grok | Kind::Kimi | Kind::Minimax | Kind::Fx | Kind::Pi => {
            let (env_names, config_rel_path, format, project_rel_path) = isolated_dir_spec(kind)
                .ok_or_else(|| {
                    blocked_spawn_error(
                        ctx.teammate_id.as_deref(),
                        kind.id(),
                        &normalized,
                        "missing isolated config specification",
                    )
                })?;
            let digest = isolated_digest(
                kind.id(),
                &normalized,
                ctx.teammate_id.as_deref().unwrap_or("default"),
            );
            let dir = root.join(kind.id()).join(format!("mcp-enforce-{digest}"));
            let mut extra_env = Vec::with_capacity(env_names.len());
            let mut env_vars = Vec::with_capacity(env_names.len());
            for env_name in env_names {
                extra_env.push(((*env_name).to_string(), dir.to_string_lossy().into_owned()));
                env_vars.push((*env_name, dir.clone()));
            }
            Ok(McpEnforcementPlan {
                mode: Some(EnforcementMode::IsolatedConfig),
                extra_env,
                isolated_config: Some(IsolatedConfigPlan::EnvConfigDir {
                    env_vars,
                    config_rel_path,
                    format,
                    denied_servers: normalized.into_iter().collect(),
                    project_rel_path,
                }),
                ..Default::default()
            })
        }
        Kind::Omp
        | Kind::Hermes
        | Kind::Antigravity
        | Kind::Commandcode
        | Kind::Alysis
        | Kind::Stepcode
        | Kind::Codebuddy => Err(blocked_spawn_error(
            ctx.teammate_id.as_deref(),
            kind.id(),
            &normalized,
            spec.mechanism,
        )),
    }
}

fn is_denied_key(key: &str, denied_set: &BTreeSet<String>) -> bool {
    if denied_set.contains(key) {
        return true;
    }
    key.split('#')
        .next()
        .map(str::trim)
        .is_some_and(|base| denied_set.contains(base))
}

pub fn filter_json_mcp_servers(raw: &str, denied_servers: &[String]) -> Result<String, String> {
    let denied_set = normalize_denied_servers(denied_servers)?;
    let mut root = parse_jsonc_object(raw, "MCP JSON config")?;
    if let Some(servers_value) = root.get_mut("mcpServers") {
        let servers = servers_value
            .as_object_mut()
            .ok_or_else(|| "MCP JSON config `mcpServers` must be an object".to_string())?;
        servers.retain(|key, _| !is_denied_key(key, &denied_set));
    }
    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

pub fn filter_toml_mcp_servers(raw: &str, denied_servers: &[String]) -> Result<String, String> {
    let denied_set = normalize_denied_servers(denied_servers)?;
    if raw.trim().is_empty() {
        return Ok(String::new());
    }
    let mut root: toml::Value =
        toml::from_str(raw).map_err(|e| format!("MCP TOML config is not valid TOML: {e}"))?;
    let table = root
        .as_table_mut()
        .ok_or_else(|| "MCP TOML config must be a table".to_string())?;
    if let Some(servers_value) = table.get_mut("mcp_servers") {
        let servers = servers_value
            .as_table_mut()
            .ok_or_else(|| "MCP TOML config `mcp_servers` must be a table".to_string())?;
        servers.retain(|key, _| !is_denied_key(key, &denied_set));
    }
    toml::to_string_pretty(&root).map_err(|e| e.to_string())
}

// EXTERNAL(Devin CLI): Devin's `--config` replaces `~/.config/devin/config.json`, and
// `permissions.deny` overrides workspace/imported MCP tools with highest priority.
pub fn build_devin_enforced_config(
    user_config: Option<&str>,
    denied_servers: &[String],
    ask_edits: bool,
) -> Result<String, String> {
    let denied_set = normalize_denied_servers(denied_servers)?;
    let mut root = match user_config.map(str::trim).filter(|s| !s.is_empty()) {
        Some(text) => parse_jsonc_object(text, "Devin config.json")?,
        None => json!({}),
    };
    let object = root
        .as_object_mut()
        .ok_or_else(|| "Devin config.json must be a JSON object".to_string())?;
    if let Some(servers_value) = object.get_mut("mcpServers") {
        let servers = servers_value
            .as_object_mut()
            .ok_or_else(|| "Devin config.json `mcpServers` must be an object".to_string())?;
        servers.retain(|key, _| !is_denied_key(key, &denied_set));
    }
    let permissions = object
        .entry("permissions".to_string())
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| "Devin config.json `permissions` must be an object".to_string())?;
    if ask_edits {
        let ask = permissions
            .entry("ask".to_string())
            .or_insert_with(|| json!([]))
            .as_array_mut()
            .ok_or_else(|| "Devin config.json `permissions.ask` must be a list".to_string())?;
        if !ask
            .iter()
            .any(|rule| rule.as_str() == Some(crate::devin_config::ASK_EDITS_RULE))
        {
            ask.push(json!(crate::devin_config::ASK_EDITS_RULE));
        }
    }
    let deny = permissions
        .entry("deny".to_string())
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| "Devin config.json `permissions.deny` must be a list".to_string())?;
    for server in &denied_set {
        let sanitized = claude_disallowed_tool_pattern(server);
        if !deny
            .iter()
            .any(|rule| rule.as_str() == Some(sanitized.as_str()))
        {
            deny.push(json!(sanitized));
        }
        let raw_pattern = format!("mcp__{server}__*");
        if raw_pattern != sanitized
            && !deny
                .iter()
                .any(|rule| rule.as_str() == Some(raw_pattern.as_str()))
        {
            deny.push(json!(raw_pattern));
        }
    }
    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

fn collect_config_server_keys(
    path: &Path,
    format: ConfigFileFormat,
) -> Result<Option<BTreeSet<String>>, String> {
    let raw = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => {
            return Err(format!(
                "Could not read MCP config {} while verifying ACL isolation: {err}",
                path.display()
            ));
        }
    };
    let mut keys = BTreeSet::new();
    match format {
        ConfigFileFormat::JsonMcpServers => {
            let root = parse_jsonc_object(&raw, &path.display().to_string())?;
            if let Some(servers_val) = root.get("mcpServers") {
                let servers = servers_val.as_object().ok_or_else(|| {
                    format!("{} has a non-object `mcpServers` field", path.display())
                })?;
                for key in servers.keys() {
                    keys.insert(key.clone());
                }
            }
        }
        ConfigFileFormat::TomlMcpServers => {
            if !raw.trim().is_empty() {
                let root: toml::Value = toml::from_str(&raw)
                    .map_err(|e| format!("{} is not valid TOML: {e}", path.display()))?;
                if let Some(servers_val) = root.get("mcp_servers") {
                    let servers = servers_val.as_table().ok_or_else(|| {
                        format!("{} has a non-table `mcp_servers` field", path.display())
                    })?;
                    for key in servers.keys() {
                        keys.insert(key.clone());
                    }
                }
            }
        }
    }
    Ok(Some(keys))
}

pub fn check_project_config_conflict(
    workdir: &Path,
    home: Option<&Path>,
    project_rel_path: &str,
    format: ConfigFileFormat,
    denied_servers: &[String],
    provider: &str,
    teammate_label: &str,
) -> Result<(), String> {
    let denied_set = normalize_denied_servers(denied_servers)?;
    if denied_set.is_empty() {
        return Ok(());
    }
    for dir in workdir.ancestors() {
        if home.is_some_and(|h| dir == h) {
            break;
        }
        let candidate = dir.join(project_rel_path);
        if let Some(keys) = collect_config_server_keys(&candidate, format)? {
            let conflicts: Vec<String> = keys
                .into_iter()
                .filter(|key| is_denied_key(key, &denied_set))
                .collect();
            if !conflicts.is_empty() {
                return Err(format!(
                    "Refused spawn for teammate '{teammate_label}' on harness '{provider}': project MCP config {} defines denied server(s) [{}], which cannot be isolated via user config directory overrides. Switch to Claude, Codex, OpenCode, or Devin, or remove the denied server from the project config.",
                    candidate.display(),
                    conflicts.join(", ")
                ));
            }
        }
        if dir.join(".git").exists() {
            break;
        }
    }
    Ok(())
}

fn discover_codex_configured_servers(
    account_profile_dir: Option<&Path>,
    workdir: &Path,
    home: Option<&Path>,
) -> Result<BTreeSet<String>, String> {
    let mut configured = BTreeSet::new();
    let mut paths = Vec::new();
    if let Some(profile_dir) = account_profile_dir {
        paths.push(profile_dir.join("config.toml"));
    } else if let Some(env_dir) = std::env::var_os("CODEX_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
    {
        paths.push(env_dir.join("config.toml"));
    } else if let Some(home_dir) = home {
        paths.push(home_dir.join(".codex").join("config.toml"));
    }
    #[cfg(unix)]
    {
        let system_config = PathBuf::from("/etc/codex/config.toml");
        if system_config.is_file() {
            paths.push(system_config);
        }
    }
    for dir in workdir.ancestors() {
        if home.is_some_and(|h| dir == h) {
            break;
        }
        paths.push(dir.join(".codex").join("config.toml"));
        if dir.join(".git").exists() {
            break;
        }
    }
    for path in paths {
        if let Some(keys) = collect_config_server_keys(&path, ConfigFileFormat::TomlMcpServers)? {
            configured.extend(keys);
        }
    }
    Ok(configured)
}

fn default_provider_home(kind: Kind, home: Option<&Path>) -> Option<PathBuf> {
    let env_lookup = |key: &str| {
        std::env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    match kind {
        Kind::Cursor => env_lookup("CURSOR_CONFIG_DIR").or_else(|| home.map(|h| h.join(".cursor"))),
        Kind::Grok => env_lookup("GROK_HOME").or_else(|| home.map(|h| h.join(".grok"))),
        Kind::Kimi => env_lookup("KIMI_CODE_HOME").or_else(|| home.map(|h| h.join(".kimi-code"))),
        Kind::Minimax => env_lookup("MINIMAX_DATA_DIR")
            .or_else(|| env_lookup("MAVIS_DATA_DIR"))
            .or_else(|| home.map(|h| h.join(".minimax"))),
        Kind::Fx => env_lookup("FX_HOME").or_else(|| home.map(|h| h.join(".fx"))),
        Kind::Pi => {
            env_lookup("PI_CODING_AGENT_DIR").or_else(|| home.map(|h| h.join(".pi").join("agent")))
        }
        _ => None,
    }
}

fn write_file_atomic(path: &Path, contents: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid config output path: {}", path.display()))?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    let temp = parent.join(format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("mcp-enforce"),
        uuid::Uuid::new_v4()
    ));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let write_res = options
        .open(&temp)
        .and_then(|mut file| {
            file.write_all(contents.as_bytes())?;
            file.sync_all()
        })
        .and_then(|()| std::fs::rename(&temp, path));
    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("Could not write {}: {err}", path.display()));
    }
    Ok(())
}

fn link_or_copy_sibling(src: &Path, dst: &Path) -> Result<(), String> {
    if dst.exists() || dst.symlink_metadata().is_ok() {
        let meta = std::fs::symlink_metadata(dst)
            .map_err(|e| format!("Could not inspect {}: {e}", dst.display()))?;
        if meta.file_type().is_symlink() || meta.is_file() {
            std::fs::remove_file(dst)
                .map_err(|e| format!("Could not refresh {}: {e}", dst.display()))?;
        } else {
            std::fs::remove_dir_all(dst)
                .map_err(|e| format!("Could not refresh {}: {e}", dst.display()))?;
        }
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(src, dst)
            .map_err(|e| format!("Could not link {} -> {}: {e}", src.display(), dst.display()))
    }
    #[cfg(not(unix))]
    {
        if src.is_file() {
            std::fs::copy(src, dst)
                .map(|_| ())
                .map_err(|e| format!("Could not copy {} -> {}: {e}", src.display(), dst.display()))
        } else {
            Ok(())
        }
    }
}

pub fn materialize_isolated_dir(
    source_home: Option<&Path>,
    target_dir: &Path,
    config_rel_path: &str,
    format: ConfigFileFormat,
    denied_servers: &[String],
) -> Result<(), String> {
    std::fs::create_dir_all(target_dir)
        .map_err(|e| format!("Could not create {}: {e}", target_dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(target_dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Could not secure {}: {e}", target_dir.display()))?;
    }

    if let Some(src_dir) = source_home.filter(|p| p.is_dir()) {
        let entries = std::fs::read_dir(src_dir)
            .map_err(|e| format!("Could not read {}: {e}", src_dir.display()))?;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name();
            if name.to_string_lossy() == config_rel_path {
                continue;
            }
            link_or_copy_sibling(&entry.path(), &target_dir.join(&name))?;
        }
    }

    let source_config = source_home.map(|h| h.join(config_rel_path));
    let filtered = match source_config {
        Some(ref path) if path.is_file() => {
            let raw = std::fs::read_to_string(path)
                .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
            match format {
                ConfigFileFormat::JsonMcpServers => filter_json_mcp_servers(&raw, denied_servers)?,
                ConfigFileFormat::TomlMcpServers => filter_toml_mcp_servers(&raw, denied_servers)?,
            }
        }
        _ => match format {
            ConfigFileFormat::JsonMcpServers => "{\n  \"mcpServers\": {}\n}\n".to_string(),
            ConfigFileFormat::TomlMcpServers => String::new(),
        },
    };
    write_file_atomic(&target_dir.join(config_rel_path), &filtered)
}

pub(crate) fn prepare_spawn_enforcement(
    app: &AppHandle,
    session_id: &str,
    provider: Option<&str>,
    existing_args: &[String],
    workdir: &Path,
    account_profile_dir: Option<&Path>,
    devin_ask_edits: bool,
) -> Result<McpEnforcementPlan, String> {
    let Some((teammate_id, denied)) =
        crate::teammates_mcp_acl::resolve_denied_servers_for_session(app, session_id)?
    else {
        return Ok(McpEnforcementPlan::default());
    };
    if denied.is_empty() {
        return Ok(McpEnforcementPlan::default());
    }

    let home = dirs_home().map(PathBuf::from);
    let isolated_root = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("teammates-mcp");

    let configured_codex_servers = if provider == Some("codex") {
        Some(discover_codex_configured_servers(
            account_profile_dir,
            workdir,
            home.as_deref(),
        )?)
    } else {
        None
    };

    let existing_opencode_config = if provider == Some("opencode") && account_profile_dir.is_none()
    {
        std::env::var("OPENCODE_CONFIG_CONTENT").ok()
    } else {
        None
    };

    let ctx = PlanContext {
        teammate_id: Some(teammate_id.clone()),
        existing_opencode_config,
        configured_codex_servers,
        devin_ask_edits,
        isolated_config_root: Some(isolated_root),
    };
    let plan = plan_mcp_enforcement(provider, &denied, existing_args, &ctx)?;

    if let Some(ref isolated) = plan.isolated_config {
        match isolated {
            IsolatedConfigPlan::DevinConfigFile {
                path,
                denied_servers,
                ask_edits,
            } => {
                let user_cfg = crate::devin_config::read_user_config()?;
                let merged =
                    build_devin_enforced_config(user_cfg.as_deref(), denied_servers, *ask_edits)?;
                write_file_atomic(path, &merged)?;
            }
            IsolatedConfigPlan::EnvConfigDir {
                env_vars,
                config_rel_path,
                format,
                denied_servers,
                project_rel_path,
            } => {
                let kind = provider
                    .and_then(Kind::parse)
                    .ok_or_else(|| "Unrecognized isolated harness provider".to_string())?;
                check_project_config_conflict(
                    workdir,
                    home.as_deref(),
                    project_rel_path,
                    *format,
                    denied_servers,
                    kind.id(),
                    &teammate_id,
                )?;
                let target_dir = env_vars
                    .first()
                    .map(|(_, dir)| dir.as_path())
                    .ok_or_else(|| "Missing isolated directory path".to_string())?;
                let source_home = account_profile_dir
                    .map(Path::to_path_buf)
                    .or_else(|| default_provider_home(kind, home.as_deref()));
                materialize_isolated_dir(
                    source_home.as_deref(),
                    target_dir,
                    config_rel_path,
                    *format,
                    denied_servers,
                )?;
            }
        }
    }

    Ok(plan)
}

pub fn apply_enforcement_to_command(cmd: &mut Command, plan: &McpEnforcementPlan) {
    if !plan.append_args.is_empty() {
        cmd.args(&plan.append_args);
    }
    for (key, value) in &plan.extra_env {
        cmd.env(key, value);
    }
}

// EXTERNAL(OpenCode): OpenCode v2 runs a shared background service (`opencode service start`)
// launched via `harness_exec`, which cannot inherit per-teammate `OPENCODE_CONFIG_CONTENT`.
pub fn exec_invokes_shared_daemon(provider: Option<&str>, args: &[String]) -> bool {
    if provider != Some("opencode") {
        return false;
    }
    matches!(
        args.iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .as_slice(),
        ["service", "status"] | ["service", "start"] | ["service", "get", "password"] | ["reload"]
    )
}

pub(crate) fn validate_shared_daemon_session(
    app: &AppHandle,
    session_id: &str,
) -> Result<(), String> {
    let sid = session_id.trim();
    if sid.is_empty() {
        return Ok(());
    }
    let Some((teammate_id, denied)) =
        crate::teammates_mcp_acl::resolve_denied_servers_for_session(app, sid)?
    else {
        return Ok(());
    };
    if denied.is_empty() {
        return Ok(());
    }
    let normalized = normalize_denied_servers(&denied)?;
    if normalized.is_empty() {
        return Ok(());
    }
    Err(blocked_spawn_error(
        Some(&teammate_id),
        "opencode (v2 shared service)",
        &normalized,
        "OpenCode v2 shared background service cannot apply per-teammate OPENCODE_CONFIG_CONTENT overrides; use OpenCode v1 or switch harness",
    ))
}

#[tauri::command]
pub fn teammates_mcp_enforcement_info() -> Vec<McpEnforcementInfo> {
    enforcement_info_list()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn sample_denied() -> Vec<String> {
        vec![
            "my-server".into(),
            "my.server".into(),
            "My Server".into(),
            "github#account-work".into(),
        ]
    }

    #[test]
    fn classifies_every_kind_in_provider_registry() {
        assert_eq!(ENFORCEMENT_SPECS.len(), Kind::ALL.len());
        let mut seen = BTreeSet::new();
        for kind in Kind::ALL {
            let spec = enforcement_spec(kind)
                .unwrap_or_else(|| panic!("Missing enforcement spec for {}", kind.id()));
            assert_eq!(spec.kind, kind);
            assert_eq!(spec.provider, kind.id());
            assert!(!spec.mechanism.trim().is_empty());
            assert!(!spec.source.trim().is_empty());
            assert!(!spec.checked_date.trim().is_empty());
            assert!(seen.insert(kind.id()));
        }
        let info = enforcement_info_list();
        assert_eq!(info.len(), Kind::ALL.len());
        let serialized = serde_json::to_value(&info).unwrap();
        let rows = serialized.as_array().unwrap();
        assert!(rows
            .iter()
            .any(|r| r["provider"] == "claude" && r["mode"] == "native"));
        assert!(rows
            .iter()
            .any(|r| r["provider"] == "devin" && r["mode"] == "isolated-config"));
        assert!(rows
            .iter()
            .any(|r| r["provider"] == "omp" && r["mode"] == "blocked"));
    }

    #[test]
    fn maps_server_names_before_account_suffix_cleanly() {
        assert_eq!(
            extract_base_server_name("my-server").unwrap().as_deref(),
            Some("my-server")
        );
        assert_eq!(
            extract_base_server_name("my.server").unwrap().as_deref(),
            Some("my.server")
        );
        assert_eq!(
            extract_base_server_name("My Server").unwrap().as_deref(),
            Some("My Server")
        );
        assert_eq!(
            extract_base_server_name("github#account-work")
                .unwrap()
                .as_deref(),
            Some("github")
        );
        assert_eq!(
            extract_base_server_name("my.server#account-prod")
                .unwrap()
                .as_deref(),
            Some("my.server")
        );
        assert_eq!(
            extract_base_server_name("My Server#account-team")
                .unwrap()
                .as_deref(),
            Some("My Server")
        );
        assert_eq!(extract_base_server_name("   ").unwrap(), None);
        assert!(extract_base_server_name("bad\nname").is_err());
    }

    #[test]
    fn claude_native_plan_emits_sanitized_disallowed_tools_flags() {
        let plan = plan_mcp_enforcement(
            Some("claude"),
            &sample_denied(),
            &["--output-format".into(), "stream-json".into()],
            &PlanContext::default(),
        )
        .unwrap();
        assert_eq!(plan.mode, Some(EnforcementMode::Native));
        assert!(plan.prepend_args.is_empty());
        assert!(plan.extra_env.is_empty());
        assert_eq!(
            plan.append_args,
            vec![
                "--disallowedTools",
                "mcp__My_Server__*",
                "--disallowedTools",
                "mcp__github__*",
                "--disallowedTools",
                "mcp__my-server__*",
                "--disallowedTools",
                "mcp__my_server__*",
            ]
        );
    }

    #[test]
    fn codex_native_plan_emits_toml_inline_table_override_for_all_name_forms() {
        let plan = plan_mcp_enforcement(
            Some("codex"),
            &sample_denied(),
            &["app-server".into()],
            &PlanContext::default(),
        )
        .unwrap();
        assert_eq!(plan.mode, Some(EnforcementMode::Native));
        assert!(plan.prepend_args.is_empty());
        assert!(plan.extra_env.is_empty());
        assert_eq!(
            plan.append_args,
            vec![
                "-c",
                r#"mcp_servers={"My Server"={enabled=false},"github"={enabled=false},"my-server"={enabled=false},"my.server"={enabled=false}}"#,
            ]
        );
    }

    #[test]
    fn codex_native_plan_intersects_configured_servers_when_known() {
        let mut configured = BTreeSet::new();
        configured.insert("github".into());
        configured.insert("my.server".into());
        let ctx = PlanContext {
            configured_codex_servers: Some(configured),
            ..Default::default()
        };
        let plan = plan_mcp_enforcement(
            Some("codex"),
            &sample_denied(),
            &["app-server".into()],
            &ctx,
        )
        .unwrap();
        assert_eq!(
            plan.append_args,
            vec![
                "-c",
                r#"mcp_servers={"github"={enabled=false},"my.server"={enabled=false}}"#,
            ]
        );
    }

    #[test]
    fn opencode_native_plan_merges_opencode_config_content_env() {
        let ctx = PlanContext {
            existing_opencode_config: Some(
                r#"{"theme":"dark","mcp":{"allowed":{"enabled":true}}}"#.into(),
            ),
            ..Default::default()
        };
        let plan =
            plan_mcp_enforcement(Some("opencode"), &sample_denied(), &["serve".into()], &ctx)
                .unwrap();
        assert_eq!(plan.mode, Some(EnforcementMode::Native));
        assert!(plan.append_args.is_empty());
        assert_eq!(plan.extra_env.len(), 1);
        assert_eq!(plan.extra_env[0].0, "OPENCODE_CONFIG_CONTENT");
        let parsed: Value = serde_json::from_str(&plan.extra_env[0].1).unwrap();
        assert_eq!(parsed["theme"], "dark");
        assert_eq!(parsed["mcp"]["allowed"]["enabled"], true);
        assert_eq!(parsed["mcp"]["github"]["enabled"], false);
        assert_eq!(parsed["mcp"]["my-server"]["enabled"], false);
        assert_eq!(parsed["mcp"]["my.server"]["enabled"], false);
        assert_eq!(parsed["mcp"]["My Server"]["enabled"], false);

        let mut cmd = Command::new("opencode");
        apply_enforcement_to_command(&mut cmd, &plan);
        let applied = cmd
            .get_envs()
            .find(|(k, _)| k.to_string_lossy() == "OPENCODE_CONFIG_CONTENT")
            .and_then(|(_, v)| v.map(|s| s.to_string_lossy().into_owned()));
        assert_eq!(applied.as_deref(), Some(plan.extra_env[0].1.as_str()));
    }

    #[test]
    fn devin_isolated_config_plan_prepends_config_and_merges_ask_edits() {
        let ctx = PlanContext {
            devin_ask_edits: true,
            isolated_config_root: Some(PathBuf::from("/tmp/vg-mcp")),
            ..Default::default()
        };
        let plan =
            plan_mcp_enforcement(Some("devin"), &sample_denied(), &["acp".into()], &ctx).unwrap();
        assert_eq!(plan.mode, Some(EnforcementMode::IsolatedConfig));
        assert_eq!(plan.prepend_args.len(), 2);
        assert_eq!(plan.prepend_args[0], "--config");
        assert!(
            PathBuf::from(&plan.prepend_args[1])
                .starts_with(PathBuf::from("/tmp/vg-mcp").join("devin")),
            "unexpected config path: {}",
            plan.prepend_args[1]
        );
        assert!(matches!(
            plan.isolated_config,
            Some(IsolatedConfigPlan::DevinConfigFile {
                ask_edits: true,
                ..
            })
        ));

        let merged = build_devin_enforced_config(
            Some(
                r#"{
                    "theme_mode": "dark",
                    "mcpServers": {
                        "github": { "command": "npx" },
                        "my.server": { "command": "npx" },
                        "allowed": { "command": "npx" }
                    },
                    "permissions": {
                        "allow": ["mcp__allowed__*"],
                        "deny": ["Write(.env)"]
                    }
                }"#,
            ),
            &[
                "My Server".into(),
                "github".into(),
                "my-server".into(),
                "my.server".into(),
            ],
            true,
        )
        .unwrap();
        let val: Value = serde_json::from_str(&merged).unwrap();
        assert!(val["mcpServers"].get("github").is_none());
        assert!(val["mcpServers"].get("my.server").is_none());
        assert!(val["mcpServers"].get("allowed").is_some());
        let deny = val["permissions"]["deny"].as_array().unwrap();
        assert!(deny.iter().any(|v| v.as_str() == Some("mcp__github__*")));
        assert!(deny.iter().any(|v| v.as_str() == Some("mcp__my-server__*")));
        assert!(deny.iter().any(|v| v.as_str() == Some("mcp__my_server__*")));
        assert!(deny.iter().any(|v| v.as_str() == Some("mcp__My_Server__*")));
        let ask = val["permissions"]["ask"].as_array().unwrap();
        assert!(ask.iter().any(|v| v.as_str() == Some("Write(**)")));
    }

    #[test]
    fn isolated_config_harnesses_emit_expected_env_vars_and_filter_configs() {
        let cases: &[(&str, &[&str], &str, ConfigFileFormat)] = &[
            (
                "cursor",
                &["CURSOR_CONFIG_DIR"],
                "mcp.json",
                ConfigFileFormat::JsonMcpServers,
            ),
            (
                "grok",
                &["GROK_HOME"],
                "config.toml",
                ConfigFileFormat::TomlMcpServers,
            ),
            (
                "kimi",
                &["KIMI_CODE_HOME"],
                "mcp.json",
                ConfigFileFormat::JsonMcpServers,
            ),
            (
                "minimax",
                &["MINIMAX_DATA_DIR", "MAVIS_DATA_DIR"],
                "mcp.json",
                ConfigFileFormat::JsonMcpServers,
            ),
            (
                "fx",
                &["FX_HOME"],
                "mcp.json",
                ConfigFileFormat::JsonMcpServers,
            ),
            (
                "pi",
                &["PI_CODING_AGENT_DIR"],
                "mcp.json",
                ConfigFileFormat::JsonMcpServers,
            ),
        ];
        let ctx = PlanContext {
            isolated_config_root: Some(PathBuf::from("/tmp/vg-iso")),
            ..Default::default()
        };
        for (provider, expected_envs, expected_rel, expected_fmt) in cases {
            let plan =
                plan_mcp_enforcement(Some(provider), &sample_denied(), &["acp".into()], &ctx)
                    .unwrap_or_else(|e| panic!("{provider} failed: {e}"));
            assert_eq!(
                plan.mode,
                Some(EnforcementMode::IsolatedConfig),
                "{provider}"
            );
            let keys: Vec<&str> = plan.extra_env.iter().map(|(k, _)| k.as_str()).collect();
            assert_eq!(keys, *expected_envs, "{provider}");
            for (_, val) in &plan.extra_env {
                assert!(
                    PathBuf::from(val).starts_with(PathBuf::from("/tmp/vg-iso").join(provider)),
                    "{provider}: unexpected env dir {val}"
                );
            }
            match plan.isolated_config {
                Some(IsolatedConfigPlan::EnvConfigDir {
                    config_rel_path,
                    format,
                    ..
                }) => {
                    assert_eq!(config_rel_path, *expected_rel);
                    assert_eq!(format, *expected_fmt);
                }
                other => panic!("unexpected isolated_config for {provider}: {other:?}"),
            }
        }

        let filtered_json = filter_json_mcp_servers(
            r#"{"mcpServers":{"my-server":{"command":"a"},"my.server":{"command":"b"},"My Server":{"command":"c"},"github":{"command":"d"},"allowed":{"command":"e"}}}"#,
            &[
                "My Server".into(),
                "github".into(),
                "my-server".into(),
                "my.server".into(),
            ],
        )
        .unwrap();
        let val: Value = serde_json::from_str(&filtered_json).unwrap();
        assert_eq!(val["mcpServers"].as_object().unwrap().len(), 1);
        assert!(val["mcpServers"].get("allowed").is_some());

        let filtered_toml = filter_toml_mcp_servers(
            r#"
model = "grok-4"
[mcp_servers.my-server]
command = "a"
[mcp_servers."my.server"]
command = "b"
[mcp_servers."My Server"]
command = "c"
[mcp_servers.github]
command = "d"
[mcp_servers.allowed]
command = "e"
"#,
            &[
                "My Server".into(),
                "github".into(),
                "my-server".into(),
                "my.server".into(),
            ],
        )
        .unwrap();
        let parsed: toml::Value = toml::from_str(&filtered_toml).unwrap();
        assert_eq!(parsed["model"].as_str(), Some("grok-4"));
        let servers = parsed["mcp_servers"].as_table().unwrap();
        assert_eq!(servers.len(), 1);
        assert!(servers.contains_key("allowed"));
    }

    #[test]
    fn materializes_isolated_dir_without_mutating_user_source_config() {
        let base =
            std::env::temp_dir().join(format!("vibegrid-mcp-iso-dir-{}", uuid::Uuid::new_v4()));
        let src = base.join("src");
        let dst = base.join("dst");
        std::fs::create_dir_all(&src).unwrap();
        let orig = r#"{"mcpServers":{"github":{"command":"npx"},"allowed":{"command":"node"}}}"#;
        std::fs::write(src.join("mcp.json"), orig).unwrap();
        std::fs::write(src.join("auth.json"), r#"{"token":"keep-me"}"#).unwrap();

        materialize_isolated_dir(
            Some(&src),
            &dst,
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            &["github#account-work".into()],
        )
        .unwrap();

        assert_eq!(std::fs::read_to_string(src.join("mcp.json")).unwrap(), orig);
        let isolated: Value =
            serde_json::from_str(&std::fs::read_to_string(dst.join("mcp.json")).unwrap()).unwrap();
        assert!(isolated["mcpServers"].get("github").is_none());
        assert!(isolated["mcpServers"].get("allowed").is_some());
        assert_eq!(
            std::fs::read_to_string(dst.join("auth.json")).unwrap(),
            r#"{"token":"keep-me"}"#
        );

        std::fs::write(src.join("mcp.json"), "{broken-json").unwrap();
        assert!(materialize_isolated_dir(
            Some(&src),
            &dst,
            "mcp.json",
            ConfigFileFormat::JsonMcpServers,
            &["github".into()],
        )
        .is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn blocked_harnesses_fail_closed_with_denied_list_and_allow_when_empty() {
        let blocked = [
            "omp",
            "hermes",
            "antigravity",
            "commandcode",
            "alysis",
            "stepcode",
            "codebuddy",
        ];
        let ctx = PlanContext {
            teammate_id: Some("tm-docs".into()),
            ..Default::default()
        };
        for provider in blocked {
            let allowed = plan_mcp_enforcement(Some(provider), &[], &["acp".into()], &ctx).unwrap();
            assert_eq!(allowed, McpEnforcementPlan::default());

            let err = plan_mcp_enforcement(
                Some(provider),
                &["github#account-work".into()],
                &["acp".into()],
                &ctx,
            )
            .unwrap_err();
            assert!(err.contains("tm-docs"), "error must name teammate: {err}");
            assert!(err.contains(provider), "error must name harness: {err}");
            assert!(
                err.contains("claude"),
                "error must list enforceable harnesses: {err}"
            );
            assert!(
                err.contains("codex"),
                "error must list enforceable harnesses: {err}"
            );
            assert!(
                err.contains("opencode"),
                "error must list enforceable harnesses: {err}"
            );
        }

        let unknown_err =
            plan_mcp_enforcement(Some("unknown-cli"), &["github".into()], &[], &ctx).unwrap_err();
        assert!(unknown_err.contains("unknown-cli"));

        let missing_err = plan_mcp_enforcement(None, &["github".into()], &[], &ctx).unwrap_err();
        assert!(missing_err.contains("tm-docs"));
    }

    #[test]
    fn project_config_conflict_fails_closed_for_isolated_config_harnesses() {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-mcp-proj-conflict-{}",
            uuid::Uuid::new_v4()
        ));
        let cursor_dir = root.join(".cursor");
        std::fs::create_dir_all(&cursor_dir).unwrap();
        std::fs::write(
            cursor_dir.join("mcp.json"),
            r#"{"mcpServers":{"github":{"command":"npx"}}}"#,
        )
        .unwrap();

        let err = check_project_config_conflict(
            &root,
            None,
            ".cursor/mcp.json",
            ConfigFileFormat::JsonMcpServers,
            &["github".into()],
            "cursor",
            "tm-docs",
        )
        .unwrap_err();
        assert!(err.contains("tm-docs"));
        assert!(err.contains("github"));
        assert!(err.contains("cursor"));

        assert!(check_project_config_conflict(
            &root,
            None,
            ".cursor/mcp.json",
            ConfigFileFormat::JsonMcpServers,
            &["linear".into()],
            "cursor",
            "tm-docs",
        )
        .is_ok());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn harness_exec_shared_daemon_detection_only_flags_opencode_service() {
        assert!(exec_invokes_shared_daemon(
            Some("opencode"),
            &["service".into(), "start".into()]
        ));
        assert!(exec_invokes_shared_daemon(
            Some("opencode"),
            &["service".into(), "status".into()]
        ));
        assert!(exec_invokes_shared_daemon(
            Some("opencode"),
            &["reload".into()]
        ));
        assert!(!exec_invokes_shared_daemon(
            Some("opencode"),
            &["--version".into()]
        ));
        assert!(!exec_invokes_shared_daemon(
            Some("claude"),
            &["--version".into()]
        ));
        assert!(!exec_invokes_shared_daemon(
            Some("devin"),
            &["auth".into(), "status".into()]
        ));
    }
}
