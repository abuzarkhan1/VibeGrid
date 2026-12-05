//! One-time announcements: which announcement ids have already been dismissed.
//! The ledger is stored as JSON under [`SETTING_KEY`] by each shell.

/// Versioned settings key for the ledger.
pub const SETTING_KEY: &str = "vibegrid.announcements.v1";

/// Id of the one-time What's new announcement for a release.
pub fn whats_new_id(version: &str) -> String {
    format!("whats-new:{version}")
}

#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct AnnouncementLedger {
    pub seen: Vec<String>,
}

impl AnnouncementLedger {
    pub fn from_json(raw: Option<&str>) -> Self {
        raw.and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".into())
    }

    pub fn should_show(&self, id: &str) -> bool {
        !self.seen.iter().any(|seen| seen == id)
    }

    pub fn mark_seen(&mut self, id: &str) {
        if self.should_show(id) {
            self.seen.push(id.to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dismissal_is_remembered_per_announcement() {
        let mut ledger = AnnouncementLedger::default();
        assert!(ledger.should_show(&whats_new_id("0.16.0")));
        ledger.mark_seen(&whats_new_id("0.16.0"));
        assert!(!ledger.should_show(&whats_new_id("0.16.0")));
        assert!(ledger.should_show(&whats_new_id("0.17.0")));
    }

    #[test]
    fn marking_twice_keeps_one_entry() {
        let mut ledger = AnnouncementLedger::default();
        ledger.mark_seen("whats-new:0.16.0");
        ledger.mark_seen("whats-new:0.16.0");
        assert_eq!(ledger.seen, ["whats-new:0.16.0"]);
    }

    #[test]
    fn corrupt_or_missing_json_reads_as_empty() {
        assert_eq!(
            AnnouncementLedger::from_json(None),
            AnnouncementLedger::default()
        );
        assert_eq!(
            AnnouncementLedger::from_json(Some("{not json")),
            AnnouncementLedger::default()
        );
        assert_eq!(
            AnnouncementLedger::from_json(Some(r#"{"seen":"whats-new:1"}"#)),
            AnnouncementLedger::default()
        );
    }

    #[test]
    fn round_trips_through_json() {
        let mut ledger = AnnouncementLedger::default();
        ledger.mark_seen("whats-new:0.16.0");
        let restored = AnnouncementLedger::from_json(Some(&ledger.to_json()));
        assert_eq!(restored, ledger);
    }
}
