use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

use crate::crew_vault::{
    parse_secret_vault_ref, resolve_and_register, CliVaultResolver, VaultResolver,
};
use crate::session_store::SessionStore;
use crate::teammates_trace::{redact_secret_multiline, redact_secret_tokens};

pub const DEFAULT_BRIDGE_EVENTS: &[&str] = &["needs_approval", "task_failed"];
pub const VALID_BRIDGE_EVENTS: &[&str] = &["task_completed", "needs_approval", "task_failed"];
pub const DEFAULT_INBOUND_MAX_PER_HOUR: usize = 10;

const OUTBOUND_HTTP_TIMEOUT: Duration = Duration::from_secs(10);
const INBOUND_POLL_HTTP_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_OUTBOUND_RESPONSE_BYTES: u64 = 8 * 1024;
const MAX_INBOUND_RESPONSE_BYTES: u64 = 64 * 1024;
const MAX_OUTBOUND_BODY_CHARS: usize = 3500;
const MAX_INBOUND_TEXT_CHARS: usize = 2000;
const ONE_HOUR_MS: i64 = 3_600_000;

fn default_bridge_events() -> Vec<String> {
    DEFAULT_BRIDGE_EVENTS
        .iter()
        .map(|s| (*s).to_string())
        .collect()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn existing_columns(conn: &Connection, table: &str) -> rusqlite::Result<HashSet<String>> {
    let mut cols = HashSet::new();
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
    for name in rows.flatten() {
        cols.insert(name);
    }
    Ok(cols)
}

pub(crate) fn ensure_bridge_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS crew_messaging_bridges (
  bridge_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  target_teammate_id TEXT,
  webhook_ref TEXT,
  updated_at INTEGER NOT NULL
);
"#,
    )?;
    let cols = existing_columns(conn, "crew_messaging_bridges")?;
    let migrations: &[(&str, &str)] = &[
        (
            "events_json",
            "ALTER TABLE crew_messaging_bridges ADD COLUMN events_json TEXT NOT NULL DEFAULT '[\"needs_approval\",\"task_failed\"]'",
        ),
        (
            "telegram_chat_id",
            "ALTER TABLE crew_messaging_bridges ADD COLUMN telegram_chat_id TEXT",
        ),
        (
            "inbound_allowlist_json",
            "ALTER TABLE crew_messaging_bridges ADD COLUMN inbound_allowlist_json TEXT NOT NULL DEFAULT '[]'",
        ),
        (
            "last_sent_at",
            "ALTER TABLE crew_messaging_bridges ADD COLUMN last_sent_at INTEGER",
        ),
        (
            "last_error",
            "ALTER TABLE crew_messaging_bridges ADD COLUMN last_error TEXT",
        ),
    ];
    for (col_name, ddl) in migrations {
        if !cols.contains(*col_name) {
            conn.execute(ddl, [])?;
        }
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewBridgeConfig {
    pub bridge_id: String,
    pub platform: String,
    pub label: String,
    pub enabled: bool,
    pub target_teammate_id: Option<String>,
    pub webhook_ref: Option<String>,
    #[serde(default = "default_bridge_events")]
    pub events: Vec<String>,
    #[serde(default)]
    pub telegram_chat_id: Option<String>,
    #[serde(default)]
    pub inbound_allowlist: Vec<String>,
    #[serde(default)]
    pub last_sent_at: Option<i64>,
    #[serde(default)]
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutboundBridgeRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body_json: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeDeliveryOutcome {
    pub bridge_id: String,
    pub ok: bool,
    pub sent_at: Option<i64>,
    pub error: Option<String>,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct OutboundMessage<'a> {
    pub title: &'a str,
    pub body: &'a str,
}

#[cfg(test)]
#[derive(Clone, Copy, Debug)]
pub(crate) struct BridgeEventPayload<'a> {
    pub event_kind: &'a str,
    pub teammate_id: Option<&'a str>,
    pub title: &'a str,
    pub body: &'a str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InboundDecision {
    Accepted {
        chat_id: String,
        attributed_text: String,
    },
    RejectedNotAllowlisted,
    RejectedRateLimited,
    RejectedEmpty,
}

pub struct TelegramInboundGate {
    allowlist: HashSet<String>,
    max_per_hour: usize,
    timestamps_ms: VecDeque<i64>,
}

impl TelegramInboundGate {
    pub fn new(allowlist: &[String], max_per_hour: usize) -> Self {
        let normalized: HashSet<String> = allowlist
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Self {
            allowlist: normalized,
            max_per_hour: max_per_hour.max(1),
            timestamps_ms: VecDeque::new(),
        }
    }

    pub fn evaluate(&mut self, chat_id: &str, text: &str, now_ms: i64) -> InboundDecision {
        let clean_chat = chat_id.trim();
        let clean_text = text.trim();
        if clean_text.is_empty() {
            return InboundDecision::RejectedEmpty;
        }
        if self.allowlist.is_empty() || !self.allowlist.contains(clean_chat) {
            return InboundDecision::RejectedNotAllowlisted;
        }
        let cutoff = now_ms - ONE_HOUR_MS;
        while self.timestamps_ms.front().is_some_and(|&ts| ts < cutoff) {
            self.timestamps_ms.pop_front();
        }
        if self.timestamps_ms.len() >= self.max_per_hour {
            return InboundDecision::RejectedRateLimited;
        }
        self.timestamps_ms.push_back(now_ms);
        let safe_text = redact_secret_multiline(clean_text, MAX_INBOUND_TEXT_CHARS);
        InboundDecision::Accepted {
            chat_id: clean_chat.to_string(),
            attributed_text: format!("Received via Telegram from {clean_chat}: {safe_text}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedTelegramUpdate {
    pub chat_id: String,
    pub text: String,
}

pub fn parse_telegram_updates(
    body: &str,
) -> Result<(Option<i64>, Vec<ParsedTelegramUpdate>), String> {
    let root: serde_json::Value = serde_json::from_str(body)
        .map_err(|_| "Invalid Telegram getUpdates response".to_string())?;
    if !root.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Err("Telegram getUpdates returned ok=false".to_string());
    }
    let Some(items) = root.get("result").and_then(|v| v.as_array()) else {
        return Ok((None, Vec::new()));
    };
    let mut max_update_id: Option<i64> = None;
    let mut updates = Vec::new();
    for item in items {
        let Some(update_id) = item.get("update_id").and_then(|v| v.as_i64()) else {
            continue;
        };
        max_update_id = Some(match max_update_id {
            Some(prev) => prev.max(update_id),
            None => update_id,
        });
        let Some(msg) = item.get("message") else {
            continue;
        };
        let Some(text) = msg.get("text").and_then(|v| v.as_str()) else {
            continue;
        };
        let chat_id = match msg.get("chat").and_then(|c| c.get("id")) {
            Some(serde_json::Value::Number(n)) => n.to_string(),
            Some(serde_json::Value::String(s)) => s.trim().to_string(),
            _ => continue,
        };
        if chat_id.is_empty() {
            continue;
        }
        updates.push(ParsedTelegramUpdate {
            chat_id,
            text: text.to_string(),
        });
    }
    Ok((max_update_id, updates))
}

pub fn should_poll_telegram_inbound(cfg: &CrewBridgeConfig) -> bool {
    cfg.platform.eq_ignore_ascii_case("telegram")
        && cfg.enabled
        && cfg
            .webhook_ref
            .as_deref()
            .is_some_and(|r| !r.trim().is_empty())
        && cfg
            .target_teammate_id
            .as_deref()
            .is_some_and(|t| !t.trim().is_empty())
        && cfg.inbound_allowlist.iter().any(|id| !id.trim().is_empty())
}

fn format_outbound_text(title: &str, body: &str) -> String {
    let safe_title = redact_secret_multiline(title.trim(), 240);
    let safe_body = redact_secret_multiline(body.trim(), MAX_OUTBOUND_BODY_CHARS);
    match (safe_title.is_empty(), safe_body.is_empty()) {
        (true, true) => "VibeGrid Crew notification".to_string(),
        (false, true) => safe_title,
        (true, false) => safe_body,
        (false, false) => format!("{safe_title}\n\n{safe_body}"),
    }
}

fn validate_https_webhook_url(raw_secret: &str, platform_label: &str) -> Result<String, String> {
    let parsed = Url::parse(raw_secret.trim())
        .map_err(|_| format!("{platform_label} webhook must be a valid HTTPS URL"))?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err(format!("{platform_label} webhook URL must use HTTPS"));
    }
    Ok(parsed.to_string())
}

fn valid_telegram_bot_token(token: &str) -> bool {
    !token.is_empty()
        && !token.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | '\\')
        })
}

