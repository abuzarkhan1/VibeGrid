//! What a remote host can do, as the desktop reads it from the handshake.
//!
//! The host advertises a list of capability names; a feature asks for the one it
//! needs instead of guessing from a protocol version. The names are the same as
//! `src/features/connections/model/remoteCapabilities.ts` and
//! `host/capabilities.ts`; this file carries the subset the native shell gates
//! on, so a name here always exists in both other tables. A name missing from
//! the host's list counts as "no".

/// Capability names. Adding one means a method exists behind it on the host and
/// a surface gates on it; a host that predates it simply does not advertise it.
pub const SESSIONS: &str = "sessions";
pub const PROJECTS_BROWSE: &str = "projects.browse";
pub const REMOVE_EMPTY_PROJECT: &str = "sidebar.removeEmptyProject";
pub const HOST_SETTINGS: &str = "settings.hostOwned";
pub const HOST_DEFAULTS: &str = "settings.hostDefaults";
pub const RUN_WORKSPACE: &str = "workspace.run";
pub const CREATE_WORKTREE: &str = "git.worktreeCreate";
pub const PROJECT_FOLDERS: &str = "projects.additionalFolders";
/// The host checks a device's proof on every request, rather than trusting the
/// credential alone.
pub const DEVICE_PROOF: &str = "auth.deviceProof";
/// The host can list the devices allowed to reach it, and revoke one.
pub const DEVICES_MANAGE: &str = "devices.manage";
/// The host issues a short-lived session credential in exchange for the device's
/// own, so a copy of the long-lived one stops working after the first session.
pub const SESSION_CREDENTIAL: &str = "auth.sessionCredential";

/// Without these a host is not usable at all, so a shell says "update the host"
/// rather than opening a workspace that cannot load.
pub const REQUIRED: &[&str] = &[SESSIONS];

/// Whether the host advertised `capability`. An unknown or absent list is "no".
pub fn host_supports(capabilities: &[String], capability: &str) -> bool {
    capabilities.iter().any(|value| value == capability)
}

/// The capabilities a host is missing from `needed`, in the order given.
pub fn missing(capabilities: &[String], needed: &[&str]) -> Vec<String> {
    needed
        .iter()
        .filter(|capability| !host_supports(capabilities, capability))
        .map(|capability| (*capability).to_string())
        .collect()
}

/// Whether the host is too old to be used at all, rather than merely out of date.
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
        // An older host answers for what it can do, not for what it might.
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
        // Optional features never make a host unusable.
        assert!(missing_required(&list(&[SESSIONS, RUN_WORKSPACE])).is_empty());
    }
}
