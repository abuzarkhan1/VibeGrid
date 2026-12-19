use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const MAX_REVIVALS: u32 = 2;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Link {
    Online,
    Reviving { attempt: u32 },
    Offline,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MachineHealth {
    pub link: Link,
    pub last_error: Option<String>,
    pub changed_at: u64,
}

impl Default for MachineHealth {
    fn default() -> Self {
        Self {
            link: Link::Online,
            last_error: None,
            changed_at: crate::time::now_ms(),
        }
    }
}

impl MachineHealth {
    pub fn usable(&self) -> bool {
        !matches!(self.link, Link::Offline)
    }
}

#[derive(Default)]
pub struct Monitor {
    entries: Mutex<HashMap<String, MachineHealth>>,
}

impl Monitor {
    fn entries(&self) -> std::sync::MutexGuard<'_, HashMap<String, MachineHealth>> {
        self.entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    pub fn health(&self, machine: &str) -> MachineHealth {
        self.entries().get(machine).cloned().unwrap_or_default()
    }
    pub fn all(&self) -> HashMap<String, MachineHealth> {
        self.entries().clone()
    }
    pub fn note_success(&self, machine: &str) {
        let mut entries = self.entries();
        let entry = entries.entry(machine.to_owned()).or_default();
        if entry.link != Link::Online || entry.last_error.is_some() {
            entry.link = Link::Online;
            entry.last_error = None;
            entry.changed_at = crate::time::now_ms();
        }
    }
    pub fn note_failure(&self, machine: &str, error: &str) -> Option<u32> {
        let mut entries = self.entries();
        let entry = entries.entry(machine.to_owned()).or_default();
        let attempt = match entry.link {
            Link::Reviving { attempt } => attempt + 1,
            _ => 1,
        };
        entry.last_error = Some(error.to_owned());
        entry.changed_at = crate::time::now_ms();
        if attempt > MAX_REVIVALS {
            entry.link = Link::Offline;
            return None;
        }
        entry.link = Link::Reviving { attempt };
        Some(attempt)
    }
    pub fn note_offline(&self, machine: &str, error: &str) {
        let mut entries = self.entries();
        let entry = entries.entry(machine.to_owned()).or_default();
        entry.link = Link::Offline;
        entry.last_error = Some(error.to_owned());
        entry.changed_at = crate::time::now_ms();
    }
    pub fn forget(&self, machine: &str) {
        self.entries().remove(machine);
    }
}

pub fn backoff(attempt: u32) -> Duration {
    match attempt {
        0 | 1 => Duration::from_millis(150),
        2 => Duration::from_millis(450),
        _ => Duration::from_millis(900),
    }
}

pub fn revivable(error: &str) -> bool {
    error.starts_with("Machine is unreachable") || error.contains("SSH tunnel")
}

pub fn revival_budget() -> Duration {
    Duration::from_secs(20)
}

pub fn now() -> Instant {
    Instant::now()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_machine_is_online_and_usable() {
        let monitor = Monitor::default();
        let health = monitor.health("m1");
        assert_eq!(health.link, Link::Online);
        assert!(health.usable());
        assert!(health.last_error.is_none());
    }

    #[test]
    fn revivals_are_counted_then_the_machine_goes_offline() {
        let monitor = Monitor::default();
        assert_eq!(
            monitor.note_failure("m1", "Machine is unreachable"),
            Some(1)
        );
        assert_eq!(monitor.health("m1").link, Link::Reviving { attempt: 1 });
        assert_eq!(
            monitor.note_failure("m1", "Machine is unreachable"),
            Some(2)
        );
        assert_eq!(monitor.health("m1").link, Link::Reviving { attempt: 2 });
        assert_eq!(monitor.note_failure("m1", "Machine is unreachable"), None);
        assert_eq!(monitor.health("m1").link, Link::Offline);
        assert!(!monitor.health("m1").usable());
        assert_eq!(
            monitor.health("m1").last_error.as_deref(),
            Some("Machine is unreachable")
        );
    }

    #[test]
    fn one_success_ends_the_wave_and_allows_revivals_again() {
        let monitor = Monitor::default();
        monitor.note_failure("m1", "drop");
        monitor.note_failure("m1", "drop");
        monitor.note_failure("m1", "drop");
        assert_eq!(monitor.health("m1").link, Link::Offline);
        monitor.note_success("m1");
        assert_eq!(monitor.health("m1").link, Link::Online);
        assert_eq!(monitor.note_failure("m1", "drop"), Some(1), "a new wave");
    }

    #[test]
    fn a_rejected_credential_is_offline_and_never_retried() {
        let monitor = Monitor::default();
        monitor.note_offline("m1", "credential rejected");
        assert_eq!(monitor.health("m1").link, Link::Offline);
        assert_eq!(
            monitor.health("m1").last_error.as_deref(),
            Some("credential rejected")
        );
    }

    #[test]
    fn forgetting_a_machine_resets_its_history() {
        let monitor = Monitor::default();
        monitor.note_failure("m1", "drop");
        monitor.forget("m1");
        assert_eq!(monitor.health("m1").link, Link::Online);
        assert!(monitor.all().is_empty());
    }

    #[test]
    fn only_link_failures_are_revivable() {
        assert!(revivable("Machine is unreachable. Check the host"));
        assert!(!revivable(
            "The host request outcome is unknown; it was not retried."
        ));
        assert!(revivable("SSH tunnel closed"));
        assert!(!revivable("The host rejected this machine's credential"));
        assert!(!revivable("Host rejected request: invalid input"));
        assert!(!revivable("A network edge blocked this request"));
        assert!(!revivable(
            "The host request outcome is unknown; it was not retried."
        ));
    }

    #[test]
    fn the_backoff_grows_then_holds_and_stays_short() {
        assert_eq!(backoff(1), Duration::from_millis(150));
        assert_eq!(backoff(2), Duration::from_millis(450));
        assert_eq!(backoff(7), Duration::from_millis(900));
        assert!(revival_budget() <= Duration::from_secs(30));
    }
}
