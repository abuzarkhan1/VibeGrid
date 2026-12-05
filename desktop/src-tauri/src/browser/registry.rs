//! Which pane a tool call may touch.
//!
//! Ownership is a control-plane fact only: one shared browser profile keeps
//! cookies and logins across sessions, and this registry decides which panes a
//! session's token can see. A pane owned by another session does not exist for
//! the caller — not "forbidden", absent — so a cross-session call cannot even
//! learn that the pane is there.

use std::collections::{BTreeMap, HashMap};

use serde::Serialize;

use super::policy::{ToolError, ACCESS_OFF, HIDDEN, NO_PANE, TAKEN_OVER};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaneInfo {
    pub id: String,
    /// `None` for a pane opened from a file-only tab: no agent can reach it.
    pub session_id: Option<String>,
    pub url: String,
    pub title: String,
    pub visible: bool,
}

#[derive(Clone, Copy, Debug)]
struct Access {
    enabled: bool,
    taken_over: bool,
}

impl Default for Access {
    fn default() -> Self {
        Self {
            enabled: true,
            taken_over: false,
        }
    }
}

/// A tool call that has passed the ownership, visibility and access checks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CallGuard {
    pub session: String,
    pub pane: String,
    epoch: u64,
}

#[derive(Default)]
pub struct Registry {
    panes: BTreeMap<String, PaneInfo>,
    /// Pane ids, least recently focused first.
    recent: Vec<String>,
    access: HashMap<String, Access>,
    /// Bumped by every takeover, so a call that was already running when the
    /// user took control cannot hand its result back as if it were current.
    epochs: HashMap<String, u64>,
}

impl Registry {
    pub fn open(&mut self, id: &str, session: Option<&str>, url: &str) {
        self.panes.insert(
            id.to_string(),
            PaneInfo {
                id: id.to_string(),
                session_id: session.map(str::to_string),
                url: url.to_string(),
                title: String::new(),
                visible: true,
            },
        );
        self.note_focus(id);
    }

    pub fn close(&mut self, id: &str) {
        self.panes.remove(id);
        self.recent.retain(|pane| pane != id);
    }

    /// Closing a session closes the panes it owned and nothing else.
    pub fn close_session(&mut self, session: &str) -> Vec<String> {
        let owned: Vec<String> = self
            .panes
            .values()
            .filter(|pane| pane.session_id.as_deref() == Some(session))
            .map(|pane| pane.id.clone())
            .collect();
        for id in &owned {
            self.close(id);
        }
        self.access.remove(session);
        self.epochs.remove(session);
        owned
    }

    pub fn set_visible(&mut self, id: &str, visible: bool) {
        if let Some(pane) = self.panes.get_mut(id) {
            pane.visible = visible;
        }
    }

    pub fn set_url(&mut self, id: &str, url: &str) {
        if let Some(pane) = self.panes.get_mut(id) {
            pane.url = url.to_string();
        }
    }

    pub fn set_title(&mut self, id: &str, title: &str) {
        if let Some(pane) = self.panes.get_mut(id) {
            pane.title = title.to_string();
        }
    }

    pub fn note_focus(&mut self, id: &str) {
        self.recent.retain(|pane| pane != id);
        self.recent.push(id.to_string());
    }

    pub fn pane(&self, id: &str) -> Option<&PaneInfo> {
        self.panes.get(id)
    }

    pub fn all(&self) -> impl Iterator<Item = &PaneInfo> {
        self.panes.values()
    }

    /// Panes visible to a session, most recently focused first.
    pub fn panes_for(&self, session: &str) -> Vec<PaneInfo> {
        let mut owned: Vec<PaneInfo> = self
            .panes
            .values()
            .filter(|pane| pane.session_id.as_deref() == Some(session))
            .cloned()
            .collect();
        owned.sort_by_key(|pane| {
            self.recent
                .iter()
                .rposition(|id| id == &pane.id)
                .unwrap_or_default()
        });
        owned.reverse();
        owned
    }

    pub fn access_enabled(&self, session: &str) -> bool {
        self.access
            .get(session)
            .copied()
            .unwrap_or_default()
            .enabled
    }

    pub fn taken_over(&self, session: &str) -> bool {
        self.access
            .get(session)
            .copied()
            .unwrap_or_default()
            .taken_over
    }

    /// Explicit user intent for one session. A new pane never resets this.
    pub fn set_access(&mut self, session: &str, enabled: bool) {
        self.access.entry(session.to_string()).or_default().enabled = enabled;
    }

    pub fn take_over(&mut self, session: &str) {
        let access = self.access.entry(session.to_string()).or_default();
        access.taken_over = true;
        let epoch = self.epochs.entry(session.to_string()).or_default();
        *epoch += 1;
    }

    pub fn hand_back(&mut self, session: &str) {
        self.access
            .entry(session.to_string())
            .or_default()
            .taken_over = false;
    }

    fn epoch(&self, session: &str) -> u64 {
        self.epochs.get(session).copied().unwrap_or_default()
    }

