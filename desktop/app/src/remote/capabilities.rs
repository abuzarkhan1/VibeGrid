pub const SESSIONS: &str = "sessions";
pub const TEAMMATES: &str = "teammates";
pub const PROJECTS_BROWSE: &str = "projects.browse";
pub const REMOVE_EMPTY_PROJECT: &str = "sidebar.removeEmptyProject";
pub const HOST_SETTINGS: &str = "settings.hostOwned";
pub const HOST_DEFAULTS: &str = "settings.hostDefaults";
pub const RUN_WORKSPACE: &str = "workspace.run";
pub const CREATE_WORKTREE: &str = "git.worktreeCreate";
pub const PROJECT_FOLDERS: &str = "projects.additionalFolders";
pub const DEVICE_PROOF: &str = "auth.deviceProof";
pub const DEVICES_MANAGE: &str = "devices.manage";
pub const SESSION_CREDENTIAL: &str = "auth.sessionCredential";

pub const REQUIRED: &[&str] = &[SESSIONS];

pub fn host_supports(capabilities: &[String], capability: &str) -> bool {
    capabilities.iter().any(|value| value == capability)
}

pub fn missing(capabilities: &[String], needed: &[&str]) -> Vec<String> {
    needed
        .iter()
        .filter(|capability| !host_supports(capabilities, capability))
        .map(|capability| (*capability).to_string())
        .collect()
}

pub fn missing_required(capabilities: &[String]) -> Vec<String> {
    missing(capabilities, REQUIRED)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    #[test]
    fn an_absent_list_supports_nothing() {
        assert!(!host_supports(&[], SESSIONS));
        assert!(!host_supports(&[], RUN_WORKSPACE));
    }

    #[test]
    fn a_capability_is_present_only_when_the_host_names_it() {
        let advertised = list(&[SESSIONS, RUN_WORKSPACE]);
        assert!(host_supports(&advertised, SESSIONS));
        assert!(host_supports(&advertised, RUN_WORKSPACE));
        assert!(!host_supports(&advertised, PROJECT_FOLDERS));
    }

    #[test]
    fn missing_reports_in_the_order_asked() {
        let advertised = list(&[SESSIONS, CREATE_WORKTREE]);
        assert_eq!(
            missing(&advertised, &[RUN_WORKSPACE, CREATE_WORKTREE]),
            vec![RUN_WORKSPACE.to_string()]
        );
        assert!(missing(&advertised, &[SESSIONS, CREATE_WORKTREE]).is_empty());
    }

    #[test]
    fn a_host_without_sessions_is_not_usable() {
        assert_eq!(missing_required(&[]), vec![SESSIONS.to_string()]);
        assert!(missing_required(&list(&[SESSIONS])).is_empty());
        assert!(missing_required(&list(&[SESSIONS, RUN_WORKSPACE])).is_empty());
    }
}
