use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use super::protocol::Operation;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Capability {
    View,
    Chat,
    Decide,
    Edit,
    GitWrite,
    Shell,
    Preview,
    Attach,
    Manage,
    Restore,
    Delegate,
    Export,
    Usage,
}

impl Capability {
    pub const ALL: [Self; 13] = [
        Self::View,
        Self::Chat,
        Self::Decide,
        Self::Edit,
        Self::GitWrite,
        Self::Shell,
        Self::Preview,
        Self::Attach,
        Self::Manage,
        Self::Restore,
        Self::Delegate,
        Self::Export,
        Self::Usage,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Self::View => "view",
            Self::Chat => "chat",
            Self::Decide => "decide",
            Self::Edit => "edit",
            Self::GitWrite => "gitWrite",
            Self::Shell => "shell",
            Self::Preview => "preview",
            Self::Attach => "attach",
            Self::Manage => "manage",
            Self::Restore => "restore",
            Self::Delegate => "delegate",
            Self::Export => "export",
            Self::Usage => "usage",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|entry| entry.key() == key)
    }
}

pub type Grants = BTreeMap<String, BTreeSet<Capability>>;

pub fn normalize(requested: &Grants) -> Grants {
    requested
        .iter()
        .filter(|(project, capabilities)| !project.is_empty() && !capabilities.is_empty())
        .map(|(project, capabilities)| {
            let mut capabilities = capabilities.clone();
            capabilities.insert(Capability::View);
            (project.clone(), capabilities)
        })
        .collect()
}

pub fn allows(grants: &Grants, project: &str, capability: Capability) -> bool {
    grants
        .get(project)
        .is_some_and(|held| held.contains(&Capability::View) && held.contains(&capability))
}

pub fn required(op: &Operation) -> &'static [Capability] {
    use Capability::*;
    match op {
        Operation::Create { resource_ids, .. } | Operation::Send { resource_ids, .. }
            if !resource_ids.is_empty() =>
        {
            &[Chat, Attach]
        }
        Operation::Create { .. }
        | Operation::Send { .. }
        | Operation::Stop { .. }
        | Operation::Steer { .. }
        | Operation::QueueEdit { .. }
        | Operation::QueueMove { .. }
        | Operation::QueueCancel { .. }
        | Operation::QueueResume { .. }
        | Operation::Fork { .. }
        | Operation::Regenerate { .. }
        | Operation::Compact { .. } => &[Chat],
        Operation::Decide { .. } | Operation::Answer { .. } => &[Decide],
        Operation::Save { .. } => &[Edit],
        Operation::Stage { .. }
        | Operation::Unstage { .. }
        | Operation::Commit { .. }
        | Operation::Push { .. } => &[GitWrite],
        Operation::OpenShell { .. } | Operation::CloseShell { .. } => &[Shell],
        Operation::Rename { .. }
        | Operation::Pin { .. }
        | Operation::Archive { .. }
        | Operation::RestoreSession { .. }
        | Operation::DeleteSession { .. }
        | Operation::UpdateGoal { .. }
        | Operation::CreateWorktree { .. } => &[Manage],
        Operation::CreateCheckpoint { .. } | Operation::RestoreCheckpoint { .. } => &[Restore],
        Operation::Delegate { .. } => &[Delegate],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grant_never_reaches_another_project_or_capability() {
        let grants = normalize(&Grants::from([(
            "p1".to_string(),
            BTreeSet::from([Capability::Chat]),
        )]));
        assert!(allows(&grants, "p1", Capability::View));
        assert!(allows(&grants, "p1", Capability::Chat));
        assert!(!allows(&grants, "p1", Capability::Decide));
        assert!(!allows(&grants, "p2", Capability::View));
    }

    #[test]
    fn an_empty_selection_grants_nothing() {
        let grants = normalize(&Grants::from([("p1".to_string(), BTreeSet::new())]));
        assert!(grants.is_empty());
    }

    #[test]
    fn attaching_a_file_needs_its_own_grant() {
        let op: Operation = serde_json::from_value(serde_json::json!({
            "kind": "send", "projectId": "p", "sessionId": "s", "text": "x", "resourceIds": ["r"]
        }))
        .unwrap();
        assert_eq!(required(&op), &[Capability::Chat, Capability::Attach]);
    }
}