fn valid_whatsapp_phone_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn build_outbound_request(
    platform: &str,
    config: &CrewBridgeConfig,
    secret: &str,
    title: &str,
    body: &str,
) -> Result<OutboundBridgeRequest, String> {
    let message = format_outbound_text(title, body);
    let normalized = platform.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "slack" => {
            let url = validate_https_webhook_url(secret, "Slack")?;
            Ok(OutboundBridgeRequest {
                url,
                headers: vec![("Content-Type".into(), "application/json".into())],
                body_json: serde_json::json!({ "text": message }).to_string(),
            })
        }
        "discord" => {
            let url = validate_https_webhook_url(secret, "Discord")?;
            Ok(OutboundBridgeRequest {
                url,
                headers: vec![("Content-Type".into(), "application/json".into())],
                body_json: serde_json::json!({ "content": message }).to_string(),
            })
        }
        "telegram" => {
            let token = secret.trim();
            if !valid_telegram_bot_token(token) {
                return Err("Telegram bot token format is invalid".to_string());
            }
            let chat_id = config
                .telegram_chat_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Telegram bridge requires a chat ID".to_string())?;
            let url = format!("https://api.telegram.org/bot{token}/sendMessage");
            let parsed =
                Url::parse(&url).map_err(|_| "Telegram endpoint URL is invalid".to_string())?;
            if parsed.scheme() != "https" {
                return Err("Telegram endpoint must use HTTPS".to_string());
            }
            Ok(OutboundBridgeRequest {
                url,
                headers: vec![("Content-Type".into(), "application/json".into())],
                body_json: serde_json::json!({
                    "chat_id": chat_id,
                    "text": message,
                })
                .to_string(),
            })
        }
        "whatsapp" => {
            let token = secret.trim();
            if token.is_empty() || token.chars().any(char::is_control) {
                return Err("WhatsApp access token is invalid".to_string());
            }
            let raw_id = config
                .telegram_chat_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "WhatsApp bridge requires a phone number ID".to_string())?;
            let (phone_number_id, recipient) = match raw_id.split_once(':') {
                Some((left, right)) => (left.trim(), right.trim()),
                None => (raw_id, raw_id),
            };
            if !valid_whatsapp_phone_id(phone_number_id) {
                return Err("WhatsApp phone number ID is invalid".to_string());
            }
            if recipient.is_empty() || recipient.chars().any(char::is_control) {
                return Err("WhatsApp recipient phone is invalid".to_string());
            }
            let url = format!("https://graph.facebook.com/v20.0/{phone_number_id}/messages");
            Ok(OutboundBridgeRequest {
                url,
                headers: vec![
                    ("Content-Type".into(), "application/json".into()),
                    ("Authorization".into(), format!("Bearer {token}")),
                ],
                body_json: serde_json::json!({
                    "messaging_product": "whatsapp",
                    "to": recipient,
                    "type": "text",
                    "text": { "body": message },
                })
                .to_string(),
            })
        }
        _ => Err("Unsupported messaging bridge platform".to_string()),
    }
}

fn read_capped_response_text(response: ureq::Response, max_bytes: u64) -> String {
    let mut buf = Vec::new();
    let _ = response.into_reader().take(max_bytes).read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

fn send_outbound_https(req: &OutboundBridgeRequest) -> Result<(), String> {
    let parsed =
        Url::parse(&req.url).map_err(|_| "Bridge endpoint URL could not be parsed".to_string())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("Bridge delivery refused non-HTTPS endpoint".to_string());
    }
    let agent = ureq::AgentBuilder::new()
        .timeout(OUTBOUND_HTTP_TIMEOUT)
        .redirects(0)
        .build();
    let mut request = agent.post(&req.url);
    for (key, value) in &req.headers {
        request = request.set(key, value);
    }
    match request.send_string(&req.body_json) {
        Ok(response) => {
            let status = response.status();
            let snippet = read_capped_response_text(response, MAX_OUTBOUND_RESPONSE_BYTES);
            if status >= 300 {
                return Err(redact_secret_tokens(&format!(
                    "Bridge endpoint returned HTTP {status}: {snippet}"
                )));
            }
            Ok(())
        }
        Err(ureq::Error::Status(status, response)) => {
            let snippet = read_capped_response_text(response, MAX_OUTBOUND_RESPONSE_BYTES);
            let trimmed = snippet.trim();
            if trimmed.is_empty() {
                Err(format!("Bridge endpoint returned HTTP {status}"))
            } else {
                Err(redact_secret_tokens(&format!("HTTP {status}: {trimmed}")))
            }
        }
        Err(ureq::Error::Transport(err)) => Err(redact_secret_tokens(&format!(
            "Bridge delivery failed: {err}"
        ))),
    }
}