    /// Resolve the pane a call may use. Order matters: the user's switches are
    /// reported before ownership, so an agent is told why nothing happened.
    pub fn resolve(&self, session: &str, pane: Option<&str>) -> Result<PaneInfo, ToolError> {
        if !self.access_enabled(session) {
            return Err(ToolError::new(ACCESS_OFF));
        }
        if self.taken_over(session) {
            return Err(ToolError::new(TAKEN_OVER));
        }
        let owned: Vec<&PaneInfo> = self
            .panes
            .values()
            .filter(|candidate| candidate.session_id.as_deref() == Some(session))
            .collect();
        if owned.is_empty() {
            return Err(ToolError::new(NO_PANE));
        }
        let chosen = match pane {
            Some(id) => owned
                .iter()
                .find(|candidate| candidate.id == id)
                .copied()
                .ok_or_else(|| ToolError::new(NO_PANE))?,
            None => self
                .recent
                .iter()
                .rev()
                .filter_map(|id| owned.iter().find(|candidate| &candidate.id == id).copied())
                .next()
                .or_else(|| owned.first().copied())
                .ok_or_else(|| ToolError::new(NO_PANE))?,
        };
        if !chosen.visible {
            return Err(ToolError::new(HIDDEN));
        }
        Ok(chosen.clone())
    }

    pub fn begin_call(&self, session: &str, pane: Option<&str>) -> Result<CallGuard, ToolError> {
        let info = self.resolve(session, pane)?;
        Ok(CallGuard {
            session: session.to_string(),
            pane: info.id,
            epoch: self.epoch(session),
        })
    }

    /// Takeover discards a result that was produced while the user was taking
    /// control, so the agent never acts on a page the user has claimed.
    #[allow(dead_code)] // called by every tool that returns a result
    pub fn finish_call(
        &self,
        guard: &CallGuard,
        value: serde_json::Value,
    ) -> Result<serde_json::Value, ToolError> {
        if self.taken_over(&guard.session) || self.epoch(&guard.session) != guard.epoch {
            return Err(ToolError::new(TAKEN_OVER));
        }
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn registry() -> Registry {
        let mut registry = Registry::default();
        registry.open("pane-a", Some("session-a"), "https://example.com/");
        registry
    }

    #[test]
    fn access_is_on_by_default() {
        assert!(registry().access_enabled("session-a"));
    }

    #[test]
    fn a_session_without_a_pane_is_told_to_ask_for_one() {
        let error = registry().resolve("session-z", None).unwrap_err();
        assert_eq!(error.message(), NO_PANE);
    }

    #[test]
    fn another_sessions_pane_does_not_exist() {
        let registry = registry();
        assert_eq!(
            registry.resolve("session-b", None).unwrap_err().message(),
            NO_PANE
        );
        assert_eq!(
            registry
                .resolve("session-b", Some("pane-a"))
                .unwrap_err()
                .message(),
            NO_PANE
        );
    }

    #[test]
    fn a_hidden_pane_reports_visibility() {
        let mut registry = registry();
        registry.set_visible("pane-a", false);
        assert_eq!(
            registry.resolve("session-a", None).unwrap_err().message(),
            HIDDEN
        );
    }

    #[test]
    fn access_off_survives_a_new_pane() {
        let mut registry = registry();
        registry.set_access("session-a", false);
        registry.open("pane-b", Some("session-a"), "https://example.org/");
        assert_eq!(
            registry.resolve("session-a", None).unwrap_err().message(),
            ACCESS_OFF
        );
    }

    #[test]
    fn takeover_blocks_until_hand_back() {
        let mut registry = registry();
        registry.take_over("session-a");
        assert_eq!(
            registry.resolve("session-a", None).unwrap_err().message(),
            TAKEN_OVER
        );
        registry.hand_back("session-a");
        assert!(registry.resolve("session-a", None).is_ok());
    }

    #[test]
    fn takeover_discards_a_result_that_was_already_running() {
        let mut registry = registry();
        let guard = registry.begin_call("session-a", None).unwrap();
        registry.take_over("session-a");
        assert_eq!(
            registry
                .finish_call(&guard, json!({"ok": true}))
                .unwrap_err()
                .message(),
            TAKEN_OVER
        );
        registry.hand_back("session-a");
        // The epoch moved, so handing back does not resurrect the old call.
        assert_eq!(
            registry
                .finish_call(&guard, json!({"ok": true}))
                .unwrap_err()
                .message(),
            TAKEN_OVER
        );
        let fresh = registry.begin_call("session-a", None).unwrap();
        assert!(registry.finish_call(&fresh, json!({"ok": true})).is_ok());
    }

    #[test]
    fn the_default_pane_is_the_most_recently_focused_one() {
        let mut registry = registry();
        registry.open("pane-b", Some("session-a"), "https://example.org/");
        assert_eq!(registry.resolve("session-a", None).unwrap().id, "pane-b");
        registry.note_focus("pane-a");
        assert_eq!(registry.resolve("session-a", None).unwrap().id, "pane-a");
    }

    #[test]
    fn a_named_pane_wins_over_focus() {
        let mut registry = registry();
        registry.open("pane-b", Some("session-a"), "https://example.org/");
        assert_eq!(
            registry.resolve("session-a", Some("pane-a")).unwrap().id,
            "pane-a"
        );
    }

    #[test]
    fn a_pane_without_an_owner_is_never_reachable() {
        let mut registry = registry();
        registry.open("user-pane", None, "https://example.com/private");
        assert_eq!(
            registry
                .resolve("session-a", Some("user-pane"))
                .unwrap_err()
                .message(),
            NO_PANE
        );
    }

    #[test]
    fn closing_a_session_closes_only_its_panes() {
        let mut registry = registry();
        registry.open("pane-b", Some("session-b"), "https://example.org/");
        registry.open("user-pane", None, "https://example.net/");
        let closed = registry.close_session("session-a");
        assert_eq!(closed, vec!["pane-a".to_string()]);
        assert!(registry.pane("pane-b").is_some());
        assert!(registry.pane("user-pane").is_some());
        assert!(registry.access_enabled("session-a"));
    }
}
