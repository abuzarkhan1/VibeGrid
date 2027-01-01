use std::collections::{HashMap, VecDeque};

use serde::Serialize;

use super::auth::Sealer;
use super::protocol::Failure;

pub const RING_EVENTS: usize = 2000;
pub const RING_BYTES: usize = 4 * 1024 * 1024;
const PAGE: usize = 500;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Summary,
    Block,
    Pending,
    Resolved,
    Finished,
    Invalidate,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub id: String,
    pub epoch: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    pub revision: String,
    pub kind: ChangeKind,
}

impl Change {
    fn size(&self) -> usize {
        self.id.len()
            + self.epoch.len()
            + self.project_id.len()
            + self.session_id.as_ref().map_or(0, String::len)
            + self.revision.len()
            + 96
    }
}

#[derive(Debug, Serialize)]
pub struct ChangePage {
    pub changes: Vec<Change>,
    pub cursor: String,
}

struct Ring {
    grant_version: i64,
    first: u64,
    next: u64,
    bytes: usize,
    changes: VecDeque<Change>,
}

impl Ring {
    fn new(grant_version: i64) -> Self {
        Self {
            grant_version,
            first: 0,
            next: 0,
            bytes: 0,
            changes: VecDeque::new(),
        }
    }

    fn push(&mut self, change: Change) {
        self.bytes += change.size();
        self.changes.push_back(change);
        self.next += 1;
        while self.changes.len() > RING_EVENTS || self.bytes > RING_BYTES {
            if let Some(dropped) = self.changes.pop_front() {
                self.bytes -= dropped.size();
                self.first += 1;
            }
        }
    }
}

#[derive(Default)]
pub struct Events {
    rings: HashMap<String, Ring>,
}

fn cursor(sealer: &Sealer, epoch: &str, device: &str, version: i64, at: u64) -> String {
    sealer.seal(
        &format!("cursor:{epoch}:{device}:{version}"),
        &at.to_string(),
    )
}

impl Events {
    pub fn subscribe(
        &mut self,
        sealer: &Sealer,
        epoch: &str,
        device: &str,
        version: i64,
    ) -> String {
        let ring = self
            .rings
            .entry(device.to_string())
            .and_modify(|ring| {
                if ring.grant_version != version {
                    *ring = Ring::new(version);
                }
            })
            .or_insert_with(|| Ring::new(version));
        cursor(sealer, epoch, device, version, ring.next)
    }

    pub fn push(&mut self, change: &Change, visible: impl Fn(&str, i64) -> bool) {
        for (device, ring) in &mut self.rings {
            if visible(device, ring.grant_version) {
                ring.push(change.clone());
            }
        }
    }

    pub fn after(
        &self,
        sealer: &Sealer,
        epoch: &str,
        device: &str,
        version: i64,
        after: &str,
    ) -> Result<ChangePage, Failure> {
        let scope = format!("cursor:{epoch}:{device}:{version}");
        let at: u64 = sealer
            .open(&scope, after)
            .and_then(|value| value.parse().ok())
            .ok_or(Failure::RESET)?;
        let ring = self
            .rings
            .get(device)
            .filter(|ring| ring.grant_version == version)
            .ok_or(Failure::RESET)?;
        if at < ring.first || at > ring.next {
            return Err(Failure::RESET);
        }
        let changes: Vec<Change> = ring
            .changes
            .iter()
            .skip((at - ring.first) as usize)
            .take(PAGE)
            .cloned()
            .collect();
        let end = at + changes.len() as u64;
        Ok(ChangePage {
            changes: coalesce(changes),
            cursor: cursor(sealer, epoch, device, version, end),
        })
    }

    pub fn forget(&mut self, device: &str) {
        self.rings.remove(device);
    }

    pub fn clear(&mut self) {
        self.rings.clear();
    }
}

fn coalesce(changes: Vec<Change>) -> Vec<Change> {
    let mut seen = std::collections::HashSet::new();
    let mut kept: Vec<Change> = changes
        .into_iter()
        .rev()
        .filter(|change| {
            !matches!(change.kind, ChangeKind::Block | ChangeKind::Summary)
                || seen.insert((
                    change.kind,
                    change.project_id.clone(),
                    change.session_id.clone(),
                ))
        })
        .collect();
    kept.reverse();
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(at: usize, kind: ChangeKind) -> Change {
        Change {
            id: at.to_string(),
            epoch: "e".into(),
            project_id: "p".into(),
            session_id: Some("s".into()),
            revision: at.to_string(),
            kind,
        }
    }

    #[test]
    fn a_cursor_resumes_and_repeating_it_is_safe() {
        let sealer = Sealer::new(b"k");
        let mut events = Events::default();
        let start = events.subscribe(&sealer, "e", "d", 1);
        events.push(&change(1, ChangeKind::Pending), |_, _| true);
        let page = events.after(&sealer, "e", "d", 1, &start).unwrap();
        assert_eq!(page.changes.len(), 1);
        assert_eq!(
            events
                .after(&sealer, "e", "d", 1, &start)
                .unwrap()
                .changes
                .len(),
            1
        );
        assert!(events
            .after(&sealer, "e", "d", 1, &page.cursor)
            .unwrap()
            .changes
            .is_empty());
    }

    #[test]
    fn a_cursor_from_another_epoch_device_or_grant_resets() {
        let sealer = Sealer::new(b"k");
        let mut events = Events::default();
        let start = events.subscribe(&sealer, "e", "d", 1);
        events.subscribe(&sealer, "e", "other", 1);
        assert_eq!(
            events.after(&sealer, "e2", "d", 1, &start).unwrap_err(),
            Failure::RESET
        );
        assert_eq!(
            events.after(&sealer, "e", "other", 1, &start).unwrap_err(),
            Failure::RESET
        );
        events.subscribe(&sealer, "e", "d", 2);
        assert_eq!(
            events.after(&sealer, "e", "d", 2, &start).unwrap_err(),
            Failure::RESET
        );
    }

    #[test]
    fn overflowing_the_ring_asks_for_a_full_resync() {
        let sealer = Sealer::new(b"k");
        let mut events = Events::default();
        let start = events.subscribe(&sealer, "e", "d", 1);
        for at in 0..RING_EVENTS + 1 {
            events.push(&change(at, ChangeKind::Finished), |_, _| true);
        }
        assert_eq!(
            events.after(&sealer, "e", "d", 1, &start).unwrap_err(),
            Failure::RESET
        );
    }

    #[test]
    fn streaming_changes_collapse_but_decisions_do_not() {
        let sealer = Sealer::new(b"k");
        let mut events = Events::default();
        let start = events.subscribe(&sealer, "e", "d", 1);
        for at in 0..50 {
            events.push(&change(at, ChangeKind::Block), |_, _| true);
        }
        events.push(&change(50, ChangeKind::Pending), |_, _| true);
        events.push(&change(51, ChangeKind::Resolved), |_, _| true);
        let page = events.after(&sealer, "e", "d", 1, &start).unwrap();
        assert_eq!(page.changes.len(), 3);
        assert_eq!(page.changes[0].revision, "49");
    }
}