fn normalize_events(events: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for raw in events {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !VALID_BRIDGE_EVENTS.contains(&trimmed) {
            return Err(format!("Unsupported bridge event kind: {trimmed}"));
        }
        if !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    Ok(out)
}

fn normalize_allowlist(items: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in items {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

pub(crate) fn validate_bridge_config(cfg: &CrewBridgeConfig) -> Result<(), String> {
    let platform = cfg.platform.trim().to_ascii_lowercase();
    if !matches!(
        platform.as_str(),
        "slack" | "discord" | "telegram" | "whatsapp"
    ) {
        return Err("Unsupported messaging bridge platform".to_string());
    }
    if let Some(ref handle) = cfg.webhook_ref {
        let trimmed = handle.trim();
        if !trimmed.is_empty() && parse_secret_vault_ref(trimmed).is_none() {
            return Err(
                "Webhook ref must be a vault handle (op://<vault>/<item>/<field> or bw://<item>/<field>); plaintext URLs or tokens are rejected."
                    .to_string(),
            );
        }
    }
    normalize_events(&cfg.events)?;
    Ok(())
}

pub(crate) fn save_bridge_db(
    conn: &Connection,
    cfg: &CrewBridgeConfig,
    now_ms: i64,
) -> Result<(), String> {
    validate_bridge_config(cfg)?;
    ensure_bridge_tables(conn).map_err(|e| e.to_string())?;
    let events = normalize_events(&cfg.events)?;
    let events_json = serde_json::to_string(&events).map_err(|e| e.to_string())?;
    let allowlist = normalize_allowlist(&cfg.inbound_allowlist);
    let allowlist_json = serde_json::to_string(&allowlist).map_err(|e| e.to_string())?;
    let clean_chat_id = cfg
        .telegram_chat_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let clean_target = cfg
        .target_teammate_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let clean_ref = cfg
        .webhook_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let safe_error = cfg
        .last_error
        .as_deref()
        .map(redact_secret_tokens)
        .filter(|s| !s.is_empty());

    conn.execute(
        "INSERT INTO crew_messaging_bridges
         (bridge_id, platform, label, enabled, target_teammate_id, webhook_ref, updated_at, events_json, telegram_chat_id, inbound_allowlist_json, last_sent_at, last_error)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(bridge_id) DO UPDATE SET
           platform = excluded.platform,
           label = excluded.label,
           enabled = excluded.enabled,
           target_teammate_id = excluded.target_teammate_id,
           webhook_ref = excluded.webhook_ref,
           updated_at = excluded.updated_at,
           events_json = excluded.events_json,
           telegram_chat_id = excluded.telegram_chat_id,
           inbound_allowlist_json = excluded.inbound_allowlist_json,
           last_sent_at = COALESCE(excluded.last_sent_at, crew_messaging_bridges.last_sent_at),
           last_error = COALESCE(excluded.last_error, crew_messaging_bridges.last_error)",
        params![
            cfg.bridge_id.trim(),
            cfg.platform.trim().to_ascii_lowercase(),
            cfg.label.trim(),
            i64::from(cfg.enabled),
            clean_target,
            clean_ref,
            now_ms,
            events_json,
            clean_chat_id,
            allowlist_json,
            cfg.last_sent_at,
            safe_error,
        ],
    )
    .map_err(|e| redact_secret_tokens(&e.to_string()))?;
    Ok(())
}

fn row_to_bridge_config(r: &rusqlite::Row<'_>) -> rusqlite::Result<CrewBridgeConfig> {
    let events_raw: String = r.get(6)?;
    let events = serde_json::from_str::<Vec<String>>(&events_raw)
        .unwrap_or_else(|_| default_bridge_events());
    let allowlist_raw: String = r.get(8)?;
    let inbound_allowlist = serde_json::from_str::<Vec<String>>(&allowlist_raw).unwrap_or_default();
    let last_error = r
        .get::<_, Option<String>>(10)?
        .map(|err| redact_secret_tokens(&err))
        .filter(|s| !s.is_empty());

    Ok(CrewBridgeConfig {
        bridge_id: r.get(0)?,
        platform: r.get(1)?,
        label: r.get(2)?,
        enabled: r.get::<_, i64>(3)? != 0,
        target_teammate_id: r.get(4)?,
        webhook_ref: r.get(5)?,
        events,
        telegram_chat_id: r.get(7)?,
        inbound_allowlist,
        last_sent_at: r.get(9)?,
        last_error,
    })
}

pub(crate) fn list_bridges_db(conn: &Connection) -> rusqlite::Result<Vec<CrewBridgeConfig>> {
    ensure_bridge_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT bridge_id, platform, label, enabled, target_teammate_id, webhook_ref,
                events_json, telegram_chat_id, inbound_allowlist_json, last_sent_at, last_error
         FROM crew_messaging_bridges ORDER BY platform ASC, label ASC",
    )?;
    let rows = stmt
        .query_map([], row_to_bridge_config)?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub(crate) fn get_bridge_db(
    conn: &Connection,
    bridge_id: &str,
) -> rusqlite::Result<Option<CrewBridgeConfig>> {
    ensure_bridge_tables(conn)?;
    conn.query_row(
        "SELECT bridge_id, platform, label, enabled, target_teammate_id, webhook_ref,
                events_json, telegram_chat_id, inbound_allowlist_json, last_sent_at, last_error
         FROM crew_messaging_bridges WHERE bridge_id = ?1 LIMIT 1",
        params![bridge_id],
        row_to_bridge_config,
    )
    .optional()
}

pub(crate) fn record_bridge_delivery_result_db(
    conn: &Connection,
    bridge_id: &str,
    sent_at: Option<i64>,
    error: Option<&str>,
    updated_at: i64,
) -> rusqlite::Result<()> {
    ensure_bridge_tables(conn)?;
    if let Some(sent_ms) = sent_at {
        conn.execute(
            "UPDATE crew_messaging_bridges
             SET last_sent_at = ?1, last_error = NULL, updated_at = ?2
             WHERE bridge_id = ?3",
            params![sent_ms, updated_at, bridge_id],
        )?;
    } else {
        let safe_err = error.map(redact_secret_tokens);
        conn.execute(
            "UPDATE crew_messaging_bridges
             SET last_error = ?1, updated_at = ?2
             WHERE bridge_id = ?3",
            params![safe_err, updated_at, bridge_id],
        )?;
    }
    Ok(())
}

fn deliver_for_config<F>(
    cfg: &CrewBridgeConfig,
    msg: OutboundMessage<'_>,
    resolver: &dyn VaultResolver,
    transport: F,
) -> Result<(), String>
where
    F: FnOnce(&OutboundBridgeRequest) -> Result<(), String>,
{
    let handle = cfg
        .webhook_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Bridge has no vault secret reference configured".to_string())?;
    let secret = resolve_and_register(resolver, handle)
        .map_err(|err| redact_secret_tokens(&err.to_string()))?;
    let req = build_outbound_request(&cfg.platform, cfg, &secret, msg.title, msg.body)
        .map_err(|err| redact_secret_tokens(&err))?;
    transport(&req).map_err(|err| redact_secret_tokens(&err))
}

#[cfg(test)]
pub(crate) fn deliver_bridge_message_with<F>(
    conn: &Connection,
    bridge_id: &str,
    msg: OutboundMessage<'_>,
    timestamp_ms: i64,
    resolver: &dyn VaultResolver,
    transport: F,
) -> Result<BridgeDeliveryOutcome, String>
where
    F: FnOnce(&OutboundBridgeRequest) -> Result<(), String>,
{
    let cfg = get_bridge_db(conn, bridge_id)
        .map_err(|e| redact_secret_tokens(&e.to_string()))?
        .ok_or_else(|| format!("Unknown bridge: {bridge_id}"))?;
    match deliver_for_config(&cfg, msg, resolver, transport) {
        Ok(()) => {
            let _ = record_bridge_delivery_result_db(
                conn,
                &cfg.bridge_id,
                Some(timestamp_ms),
                None,
                timestamp_ms,
            );
            Ok(BridgeDeliveryOutcome {
                bridge_id: cfg.bridge_id,
                ok: true,
                sent_at: Some(timestamp_ms),
                error: None,
            })
        }
        Err(safe_err) => {
            let _ = record_bridge_delivery_result_db(
                conn,
                &cfg.bridge_id,
                None,
                Some(&safe_err),
                timestamp_ms,
            );
            Err(safe_err)
        }
    }
}

fn bridge_matches_event(
    cfg: &CrewBridgeConfig,
    event_kind: &str,
    teammate_id: Option<&str>,
) -> bool {
    if !cfg.enabled {
        return false;
    }
    if !cfg.events.iter().any(|e| e == event_kind) {
        return false;
    }
    match (
        cfg.target_teammate_id.as_deref().filter(|s| !s.is_empty()),
        teammate_id.filter(|s| !s.is_empty()),
    ) {
        (Some(target), Some(actual)) => target == actual,
        _ => true,
    }
}

#[cfg(test)]
pub(crate) fn notify_event_with<F>(
    conn: &Connection,
    payload: BridgeEventPayload<'_>,
    timestamp_ms: i64,
    resolver: &dyn VaultResolver,
    transport: F,
) -> Result<Vec<BridgeDeliveryOutcome>, String>
where
    F: Fn(&OutboundBridgeRequest) -> Result<(), String>,
{
    let bridges = list_bridges_db(conn).map_err(|e| redact_secret_tokens(&e.to_string()))?;
    let mut outcomes = Vec::new();
    for cfg in bridges {
        if !bridge_matches_event(&cfg, payload.event_kind, payload.teammate_id) {
            continue;
        }
        let msg = OutboundMessage {
            title: payload.title,
            body: payload.body,
        };
        match deliver_for_config(&cfg, msg, resolver, &transport) {
            Ok(()) => {
                let _ = record_bridge_delivery_result_db(
                    conn,
                    &cfg.bridge_id,
                    Some(timestamp_ms),
                    None,
                    timestamp_ms,
                );
                outcomes.push(BridgeDeliveryOutcome {
                    bridge_id: cfg.bridge_id,
                    ok: true,
                    sent_at: Some(timestamp_ms),
                    error: None,
                });
            }
            Err(safe_err) => {
                let _ = record_bridge_delivery_result_db(
                    conn,
                    &cfg.bridge_id,
                    None,
                    Some(&safe_err),
                    timestamp_ms,
                );
                outcomes.push(BridgeDeliveryOutcome {
                    bridge_id: cfg.bridge_id,
                    ok: false,
                    sent_at: None,
                    error: Some(safe_err),
                });
            }
        }
    }
    Ok(outcomes)
}

#[derive(Clone, PartialEq, Eq)]
struct TelegramPollerSignature {
    webhook_ref: String,
    target_teammate_id: String,
    inbound_allowlist: Vec<String>,
}

struct RunningTelegramPoller {
    signature: TelegramPollerSignature,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct CrewBridgesState {
    pollers: Mutex<HashMap<String, RunningTelegramPoller>>,
}

impl CrewBridgesState {
    pub fn reconcile_pollers(&self, app: &AppHandle) {
        let bridges = match app.try_state::<SessionStore>() {
            Some(store) => match store.lock_conn() {
                Ok(conn) => list_bridges_db(&conn).unwrap_or_default(),
                Err(_) => return,
            },
            None => return,
        };

        let mut desired: HashMap<String, TelegramPollerSignature> = HashMap::new();
        for cfg in bridges {
            if !should_poll_telegram_inbound(&cfg) {
                continue;
            }
            let (Some(webhook_ref), Some(target_teammate_id)) =
                (cfg.webhook_ref.clone(), cfg.target_teammate_id.clone())
            else {
                continue;
            };
            desired.insert(
                cfg.bridge_id.clone(),
                TelegramPollerSignature {
                    webhook_ref,
                    target_teammate_id,
                    inbound_allowlist: normalize_allowlist(&cfg.inbound_allowlist),
                },
            );
        }

        let Ok(mut active) = self.pollers.lock() else {
            return;
        };

        let existing_ids: Vec<String> = active.keys().cloned().collect();
        for bridge_id in existing_ids {
            let needs_restart = match desired.get(&bridge_id) {
                None => true,
                Some(sig) => active
                    .get(&bridge_id)
                    .is_some_and(|running| running.signature != *sig),
            };
            if needs_restart {
                if let Some(running) = active.remove(&bridge_id) {
                    running.stop.store(true, Ordering::Release);
                }
            }
        }

        for (bridge_id, sig) in desired {
            if active.contains_key(&bridge_id) {
                continue;
            }
            let stop = Arc::new(AtomicBool::new(false));
            spawn_telegram_poller(
                app.clone(),
                bridge_id.clone(),
                sig.clone(),
                Arc::clone(&stop),
            );
            active.insert(
                bridge_id,
                RunningTelegramPoller {
                    signature: sig,
                    stop,
                },
            );
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut active) = self.pollers.lock() {
            for (_, running) in active.drain() {
                running.stop.store(true, Ordering::Release);
            }
        }
    }
}

fn sleep_interruptible(stop: &AtomicBool, total: Duration) {
    let slice = Duration::from_millis(250);
    let mut elapsed = Duration::ZERO;
    while elapsed < total && !stop.load(Ordering::Acquire) {
        let step = (total - elapsed).min(slice);
        thread::sleep(step);
        elapsed += step;
    }
}

fn record_poller_error(app: &AppHandle, bridge_id: &str, message: &str) {
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ =
                record_bridge_delivery_result_db(&conn, bridge_id, None, Some(message), now_ms());
        }
    }
}

fn spawn_telegram_poller(
    app: AppHandle,
    bridge_id: String,
    sig: TelegramPollerSignature,
    stop: Arc<AtomicBool>,
) {
    thread::spawn(move || {
        let resolver = CliVaultResolver::new();
        let mut gate =
            TelegramInboundGate::new(&sig.inbound_allowlist, DEFAULT_INBOUND_MAX_PER_HOUR);
        let mut cached_token: Option<String> = None;
        let mut next_offset: Option<i64> = None;
        let agent = ureq::AgentBuilder::new()
            .timeout(INBOUND_POLL_HTTP_TIMEOUT)
            .redirects(0)
            .build();

        while !stop.load(Ordering::Acquire) {
            let token = match cached_token.as_ref() {
                Some(tok) => tok.clone(),
                None => match resolve_and_register(&resolver, &sig.webhook_ref) {
                    Ok(tok) if valid_telegram_bot_token(&tok) => {
                        cached_token = Some(tok.clone());
                        tok
                    }
                    Ok(_) => {
                        record_poller_error(
                            &app,
                            &bridge_id,
                            "Telegram bot token format is invalid",
                        );
                        sleep_interruptible(&stop, Duration::from_secs(30));
                        continue;
                    }
                    Err(err) => {
                        record_poller_error(&app, &bridge_id, &err.to_string());
                        sleep_interruptible(&stop, Duration::from_secs(30));
                        continue;
                    }
                },
            };

            let mut url = format!(
                "https://api.telegram.org/bot{token}/getUpdates?timeout=20&allowed_updates=%5B%22message%22%5D"
            );
            if let Some(offset) = next_offset {
                url.push_str(&format!("&offset={offset}"));
            }

            match agent.get(&url).call() {
                Ok(response) => {
                    let body = read_capped_response_text(response, MAX_INBOUND_RESPONSE_BYTES);
                    match parse_telegram_updates(&body) {
                        Ok((max_id, updates)) => {
                            if let Some(id) = max_id {
                                next_offset = Some(id + 1);
                            }
                            for update in updates {
                                if stop.load(Ordering::Acquire) {
                                    break;
                                }
                                if let InboundDecision::Accepted {
                                    chat_id,
                                    attributed_text,
                                } = gate.evaluate(&update.chat_id, &update.text, now_ms())
                                {
                                    if let Some(target) =
                                        crate::window::primary_workspace_window(&app)
                                    {
                                        let payload = serde_json::json!({
                                            "bridgeId": bridge_id,
                                            "platform": "telegram",
                                            "chatId": chat_id,
                                            "teammateId": sig.target_teammate_id,
                                            "text": attributed_text,
                                        });
                                        let _ = app.emit_to(
                                            target.label(),
                                            "crew_bridge_inbound_message",
                                            &payload,
                                        );
                                    }
                                }
                            }
                        }
                        Err(err) => {
                            record_poller_error(&app, &bridge_id, &err);
                            sleep_interruptible(&stop, Duration::from_secs(5));
                        }
                    }
                }
                Err(ureq::Error::Status(401 | 404, _)) => {
                    cached_token = None;
                    record_poller_error(&app, &bridge_id, "Telegram bot token rejected by API");
                    sleep_interruptible(&stop, Duration::from_secs(30));
                }
                Err(ureq::Error::Status(status, _)) => {
                    record_poller_error(
                        &app,
                        &bridge_id,
                        &format!("Telegram poll returned HTTP {status}"),
                    );
                    sleep_interruptible(&stop, Duration::from_secs(5));
                }
                Err(ureq::Error::Transport(err)) => {
                    record_poller_error(
                        &app,
                        &bridge_id,
                        &redact_secret_tokens(&format!("Telegram poll failed: {err}")),
                    );
                    sleep_interruptible(&stop, Duration::from_secs(5));
                }
            }
        }
    });
}

pub(crate) fn init(app: &AppHandle) {
    if let Some(state) = app.try_state::<CrewBridgesState>() {
        state.reconcile_pollers(app);
    }
}

#[tauri::command]
pub fn crew_bridges_list(app: AppHandle) -> Result<Vec<CrewBridgeConfig>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_bridges_db(&conn).map_err(|e| redact_secret_tokens(&e.to_string()))
}

#[tauri::command]
pub fn crew_bridges_save(app: AppHandle, config: CrewBridgeConfig) -> Result<(), String> {
    {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        save_bridge_db(&conn, &config, now_ms())?;
    }
    if let Some(state) = app.try_state::<CrewBridgesState>() {
        state.reconcile_pollers(&app);
    }
    Ok(())
}

#[tauri::command]
pub async fn crew_bridges_send_test(
    app: AppHandle,
    bridge_id: String,
) -> Result<BridgeDeliveryOutcome, String> {
    let cfg = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        get_bridge_db(&conn, &bridge_id)
            .map_err(|e| redact_secret_tokens(&e.to_string()))?
            .ok_or_else(|| format!("Unknown bridge: {bridge_id}"))?
    };

    let result = tauri::async_runtime::spawn_blocking(move || {
        let resolver = CliVaultResolver::new();
        let body = format!(
            "Test notification from bridge \"{}\". Outbound delivery is connected.",
            cfg.label
        );
        let delivery = deliver_for_config(
            &cfg,
            OutboundMessage {
                title: "VibeGrid Crew — Test message",
                body: &body,
            },
            &resolver,
            send_outbound_https,
        );
        (cfg.bridge_id, delivery)
    })
    .await
    .map_err(|_| "Bridge test delivery task aborted".to_string())?;

    let (id, delivery) = result;
    let ts = now_ms();
    match delivery {
        Ok(()) => {
            if let Ok(conn) = app.state::<SessionStore>().lock_conn() {
                let _ = record_bridge_delivery_result_db(&conn, &id, Some(ts), None, ts);
            }
            Ok(BridgeDeliveryOutcome {
                bridge_id: id,
                ok: true,
                sent_at: Some(ts),
                error: None,
            })
        }
        Err(safe_err) => {
            if let Ok(conn) = app.state::<SessionStore>().lock_conn() {
                let _ = record_bridge_delivery_result_db(&conn, &id, None, Some(&safe_err), ts);
            }
            Err(safe_err)
        }
    }
}

