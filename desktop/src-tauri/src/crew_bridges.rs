use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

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
    )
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
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SecretVaultRef {
    OnePassword {
        vault: String,
        item: String,
        field: String,
    },
    Bitwarden {
        item: String,
        field: String,
    },
}

pub fn parse_secret_vault_ref(handle: &str) -> Option<SecretVaultRef> {
    let trimmed = handle.trim();
    if let Some(rest) = trimmed.strip_prefix("op://") {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() == 3 {
            return Some(SecretVaultRef::OnePassword {
                vault: parts[0].to_string(),
                item: parts[1].to_string(),
                field: parts[2].to_string(),
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("bw://") {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() == 2 {
            return Some(SecretVaultRef::Bitwarden {
                item: parts[0].to_string(),
                field: parts[1].to_string(),
            });
        }
    }
    None
}

pub(crate) fn validate_bridge_config(cfg: &CrewBridgeConfig) -> Result<(), String> {
    if let Some(ref handle) = cfg.webhook_ref {
        let trimmed = handle.trim();
        if !trimmed.is_empty() && parse_secret_vault_ref(trimmed).is_none() {
            return Err(
                "Webhook ref must be a vault handle (op://<vault>/<item>/<field> or bw://<item>/<field>); plaintext URLs or tokens are rejected."
                    .to_string(),
            );
        }
    }
    Ok(())
}

pub(crate) fn save_bridge_db(
    conn: &Connection,
    cfg: &CrewBridgeConfig,
    now_ms: i64,
) -> Result<(), String> {
    validate_bridge_config(cfg)?;
    ensure_bridge_tables(conn).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO crew_messaging_bridges
         (bridge_id, platform, label, enabled, target_teammate_id, webhook_ref, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            cfg.bridge_id,
            cfg.platform,
            cfg.label,
            if cfg.enabled { 1 } else { 0 },
            cfg.target_teammate_id,
            cfg.webhook_ref,
            now_ms,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn list_bridges_db(conn: &Connection) -> rusqlite::Result<Vec<CrewBridgeConfig>> {
    ensure_bridge_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT bridge_id, platform, label, enabled, target_teammate_id, webhook_ref
         FROM crew_messaging_bridges ORDER BY platform ASC, label ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CrewBridgeConfig {
                bridge_id: r.get(0)?,
                platform: r.get(1)?,
                label: r.get(2)?,
                enabled: r.get::<_, i64>(3)? != 0,
                target_teammate_id: r.get(4)?,
                webhook_ref: r.get(5)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn crew_bridges_list(app: AppHandle) -> Result<Vec<CrewBridgeConfig>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_bridges_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn crew_bridges_save(app: AppHandle, config: CrewBridgeConfig) -> Result<(), String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    save_bridge_db(&conn, &config, now)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(parse_secret_vault_ref("plain-token"), None);

        let conn = Connection::open_in_memory().unwrap();
        let plaintext_cfg = CrewBridgeConfig {
            bridge_id: "slack-bad".into(),
            platform: "slack".into(),
            label: "#bad".into(),
            enabled: true,
            target_teammate_id: None,
            webhook_ref: Some("https://hooks.slack.com/services/T000/B000/XXXX".into()),
        };
        assert!(save_bridge_db(&conn, &plaintext_cfg, 1_000).is_err());

        let cfg = CrewBridgeConfig {
            bridge_id: "slack-eng".into(),
            platform: "slack".into(),
            label: "#eng-alerts".into(),
            enabled: true,
            target_teammate_id: Some("tm-lead".into()),
            webhook_ref: Some("op://Engineering/SlackBot/webhook".into()),
        };
        save_bridge_db(&conn, &cfg, 1_000).unwrap();
        let list = list_bridges_db(&conn).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].platform, "slack");
    }

    #[test]
    fn accepts_empty_webhook_ref_and_rejects_raw_tokens() {
        let empty_cfg = CrewBridgeConfig {
            bridge_id: "discord-1".into(),
            platform: "discord".into(),
            label: "Discord".into(),
            enabled: false,
            target_teammate_id: None,
            webhook_ref: Some("".into()),
        };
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
}
