use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::session_store::{now_millis, SessionStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UsageSource {
    Session,
    Mono,
}

impl UsageSource {
    fn as_str(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Mono => "mono",
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageFilter {
    #[serde(default)]
    pub providers: Vec<String>,
    #[serde(default)]
    pub models: Vec<String>,
    pub from: Option<i64>,
    pub to: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    pub turns: i64,
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub total: i64,
    pub usage_not_reported: i64,
    pub reported_cost: f64,
    pub credits: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapCell {
    pub date: String,
    pub hour: Option<u32>,
    pub turns: i64,
    pub input: i64,
    pub output: i64,
    pub cached: i64,
    pub total: i64,
    pub usage_not_reported: i64,
    pub value: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakdownRow {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    pub totals: UsageTotals,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    pub timed_turns: u64,
    pub timed_output: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopRow {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    pub totals: UsageTotals,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_active: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub provider: String,
    pub model_id: String,
    pub totals: UsageTotals,
    pub avg_tokens_per_second: f64,
    pub last_used: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSeriesRow {
    pub bucket: String,
    pub provider: String,
    pub model_id: String,
    pub totals: UsageTotals,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnUsageRow {
    pub source: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_title: Option<String>,
    pub block_id: String,
    pub provider: String,
    pub model_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    pub started_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub total_tokens: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_hit: Option<f64>,
    pub tokens_per_second: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reported_cost_usd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    pub usage_reported: bool,
    pub attribution: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackfillStatus {
    pub state: String,
    pub processed: i64,
    pub total: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Default for BackfillStatus {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            processed: 0,
            total: 0,
            started_at: None,
            finished_at: None,
            error: None,
        }
    }
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('session', 'mono')),
  session_id TEXT NOT NULL,
  block_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  account_id TEXT,
  started_at INTEGER NOT NULL,
  duration_ms INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  cache_hit REAL,
  reported_cost REAL,
  credits REAL,
  project TEXT,
  usage_reported INTEGER NOT NULL DEFAULT 0,
  attribution TEXT NOT NULL DEFAULT 'exact' CHECK (attribution IN ('exact', 'approximate')),
  UNIQUE (source, session_id, block_id)
);

CREATE INDEX IF NOT EXISTS usage_events_started_idx ON usage_events (started_at);
CREATE INDEX IF NOT EXISTS usage_events_provider_model_idx ON usage_events (provider, model_id);
CREATE INDEX IF NOT EXISTS usage_events_session_idx ON usage_events (session_id);

CREATE TABLE IF NOT EXISTS usage_backfill (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state TEXT NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  error TEXT
);
"#;

const UPSERT: &str = r#"
INSERT INTO usage_events (
  source, session_id, block_id, provider, model_id, account_id, started_at,
  duration_ms, input_tokens, output_tokens, cache_read_tokens,
  cache_write_tokens, cache_hit, reported_cost, project, usage_reported,
  attribution, credits
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
ON CONFLICT(source, session_id, block_id) DO UPDATE SET
  provider = excluded.provider,
  model_id = excluded.model_id,
  account_id = COALESCE(excluded.account_id, usage_events.account_id),
  started_at = excluded.started_at,
  duration_ms = COALESCE(excluded.duration_ms, usage_events.duration_ms),
  input_tokens = CASE WHEN excluded.usage_reported = 1 THEN excluded.input_tokens ELSE usage_events.input_tokens END,
  output_tokens = CASE WHEN excluded.usage_reported = 1 THEN excluded.output_tokens ELSE usage_events.output_tokens END,
  cache_read_tokens = CASE WHEN excluded.usage_reported = 1 THEN excluded.cache_read_tokens ELSE usage_events.cache_read_tokens END,
  cache_write_tokens = CASE WHEN excluded.usage_reported = 1 THEN excluded.cache_write_tokens ELSE usage_events.cache_write_tokens END,
  cache_hit = CASE WHEN excluded.usage_reported = 1 THEN excluded.cache_hit ELSE usage_events.cache_hit END,
  reported_cost = COALESCE(excluded.reported_cost, usage_events.reported_cost),
  credits = COALESCE(excluded.credits, usage_events.credits),
  project = COALESCE(excluded.project, usage_events.project),
  usage_reported = CASE WHEN excluded.usage_reported = 1 THEN 1 ELSE usage_events.usage_reported END,
  attribution = excluded.attribution
"#;

pub(crate) fn ensure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(SCHEMA)?;
    for column in ["reported_cost", "credits"] {
        if !has_column(conn, "usage_events", column)? {
            conn.execute(
                &format!("ALTER TABLE usage_events ADD COLUMN {column} REAL"),
                [],
            )?;
        }
    }
    Ok(())
}

fn has_column(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut statement = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(1)?;
        if name == column {
            return Ok(true);
        }
    }
    Ok(false)
}

struct SessionContext {
    provider: String,
    model: String,
    account_id: Option<String>,
    project: Option<String>,
}

struct EventInsert {
    provider: String,
    model_id: String,
    account_id: Option<String>,
    started_at: i64,
    duration_ms: Option<i64>,
    input: i64,
    output: i64,
    cache_read: Option<i64>,
    cache_write: Option<i64>,
    cache_hit: Option<f64>,
    reported_cost: Option<f64>,
    credits: Option<f64>,
    project: Option<String>,
    usage_reported: bool,
    attribution: &'static str,
}

fn session_context(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<SessionContext>> {
    conn.query_row(
        "SELECT harness, model, provider_account_id, cwd FROM sessions WHERE id = ?1",
        [session_id],
        |row| {
            let project: String = row.get(3)?;
            Ok(SessionContext {
                provider: row.get(0)?,
                model: row.get(1)?,
                account_id: row.get(2)?,
                project: (!project.trim().is_empty()).then_some(project),
            })
        },
    )
    .optional()
}

fn text_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn token_field(metrics: &Value, key: &str) -> Option<i64> {
    metrics
        .get(key)
        .and_then(Value::as_i64)
        .map(|value| value.max(0))
}

fn event_from_block(block: &Value, context: &SessionContext) -> Option<(String, EventInsert)> {
    if block.get("role").and_then(Value::as_str) != Some("user") {
        return None;
    }
    if block.get("draft").and_then(Value::as_bool) == Some(true)
        || block.get("internal").and_then(Value::as_bool) == Some(true)
    {
        return None;
    }
    let block_id = text_field(block, "id")?.to_string();
    let started_at = block.get("startedAt").and_then(Value::as_i64)?;
    let turn_model = block.get("turnModel");
    let model_harness = turn_model.and_then(|value| text_field(value, "harness"));
    let model_id = turn_model.and_then(|value| text_field(value, "id"));
    let attribution = if model_harness.is_some() && model_id.is_some() {
        "exact"
    } else {
        "approximate"
    };
    let metrics = block.get("turnMetrics");
    let input = metrics.and_then(|value| token_field(value, "inputTokens"));
    let output = metrics.and_then(|value| token_field(value, "outputTokens"));
    let cache_read = metrics.and_then(|value| token_field(value, "cacheReadTokens"));
    let cache_write = metrics.and_then(|value| token_field(value, "cacheWriteTokens"));
    let reported_cost = metrics
        .and_then(|value| value.get("reportedCostUsd"))
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite() && *value >= 0.0);
    let credits = metrics
        .and_then(|value| value.get("credits"))
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite() && *value >= 0.0);
    let usage_reported =
        input.is_some() || output.is_some() || cache_read.is_some() || cache_write.is_some();
    let duration_ms = block
        .get("durationMs")
        .and_then(Value::as_i64)
        .filter(|value| *value > 0);
    let provider = model_harness.unwrap_or(&context.provider);
    let model_id = model_id.unwrap_or(&context.model);
    if provider.is_empty() || model_id.is_empty() {
        return None;
    }
    Some((
        block_id,
        EventInsert {
            provider: provider.to_string(),
            model_id: model_id.to_string(),
            account_id: context.account_id.clone(),
            started_at,
            duration_ms,
            input: input.unwrap_or(0),
            output: output.unwrap_or(0),
            cache_read,
            cache_write,
            cache_hit: metrics
                .and_then(|value| value.get("cacheHitPercent"))
                .and_then(Value::as_f64),
            reported_cost,
            credits,
            project: context.project.clone(),
            usage_reported,
            attribution,
        },
    ))
}

pub(crate) fn record_blocks(
    conn: &Connection,
    source: UsageSource,
    session_id: &str,
    blocks: &Value,
) -> rusqlite::Result<usize> {
    let Some(blocks) = blocks.as_array() else {
        return Ok(0);
    };
    let Some(context) = session_context(conn, session_id)? else {
        return Ok(0);
    };
    let mut statement = conn.prepare(UPSERT)?;
    let mut written = 0;
    for block in blocks {
        let Some((block_id, event)) = event_from_block(block, &context) else {
            continue;
        };
        statement.execute(params![
            source.as_str(),
            session_id,
            block_id,
            event.provider,
            event.model_id,
            event.account_id,
            event.started_at,
            event.duration_ms,
            event.input,
            event.output,
            event.cache_read,
            event.cache_write,
            event.cache_hit,
            event.reported_cost,
            event.project,
            i64::from(event.usage_reported),
            event.attribution,
            event.credits,
        ])?;
        written += 1;
    }
    Ok(written)
}

pub(crate) fn backfill_status(conn: &Connection) -> rusqlite::Result<BackfillStatus> {
    let status = conn
        .query_row(
            "SELECT state, processed, total, started_at, finished_at, error FROM usage_backfill WHERE id = 1",
            [],
            |row| {
                Ok(BackfillStatus {
                    state: row.get(0)?,
                    processed: row.get(1)?,
                    total: row.get(2)?,
                    started_at: row.get(3)?,
                    finished_at: row.get(4)?,
                    error: row.get(5)?,
                })
            },
        )
        .optional()?;
    Ok(status.unwrap_or_default())
}

fn update_backfill_progress(conn: &Connection, processed: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE usage_backfill SET processed = ?1 WHERE id = 1",
        [processed],
    )?;
    Ok(())
}

const BACKFILL_YIELD: std::time::Duration = std::time::Duration::from_millis(5);

const LEGACY_SESSION_FILTER: &str = "blocks_json != '[]' AND blocks_json != ''
       AND NOT EXISTS (SELECT 1 FROM mono_transcripts m WHERE m.session_id = sessions.id)";

fn session_ids(conn: &Connection, sql: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare(sql)?
        .query_map([], |row| row.get(0))?
        .collect()
}

fn begin_backfill(conn: &Connection) -> rusqlite::Result<Option<Vec<(UsageSource, String)>>> {
    ensure_schema(conn)?;
    if backfill_status(conn)?.state == "complete" {
        return Ok(None);
    }
    let mut pending: Vec<_> = session_ids(
        conn,
        &format!("SELECT id FROM sessions WHERE {LEGACY_SESSION_FILTER}"),
    )?
    .into_iter()
    .map(|id| (UsageSource::Session, id))
    .collect();
    pending.extend(
        session_ids(
            conn,
            "SELECT DISTINCT session_id FROM mono_blocks ORDER BY session_id",
        )?
        .into_iter()
        .map(|id| (UsageSource::Mono, id)),
    );
    conn.execute(
        "INSERT INTO usage_backfill (id, state, processed, total, started_at, finished_at, error)
         VALUES (1, 'running', 0, ?1, ?2, NULL, NULL)
         ON CONFLICT(id) DO UPDATE SET
           state = 'running', processed = 0, total = excluded.total,
           started_at = excluded.started_at, finished_at = NULL, error = NULL",
        params![pending.len() as i64, now_millis()],
    )?;
    Ok(Some(pending))
}

fn backfill_session(
    conn: &Connection,
    source: UsageSource,
    id: &str,
    processed: i64,
) -> rusqlite::Result<bool> {
    if backfill_status(conn)?.state != "running" {
        return Ok(false);
    }
    let blocks = match source {
        UsageSource::Session => conn
            .query_row(
                &format!(
                    "SELECT blocks_json FROM sessions WHERE id = ?1 AND {LEGACY_SESSION_FILTER}"
                ),
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok()),
        UsageSource::Mono => {
            let mut statement = conn
                .prepare("SELECT block_json FROM mono_blocks WHERE session_id = ?1 ORDER BY seq")?;
            let mut rows = statement.query([id])?;
            let mut blocks = Vec::new();
            while let Some(row) = rows.next()? {
                if let Ok(block) = serde_json::from_str(row.get_ref(0)?.as_str()?) {
                    blocks.push(block);
                }
            }
            Some(Value::Array(blocks))
        }
    };
    let transaction = conn.unchecked_transaction()?;
    if let Some(blocks) = blocks {
        record_blocks(&transaction, source, id, &blocks)?;
    }
    update_backfill_progress(&transaction, processed)?;
    transaction.commit()?;
    Ok(true)
}

fn finish_backfill(conn: &Connection, result: &rusqlite::Result<()>) -> rusqlite::Result<()> {
    match result {
        Ok(()) => conn.execute(
            "UPDATE usage_backfill SET state = 'complete', processed = total, finished_at = ?1
             WHERE id = 1 AND state = 'running'",
            params![now_millis()],
        )?,
        Err(error) => conn.execute(
            "UPDATE usage_backfill SET state = 'failed', error = ?1, finished_at = ?2
             WHERE id = 1 AND state = 'running'",
            params![error.to_string(), now_millis()],
        )?,
    };
    Ok(())
}

fn drive_backfill(
    mut step: impl FnMut(&mut dyn FnMut(&Connection) -> rusqlite::Result<()>) -> Result<(), String>,
) -> Result<(), String> {
    let mut pending = None;
    step(&mut |conn| {
        pending = begin_backfill(conn)?;
        Ok(())
    })?;
    let Some(pending) = pending else {
        return Ok(());
    };
    for (index, (source, id)) in pending.iter().enumerate() {
        let mut running = true;
        step(&mut |conn| {
            let result = backfill_session(conn, *source, id, index as i64 + 1);
            match result {
                Ok(next) => running = next,
                Err(error) => {
                    let failed = Err(error);
                    finish_backfill(conn, &failed)?;
                    return failed;
                }
            }
            Ok(())
        })?;
        if !running {
            return Ok(());
        }
    }
    step(&mut |conn| finish_backfill(conn, &Ok(())))
}

pub(crate) fn run_backfill(store: &SessionStore) -> Result<(), String> {
    drive_backfill(|work| {
        {
            let conn = store.lock_conn()?;
            work(&conn).map_err(|error| error.to_string())?;
        }
        std::thread::sleep(BACKFILL_YIELD);
        Ok(())
    })
}

pub(crate) fn clear_history(conn: &Connection) -> rusqlite::Result<usize> {
    ensure_schema(conn)?;
    finish_backfill(conn, &Ok(()))?;
    conn.execute("DELETE FROM usage_events", [])
}

struct EventRow {
    provider: String,
    model_id: String,
    started_at: i64,
    duration_ms: Option<i64>,
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
    usage_reported: bool,
    reported_cost: Option<f64>,
    credits: Option<f64>,
    session_id: String,
    project: Option<String>,
}

impl UsageTotals {
    fn add(&mut self, event: &EventRow) {
        self.turns += 1;
        self.input += event.input;
        self.output += event.output;
        self.cache_read += event.cache_read;
        self.cache_write += event.cache_write;
        self.total = self.input + self.output + self.cache_read + self.cache_write;
        if !event.usage_reported {
            self.usage_not_reported += 1;
        }
        if let Some(cost) = event.reported_cost {
            self.reported_cost += cost;
        }
        self.credits += event.credits.unwrap_or(0.0);
    }
}

fn normalized_input_tokens(provider: &str, raw_input: i64, cache_read: i64) -> i64 {
    // EXTERNAL(Codex CLI): Codex reports raw input token counts inclusive of cached reads,
    // unlike other providers, so cache_read must be subtracted when computing non-cached input.
    if provider == "codex" {
        raw_input.saturating_sub(cache_read).max(0)
    } else {
        raw_input
    }
}

fn append_filter_clauses(
    sql: &mut String,
    args: &mut Vec<rusqlite::types::Value>,
    filter: &UsageFilter,
    alias: &str,
) {
    if let Some(from) = filter.from {
        sql.push_str(&format!(" AND {alias}.started_at >= ?"));
        args.push(from.into());
    }
    if let Some(to) = filter.to {
        sql.push_str(&format!(" AND {alias}.started_at < ?"));
        args.push(to.into());
    }
    if !filter.providers.is_empty() {
        sql.push_str(&format!(" AND {alias}.provider IN ("));
        for (index, provider) in filter.providers.iter().enumerate() {
            if index > 0 {
                sql.push(',');
            }
            sql.push('?');
            args.push(provider.clone().into());
        }
        sql.push(')');
    }
    if !filter.models.is_empty() {
        sql.push_str(&format!(" AND {alias}.model_id IN ("));
        for (index, model) in filter.models.iter().enumerate() {
            if index > 0 {
                sql.push(',');
            }
            sql.push('?');
            args.push(model.clone().into());
        }
        sql.push(')');
    }
}

fn load_events(conn: &Connection, filter: &UsageFilter) -> rusqlite::Result<Vec<EventRow>> {
    let mut sql = String::from(
        "SELECT e.provider, e.model_id, e.started_at, e.duration_ms, e.input_tokens,
                e.output_tokens, e.cache_read_tokens, e.cache_write_tokens,
                e.usage_reported, e.reported_cost, e.session_id, e.project, e.credits
         FROM usage_events e WHERE 1 = 1",
    );
    let mut args: Vec<rusqlite::types::Value> = Vec::new();
    append_filter_clauses(&mut sql, &mut args, filter, "e");
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(rusqlite::params_from_iter(args), |row| {
        let provider: String = row.get(0)?;
        let raw_input: i64 = row.get(4)?;
        let cache_read = row.get::<_, Option<i64>>(6)?.unwrap_or(0);
        let input = normalized_input_tokens(&provider, raw_input, cache_read);
        Ok(EventRow {
            provider,
            model_id: row.get(1)?,
            started_at: row.get(2)?,
            duration_ms: row.get(3)?,
            input,
            output: row.get(5)?,
            cache_read,
            cache_write: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
            usage_reported: row.get::<_, i64>(8)? != 0,
            reported_cost: row.get(9)?,
            session_id: row.get(10)?,
            project: row.get(11)?,
            credits: row.get(12)?,
        })
    })?;
    rows.collect()
}

fn local_parts(ms: i64, tz_offset_minutes: i32) -> Option<(String, u32, String, String)> {
    let utc = time::OffsetDateTime::from_unix_timestamp(ms.div_euclid(1000)).ok()?;
    let offset = time::UtcOffset::from_whole_seconds(tz_offset_minutes.saturating_mul(60)).ok()?;
    let local = utc.to_offset(offset);
    let date = format!(
        "{:04}-{:02}-{:02}",
        local.year(),
        local.month() as u8,
        local.day()
    );
    let month = format!("{:04}-{:02}", local.year(), local.month() as u8);
    let days = local.date().to_julian_day() - 2_440_588;
    let weekday = (days + 3).rem_euclid(7);
    let week_start = time::Date::from_julian_day(2_440_588 + days - weekday).ok()?;
    let week = format!(
        "{:04}-{:02}-{:02}",
        week_start.year(),
        week_start.month() as u8,
        week_start.day()
    );
    Some((date, local.hour() as u32, week, month))
}

fn metric_value(totals: &UsageTotals, metric: &str) -> i64 {
    match metric {
        "turns" => totals.turns,
        "input" => totals.input,
        "output" => totals.output,
        "cached" => totals.cache_read + totals.cache_write,
        _ => totals.total,
    }
}

pub(crate) fn query_heatmap(
    conn: &Connection,
    filter: &UsageFilter,
    tz_offset_minutes: i32,
    bucket: &str,
    metric: &str,
) -> rusqlite::Result<Vec<HeatmapCell>> {
    let hourly = bucket == "hour";
    let mut cells: std::collections::BTreeMap<(String, Option<u32>), UsageTotals> =
        std::collections::BTreeMap::new();
    for event in load_events(conn, filter)? {
        let Some((date, hour, _, _)) = local_parts(event.started_at, tz_offset_minutes) else {
            continue;
        };
        let key = (date, hourly.then_some(hour));
        cells.entry(key).or_default().add(&event);
    }
    Ok(cells
        .into_iter()
        .map(|((date, hour), totals)| HeatmapCell {
            date,
            hour,
            turns: totals.turns,
            input: totals.input,
            output: totals.output,
            cached: totals.cache_read + totals.cache_write,
            total: totals.total,
            usage_not_reported: totals.usage_not_reported,
            value: metric_value(&totals, metric),
        })
        .collect())
}

pub(crate) fn query_breakdown(
    conn: &Connection,
    group_by: &str,
    filter: &UsageFilter,
    tz_offset_minutes: i32,
) -> rusqlite::Result<Vec<BreakdownRow>> {
    let mut groups: std::collections::BTreeMap<
        String,
        (Option<String>, Option<String>, UsageTotals, i64, u64, u64),
    > = std::collections::BTreeMap::new();
    for event in load_events(conn, filter)? {
        let key = match group_by {
            "provider" => event.provider.clone(),
            "model" => format!("{}:{}", event.provider, event.model_id),
            "day" | "week" | "month" => {
                let Some((date, _, week, month)) = local_parts(event.started_at, tz_offset_minutes)
                else {
                    continue;
                };
                match group_by {
                    "day" => date,
                    "week" => week,
                    _ => month,
                }
            }
            _ => event.provider.clone(),
        };
        let entry = groups
            .entry(key)
            .or_insert_with(|| (None, None, UsageTotals::default(), 0, 0, 0));
        if group_by == "provider" {
            entry.0 = Some(event.provider.clone());
        } else if group_by == "model" {
            entry.0 = Some(event.provider.clone());
            entry.1 = Some(event.model_id.clone());
        }
        entry.2.add(&event);
        if let Some(duration_ms) = event.duration_ms.filter(|value| *value > 0) {
            entry.3 += duration_ms;
            entry.4 += 1;
            entry.5 += event.output.max(0) as u64;
        }
    }
    Ok(groups
        .into_iter()
        .map(
            |(key, (provider, model_id, totals, duration_ms, timed_turns, timed_output))| {
                BreakdownRow {
                    key,
                    provider,
                    model_id,
                    totals,
                    duration_ms: Some(duration_ms),
                    timed_turns,
                    timed_output,
                }
            },
        )
        .collect())
}

pub(crate) fn query_model_series(
    conn: &Connection,
    filter: &UsageFilter,
    tz_offset_minutes: i32,
    bucket: &str,
) -> rusqlite::Result<Vec<ModelSeriesRow>> {
    let mut groups: std::collections::BTreeMap<(String, String, String), UsageTotals> =
        std::collections::BTreeMap::new();
    for event in load_events(conn, filter)? {
        let Some((date, _, week, month)) = local_parts(event.started_at, tz_offset_minutes) else {
            continue;
        };
        let key = match bucket {
            "week" => week,
            "month" => month,
            _ => date,
        };
        groups
            .entry((key, event.provider.clone(), event.model_id.clone()))
            .or_default()
            .add(&event);
    }
    Ok(groups
        .into_iter()
        .map(|((bucket, provider, model_id), totals)| ModelSeriesRow {
            bucket,
            provider,
            model_id,
            totals,
        })
        .collect())
}

pub(crate) fn query_top(
    conn: &Connection,
    kind: &str,
    filter: &UsageFilter,
    limit: u32,
) -> rusqlite::Result<Vec<TopRow>> {
    let by_session = kind != "projects";
    struct TopAccumulator {
        project: Option<String>,
        model_id: Option<String>,
        provider: Option<String>,
        duration_ms: i64,
        last_active: i64,
        totals: UsageTotals,
    }
    let mut groups: std::collections::BTreeMap<String, TopAccumulator> =
        std::collections::BTreeMap::new();
    for event in load_events(conn, filter)? {
        let key = if by_session {
            event.session_id.clone()
        } else {
            match event.project.clone() {
                Some(project) => project,
                None => continue,
            }
        };
        let entry = groups.entry(key).or_insert_with(|| TopAccumulator {
            project: None,
            model_id: None,
            provider: None,
            duration_ms: 0,
            last_active: 0,
            totals: UsageTotals::default(),
        });
        entry.project = event.project.clone().or(entry.project.take());
        entry.model_id = Some(event.model_id.clone());
        entry.provider = Some(event.provider.clone());
        entry.duration_ms += event.duration_ms.unwrap_or(0);
        entry.last_active = entry.last_active.max(event.started_at);
        entry.totals.add(&event);
    }
    let mut rows: Vec<TopRow> = groups
        .into_iter()
        .map(|(key, acc)| TopRow {
            key,
            project: acc.project,
            totals: acc.totals,
            duration_ms: Some(acc.duration_ms),
            model_id: acc.model_id,
            provider: acc.provider,
            last_active: Some(acc.last_active),
        })
        .collect();
    rows.sort_by(|left, right| {
        right
            .totals
            .total
            .cmp(&left.totals.total)
            .then(right.totals.turns.cmp(&left.totals.turns))
            .then(left.key.cmp(&right.key))
    });
    rows.truncate(limit.clamp(1, 1_000) as usize);
    Ok(rows)
}

pub(crate) fn query_models(
    conn: &Connection,
    filter: &UsageFilter,
) -> rusqlite::Result<Vec<ModelRow>> {
    struct ModelAccumulator {
        totals: UsageTotals,
        duration_ms: i64,
        last_used: i64,
    }
    let mut groups: std::collections::BTreeMap<(String, String), ModelAccumulator> =
        std::collections::BTreeMap::new();
    for event in load_events(conn, filter)? {
        let entry = groups
            .entry((event.provider.clone(), event.model_id.clone()))
            .or_insert_with(|| ModelAccumulator {
                totals: UsageTotals::default(),
                duration_ms: 0,
                last_used: 0,
            });
        entry.totals.add(&event);
        entry.duration_ms += event.duration_ms.unwrap_or(0);
        entry.last_used = entry.last_used.max(event.started_at);
    }
    let mut rows: Vec<ModelRow> = groups
        .into_iter()
        .map(|((provider, model_id), accumulator)| ModelRow {
            provider,
            model_id,
            avg_tokens_per_second: if accumulator.duration_ms > 0 {
                accumulator.totals.total as f64 / (accumulator.duration_ms as f64 / 1000.0)
            } else {
                0.0
            },
            totals: accumulator.totals,
            last_used: accumulator.last_used,
        })
        .collect();
    rows.sort_by(|left, right| {
        right
            .totals
            .total
            .cmp(&left.totals.total)
            .then(left.provider.cmp(&right.provider))
            .then(left.model_id.cmp(&right.model_id))
    });
    Ok(rows)
}

#[tauri::command(async)]
pub fn usage_query_heatmap(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
    tz_offset_minutes: i32,
    bucket: String,
    metric: String,
) -> Result<Vec<HeatmapCell>, String> {
    store.with_read_conn(|conn| query_heatmap(conn, &filters, tz_offset_minutes, &bucket, &metric))
}

#[tauri::command(async)]
pub fn usage_query_breakdown(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
    group_by: String,
    tz_offset_minutes: i32,
) -> Result<Vec<BreakdownRow>, String> {
    store.with_read_conn(|conn| query_breakdown(conn, &group_by, &filters, tz_offset_minutes))
}

#[tauri::command(async)]
pub fn usage_query_top(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
    kind: String,
    limit: u32,
) -> Result<Vec<TopRow>, String> {
    store.with_read_conn(|conn| query_top(conn, &kind, &filters, limit))
}

#[tauri::command(async)]
pub fn usage_query_models(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
) -> Result<Vec<ModelRow>, String> {
    store.with_read_conn(|conn| query_models(conn, &filters))
}

pub(crate) fn query_turns(
    conn: &Connection,
    filter: &UsageFilter,
    limit: u32,
) -> rusqlite::Result<Vec<TurnUsageRow>> {
    ensure_schema(conn)?;
    let mut sql = String::from(
        "SELECT e.source, e.session_id, s.title, e.block_id, e.provider, e.model_id,
                e.account_id, e.started_at, e.duration_ms, e.input_tokens,
                e.output_tokens, e.cache_read_tokens, e.cache_write_tokens,
                e.cache_hit, e.reported_cost, e.project, e.usage_reported, e.attribution
         FROM usage_events e
         LEFT JOIN sessions s ON s.id = e.session_id
         WHERE 1 = 1",
    );
    let mut args: Vec<rusqlite::types::Value> = Vec::new();
    append_filter_clauses(&mut sql, &mut args, filter, "e");
    sql.push_str(" ORDER BY e.started_at DESC, e.id DESC LIMIT ?");
    args.push(i64::from(limit.clamp(1, 500)).into());
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(rusqlite::params_from_iter(args), |row| {
        let provider: String = row.get(4)?;
        let raw_input: i64 = row.get(9)?;
        let output_tokens: i64 = row.get(10)?;
        let cache_read_tokens = row.get::<_, Option<i64>>(11)?.unwrap_or(0);
        let cache_write_tokens = row.get::<_, Option<i64>>(12)?.unwrap_or(0);
        let input_tokens = normalized_input_tokens(&provider, raw_input, cache_read_tokens);
        let total_tokens = input_tokens + output_tokens + cache_read_tokens + cache_write_tokens;
        let duration_ms: Option<i64> = row.get(8)?;
        let tokens_per_second = match duration_ms {
            Some(ms) if ms > 0 => total_tokens as f64 / (ms as f64 / 1000.0),
            _ => 0.0,
        };
        let usage_reported = row.get::<_, i64>(16)? != 0;
        let stored_cache_hit: Option<f64> = row.get(13)?;
        let cache_hit = stored_cache_hit.or_else(|| {
            let prompt_tokens = input_tokens + cache_read_tokens;
            if usage_reported && prompt_tokens > 0 && cache_read_tokens > 0 {
                Some((cache_read_tokens as f64 / prompt_tokens as f64) * 100.0)
            } else {
                None
            }
        });
        let session_title = row
            .get::<_, Option<String>>(2)?
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        Ok(TurnUsageRow {
            source: row.get(0)?,
            session_id: row.get(1)?,
            session_title,
            block_id: row.get(3)?,
            provider,
            model_id: row.get(5)?,
            account_id: row.get(6)?,
            started_at: row.get(7)?,
            duration_ms,
            input_tokens,
            output_tokens,
            cache_read_tokens,
            cache_write_tokens,
            total_tokens,
            cache_hit,
            tokens_per_second,
            reported_cost_usd: row.get(14)?,
            project: row.get(15)?,
            usage_reported,
            attribution: row.get(17)?,
        })
    })?;
    rows.collect()
}

#[tauri::command(async)]
pub fn usage_query_model_series(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
    tz_offset_minutes: i32,
    bucket: String,
) -> Result<Vec<ModelSeriesRow>, String> {
    store.with_read_conn(|conn| query_model_series(conn, &filters, tz_offset_minutes, &bucket))
}

#[tauri::command(async)]
pub fn usage_query_turns(
    store: State<'_, SessionStore>,
    filters: UsageFilter,
    limit: Option<u32>,
) -> Result<Vec<TurnUsageRow>, String> {
    store.with_read_conn(|conn| query_turns(conn, &filters, limit.unwrap_or(200)))
}

#[tauri::command(async)]
pub fn usage_backfill_status(store: State<'_, SessionStore>) -> Result<BackfillStatus, String> {
    store.with_read_conn(backfill_status)
}

#[tauri::command(async)]
pub fn usage_clear_history(store: State<'_, SessionStore>) -> Result<usize, String> {
    let conn = store.lock_conn()?;
    clear_history(&conn).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_store::{upsert_session, SessionUpsert};
    use serde_json::json;

    const T1: i64 = 1_793_665_800_000;
    const T2: i64 = 1_793_748_600_000;
    const T3: i64 = 1_793_754_000_000;

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    fn insert_session(
        conn: &Connection,
        id: &str,
        provider: &str,
        model: &str,
        cwd: &str,
        account: Option<&str>,
    ) {
        conn.execute(
            "INSERT INTO sessions (id, cwd, harness, model, model_settings, runtime_mode, title, blocks_json, created_at, updated_at, provider_account_id)
             VALUES (?1, ?2, ?3, ?4, '{}', 'default', 'Title', '[]', 0, 0, ?5)",
            params![id, cwd, provider, model, account],
        )
        .unwrap();
    }

    fn user_block(id: &str, started_at: i64, tokens: Option<(i64, i64, i64, i64)>) -> Value {
        let mut block = json!({
            "id": id,
            "role": "user",
            "text": "hello",
            "startedAt": started_at,
            "durationMs": 1000,
            "turnModel": {
                "harness": "claude",
                "id": "claude:claude-sonnet-4-5",
                "name": "Claude Sonnet 4.5"
            }
        });
        if let Some((input, output, cache_read, cache_write)) = tokens {
            block["turnMetrics"] = json!({
                "inputTokens": input,
                "outputTokens": output,
                "cacheReadTokens": cache_read,
                "cacheWriteTokens": cache_write,
                "cacheHitPercent": 25
            });
        }
        block
    }

    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM usage_events", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn codex_cached_input_is_counted_once_without_rewriting_history() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "codex-usage", "codex", "gpt-5", "/tmp/proj", None);
        let mut block = user_block("u1", T1, Some((40_000, 1_000, 30_000, 0)));
        block["turnModel"] = json!({"harness": "codex", "id": "gpt-5"});
        record_blocks(&conn, UsageSource::Session, "codex-usage", &json!([block])).unwrap();
        let rows = query_breakdown(&conn, "provider", &UsageFilter::default(), 0).unwrap();
        assert_eq!(rows[0].totals.total, 41_000);
        assert_eq!(rows[0].totals.input, 10_000);
        assert_eq!(rows[0].totals.cache_read, 30_000);
        let raw: i64 = conn
            .query_row("SELECT input_tokens FROM usage_events", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(raw, 40_000);
    }

    #[test]
    fn same_model_ids_keep_distinct_provider_buckets() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "shared-model", "claude", "shared", "/tmp/proj", None);
        let mut first = user_block("u1", T1, Some((10, 5, 0, 0)));
        let mut second = user_block("u2", T2, Some((20, 10, 0, 0)));
        first["turnModel"] = json!({"harness": "claude", "id": "shared"});
        second["turnModel"] = json!({"harness": "opencode", "id": "shared"});
        record_blocks(
            &conn,
            UsageSource::Session,
            "shared-model",
            &json!([first, second]),
        )
        .unwrap();
        let rows = query_breakdown(&conn, "model", &UsageFilter::default(), 0).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].provider.as_deref(), Some("claude"));
        assert_eq!(rows[0].totals.total, 15);
        assert_eq!(rows[1].provider.as_deref(), Some("opencode"));
        assert_eq!(rows[1].totals.total, 30);
    }

    #[test]
    fn schema_creates_usage_tables() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('usage_events', 'usage_backfill')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(tables, 2);
        let indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name IN ('usage_events_started_idx', 'usage_events_provider_model_idx', 'usage_events_session_idx')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(indexes, 3);
    }

    #[test]
    fn schema_adds_reported_cost_to_an_existing_usage_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE usage_events (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               source TEXT NOT NULL,
               session_id TEXT NOT NULL,
               block_id TEXT NOT NULL,
               provider TEXT NOT NULL,
               model_id TEXT NOT NULL,
               account_id TEXT,
               started_at INTEGER NOT NULL,
               duration_ms INTEGER,
               input_tokens INTEGER NOT NULL DEFAULT 0,
               output_tokens INTEGER NOT NULL DEFAULT 0,
               cache_read_tokens INTEGER,
               cache_write_tokens INTEGER,
               cache_hit REAL,
               project TEXT,
               usage_reported INTEGER NOT NULL DEFAULT 0,
               attribution TEXT NOT NULL DEFAULT 'exact',
               UNIQUE (source, session_id, block_id)
             );",
        )
        .unwrap();
        ensure_schema(&conn).unwrap();
        let columns: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('usage_events') WHERE name = 'reported_cost'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(columns, 1);
    }

    #[test]
    fn upsert_is_idempotent_and_keeps_latest_metrics() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(
            &conn,
            "s1",
            "claude",
            "claude:fallback",
            "/tmp/proj",
            Some("acct"),
        );
        let mut block = user_block("u1", T1, Some((10, 5, 2, 1)));
        record_blocks(&conn, UsageSource::Session, "s1", &json!([block.clone()])).unwrap();
        block["turnMetrics"]["inputTokens"] = json!(20);
        block["durationMs"] = json!(2500);
        record_blocks(&conn, UsageSource::Session, "s1", &json!([block])).unwrap();

        assert_eq!(count(&conn), 1);
        let row: (i64, i64, i64, i64, String, Option<String>, i64, i64) = conn
            .query_row(
                "SELECT input_tokens, output_tokens, cache_read_tokens, duration_ms, provider, account_id, usage_reported, started_at FROM usage_events",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            row,
            (20, 5, 2, 2500, "claude".into(), Some("acct".into()), 1, T1)
        );
    }

    #[test]
    fn draft_internal_and_unsent_turns_are_ignored() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "claude", "claude:fallback", "/tmp/proj", None);
        let blocks = json!([
            user_block("sent", T1, Some((1, 1, 0, 0))),
            {
                "id": "draft",
                "role": "user",
                "text": "draft",
                "startedAt": T2,
                "draft": true,
                "turnMetrics": {"inputTokens": 9, "outputTokens": 9}
            },
            {
                "id": "internal",
                "role": "user",
                "text": "internal",
                "startedAt": T2,
                "internal": true,
                "turnMetrics": {"inputTokens": 8, "outputTokens": 8}
            },
            {"id": "unsent", "role": "user", "text": "no start"},
            {"id": "assistant", "role": "assistant", "text": "reply", "startedAt": T2}
        ]);
        record_blocks(&conn, UsageSource::Session, "s1", &blocks).unwrap();
        assert_eq!(count(&conn), 1);
        let block_id: String = conn
            .query_row("SELECT block_id FROM usage_events", [], |row| row.get(0))
            .unwrap();
        assert_eq!(block_id, "sent");
    }

    #[test]
    fn old_blocks_fall_back_to_session_model_and_are_approximate() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "cursor", "cursor:gpt-5", "/tmp/proj", None);
        let block = json!({
            "id": "old",
            "role": "user",
            "text": "hello",
            "startedAt": T1,
            "turnMetrics": {"inputTokens": 3, "outputTokens": 4}
        });
        record_blocks(&conn, UsageSource::Session, "s1", &json!([block])).unwrap();
        let row: (String, String, String, i64) = conn
            .query_row(
                "SELECT provider, model_id, attribution, usage_reported FROM usage_events",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(
            row,
            (
                "cursor".into(),
                "cursor:gpt-5".into(),
                "approximate".into(),
                1
            )
        );
    }

    #[test]
    fn turns_without_metrics_are_counted_but_not_reported() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "cursor", "cursor:gpt-5", "/tmp/proj", None);
        let block = json!({
            "id": "u1",
            "role": "user",
            "text": "hello",
            "startedAt": T1,
            "turnModel": {"harness": "cursor", "id": "cursor:gpt-5", "name": "GPT-5"}
        });
        record_blocks(&conn, UsageSource::Session, "s1", &json!([block])).unwrap();
        let (reported, input, output, attribution): (i64, i64, i64, String) = conn
            .query_row(
                "SELECT usage_reported, input_tokens, output_tokens, attribution FROM usage_events",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(
            (reported, input, output, attribution.as_str()),
            (0, 0, 0, "exact")
        );
    }

    #[test]
    fn deleting_a_session_keeps_its_usage_rows() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "claude", "claude:fallback", "/tmp/proj", None);
        record_blocks(
            &conn,
            UsageSource::Session,
            "s1",
            &json!([user_block("u1", T1, Some((1, 2, 0, 0)))]),
        )
        .unwrap();
        conn.execute("DELETE FROM sessions WHERE id = 's1'", [])
            .unwrap();
        assert_eq!(count(&conn), 1);
    }

    fn backfill_on(conn: &Connection) -> Result<(), String> {
        drive_backfill(|work| work(conn).map_err(|error| error.to_string()))
    }

    fn insert_sessions_with_blocks(conn: &Connection, count: usize) {
        for index in 0..count {
            let id = format!("s{index}");
            insert_session(conn, &id, "claude", "claude:fallback", "/tmp/proj", None);
            conn.execute(
                "UPDATE sessions SET blocks_json = ?1 WHERE id = ?2",
                params![
                    json!([user_block("u1", T1, Some((5, 5, 0, 0)))]).to_string(),
                    id
                ],
            )
            .unwrap();
        }
    }

    #[test]
    fn backfill_releases_the_store_between_sessions() {
        let store = store();
        insert_sessions_with_blocks(&store.lock_conn().unwrap(), 40);
        std::thread::scope(|scope| {
            let worker = scope.spawn(|| run_backfill(&store));
            let mut seen_partial = false;
            while !worker.is_finished() {
                let conn = store.lock_conn().unwrap();
                let status = backfill_status(&conn).unwrap_or_default();
                seen_partial |= status.state == "running" && status.processed < 40;
                drop(conn);
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            worker.join().unwrap().unwrap();
            assert!(seen_partial, "another writer must get in before the end");
        });
        let conn = store.lock_conn().unwrap();
        assert_eq!(count(&conn), 40);
        assert_eq!(backfill_status(&conn).unwrap().state, "complete");
    }

    #[test]
    fn clearing_history_stops_a_running_backfill() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_sessions_with_blocks(&conn, 3);
        let mut steps = 0;
        drive_backfill(|work| {
            work(&conn).map_err(|error| error.to_string())?;
            steps += 1;
            if steps == 2 {
                assert_eq!(clear_history(&conn).unwrap(), 1);
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(count(&conn), 0);
        backfill_on(&conn).unwrap();
        assert_eq!(count(&conn), 0);
    }

    #[test]
    fn an_interrupted_backfill_restarts_without_duplicates() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_sessions_with_blocks(&conn, 3);
        let mut steps = 0;
        let stopped = drive_backfill(|work| {
            steps += 1;
            if steps == 3 {
                return Err("quit".into());
            }
            work(&conn).map_err(|error| error.to_string())
        });
        assert!(stopped.is_err());
        assert_eq!(count(&conn), 1);
        backfill_on(&conn).unwrap();
        assert_eq!(count(&conn), 3);
        assert_eq!(backfill_status(&conn).unwrap().processed, 3);
    }

    #[test]
    fn backfill_is_idempotent_and_reports_completion() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "claude", "claude:fallback", "/tmp/proj", None);
        conn.execute(
            "UPDATE sessions SET blocks_json = ?1 WHERE id = 's1'",
            [json!([
                user_block("u1", T1, Some((5, 5, 0, 0))),
                user_block("u2", T2, Some((6, 6, 0, 0)))
            ])
            .to_string()],
        )
        .unwrap();

        insert_session(&conn, "m1", "codex", "codex:gpt-5", "/tmp/mono", None);
        conn.execute(
            "INSERT INTO mono_transcripts (session_id) VALUES ('m1')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO mono_blocks (session_id, seq, block_id, block_json, search_text, is_user, is_draft) VALUES (?1, 1, ?2, ?3, '', 1, 0)",
            params![
                "m1",
                "mu1",
                json!({
                    "id": "mu1",
                    "role": "user",
                    "text": "hi",
                    "startedAt": T3,
                    "turnMetrics": {"inputTokens": 7, "outputTokens": 8},
                    "turnModel": {"harness": "codex", "id": "codex:gpt-5", "name": "GPT-5"}
                })
                .to_string()
            ],
        )
        .unwrap();

        backfill_on(&conn).unwrap();
        let status = backfill_status(&conn).unwrap();
        assert_eq!(status.state, "complete");
        assert_eq!(status.processed, 2);
        assert_eq!(status.total, 2);
        assert!(status.finished_at.is_some());
        assert_eq!(count(&conn), 3);
        let sources: (i64, i64) = conn
            .query_row(
                "SELECT SUM(source = 'session'), SUM(source = 'mono') FROM usage_events",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(sources, (2, 1));

        backfill_on(&conn).unwrap();
        assert_eq!(count(&conn), 3);
    }

    #[test]
    fn heatmap_breakdown_top_and_models_aggregate_by_local_time() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "a", "claude", "claude:fallback", "/tmp/a", None);
        insert_session(&conn, "b", "cursor", "cursor:gpt-5", "/tmp/b", None);
        record_blocks(
            &conn,
            UsageSource::Session,
            "a",
            &json!([
                user_block("a1", T1, Some((10, 2, 4, 0))),
                user_block("a2", T2, Some((20, 3, 0, 0)))
            ]),
        )
        .unwrap();
        record_blocks(
            &conn,
            UsageSource::Session,
            "b",
            &json!([
                {
                    "id": "b1",
                    "role": "user",
                    "text": "hi",
                    "startedAt": T3,
                    "durationMs": 2000,
                    "turnModel": {"harness": "cursor", "id": "cursor:gpt-5", "name": "GPT-5"},
                    "turnMetrics": {"inputTokens": 30, "outputTokens": 6}
                }
            ]),
        )
        .unwrap();

        let days = query_heatmap(&conn, &UsageFilter::default(), 300, "day", "turns").unwrap();
        assert_eq!(days.len(), 2);
        assert_eq!(days[0].date, "2026-11-03");
        assert_eq!(days[0].turns, 1);
        assert_eq!(days[0].value, 1);
        assert_eq!(days[1].date, "2026-11-04");
        assert_eq!(days[1].turns, 2);

        let hours = query_heatmap(&conn, &UsageFilter::default(), 300, "hour", "input").unwrap();
        assert_eq!(hours.len(), 3);
        assert_eq!(
            (hours[0].date.as_str(), hours[0].hour),
            ("2026-11-03", Some(5))
        );
        assert_eq!(hours[0].input, 10);
        assert_eq!(
            (hours[1].date.as_str(), hours[1].hour),
            ("2026-11-04", Some(4))
        );
        assert_eq!(hours[2].input, 30);

        let providers = query_breakdown(&conn, "provider", &UsageFilter::default(), 300).unwrap();
        assert_eq!(providers.len(), 2);
        assert_eq!(providers[0].key, "claude");
        assert_eq!(providers[0].totals.turns, 2);
        assert_eq!(providers[0].totals.input, 30);
        assert_eq!(providers[0].totals.cache_read, 4);
        assert_eq!(providers[1].key, "cursor");
        assert_eq!(providers[1].timed_turns, 1);
        assert_eq!(providers[1].timed_output, 6);
        assert!(providers[0].timed_turns <= providers[0].totals.turns as u64);

        let by_day = query_breakdown(&conn, "day", &UsageFilter::default(), 300).unwrap();
        assert_eq!(by_day.len(), 2);
        assert_eq!(by_day[0].key, "2026-11-03");
        assert_eq!(by_day[1].key, "2026-11-04");

        let projects = query_top(&conn, "projects", &UsageFilter::default(), 10).unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].key, "/tmp/a");
        assert_eq!(projects[0].totals.turns, 2);
        assert_eq!(projects[1].key, "/tmp/b");

        let sessions = query_top(&conn, "sessions", &UsageFilter::default(), 10).unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(sessions[0].key, "a");

        let models = query_models(&conn, &UsageFilter::default()).unwrap();
        assert_eq!(models.len(), 2);
        let claude = models
            .iter()
            .find(|row| row.model_id == "claude:claude-sonnet-4-5")
            .unwrap();
        assert_eq!(claude.totals.turns, 2);
        assert_eq!(claude.totals.total, 39);
        assert!((claude.avg_tokens_per_second - 19.5).abs() < 0.001);
        assert_eq!(claude.last_used, T2);
    }

    #[test]
    fn provider_reported_cost_is_stored_apart_from_token_estimates() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "opencode", "opencode:glm-5", "/tmp/proj", None);
        let mut block = user_block("u1", T1, Some((10, 5, 0, 0)));
        block["turnModel"] =
            json!({"harness": "opencode", "id": "opencode:glm-5", "name": "GLM 5"});
        block["turnMetrics"]["reportedCostUsd"] = json!(0.0421);
        let cost_only = json!({
            "id": "u2",
            "role": "user",
            "text": "hello",
            "startedAt": T2,
            "turnModel": {"harness": "opencode", "id": "opencode:glm-5", "name": "GLM 5"},
            "turnMetrics": {"reportedCostUsd": 0.5}
        });
        record_blocks(
            &conn,
            UsageSource::Session,
            "s1",
            &json!([block.clone(), cost_only]),
        )
        .unwrap();

        let rows = query_breakdown(&conn, "provider", &UsageFilter::default(), 0).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].totals.input, 10);
        assert!((rows[0].totals.reported_cost - 0.5421).abs() < 1e-9);

        block["turnMetrics"] = json!({"inputTokens": 10, "outputTokens": 5});
        record_blocks(&conn, UsageSource::Session, "s1", &json!([block])).unwrap();
        let stored: f64 = conn
            .query_row(
                "SELECT reported_cost FROM usage_events WHERE block_id = 'u1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!((stored - 0.0421).abs() < 1e-9);
    }

    #[test]
    fn credits_add_up_without_becoming_dollars_and_survive_a_resave() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        conn.execute("ALTER TABLE usage_events DROP COLUMN credits", [])
            .unwrap();
        ensure_schema(&conn).unwrap();
        insert_session(&conn, "s1", "codebuddy", "codebuddy:glm", "/tmp/proj", None);
        let turn = |id: &str, at: i64, metrics: Value| {
            let mut block = user_block(id, at, None);
            block["turnModel"] =
                json!({"harness": "codebuddy", "id": "codebuddy:glm", "name": "GLM"});
            block["turnMetrics"] = metrics;
            block
        };
        let save = |blocks: Value| {
            record_blocks(&conn, UsageSource::Session, "s1", &blocks).unwrap();
        };
        save(json!([
            turn("u1", T1, json!({"credits": 0.64})),
            turn("u2", T2, json!({"credits": 1.28})),
        ]));
        save(json!([turn("u1", T1, json!({}))]));

        let all = query_models(&conn, &UsageFilter::default()).unwrap();
        assert_eq!(all.len(), 1);
        assert!((all[0].totals.credits - 1.92).abs() < 1e-9);
        assert_eq!(all[0].totals.reported_cost, 0.0);

        let later = UsageFilter {
            from: Some(T2),
            ..UsageFilter::default()
        };
        let month = query_models(&conn, &later).unwrap();
        assert!((month[0].totals.credits - 1.28).abs() < 1e-9);
    }

    #[test]
    fn model_series_groups_tokens_per_local_bucket_and_model() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "a", "claude", "claude:fallback", "/tmp/a", None);
        insert_session(&conn, "b", "cursor", "cursor:gpt-5", "/tmp/b", None);
        record_blocks(
            &conn,
            UsageSource::Session,
            "a",
            &json!([
                user_block("a1", T1, Some((10, 2, 4, 0))),
                user_block("a2", T2, Some((20, 3, 0, 0)))
            ]),
        )
        .unwrap();
        record_blocks(
            &conn,
            UsageSource::Session,
            "b",
            &json!([{
                "id": "b1",
                "role": "user",
                "text": "hi",
                "startedAt": T3,
                "turnModel": {"harness": "cursor", "id": "cursor:gpt-5", "name": "GPT-5"},
                "turnMetrics": {"inputTokens": 30, "outputTokens": 6}
            }]),
        )
        .unwrap();

        let rows = query_model_series(&conn, &UsageFilter::default(), 300, "day").unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(
            (
                rows[0].bucket.as_str(),
                rows[0].provider.as_str(),
                rows[0].model_id.as_str(),
                rows[0].totals.input,
            ),
            ("2026-11-03", "claude", "claude:claude-sonnet-4-5", 10)
        );
        assert_eq!(
            (rows[1].bucket.as_str(), rows[1].totals.input),
            ("2026-11-04", 20)
        );
        assert_eq!(
            (
                rows[2].bucket.as_str(),
                rows[2].provider.as_str(),
                rows[2].totals.input,
            ),
            ("2026-11-04", "cursor", 30)
        );
    }

    #[test]
    fn filters_scope_queries() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "a", "claude", "claude:fallback", "/tmp/a", None);
        insert_session(&conn, "b", "cursor", "cursor:gpt-5", "/tmp/b", None);
        record_blocks(
            &conn,
            UsageSource::Session,
            "a",
            &json!([user_block("a1", T1, Some((10, 0, 0, 0)))]),
        )
        .unwrap();
        record_blocks(
            &conn,
            UsageSource::Session,
            "b",
            &json!([
                {
                    "id": "b1",
                    "role": "user",
                    "text": "hi",
                    "startedAt": T3,
                    "turnModel": {"harness": "cursor", "id": "cursor:gpt-5", "name": "GPT-5"},
                    "turnMetrics": {"inputTokens": 30, "outputTokens": 0}
                }
            ]),
        )
        .unwrap();

        let filter = UsageFilter {
            providers: vec!["cursor".into()],
            ..UsageFilter::default()
        };
        let rows = query_breakdown(&conn, "provider", &filter, 0).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].key, "cursor");
        assert_eq!(rows[0].totals.input, 30);

        let range = UsageFilter {
            from: Some(T3),
            to: Some(T3 + 1),
            ..UsageFilter::default()
        };
        let rows = query_breakdown(&conn, "provider", &range, 0).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].key, "cursor");

        let by_model = UsageFilter {
            models: vec!["claude:claude-sonnet-4-5".into()],
            ..UsageFilter::default()
        };
        let rows = query_breakdown(&conn, "model", &by_model, 0).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].key, "claude:claude:claude-sonnet-4-5");
        assert_eq!(
            rows[0].model_id.as_deref(),
            Some("claude:claude-sonnet-4-5")
        );
    }

    #[test]
    fn clear_history_erases_events_but_not_the_completed_backfill_marker() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(&conn, "s1", "claude", "claude:fallback", "/tmp/proj", None);
        record_blocks(
            &conn,
            UsageSource::Session,
            "s1",
            &json!([user_block("u1", T1, Some((1, 2, 0, 0)))]),
        )
        .unwrap();
        backfill_on(&conn).unwrap();
        assert_eq!(count(&conn), 1);

        assert_eq!(clear_history(&conn).unwrap(), 1);
        assert_eq!(count(&conn), 0);
        let status = backfill_status(&conn).unwrap();
        assert_eq!(status.state, "complete");

        backfill_on(&conn).unwrap();
        assert_eq!(count(&conn), 0);
    }

    #[test]
    fn session_save_path_records_turns() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let session = SessionUpsert {
            sidebar_hidden: false,
            id: "s1".into(),
            cwd: "/tmp/proj".into(),
            harness: "claude".into(),
            model: "claude:fallback".into(),
            model_settings: json!({}),
            runtime_mode: "default".into(),
            title: "Title".into(),
            provider_session_id: None,
            provider_account_id: Some("acct".into()),
            fleet: None,
            blocks: json!([user_block("u1", T1, Some((9, 4, 1, 0)))]),
            queued_messages: vec![],
            queue_status: None,
            context_used: None,
            context_window: None,
            compaction_brief: None,
            branch: None,
            worktree_cwd: None,
            worktree_removed: false,
            linked_work_item: None,
            automation_id: None,
            source_session_id: None,
            creation_source: None,
            parent_session_id: None,
            turn_state: None,
            turn_state_at: None,
        };
        upsert_session(&conn, &session).unwrap();
        assert_eq!(count(&conn), 1);
        let (block_id, account): (String, Option<String>) = conn
            .query_row("SELECT block_id, account_id FROM usage_events", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(block_id, "u1");
        assert_eq!(account.as_deref(), Some("acct"));
    }

    #[test]
    fn query_turns_returns_per_turn_provider_report_with_session_titles_and_codex_normalization() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        insert_session(
            &conn,
            "s-claude",
            "claude",
            "claude:fallback",
            "/tmp/proj",
            None,
        );
        insert_session(&conn, "s-codex", "codex", "codex:gpt-5", "/tmp/proj", None);
        conn.execute(
            "UPDATE sessions SET title = 'Audit auth flow' WHERE id = 's-claude'",
            [],
        )
        .unwrap();

        record_blocks(
            &conn,
            UsageSource::Session,
            "s-claude",
            &json!([{
                "id": "u1",
                "role": "user",
                "text": "check cache",
                "startedAt": T1,
                "durationMs": 2000,
                "turnModel": {"harness": "claude", "id": "claude-sonnet-4-5", "name": "Sonnet"},
                "turnMetrics": {
                    "inputTokens": 400,
                    "outputTokens": 200,
                    "cacheReadTokens": 1200,
                    "cacheWriteTokens": 200,
                    "reportedCostUsd": 0.025
                }
            }]),
        )
        .unwrap();
        record_blocks(
            &conn,
            UsageSource::Session,
            "s-codex",
            &json!([{
                "id": "u2",
                "role": "user",
                "text": "codex turn",
                "startedAt": T3,
                "durationMs": 4000,
                "turnModel": {"harness": "codex", "id": "gpt-5-codex", "name": "GPT-5 Codex"},
                "turnMetrics": {
                    "inputTokens": 1000,
                    "outputTokens": 500,
                    "cacheReadTokens": 600
                }
            }]),
        )
        .unwrap();

        let all = query_turns(&conn, &UsageFilter::default(), 50).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].session_id, "s-codex");
        assert_eq!(all[0].provider, "codex");
        assert_eq!(all[0].input_tokens, 400);
        assert_eq!(all[0].cache_read_tokens, 600);
        assert_eq!(all[0].total_tokens, 1500);
        assert!((all[0].tokens_per_second - 375.0).abs() < 0.01);

        assert_eq!(all[1].session_id, "s-claude");
        assert_eq!(all[1].session_title.as_deref(), Some("Audit auth flow"));
        assert_eq!(all[1].input_tokens, 400);
        assert_eq!(all[1].cache_read_tokens, 1200);
        assert!((all[1].cache_hit.unwrap() - 75.0).abs() < 0.01);
        assert_eq!(all[1].reported_cost_usd, Some(0.025));

        let filtered = query_turns(
            &conn,
            &UsageFilter {
                providers: vec!["claude".into()],
                ..UsageFilter::default()
            },
            50,
        )
        .unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].block_id, "u1");
    }

    #[test]
    #[ignore]
    fn real_db_checkpoint() {
        let path = std::env::var("VIBEGRID_USAGE_CHECK_DB").expect("VIBEGRID_USAGE_CHECK_DB");
        let store = SessionStore::open(path.into()).unwrap();
        let conn = store.lock_conn().unwrap();
        backfill_on(&conn).unwrap();
        let status = backfill_status(&conn).unwrap();
        let total: i64 = conn
            .query_row("SELECT COUNT(*) FROM usage_events", [], |row| row.get(0))
            .unwrap();
        let approximate: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM usage_events WHERE attribution = 'approximate'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let unreported: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM usage_events WHERE usage_reported = 0",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let mut statement = conn
            .prepare(
                "SELECT provider, COUNT(*), SUM(input_tokens), SUM(output_tokens), SUM(cache_read_tokens)
                 FROM usage_events GROUP BY provider ORDER BY provider",
            )
            .unwrap();
        let providers: Vec<(String, i64, i64, i64, i64)> = statement
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        println!(
            "usage checkpoint: total={total} approximate={approximate} unreported={unreported} state={} processed={} total_sessions={} providers={providers:?}",
            status.state, status.processed, status.total
        );
        let reported_total: f64 = conn
            .query_row(
                "SELECT COALESCE(SUM(reported_cost), 0) FROM usage_events",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let series = query_model_series(&conn, &UsageFilter::default(), 0, "day").unwrap();
        let first = series.first().map(|row| {
            (
                row.bucket.clone(),
                row.provider.clone(),
                row.model_id.clone(),
                row.totals.total,
                row.totals.reported_cost,
            )
        });
        println!(
            "usage checkpoint cost: reported_total={reported_total} series_rows={} first={first:?}",
            series.len()
        );
        crate::quota_history::ensure_schema(&conn).unwrap();
        let quota_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM quota_snapshots", [], |row| row.get(0))
            .unwrap();
        let quota_series: i64 = conn
            .query_row(
                "SELECT COUNT(DISTINCT provider || ':' || account_id || ':' || window_key)
                 FROM quota_snapshots",
                [],
                |row| row.get(0),
            )
            .unwrap();
        println!("usage checkpoint quota: snapshots={quota_rows} series={quota_series}");
        assert!(total > 0);
    }
}