#[tauri::command]
pub async fn crew_bridges_notify_event(
    app: AppHandle,
    event_kind: String,
    teammate_id: Option<String>,
    title: String,
    body: String,
) -> Result<Vec<BridgeDeliveryOutcome>, String> {
    if !VALID_BRIDGE_EVENTS.contains(&event_kind.trim()) {
        return Err(format!("Unsupported bridge event kind: {event_kind}"));
    }
    let matching: Vec<CrewBridgeConfig> = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        list_bridges_db(&conn)
            .map_err(|e| redact_secret_tokens(&e.to_string()))?
            .into_iter()
            .filter(|cfg| bridge_matches_event(cfg, event_kind.trim(), teammate_id.as_deref()))
            .collect()
    };

    if matching.is_empty() {
        return Ok(Vec::new());
    }

    let outcomes = tauri::async_runtime::spawn_blocking(move || {
        let resolver = CliVaultResolver::new();
        let mut results = Vec::with_capacity(matching.len());
        for cfg in matching {
            let delivery = deliver_for_config(
                &cfg,
                OutboundMessage {
                    title: &title,
                    body: &body,
                },
                &resolver,
                send_outbound_https,
            );
            let ts = now_ms();
            match delivery {
                Ok(()) => results.push(BridgeDeliveryOutcome {
                    bridge_id: cfg.bridge_id,
                    ok: true,
                    sent_at: Some(ts),
                    error: None,
                }),
                Err(safe_err) => results.push(BridgeDeliveryOutcome {
                    bridge_id: cfg.bridge_id,
                    ok: false,
                    sent_at: None,
                    error: Some(safe_err),
                }),
            }
        }
        results
    })
    .await
    .map_err(|_| "Bridge event delivery task aborted".to_string())?;

    if let Ok(conn) = app.state::<SessionStore>().lock_conn() {
        for item in &outcomes {
            let ts = item.sent_at.unwrap_or_else(now_ms);
            let _ = record_bridge_delivery_result_db(
                &conn,
                &item.bridge_id,
                item.sent_at,
                item.error.as_deref(),
                ts,
            );
        }
    }

    Ok(outcomes)
}

