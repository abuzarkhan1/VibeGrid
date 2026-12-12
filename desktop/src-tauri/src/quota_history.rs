//! Durable quota history. Each account/window pair is sampled into
//! `quota_snapshots`; unchanged samples are deduped and rows older than the
//! retention window are pruned. The webview can then draw a quota trend
//! without re-asking a provider for past states.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::session_store::{SessionStore, now_millis};

pub(crate) const RETENTION_MS: i64 = 90 * 24 * 60 * 60 * 1000;
/// Keep a heartbeat sample this often even when the percentage is unchanged,
/// so the trend line has a continuous baseline.
pub(crate) const HEARTBEAT_MS: i64 = 10 * 60 * 1000;
const MAX_WINDOWS_PER_INPUT: usize = 32;
const MAX_INPUTS_PER_CALL: usize = 128;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSnapshotInput {
    pub provider: String,
    pub account_id: String,
    pub source: String,
    pub captured_at: i64,
    #[serde(default)]
    pub windows: Vec<QuotaWindowInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowInput {
    pub key: String,
    pub minutes: Option<i64>,
    pub used_percent: f64,
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSeriesFilter {
    pub provider: String,
    pub account_id: String,
    pub window_key: String,
    pub from: Option<i64>,
    pub to: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaPoint {
    pub captured_at: i64,
    pub used_percent: f64,
    pub resets_at: Option<i64>,
}

pub(crate) fn ensure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS quota_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL,
  window_key TEXT NOT NULL,
  window_minutes INTEGER,
  used_percent REAL NOT NULL CHECK (used_percent >= 0 AND used_percent <= 100),
  resets_at INTEGER,
  source TEXT NOT NULL,
  captured_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS quota_snapshots_series_idx
  ON quota_snapshots (provider, account_id, window_key, captured_at);
CREATE INDEX IF NOT EXISTS quota_snapshots_captured_idx
  ON quota_snapshots (captured_at);
"#,
    )
}

pub(crate) fn record_snapshots(
    conn: &mut Connection,
    inputs: &[QuotaSnapshotInput],
) -> Result<usize, String> {
    if inputs.len() > MAX_INPUTS_PER_CALL {
        return Err("Too many quota snapshots in one call".into());
    }
    for input in inputs {
        validate_input(input)?;
    }
    ensure_schema(conn).map_err(|error| error.to_string())?;
    let anchor = inputs
        .iter()
        .map(|input| input.captured_at)
        .max()
        .unwrap_or_else(now_millis);
    let cutoff = anchor - RETENTION_MS;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM quota_snapshots WHERE captured_at < ?1",
        [cutoff],
    )
    .map_err(|error| error.to_string())?;
    let mut inserted = 0;
    {
        let mut latest = tx
            .prepare(
                "SELECT used_percent, resets_at, captured_at FROM quota_snapshots
                 WHERE provider = ?1 AND account_id = ?2 AND window_key = ?3
                 ORDER BY captured_at DESC, id DESC LIMIT 1",
            )
            .map_err(|error| error.to_string())?;
        let mut insert = tx
            .prepare(
                "INSERT INTO quota_snapshots (
                   provider, account_id, window_key, window_minutes,
                   used_percent, resets_at, source, captured_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|error| error.to_string())?;
        for input in inputs {
            for window in &input.windows {
                let previous = latest
                    .query_row(
                        params![
                            input.provider.trim(),
                            input.account_id.trim(),
                            window.key.trim()
                        ],
                        |row| {
                            Ok((
                                row.get::<_, f64>(0)?,
                                row.get::<_, Option<i64>>(1)?,
                                row.get::<_, i64>(2)?,
                            ))
                        },
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                let changed = match previous {
                    None => true,
                    Some((used, resets, captured_at)) => {
                        (used - window.used_percent).abs() >= 0.01
                            || resets != window.resets_at
                            || input.captured_at - captured_at >= HEARTBEAT_MS
                    }
                };
                if !changed {
                    continue;
                }
                insert
                    .execute(params![
                        input.provider.trim(),
                        input.account_id.trim(),
                        window.key.trim(),
                        window.minutes,
                        window.used_percent,
                        window.resets_at,
                        input.source.trim(),
                        input.captured_at,
                    ])
                    .map_err(|error| error.to_string())?;
                inserted += 1;
            }
        }
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(inserted)
}

pub(crate) fn query_series(
    conn: &Connection,
    filter: &QuotaSeriesFilter,
) -> rusqlite::Result<Vec<QuotaPoint>> {
    if !valid_text(&filter.provider)
        || !valid_text(&filter.account_id)
        || !valid_text(&filter.window_key)
    {
        return Err(rusqlite::Error::InvalidParameterName(
            "quota series filter".into(),
        ));
    }
    ensure_schema(conn)?;
    let mut statement = conn.prepare(
        "SELECT captured_at, used_percent, resets_at FROM quota_snapshots
         WHERE provider = ?1 AND account_id = ?2 AND window_key = ?3
           AND (?4 IS NULL OR captured_at >= ?4)
           AND (?5 IS NULL OR captured_at <= ?5)
         ORDER BY captured_at ASC, id ASC
         LIMIT 50000",
    )?;
    let rows = statement.query_map(
        params![
            filter.provider.trim(),
            filter.account_id.trim(),
            filter.window_key.trim(),
            filter.from,
            filter.to,
        ],
        |row| {
            Ok(QuotaPoint {
                captured_at: row.get(0)?,
                used_percent: row.get(1)?,
                resets_at: row.get(2)?,
            })
        },
    )?;
    rows.collect()
}

fn validate_input(input: &QuotaSnapshotInput) -> Result<(), String> {
    if !valid_text(&input.provider) {
        return Err("Quota snapshot provider is invalid".into());
    }
    if !valid_text(&input.account_id) {
        return Err("Quota snapshot account is invalid".into());
    }
    if !valid_text(&input.source) || input.source.trim().len() > 40 {
        return Err("Quota snapshot source is invalid".into());
    }
    if input.captured_at <= 0 {
        return Err("Quota snapshot time is invalid".into());
    }
    if input.windows.len() > MAX_WINDOWS_PER_INPUT {
        return Err("Too many quota windows in one snapshot".into());
    }
    for window in &input.windows {
        if !valid_text(&window.key) || window.key.trim().len() > 80 {
            return Err("Quota window key is invalid".into());
        }
        if !window.used_percent.is_finite() || !(0.0..=100.0).contains(&window.used_percent) {
            return Err("Quota window percentage is invalid".into());
        }
        if let Some(minutes) = window.minutes {
            if !(1..=525_600).contains(&minutes) {
                return Err("Quota window size is invalid".into());
            }
        }
        if let Some(resets_at) = window.resets_at {
            if resets_at <= 0 {
                return Err("Quota window reset time is invalid".into());
            }
        }
    }
    Ok(())
}

fn valid_text(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty() && value.chars().count() <= 200 && !value.chars().any(char::is_control)
}

#[tauri::command(async)]
pub fn quota_record_snapshots(
    store: State<'_, SessionStore>,
    snapshots: Vec<QuotaSnapshotInput>,
) -> Result<usize, String> {
    let mut conn = store.lock_conn()?;
    record_snapshots(&mut conn, &snapshots)
}

#[tauri::command(async)]
pub fn quota_query_series(
    store: State<'_, SessionStore>,
    filter: QuotaSeriesFilter,
) -> Result<Vec<QuotaPoint>, String> {
    store.with_read_conn(|conn| query_series(conn, &filter))
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: i64 = 1_793_665_800_000; // 2026-11-03T00:30:00Z

    fn window(key: &str, used_percent: f64, resets_at: Option<i64>) -> QuotaWindowInput {
        QuotaWindowInput {
            key: key.into(),
            minutes: Some(300),
            used_percent,
            resets_at,
        }
    }

    fn snapshot(captured_at: i64, windows: Vec<QuotaWindowInput>) -> QuotaSnapshotInput {
        QuotaSnapshotInput {
            provider: "claude".into(),
            account_id: "default".into(),
            source: "provider-api".into(),
            captured_at,
            windows,
        }
    }

    fn filter(key: &str) -> QuotaSeriesFilter {
        QuotaSeriesFilter {
            provider: "claude".into(),
            account_id: "default".into(),
            window_key: key.into(),
            from: None,
            to: None,
        }
    }

    fn conn() -> Connection {
        Connection::open_in_memory().unwrap()
    }

    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM quota_snapshots", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn records_windows_and_queries_them_in_time_order() {
        let mut conn = conn();
        let inserted = record_snapshots(
            &mut conn,
            &[
                snapshot(
                    T,
                    vec![
                        window("session", 10.0, None),
                        window("weekly", 5.0, Some(T + 86_400_000)),
                    ],
                ),
                snapshot(T + 900_000, vec![window("session", 35.5, None)]),
            ],
        )
        .unwrap();
        assert_eq!(inserted, 3);
        assert_eq!(
            query_series(&conn, &filter("session")).unwrap(),
            vec![
                QuotaPoint {
                    captured_at: T,
                    used_percent: 10.0,
                    resets_at: None
                },
                QuotaPoint {
                    captured_at: T + 900_000,
                    used_percent: 35.5,
                    resets_at: None
                },
            ]
        );
        assert_eq!(query_series(&conn, &filter("weekly")).unwrap().len(), 1);
    }

    #[test]
    fn repeated_identical_polls_are_deduped_until_the_heartbeat() {
        let mut conn = conn();
        let sample = |at: i64| snapshot(at, vec![window("session", 10.0, None)]);
        assert_eq!(record_snapshots(&mut conn, &[sample(T)]).unwrap(), 1);
        assert_eq!(
            record_snapshots(&mut conn, &[sample(T + 60_000)]).unwrap(),
            0
        );
        assert_eq!(
            record_snapshots(&mut conn, &[sample(T + HEARTBEAT_MS)]).unwrap(),
            1
        );
        assert_eq!(count(&conn), 2);
    }

    #[test]
    fn dedupe_is_per_window_and_new_reset_times_are_new_points() {
        let mut conn = conn();
        record_snapshots(
            &mut conn,
            &[snapshot(
                T,
                vec![
                    window("session", 10.0, None),
                    window("weekly", 20.0, Some(T + 1000)),
                ],
            )],
        )
        .unwrap();
        let inserted = record_snapshots(
            &mut conn,
            &[snapshot(
                T + 60_000,
                vec![
                    window("session", 10.0, None),
                    window("weekly", 25.0, Some(T + 1000)),
                ],
            )],
        )
        .unwrap();
        assert_eq!(inserted, 1);
        let inserted = record_snapshots(
            &mut conn,
            &[snapshot(
                T + 120_000,
                vec![window("weekly", 25.0, Some(T + 2000))],
            )],
        )
        .unwrap();
        assert_eq!(inserted, 1);
        assert_eq!(query_series(&conn, &filter("weekly")).unwrap().len(), 3);
    }

    #[test]
    fn retention_prunes_rows_older_than_ninety_days() {
        let mut conn = conn();
        record_snapshots(
            &mut conn,
            &[snapshot(
                T - RETENTION_MS - 1,
                vec![window("session", 1.0, None)],
            )],
        )
        .unwrap();
        assert_eq!(count(&conn), 1);
        record_snapshots(
            &mut conn,
            &[snapshot(T, vec![window("session", 2.0, None)])],
        )
        .unwrap();
        assert_eq!(count(&conn), 1);
        assert_eq!(
            query_series(&conn, &filter("session")).unwrap()[0].used_percent,
            2.0
        );
    }

    #[test]
    fn invalid_values_are_rejected_before_anything_is_written() {
        let mut conn = conn();
        ensure_schema(&conn).unwrap();
        let mut invalid = snapshot(T, vec![window("session", 10.0, None)]);
        invalid.provider = "  ".into();
        assert!(record_snapshots(&mut conn, &[invalid]).is_err());
        for used in [-1.0, 101.0, f64::NAN] {
            let error = record_snapshots(
                &mut conn,
                &[snapshot(T, vec![window("session", used, None)])],
            )
            .unwrap_err();
            assert!(
                error.contains("percentage"),
                "the validator, not the SQL CHECK, must reject {used}: {error}"
            );
        }
        assert!(
            record_snapshots(&mut conn, &[snapshot(T, vec![window("  ", 10.0, None)])]).is_err()
        );
        assert!(
            record_snapshots(
                &mut conn,
                &[snapshot(0, vec![window("session", 10.0, None)])]
            )
            .is_err()
        );
        assert!(
            record_snapshots(
                &mut conn,
                &[snapshot(T, vec![window("session", 10.0, Some(0))])]
            )
            .is_err()
        );
        assert_eq!(count(&conn), 0);
    }

    #[test]
    fn queries_filter_by_account_window_and_range() {
        let mut conn = conn();
        let mut other = snapshot(T, vec![window("session", 99.0, None)]);
        other.account_id = "second".into();
        record_snapshots(
            &mut conn,
            &[
                snapshot(T, vec![window("session", 10.0, None)]),
                snapshot(T + 60_000, vec![window("session", 20.0, None)]),
                other,
            ],
        )
        .unwrap();
        let mut range = filter("session");
        range.from = Some(T + 1);
        range.to = Some(T + 120_000);
        let points = query_series(&conn, &range).unwrap();
        assert_eq!(points.len(), 1);
        assert_eq!(points[0].used_percent, 20.0);
        assert_eq!(
            query_series(&conn, &filter("weekly")).unwrap().len(),
            0,
            "a window with no samples stays empty"
        );
        let mut second = filter("session");
        second.account_id = "second".into();
        assert_eq!(query_series(&conn, &second).unwrap().len(), 1);
    }

    #[test]
    fn invalid_filters_are_rejected_instead_of_returning_everything() {
        let conn = conn();
        let mut bad = filter("session");
        bad.account_id = "".into();
        assert!(query_series(&conn, &bad).is_err());
    }
}
