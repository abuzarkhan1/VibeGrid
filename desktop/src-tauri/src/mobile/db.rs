use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::grants::{Capability, Grants};
use super::protocol::{Receipt, ReceiptState};

const MIGRATIONS: [&str; 1] = [include_str!("migrations/001.sql")];
pub const RECEIPT_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
pub const AUDIT_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    #[serde(skip)]
    pub key: String,
    pub label: String,
    pub created: i64,
    pub seen: i64,
    #[serde(skip)]
    pub revoked: bool,
    #[serde(skip)]
    pub grant_version: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub at: i64,
    pub device: String,
    pub project: String,
    pub operation: String,
    pub result: String,
}

pub struct Host {
    pub id: String,
    pub secret: Vec<u8>,
    pub origin: Option<String>,
    pub port: u16,
    pub enabled: bool,
}

pub enum Claim {
    New,
    Existing(Receipt),
    Conflict,
}

pub struct Db(Connection);

fn text(error: rusqlite::Error) -> String {
    format!("Mobile access storage failed: {error}")
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|_| "Mobile access storage is unavailable.".to_string())?;
        }
        let connection = Connection::open(path).map_err(text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        Self::prepare(connection)
    }

    #[cfg(test)]
    pub fn memory() -> Self {
        Self::prepare(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn prepare(mut connection: Connection) -> Result<Self, String> {
        connection
            .execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;")
            .map_err(text)?;
        let version: usize = connection
            .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .map_err(text)? as usize;
        if version > MIGRATIONS.len() {
            return Err("Mobile access data was written by a newer VibeGrid.".into());
        }
        for (index, migration) in MIGRATIONS.iter().enumerate().skip(version) {
            let transaction = connection.transaction().map_err(text)?;
            transaction.execute_batch(migration).map_err(text)?;
            transaction
                .pragma_update(None, "user_version", (index + 1) as i64)
                .map_err(text)?;
            transaction.commit().map_err(text)?;
        }
        let db = Self(connection);
        db.ensure_host()?;
        Ok(db)
    }

    fn ensure_host(&self) -> Result<(), String> {
        self.0
            .execute(
                "INSERT OR IGNORE INTO host (id, host_id, secret) VALUES (1, ?1, ?2)",
                params![super::auth::random_id(16), super::auth::random_bytes(32)],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn host(&self) -> Result<Host, String> {
        self.0
            .query_row(
                "SELECT host_id, secret, origin, port, enabled FROM host WHERE id = 1",
                [],
                |row| {
                    Ok(Host {
                        id: row.get(0)?,
                        secret: row.get(1)?,
                        origin: row.get(2)?,
                        port: row.get::<_, i64>(3)? as u16,
                        enabled: row.get(4)?,
                    })
                },
            )
            .map_err(text)
    }

    pub fn set_host(&self, enabled: bool, port: u16, origin: Option<&str>) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE host SET enabled = ?1, port = ?2, origin = COALESCE(?3, origin) WHERE id = 1",
                params![enabled, port, origin],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn rotate_identity(&mut self) -> Result<(), String> {
        let transaction = self.0.transaction().map_err(text)?;
        for statement in ["DELETE FROM devices", "DELETE FROM receipts"] {
            transaction.execute(statement, []).map_err(text)?;
        }
        transaction
            .execute(
                "UPDATE host SET host_id = ?1, secret = ?2, origin = NULL WHERE id = 1",
                params![super::auth::random_id(16), super::auth::random_bytes(32)],
            )
            .map_err(text)?;
        transaction.commit().map_err(text)
    }

    pub fn add_device(&mut self, device: &Device, grants: &Grants) -> Result<(), String> {
        let transaction = self.0.transaction().map_err(text)?;
        transaction
            .execute(
                "INSERT INTO devices (id, key, label, created, seen) VALUES (?1, ?2, ?3, ?4, ?4)",
                params![device.id, device.key, device.label, device.created],
            )
            .map_err(text)?;
        write_grants(&transaction, &device.id, grants)?;
        transaction.commit().map_err(text)
    }

    pub fn device(&self, id: &str) -> Result<Option<Device>, String> {
        self.0
            .query_row(
                "SELECT id, key, label, created, seen, revoked, grant_version FROM devices WHERE id = ?1",
                [id],
                read_device,
            )
            .optional()
            .map_err(text)
    }

    pub fn devices(&self) -> Result<Vec<Device>, String> {
        let mut statement = self
            .0
            .prepare(
                "SELECT id, key, label, created, seen, revoked, grant_version FROM devices
                 WHERE revoked IS NULL ORDER BY seen DESC, id",
            )
            .map_err(text)?;
        let rows = statement.query_map([], read_device).map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    pub fn grants(&self, device: &str) -> Result<Grants, String> {
        let mut statement = self
            .0
            .prepare("SELECT project, capability FROM grants WHERE device = ?1")
            .map_err(text)?;
        let rows = statement
            .query_map([device], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(text)?;
        let mut grants = Grants::new();
        for row in rows {
            let (project, capability) = row.map_err(text)?;
            if let Some(capability) = Capability::parse(&capability) {
                grants.entry(project).or_default().insert(capability);
            }
        }
        Ok(grants)
    }

    pub fn set_grants(&mut self, device: &str, grants: &Grants) -> Result<(), String> {
        let transaction = self.0.transaction().map_err(text)?;
        transaction
            .execute("DELETE FROM grants WHERE device = ?1", [device])
            .map_err(text)?;
        write_grants(&transaction, device, grants)?;
        transaction
            .execute(
                "UPDATE devices SET grant_version = grant_version + 1 WHERE id = ?1",
                [device],
            )
            .map_err(text)?;
        transaction.commit().map_err(text)
    }

    pub fn rename_device(&self, device: &str, label: &str) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE devices SET label = ?2 WHERE id = ?1",
                params![device, label],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn touch(&self, device: &str, now: i64) -> Result<(), String> {
        self.0
            .execute(
                "UPDATE devices SET seen = ?2 WHERE id = ?1",
                params![device, now],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn revoke(&mut self, device: &str, now: i64) -> Result<bool, String> {
        let transaction = self.0.transaction().map_err(text)?;
        let changed = transaction
            .execute(
                "UPDATE devices SET revoked = ?2, grant_version = grant_version + 1
                 WHERE id = ?1 AND revoked IS NULL",
                params![device, now],
            )
            .map_err(text)?;
        transaction
            .execute("DELETE FROM grants WHERE device = ?1", [device])
            .map_err(text)?;
        transaction.commit().map_err(text)?;
        Ok(changed > 0)
    }

    pub fn claim(
        &mut self,
        device: &str,
        action: &str,
        digest: &str,
        project: &str,
        now: i64,
    ) -> Result<Claim, String> {
        let transaction = self.0.transaction().map_err(text)?;
        let inserted = transaction
            .execute(
                "INSERT OR IGNORE INTO receipts
                 (device, action, payload_digest, state, result_ids, project, expires)
                 VALUES (?1, ?2, ?3, 'accepted', '{}', ?4, ?5)",
                params![device, action, digest, project, now + RECEIPT_TTL_MS],
            )
            .map_err(text)?;
        let claim = if inserted == 1 {
            Claim::New
        } else {
            let (stored, receipt) = read_receipt(&transaction, device, action)?
                .ok_or_else(|| "The receipt disappeared.".to_string())?;
            if stored == digest {
                Claim::Existing(receipt)
            } else {
                Claim::Conflict
            }
        };
        transaction.commit().map_err(text)?;
        Ok(claim)
    }

    pub fn existing(
        &self,
        device: &str,
        action: &str,
        digest: &str,
    ) -> Result<Option<Claim>, String> {
        Ok(
            read_receipt(&self.0, device, action)?.map(|(stored, receipt)| {
                if stored == digest {
                    Claim::Existing(receipt)
                } else {
                    Claim::Conflict
                }
            }),
        )
    }

    pub fn finish(&self, device: &str, receipt: &Receipt) -> Result<(), String> {
        let ids = serde_json::to_string(receipt).map_err(|error| error.to_string())?;
        self.0
            .execute(
                "UPDATE receipts SET state = ?3, result_ids = ?4 WHERE device = ?1 AND action = ?2",
                params![device, receipt.id, receipt.state.key(), ids],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn receipt(&self, device: &str, action: &str) -> Result<Option<(String, Receipt)>, String> {
        let project = self
            .0
            .query_row(
                "SELECT project FROM receipts WHERE device = ?1 AND action = ?2",
                [device, action],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(text)?;
        let Some(project) = project else {
            return Ok(None);
        };
        Ok(read_receipt(&self.0, device, action)?.map(|(_, receipt)| (project, receipt)))
    }

    pub fn recover(&self) -> Result<usize, String> {
        self.0
            .execute(
                "UPDATE receipts SET state = 'unknown' WHERE state = 'accepted'",
                [],
            )
            .map_err(text)
    }

    pub fn prune(&self, now: i64) -> Result<(), String> {
        self.0
            .execute("DELETE FROM receipts WHERE expires <= ?1", [now])
            .map_err(text)?;
        self.0
            .execute("DELETE FROM audit WHERE time <= ?1", [now - AUDIT_TTL_MS])
            .map_err(text)?;
        self.0
            .execute(
                "DELETE FROM devices WHERE revoked IS NOT NULL AND revoked <= ?1",
                [now - AUDIT_TTL_MS],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn audit(
        &self,
        now: i64,
        device: &str,
        project: &str,
        operation: &str,
        result: &str,
    ) -> Result<(), String> {
        self.0
            .execute(
                "INSERT INTO audit (time, device, project, operation, result)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![now, device, project, operation, result],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn audit_page(
        &self,
        device: Option<&str>,
        limit: usize,
    ) -> Result<Vec<AuditEntry>, String> {
        let mut statement = self
            .0
            .prepare(
                "SELECT time, device, project, operation, result FROM audit
                 WHERE ?1 IS NULL OR device = ?1 ORDER BY time DESC, rowid DESC LIMIT ?2",
            )
            .map_err(text)?;
        let rows = statement
            .query_map(params![device, limit as i64], |row| {
                Ok(AuditEntry {
                    at: row.get(0)?,
                    device: row.get(1)?,
                    project: row.get(2)?,
                    operation: row.get(3)?,
                    result: row.get(4)?,
                })
            })
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }
}

fn read_device(row: &rusqlite::Row) -> rusqlite::Result<Device> {
    Ok(Device {
        id: row.get(0)?,
        key: row.get(1)?,
        label: row.get(2)?,
        created: row.get(3)?,
        seen: row.get(4)?,
        revoked: row.get::<_, Option<i64>>(5)?.is_some(),
        grant_version: row.get(6)?,
    })
}

fn write_grants(connection: &Connection, device: &str, grants: &Grants) -> Result<(), String> {
    for (project, capabilities) in grants {
        for capability in capabilities {
            connection
                .execute(
                    "INSERT INTO grants (device, project, capability) VALUES (?1, ?2, ?3)",
                    params![device, project, capability.key()],
                )
                .map_err(text)?;
        }
    }
    Ok(())
}

fn read_receipt(
    connection: &Connection,
    device: &str,
    action: &str,
) -> Result<Option<(String, Receipt)>, String> {
    connection
        .query_row(
            "SELECT payload_digest, state, result_ids FROM receipts WHERE device = ?1 AND action = ?2",
            [device, action],
            |row| {
                let state = ReceiptState::parse(&row.get::<_, String>(1)?);
                let mut receipt = serde_json::from_str::<Receipt>(&row.get::<_, String>(2)?)
                    .unwrap_or_else(|_| Receipt::new(action, state));
                receipt.state = state;
                Ok((row.get(0)?, receipt))
            },
        )
        .optional()
        .map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_receipt_is_claimed_once_and_bound_to_its_payload() {
        let mut db = Db::memory();
        assert!(matches!(
            db.claim("d", "a", "x", "p", 0).unwrap(),
            Claim::New
        ));
        assert!(matches!(
            db.claim("d", "a", "x", "p", 0).unwrap(),
            Claim::Existing(_)
        ));
        assert!(matches!(
            db.claim("d", "a", "y", "p", 0).unwrap(),
            Claim::Conflict
        ));
        assert!(matches!(
            db.claim("other", "a", "y", "p", 0).unwrap(),
            Claim::New
        ));
    }

    #[test]
    fn a_restart_turns_unresolved_receipts_into_unknown() {
        let mut db = Db::memory();
        db.claim("d", "a", "x", "p", 0).unwrap();
        assert_eq!(db.recover().unwrap(), 1);
        assert_eq!(
            db.receipt("d", "a").unwrap().unwrap().1.state,
            ReceiptState::Unknown
        );
    }

    #[test]
    fn retention_removes_old_receipts_and_audit_only() {
        let mut db = Db::memory();
        db.claim("d", "old", "x", "p", 0).unwrap();
        db.claim("d", "new", "x", "p", RECEIPT_TTL_MS).unwrap();
        db.audit(0, "d", "p", "send", "applied").unwrap();
        db.prune(AUDIT_TTL_MS.min(RECEIPT_TTL_MS)).unwrap();
        assert!(db.receipt("d", "old").unwrap().is_none());
        assert!(db.receipt("d", "new").unwrap().is_some());
        assert_eq!(db.audit_page(None, 10).unwrap().len(), 1);
        db.prune(AUDIT_TTL_MS).unwrap();
        assert!(db.audit_page(None, 10).unwrap().is_empty());
    }

    #[test]
    fn rotating_the_identity_forgets_every_device() {
        let mut db = Db::memory();
        let before = db.host().unwrap();
        let device = Device {
            id: "d".into(),
            key: "k".into(),
            label: "Phone".into(),
            created: 1,
            seen: 1,
            revoked: false,
            grant_version: 1,
        };
        db.add_device(&device, &Grants::new()).unwrap();
        db.rotate_identity().unwrap();
        let after = db.host().unwrap();
        assert_ne!(before.id, after.id);
        assert_ne!(before.secret, after.secret);
        assert!(db.devices().unwrap().is_empty());
    }
}
