//! First-run onboarding and the feature tour ledgers. Both are one-time
//! experiences: the shell stores their JSON under versioned settings keys so a
//! dismissed tour never returns and a replayed one can start clean.

/// Versioned settings key for the onboarding completion marker.
pub const ONBOARDING_SETTING_KEY: &str = "vibegrid.onboarding.v1";

/// Versioned settings key for the feature tour ledger.
pub const FEATURE_TOUR_SETTING_KEY: &str = "vibegrid.featureTour.v1";

#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct OnboardingState {
    pub completed: bool,
}

impl OnboardingState {
    pub fn from_json(raw: Option<&str>) -> Self {
        raw.and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".into())
    }

    pub fn completed(&self) -> bool {
        self.completed
    }

    pub fn mark_completed(&mut self) {
        self.completed = true;
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct TourLedger {
    pub seen: Vec<String>,
}

impl TourLedger {
    pub fn from_json(raw: Option<&str>) -> Self {
        raw.and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".into())
    }

    pub fn mark_seen(&mut self, id: &str) {
        if !self.seen.iter().any(|seen| seen == id) {
            self.seen.push(id.to_owned());
        }
    }

    pub fn all_seen(&self, spot_ids: &[&str]) -> bool {
        spot_ids
            .iter()
            .all(|id| self.seen.iter().any(|seen| seen == id))
    }

    pub fn reset(&mut self) {
        self.seen.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_survives_round_trip_and_corrupt_json_reads_as_incomplete() {
        assert!(!OnboardingState::from_json(None).completed());
        assert!(!OnboardingState::from_json(Some("{not json")).completed());
        assert!(!OnboardingState::from_json(Some(r#"{"completed":"yes"}"#)).completed());

        let mut state = OnboardingState::default();
        state.mark_completed();
        assert!(state.completed());
        assert!(OnboardingState::from_json(Some(&state.to_json())).completed());
    }

    #[test]
    fn tour_ledger_marks_each_spot_once_and_resets() {
        let mut ledger = TourLedger::default();
        assert!(!ledger.all_seen(&["rail", "composer"]));

        ledger.mark_seen("rail");
        ledger.mark_seen("rail");
        assert_eq!(ledger.seen, ["rail"]);

        ledger.mark_seen("composer");
        assert!(ledger.all_seen(&["rail", "composer"]));
        assert!(!ledger.all_seen(&["rail", "composer", "changes"]));

        ledger.reset();
        assert!(!ledger.all_seen(&["rail"]));
        assert!(TourLedger::from_json(Some("{not json")).seen.is_empty());
        assert_eq!(
            TourLedger::from_json(Some(&ledger.to_json())),
            TourLedger::default()
        );
    }

    #[test]
    fn ledgers_use_distinct_versioned_keys() {
        assert_eq!(ONBOARDING_SETTING_KEY, "vibegrid.onboarding.v1");
        assert_eq!(FEATURE_TOUR_SETTING_KEY, "vibegrid.featureTour.v1");
    }
}
