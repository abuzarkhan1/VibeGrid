use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const INBOX_FILE: &str = "feedback-inbox-v1.json";
const MAX_REPORTS: usize = 100;
const MAX_SEEN_REPLIES: usize = 500;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FeedbackInboxReport {
    pub id: String,
    pub contact_consent: bool,
    pub created_at: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FeedbackInboxState {
    pub reports: Vec<FeedbackInboxReport>,
    pub seen_reply_ids: Vec<String>,
}

impl FeedbackInboxState {
    pub fn remember(&mut self, id: String, contact_consent: bool, created_at: String) {
        if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return;
        }
        if let Some(report) = self.reports.iter_mut().find(|report| report.id == id) {
            report.contact_consent |= contact_consent;
            return;
        }
        if self.reports.len() >= MAX_REPORTS {
            self.reports.remove(0);
        }
        self.reports.push(FeedbackInboxReport {
            id,
            contact_consent,
            created_at,
        });
    }

    pub fn mark_seen(&mut self, ids: Vec<String>) {
        for id in ids
            .into_iter()
            .filter(|id| !id.is_empty() && id.len() <= 64)
        {
            if !self.seen_reply_ids.contains(&id) {
                self.seen_reply_ids.push(id);
            }
        }
        if self.seen_reply_ids.len() > MAX_SEEN_REPLIES {
            self.seen_reply_ids
                .drain(..self.seen_reply_ids.len() - MAX_SEEN_REPLIES);
        }
    }

    #[cfg(test)]
    pub fn has_reply_consent(&self) -> bool {
        self.reports.iter().any(|report| report.contact_consent)
    }
}

fn path(app: &tauri::AppHandle) -> Option<PathBuf> {
    tauri::Manager::path(app)
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(INBOX_FILE))
}

fn load(app: &tauri::AppHandle) -> FeedbackInboxState {
    path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save(app: &tauri::AppHandle, state: &FeedbackInboxState) -> Result<(), String> {
    let path = path(app).ok_or("Feedback inbox is unavailable")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Feedback inbox is unavailable")?;
    }
    std::fs::write(path, serde_json::to_string(state).unwrap_or_default())
        .map_err(|_| "Could not save the feedback inbox".to_string())
}

#[tauri::command]
pub fn feedback_inbox_load(app: tauri::AppHandle) -> FeedbackInboxState {
    load(&app)
}

#[tauri::command]
pub fn feedback_inbox_remember(
    app: tauri::AppHandle,
    feedback_id: String,
    contact_consent: bool,
) -> Result<(), String> {
    let mut state = load(&app);
    state.remember(feedback_id, contact_consent, chrono_like_now());
    save(&app, &state)
}

#[tauri::command]
pub fn feedback_inbox_mark_seen(
    app: tauri::AppHandle,
    reply_ids: Vec<String>,
) -> Result<(), String> {
    let mut state = load(&app);
    state.mark_seen(reply_ids);
    save(&app, &state)
}

fn chrono_like_now() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    time::OffsetDateTime::from_unix_timestamp(seconds as i64)
        .map(|value| {
            value
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap_or_default()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::FeedbackInboxState;

    #[test]
    fn remembers_reports_deduplicates_and_keeps_reply_consent_sticky() {
        let mut state = FeedbackInboxState::default();
        let id = "11111111-1111-4111-8111-111111111111".to_string();
        state.remember(id.clone(), false, "now".into());
        state.remember(id.clone(), true, "later".into());
        state.remember(id, false, "latest".into());
        assert_eq!(state.reports.len(), 1);
        assert!(state.has_reply_consent());
    }

    #[test]
    fn seen_reply_ids_are_bounded_and_deduplicated() {
        let mut state = FeedbackInboxState::default();
        state.mark_seen(vec!["a".into(), "a".into()]);
        assert_eq!(state.seen_reply_ids, vec!["a"]);
        state.mark_seen((0..600).map(|i| format!("reply-{i}")).collect());
        assert_eq!(state.seen_reply_ids.len(), 500);
    }
}
