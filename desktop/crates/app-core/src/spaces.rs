//! spaces.ts, shared by native project-rail consumers.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Sentinel standing in for the unfiled default space wherever an optional space
/// id has to survive as a plain string (storage records, map keys).
pub const VOID_SPACE_KEY: &str = "__void__";

/// The string key that stands in for a space id; the unfiled default maps to Void.
pub fn space_key(space_id: Option<&str>) -> String {
    space_id.unwrap_or(VOID_SPACE_KEY).to_string()
}

/// Resolve a stale persisted selection to Void before space-scoped lists use it.
pub fn resolve_active(active: Option<&str>, known: &[String]) -> Option<String> {
    active
        .filter(|id| known.iter().any(|space| space.as_str() == *id))
        .map(str::to_string)
}

/// Space ids in presentation order: the active space first, then Void, then the
/// remaining spaces in their user-defined order.
pub fn ordered_space_ids(known: &[String], active: Option<&str>) -> Vec<Option<String>> {
    let mut rest: Vec<Option<String>> = vec![None];
    rest.extend(known.iter().map(|id| Some(id.clone())));
    rest.retain(|id| id.as_deref() != active);
    let mut ordered = vec![active.map(str::to_string)];
    ordered.extend(rest);
    ordered
}

/// Per-window space selection and last working-context memory.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SpacesUi {
    pub active_space_id: Option<String>,
    pub last_thread_by_space: HashMap<String, i64>,
    pub last_project_by_space: HashMap<String, String>,
}

impl SpacesUi {
    /// Remembering a thread clears the space's project memory: the two are
    /// mutually exclusive, so a space restores the last context the user worked in.
    pub fn remember_thread(&mut self, space: Option<&str>, thread: i64) {
        let key = space_key(space);
        self.last_thread_by_space.insert(key.clone(), thread);
        self.last_project_by_space.remove(&key);
    }

    pub fn remember_project(&mut self, space: Option<&str>, project: &str) {
        let key = space_key(space);
        self.last_project_by_space
            .insert(key.clone(), project.to_string());
        self.last_thread_by_space.remove(&key);
    }

    pub fn last_thread(&self, space: Option<&str>) -> Option<i64> {
        self.last_thread_by_space.get(&space_key(space)).copied()
    }

    pub fn last_project(&self, space: Option<&str>) -> Option<String> {
        self.last_project_by_space.get(&space_key(space)).cloned()
    }