#[tauri::command]
pub async fn crew_bridges_send_task(
    app: AppHandle,
    bridge_id: String,
    task_id: String,
    summary: String,
) -> Result<BridgeDeliveryOutcome, String> {
    let (cfg, task_title) = {
        let store = app.state::<SessionStore>();
        let conn = store.lock_conn()?;
        let cfg = get_bridge_db(&conn, &bridge_id)
            .map_err(|e| redact_secret_tokens(&e.to_string()))?
            .ok_or_else(|| format!("Unknown bridge: {bridge_id}"))?;
        let fetched_title = conn
            .query_row(
                "SELECT title FROM teammate_tasks WHERE task_id = ?1 LIMIT 1",
                params![task_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| format!("Task {task_id}"));
        (cfg, fetched_title)
    };

    let result = tauri::async_runtime::spawn_blocking(move || {
        let resolver = CliVaultResolver::new();
        let delivery = deliver_for_config(
            &cfg,
            OutboundMessage {
                title: &task_title,
                body: &summary,
            },
            &resolver,
            send_outbound_https,
        );
        (cfg.bridge_id, delivery)
    })
    .await
    .map_err(|_| "Bridge task send aborted".to_string())?;

    let (id, delivery) = result;
    let ts = now_ms();
    match delivery {
        Ok(()) => {
            if let Ok(conn) = app.state::<SessionStore>().lock_conn() {
                let _ = record_bridge_delivery_result_db(&conn, &id, Some(ts), None, ts);
            }
            Ok(BridgeDeliveryOutcome {
                bridge_id: id,
                ok: true,
                sent_at: Some(ts),
                error: None,
            })
        }
        Err(safe_err) => {
            if let Ok(conn) = app.state::<SessionStore>().lock_conn() {
                let _ = record_bridge_delivery_result_db(&conn, &id, None, Some(&safe_err), ts);
            }
            Err(safe_err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crew_vault::{is_runtime_secret_registered, SecretVaultRef, VaultError};

    struct FakeVaultResolver {
        secret: String,
    }

    impl VaultResolver for FakeVaultResolver {
        fn resolve(&self, _handle: &str) -> Result<String, VaultError> {
            Ok(self.secret.clone())
        }
    }

    fn sample_cfg(platform: &str) -> CrewBridgeConfig {
        CrewBridgeConfig {
            bridge_id: format!("bridge-{platform}"),
            platform: platform.into(),
            label: format!("{platform} bridge"),
            enabled: true,
            target_teammate_id: Some("tm-lead".into()),
            webhook_ref: Some("op://Engineering/CrewBridge/secret".into()),
            events: default_bridge_events(),
            telegram_chat_id: None,
            inbound_allowlist: Vec::new(),
            last_sent_at: None,
            last_error: None,
        }
    }

    #[test]
    fn parses_vault_handles_rejects_plaintext_and_persists_valid_configs() {
        assert_eq!(
            parse_secret_vault_ref("op://Engineering/SlackBot/webhook"),
            Some(SecretVaultRef::OnePassword {
                vault: "Engineering".into(),
                item: "SlackBot".into(),
                field: "webhook".into(),
            })
        );
        assert_eq!(
            parse_secret_vault_ref("bw://TelegramToken/secret"),
            Some(SecretVaultRef::Bitwarden {
                item: "TelegramToken".into(),
                field: "secret".into(),
            })
        );

        let conn = Connection::open_in_memory().unwrap();
        let mut plaintext_cfg = sample_cfg("slack");
        plaintext_cfg.webhook_ref = Some("https://hooks.slack.com/services/T000/B000/XXXX".into());
        assert!(save_bridge_db(&conn, &plaintext_cfg, 1_000).is_err());

        let mut empty_cfg = sample_cfg("discord");
        empty_cfg.webhook_ref = Some("".into());
        assert!(validate_bridge_config(&empty_cfg).is_ok());

        for bad in [
            "xoxb-12345",
            "ghp_abcdef",
            "Bearer secret",
            "op://only-two/parts",
        ] {
            let bad_cfg = CrewBridgeConfig {
                webhook_ref: Some(bad.into()),
                ..empty_cfg.clone()
            };
            assert!(validate_bridge_config(&bad_cfg).is_err());
        }
    }

    #[test]
    fn upgrades_legacy_seven_column_sqlite_schema_cleanly() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
CREATE TABLE crew_messaging_bridges (
  bridge_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  target_teammate_id TEXT,
  webhook_ref TEXT,
  updated_at INTEGER NOT NULL
);
INSERT INTO crew_messaging_bridges
  (bridge_id, platform, label, enabled, target_teammate_id, webhook_ref, updated_at)
VALUES
  ('bridge-slack', 'slack', '#eng-alerts', 1, 'tm-lead', 'op://Eng/Slack/hook', 1000);
"#,
        )
        .unwrap();

        ensure_bridge_tables(&conn).unwrap();
        ensure_bridge_tables(&conn).unwrap();

        let cols = existing_columns(&conn, "crew_messaging_bridges").unwrap();
        for required in [
            "events_json",
            "telegram_chat_id",
            "inbound_allowlist_json",
            "last_sent_at",
            "last_error",
        ] {
            assert!(
                cols.contains(required),
                "missing migrated column {required}"
            );
        }

        let rows = list_bridges_db(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].bridge_id, "bridge-slack");
        assert_eq!(rows[0].events, vec!["needs_approval", "task_failed"]);
        assert_eq!(rows[0].telegram_chat_id, None);
        assert!(rows[0].inbound_allowlist.is_empty());
        assert_eq!(rows[0].last_sent_at, None);
        assert_eq!(rows[0].last_error, None);

        let mut updated = rows[0].clone();
        updated.events = vec!["task_completed".into(), "task_failed".into()];
        updated.telegram_chat_id = Some("998877".into());
        updated.inbound_allowlist = vec!["111".into(), "222".into()];
        save_bridge_db(&conn, &updated, 2_000).unwrap();

        let reloaded = list_bridges_db(&conn).unwrap();
        assert_eq!(reloaded[0].events, vec!["task_completed", "task_failed"]);
        assert_eq!(reloaded[0].telegram_chat_id.as_deref(), Some("998877"));
        assert_eq!(reloaded[0].inbound_allowlist, vec!["111", "222"]);
    }

    #[test]
    fn builds_https_only_outbound_requests_for_all_four_platforms() {
        let slack_cfg = sample_cfg("slack");
        let slack_req = build_outbound_request(
            "slack",
            &slack_cfg,
            "https://hooks.slack.com/services/T1/B2/SECRET",
            "Task failed",
            "Build broke on main",
        )
        .unwrap();
        assert_eq!(
            slack_req.url,
            "https://hooks.slack.com/services/T1/B2/SECRET"
        );
        let slack_body: serde_json::Value = serde_json::from_str(&slack_req.body_json).unwrap();
        assert!(slack_body["text"].as_str().unwrap().contains("Task failed"));
        assert!(build_outbound_request(
            "slack",
            &slack_cfg,
            "http://hooks.slack.com/services/T1/B2/SECRET",
            "Title",
            "Body",
        )
        .is_err());

        let discord_cfg = sample_cfg("discord");
        let discord_req = build_outbound_request(
            "discord",
            &discord_cfg,
            "https://discord.com/api/webhooks/123/abc",
            "Needs approval",
            "Run migrations",
        )
        .unwrap();
        assert_eq!(discord_req.url, "https://discord.com/api/webhooks/123/abc");
        let discord_body: serde_json::Value = serde_json::from_str(&discord_req.body_json).unwrap();
        assert!(discord_body["content"]
            .as_str()
            .unwrap()
            .contains("Needs approval"));
        assert!(build_outbound_request(
            "discord",
            &discord_cfg,
            "http://discord.com/api/webhooks/123/abc",
            "Title",
            "Body",
        )
        .is_err());

        let mut tg_cfg = sample_cfg("telegram");
        assert!(build_outbound_request("telegram", &tg_cfg, "12345:AAABBB", "Hi", "Body").is_err());
        tg_cfg.telegram_chat_id = Some("-100555666".into());
        let tg_req =
            build_outbound_request("telegram", &tg_cfg, "12345:AAABBB", "Done", "Shipped").unwrap();
        assert_eq!(
            tg_req.url,
            "https://api.telegram.org/bot12345:AAABBB/sendMessage"
        );
        let tg_body: serde_json::Value = serde_json::from_str(&tg_req.body_json).unwrap();
        assert_eq!(tg_body["chat_id"], "-100555666");
        assert!(tg_body["text"].as_str().unwrap().contains("Shipped"));

        let mut wa_cfg = sample_cfg("whatsapp");
        wa_cfg.telegram_chat_id = Some("10987654321:+15550001111".into());
        let wa_req = build_outbound_request(
            "whatsapp",
            &wa_cfg,
            "EAA_test_token_xyz",
            "Alert",
            "Approval requested",
        )
        .unwrap();
        assert_eq!(
            wa_req.url,
            "https://graph.facebook.com/v20.0/10987654321/messages"
        );
        assert!(wa_req
            .headers
            .iter()
            .any(|(k, v)| k == "Authorization" && v == "Bearer EAA_test_token_xyz"));
        let wa_body: serde_json::Value = serde_json::from_str(&wa_req.body_json).unwrap();
        assert_eq!(wa_body["messaging_product"], "whatsapp");
        assert_eq!(wa_body["to"], "+15550001111");
        assert!(wa_body["text"]["body"]
            .as_str()
            .unwrap()
            .contains("Approval requested"));

        wa_cfg.telegram_chat_id = Some("../evil".into());
        assert!(build_outbound_request("whatsapp", &wa_cfg, "EAA_tok", "Alert", "Body").is_err());
    }

    #[test]
    fn fake_vault_resolver_registers_secret_and_never_leaks_into_config_or_errors() {
        let secret = "sk-bridge-super-secret-999";
        let conn = Connection::open_in_memory().unwrap();
        let mut cfg = sample_cfg("telegram");
        cfg.telegram_chat_id = Some("777000".into());
        save_bridge_db(&conn, &cfg, 1_000).unwrap();

        let resolver = FakeVaultResolver {
            secret: secret.into(),
        };
        let err = deliver_bridge_message_with(
            &conn,
            &cfg.bridge_id,
            OutboundMessage {
                title: "Test",
                body: "Ping",
            },
            2_000,
            &resolver,
            |_req| {
                Err(format!(
                    "transport error posting to https://api.telegram.org/bot{secret}/sendMessage"
                ))
            },
        )
        .unwrap_err();

        assert!(is_runtime_secret_registered(secret));
        let stripped = redact_secret_tokens(&format!("debug output {secret} end"));
        assert!(!stripped.contains(secret));
        assert!(stripped.contains("[REDACTED]"));
        assert!(!err.contains(secret));

        let rows = list_bridges_db(&conn).unwrap();
        let serialized = serde_json::to_string(&rows[0]).unwrap();
        assert!(!serialized.contains(secret));
        assert!(rows[0].last_error.as_deref().is_some());
        assert!(!rows[0].last_error.as_deref().unwrap().contains(secret));
    }

    #[test]
    fn telegram_inbound_allowlist_and_hourly_rate_limit() {
        let allow = vec!["424242".to_string()];
        let mut gate = TelegramInboundGate::new(&allow, DEFAULT_INBOUND_MAX_PER_HOUR);

        assert_eq!(
            gate.evaluate("999999", "unauthorized", 1_000),
            InboundDecision::RejectedNotAllowlisted
        );
        assert_eq!(
            gate.evaluate("424242", "   ", 1_500),
            InboundDecision::RejectedEmpty
        );

        for i in 0..10 {
            let decision = gate.evaluate("424242", &format!("msg {i}"), 10_000 + i * 1_000);
            assert_eq!(
                decision,
                InboundDecision::Accepted {
                    chat_id: "424242".into(),
                    attributed_text: format!("Received via Telegram from 424242: msg {i}"),
                }
            );
        }

        assert_eq!(
            gate.evaluate("424242", "11th message", 30_000),
            InboundDecision::RejectedRateLimited
        );

        assert_eq!(
            gate.evaluate("424242", "after one hour", 10_000 + 3_600_001),
            InboundDecision::Accepted {
                chat_id: "424242".into(),
                attributed_text: "Received via Telegram from 424242: after one hour".into(),
            }
        );

        let (max_id, parsed) = parse_telegram_updates(
            r#"{"ok":true,"result":[{"update_id":10,"message":{"chat":{"id":424242},"text":"check CI"}},{"update_id":11,"message":{"chat":{"id":424242}}}]}"#,
        )
        .unwrap();
        assert_eq!(max_id, Some(11));
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].chat_id, "424242");
        assert_eq!(parsed[0].text, "check CI");

        let mut tg_cfg = sample_cfg("telegram");
        assert!(!should_poll_telegram_inbound(&tg_cfg));
        tg_cfg.inbound_allowlist = vec!["424242".into()];
        assert!(should_poll_telegram_inbound(&tg_cfg));
        tg_cfg.enabled = false;
        assert!(!should_poll_telegram_inbound(&tg_cfg));
        tg_cfg.enabled = true;
        tg_cfg.target_teammate_id = None;
        assert!(!should_poll_telegram_inbound(&tg_cfg));
        let mut slack_cfg = sample_cfg("slack");
        slack_cfg.inbound_allowlist = vec!["424242".into()];
        assert!(!should_poll_telegram_inbound(&slack_cfg));
    }

    #[test]
    fn notify_event_filters_by_enabled_event_subscription_and_target_teammate() {
        let conn = Connection::open_in_memory().unwrap();
        let mut b1 = sample_cfg("slack");
        b1.bridge_id = "b-qa-fail".into();
        b1.target_teammate_id = Some("tm-qa".into());
        b1.events = vec!["task_failed".into()];
        save_bridge_db(&conn, &b1, 1_000).unwrap();

        let mut b2 = sample_cfg("discord");
        b2.bridge_id = "b-all-done".into();
        b2.target_teammate_id = None;
        b2.events = vec!["task_completed".into()];
        save_bridge_db(&conn, &b2, 1_000).unwrap();

        let mut b3 = sample_cfg("slack");
        b3.bridge_id = "b-disabled".into();
        b3.enabled = false;
        b3.events = vec!["task_failed".into()];
        save_bridge_db(&conn, &b3, 1_000).unwrap();

        let resolver = FakeVaultResolver {
            secret: "https://hooks.slack.com/services/T1/B2/OK".into(),
        };
        let delivered = notify_event_with(
            &conn,
            BridgeEventPayload {
                event_kind: "task_failed",
                teammate_id: Some("tm-qa"),
                title: "QA failed",
                body: "Tests failed",
            },
            5_000,
            &resolver,
            |_req| Ok(()),
        )
        .unwrap();

        assert_eq!(delivered.len(), 1);
        assert_eq!(delivered[0].bridge_id, "b-qa-fail");
        assert!(delivered[0].ok);
        assert_eq!(delivered[0].sent_at, Some(5_000));
    }
}
