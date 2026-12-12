use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

const SPEND_URL: &str = "https://api.cursor.com/teams/spend";
const KEY_FILE: &str = "cursor-admin-key";
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
const PAGE_SIZE: u32 = 100;
const MAX_PAGES: u32 = 20;
const PLAN_MESSAGE: &str =
    "Cursor rejected this key. A Team Admin API key is required; personal plans are unsupported.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorTeamSpend {
    pub status: String,
    pub total_spend_cents: Option<i64>,
    pub member_count: Option<u32>,
    pub cycle_start: Option<i64>,
    pub fetched_at: i64,
    pub error: Option<String>,
}

#[derive(Debug, PartialEq)]
pub(crate) struct SpendPage {
    pub cents: Vec<i64>,
    pub total_pages: u32,
    pub member_count: Option<u32>,
    pub cycle_start: Option<i64>,
}

#[tauri::command]
pub fn cursor_admin_status(app: AppHandle) -> Result<bool, String> {
    Ok(read_key(&app)?.is_some())
}

#[tauri::command]
pub async fn cursor_admin_connect(app: AppHandle, api_key: String) -> Result<(), String> {
    let key = api_key.trim().to_string();
    if key.is_empty() {
        return Err("Paste a Cursor Team Admin API key first.".into());
    }
    let verify = key.clone();
    tauri::async_runtime::spawn_blocking(move || verify_key_access(&verify))
        .await
        .map_err(|error| error.to_string())??;
    write_key(&app, &key)
}

#[tauri::command]
pub fn cursor_admin_disconnect(app: AppHandle) -> Result<(), String> {
    delete_key(&app)
}

#[tauri::command]
pub async fn fetch_cursor_team_spend(app: AppHandle) -> Result<CursorTeamSpend, String> {
    let Some(key) = read_key(&app)? else {
        return Ok(spend_result(
            "unavailable",
            Some("Cursor Team Admin API key not connected.".into()),
        ));
    };
    tauri::async_runtime::spawn_blocking(move || fetch_spend(&key))
        .await
        .map_err(|error| error.to_string())?
}

fn key_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(KEY_FILE))
}

fn read_key(app: &AppHandle) -> Result<Option<String>, String> {
    let path = key_path(app)?;
    match fs::read_to_string(&path) {
        Ok(raw) => {
            let key = raw.trim().to_string();
            Ok(if key.is_empty() { None } else { Some(key) })
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn write_key(app: &AppHandle, key: &str) -> Result<(), String> {
    let path = key_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    write_secret_file(&path, key)
}

fn write_secret_file(path: &Path, key: &str) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|error| error.to_string())?;
        file.write_all(key.as_bytes())
            .map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        fs::write(path, key).map_err(|error| error.to_string())
    }
}