    /// Drop a deleted active space and prune memory whose project moved to a
    /// different space. A project absent from the assignments belongs to Void.
    pub fn reconcile(
        &mut self,
        known: &[String],
        project_space: &HashMap<String, String>,
        thread_project: &HashMap<i64, String>,
    ) {
        if let Some(active) = &self.active_space_id {
            if !known.iter().any(|space| space == active) {
                self.active_space_id = None;
            }
        }
        self.last_thread_by_space.retain(|key, thread| {
            thread_project
                .get(thread)
                .map(|project| &space_key(project_space.get(project).map(String::as_str)) == key)
                .unwrap_or(false)
        });
        self.last_project_by_space.retain(|key, project| {
            &space_key(project_space.get(project).map(String::as_str)) == key
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn space_key_maps_the_unfiled_default_to_the_void_sentinel() {
        assert_eq!(space_key(None), VOID_SPACE_KEY);
        assert_eq!(space_key(Some("s1")), "s1");
    }

    #[test]
    fn resolve_active_drops_a_deleted_space_and_keeps_a_live_one() {
        let known = ids(&["a", "b"]);
        assert_eq!(resolve_active(Some("a"), &known), Some("a".to_string()));
        assert_eq!(resolve_active(Some("gone"), &known), None);
        assert_eq!(resolve_active(None, &known), None);
    }

    #[test]
    fn ordered_space_ids_puts_active_first_then_void_then_the_rest() {
        let known = ids(&["a", "b", "c"]);
        assert_eq!(
            ordered_space_ids(&known, Some("b")),
            vec![
                Some("b".to_string()),
                None,
                Some("a".to_string()),
                Some("c".to_string())
            ]
        );
        assert_eq!(
            ordered_space_ids(&known, None),
            vec![
                None,
                Some("a".to_string()),
                Some("b".to_string()),
                Some("c".to_string())
            ]
        );
    }

    #[test]
    fn remember_thread_and_project_are_mutually_exclusive_per_space() {
        let mut ui = SpacesUi::default();
        ui.remember_thread(Some("a"), 7);
        assert_eq!(ui.last_thread(Some("a")), Some(7));
        assert_eq!(ui.last_project(Some("a")), None);
        ui.remember_project(Some("a"), "/p");
        assert_eq!(ui.last_project(Some("a")), Some("/p".to_string()));
        assert_eq!(ui.last_thread(Some("a")), None);
        // A different space keeps its own memory untouched.
        ui.remember_thread(Some("b"), 9);
        assert_eq!(ui.last_thread(Some("b")), Some(9));
        assert_eq!(ui.last_project(Some("a")), Some("/p".to_string()));
        // The unfiled default space has its own slot too.
        ui.remember_project(None, "/void");
        assert_eq!(ui.last_project(None), Some("/void".to_string()));
    }

    #[test]
    fn reconcile_drops_a_deleted_active_space_and_prunes_moved_memory() {
        let mut ui = SpacesUi {
            active_space_id: Some("a".to_string()),
            ..Default::default()
        };
        // Project memory lives in "a"; thread memory lives in "b", since the two
        // are mutually exclusive within a single space.
        ui.remember_project(Some("a"), "/p");
        ui.remember_thread(Some("b"), 7);
        let mut project_space = HashMap::new();
        project_space.insert("/p".to_string(), "a".to_string());
        project_space.insert("/q".to_string(), "b".to_string());
        let mut thread_project = HashMap::new();
        thread_project.insert(7, "/q".to_string());
        // Both spaces exist and each project still belongs to its remembered
        // space: nothing changes.
        ui.reconcile(&ids(&["a", "b"]), &project_space, &thread_project);
        assert_eq!(ui.active_space_id, Some("a".to_string()));
        assert_eq!(ui.last_project(Some("a")), Some("/p".to_string()));
        assert_eq!(ui.last_thread(Some("b")), Some(7));
        // Delete "a" and move /p into "b": active falls back to Void and the
        // stale project memory is pruned; "b"'s thread memory still matches.
        project_space.insert("/p".to_string(), "b".to_string());
        ui.reconcile(&ids(&["b"]), &project_space, &thread_project);
        assert_eq!(ui.active_space_id, None);
        assert_eq!(ui.last_project(Some("a")), None);
        assert_eq!(ui.last_thread(Some("b")), Some(7));
    }

    #[test]
    fn reconcile_keeps_memory_that_still_matches_its_space() {
        let mut ui = SpacesUi::default();
        ui.remember_project(None, "/unfiled");
        ui.remember_project(Some("a"), "/assigned");
        let mut project_space = HashMap::new();
        project_space.insert("/assigned".to_string(), "a".to_string());
        // /unfiled is absent from the assignments, so it stays in the Void slot.
        ui.reconcile(&ids(&["a"]), &project_space, &HashMap::new());
        assert_eq!(ui.last_project(None), Some("/unfiled".to_string()));
        assert_eq!(ui.last_project(Some("a")), Some("/assigned".to_string()));
    }

    #[test]
    fn spaces_ui_round_trips_through_serde() {
        let mut ui = SpacesUi {
            active_space_id: Some("a".to_string()),
            ..Default::default()
        };
        ui.remember_thread(Some("a"), 3);
        let restored: SpacesUi =
            serde_json::from_str(&serde_json::to_string(&ui).unwrap()).unwrap();
        assert_eq!(restored, ui);
    }
}