fn delete_key(app: &AppHandle) -> Result<(), String> {
    let path = key_path(app)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn spend_result(status: &str, error: Option<String>) -> CursorTeamSpend {
    CursorTeamSpend {
        status: status.into(),
        total_spend_cents: None,
        member_count: None,
        cycle_start: None,
        fetched_at: now_ms(),
        error,
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn parse_spend_page(value: &Value) -> Result<SpendPage, String> {
    let members = value
        .get("teamMemberSpend")
        .and_then(Value::as_array)
        .ok_or("Cursor response did not include team member spend.")?;
    let mut cents = Vec::with_capacity(members.len());
    for member in members {
        let spend = member
            .get("spendCents")
            .and_then(Value::as_i64)
            .ok_or("Cursor response included a non-numeric spend value.")?;
        cents.push(spend.max(0));
    }
    let total_pages = value
        .get("totalPages")
        .and_then(Value::as_u64)
        .map(|pages| pages.max(1).min(u64::from(MAX_PAGES)) as u32)
        .unwrap_or(1);
    Ok(SpendPage {
        cents,
        total_pages,
        member_count: value
            .get("totalMembers")
            .and_then(Value::as_u64)
            .map(|count| count as u32),
        cycle_start: value.get("subscriptionCycleStart").and_then(Value::as_i64),
    })
}

pub(crate) fn status_error(status: u16) -> Option<String> {
    if (200..300).contains(&status) {
        return None;
    }
    if status == 401 || status == 403 {
        return Some(PLAN_MESSAGE.into());
    }
    Some(format!("Cursor returned HTTP {status}."))
}

fn spend_page_request(
    agent: &ureq::Agent,
    key: &str,
    page: u32,
    page_size: u32,
) -> Result<SpendPage, String> {
    use base64::Engine as _;
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{key}:"));
    let body = json!({ "page": page, "pageSize": page_size }).to_string();
    match agent
        .post(SPEND_URL)
        .set("Authorization", &format!("Basic {auth}"))
        .set("Content-Type", "application/json")
        .send_string(&body)
    {
        Ok(response) => {
            let status = response.status();
            let body = response.into_string().unwrap_or_default();
            if let Some(error) = status_error(status) {
                return Err(error);
            }
            parse_spend_page(
                &serde_json::from_str(&body)
                    .map_err(|_| "Cursor returned an unreadable response.".to_string())?,
            )
        }
        Err(ureq::Error::Status(status, _)) => {
            Err(status_error(status).unwrap_or_else(|| format!("Cursor returned HTTP {status}.")))
        }
        Err(error) => Err(format!("Cursor team spend request failed: {error}")),
    }
}

fn verify_key_access(key: &str) -> Result<(), String> {
    let agent = ureq::AgentBuilder::new().timeout(HTTP_TIMEOUT).build();
    spend_page_request(&agent, key, 1, 1).map(|_| ())
}

fn fetch_spend(key: &str) -> Result<CursorTeamSpend, String> {
    let agent = ureq::AgentBuilder::new().timeout(HTTP_TIMEOUT).build();
    let first = spend_page_request(&agent, key, 1, PAGE_SIZE)?;
    let mut cents = first.cents;
    let mut total_pages = first.total_pages;
    let mut member_count = first.member_count;
    let mut cycle_start = first.cycle_start;
    let mut page = 2;
    while page <= total_pages && page <= MAX_PAGES {
        let next = spend_page_request(&agent, key, page, PAGE_SIZE)?;
        cents.extend(next.cents);
        total_pages = next.total_pages.min(MAX_PAGES);
        member_count = member_count.or(next.member_count);
        cycle_start = cycle_start.or(next.cycle_start);
        page += 1;
    }
    Ok(CursorTeamSpend {
        status: "ok".into(),
        total_spend_cents: Some(cents.iter().sum()),
        member_count,
        cycle_start,
        fetched_at: now_ms(),
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_member_spend_and_cycle() {
        let page = parse_spend_page(&json!({
            "teamMemberSpend": [
                { "spendCents": 1234 },
                { "spendCents": 0 },
                { "spendCents": -5 }
            ],
            "subscriptionCycleStart": 1_767_225_600_000i64,
            "totalMembers": 3,
            "totalPages": 3
        }))
        .unwrap();
        assert_eq!(page.cents, vec![1234, 0, 0]);
        assert_eq!(page.total_pages, 3);
        assert_eq!(page.cycle_start, Some(1_767_225_600_000));
    }

    #[test]
    fn rejects_envelopes_without_member_spend() {
        assert!(parse_spend_page(&json!({ "totalPages": 1 })).is_err());
        assert!(
            parse_spend_page(&json!({
                "teamMemberSpend": [{ "spendCents": "12.34" }]
            }))
            .is_err()
        );
    }

    #[test]
    fn names_the_team_plan_requirement_on_rejected_keys() {
        for status in [401, 403] {
            assert_eq!(status_error(status), Some(PLAN_MESSAGE.to_string()));
        }
        assert_eq!(
            status_error(500),
            Some("Cursor returned HTTP 500.".to_string())
        );
        assert_eq!(status_error(200), None);
    }
}
