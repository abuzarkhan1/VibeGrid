use std::collections::{BTreeSet, HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::Notify;

use super::auth::{self, InviteView, Pairing, PendingState, Sealer};
use super::db::{AuditEntry, Db, Device};
use super::events::{Change, ChangeKind, Events};
use super::grants::{allows, normalize, Capability, Grants};
use super::media::Uploads;
use super::owner::{updates, Emit, OwnerSession, Owners, Snapshot, View};
use super::preview::{Capture, Previews};
use super::protocol::{Failure, PairStart, Prove};
use super::redact::{clip, redact};
use super::shell::{Lease, Shells};

pub const HOLD: Duration = Duration::from_secs(20);
pub const POLLS: usize = 4;
const SIGNALS: usize = 100;
const SIGNAL_WINDOW_MS: i64 = 60 * 60 * 1000;

#[derive(Clone)]
pub struct Site {
    pub host: String,
    pub name: String,
    pub sealer: Arc<Sealer>,
    pub origin: Option<String>,
}

impl Site {
    pub fn authority(&self) -> Option<&str> {
        self.origin.as_deref()?.strip_prefix("https://")
    }
}

#[derive(Clone)]
pub struct Access {
    pub device: String,
    pub label: String,
    pub version: i64,
    pub grants: Grants,
    pub site: Site,
}

impl Access {
    pub fn allows(&self, project: &str, capability: Capability) -> bool {
        allows(&self.grants, project, capability)
    }

    pub fn project_id(&self, path: &str) -> String {
        self.site.sealer.id("project", path)
    }

    pub fn project(&self, id: &str, capability: Capability) -> Result<String, Failure> {
        let path = self
            .grants
            .keys()
            .find(|path| self.project_id(path) == id)
            .filter(|path| self.allows(path, Capability::View))
            .ok_or(Failure::MISSING)?;
        if self.allows(path, capability) {
            Ok(path.clone())
        } else {
            Err(Failure::FORBIDDEN)
        }
    }

    pub fn session<'a>(
        &self,
        view: &'a View,
        id: &str,
        capability: Capability,
    ) -> Result<&'a OwnerSession, Failure> {
        let session = view
            .sessions
            .get(id)
            .filter(|session| self.allows(&session.cwd, Capability::View))
            .ok_or(Failure::MISSING)?;
        if self.allows(&session.cwd, capability) {
            Ok(session)
        } else {
            Err(Failure::FORBIDDEN)
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Confirmation {
    pub id: String,
    pub device: String,
    pub operation: String,
    pub title: String,
    pub expires_at: i64,
    #[serde(skip)]
    answer: Option<bool>,
}

pub struct Core {
    pub db: Mutex<Db>,
    pub epoch: String,
    pub owners: Owners,
    pub uploads: Mutex<Uploads>,
    pub shells: Mutex<Shells>,
    pub previews: Mutex<Previews>,
    pub capture: Arc<dyn Capture>,
    pub wake: Arc<Notify>,
    pub kept: PathBuf,
    site: Mutex<Site>,
    pairing: Mutex<Pairing>,
    events: Mutex<Events>,
    view: Mutex<View>,
    polls: Arc<Mutex<HashMap<String, usize>>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    confirmations: Mutex<Vec<Confirmation>>,
    signals: Mutex<VecDeque<(i64, &'static str)>>,
    changed: Arc<dyn Fn() + Send + Sync>,
    pub closing: AtomicBool,
}

pub struct Setup {
    pub db: Db,
    pub emit: Emit,
    pub capture: Arc<dyn Capture>,
    pub changed: Arc<dyn Fn() + Send + Sync>,
    pub files: PathBuf,
    pub name: String,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

fn internal(_: String) -> Failure {
    Failure::INTERNAL
}

pub struct Poll {
    device: String,
    polls: Arc<Mutex<HashMap<String, usize>>>,
}

impl Drop for Poll {
    fn drop(&mut self) {
        let mut polls = lock(&self.polls);
        if let Some(count) = polls.get_mut(&self.device) {
            *count -= 1;
            if *count == 0 {
                polls.remove(&self.device);
            }
        }
    }
}

impl Core {
    pub fn new(setup: Setup) -> Result<Arc<Self>, String> {
        let host = setup.db.host()?;
        setup.db.recover()?;
        setup.db.prune(now_ms())?;
        let wake = Arc::new(Notify::new());
        let woken = wake.clone();
        let kept = setup.files.join("kept");
        prune_kept(&kept);
        Ok(Arc::new(Self {
            db: Mutex::new(setup.db),
            epoch: auth::random_id(12),
            owners: Owners::new(setup.emit),
            uploads: Mutex::new(Uploads::new(setup.files.join("uploads"))),
            shells: Mutex::new(Shells::new(Arc::new(move || woken.notify_waiters()))),
            previews: Mutex::default(),
            capture: setup.capture,
            wake,
            kept,
            site: Mutex::new(Site {
                host: host.id,
                name: setup.name,
                sealer: Arc::new(Sealer::new(&host.secret)),
                origin: None,
            }),
            pairing: Mutex::default(),
            events: Mutex::default(),
            view: Mutex::default(),
            polls: Arc::default(),
            locks: Mutex::default(),
            confirmations: Mutex::default(),
            signals: Mutex::default(),
            changed: setup.changed,
            closing: AtomicBool::new(false),
        }))
    }

    pub fn notify_desktop(&self) {
        (self.changed)();
    }

    pub fn site(&self) -> Site {
        lock(&self.site).clone()
    }

    pub fn view(&self) -> View {
        lock(&self.view).clone()
    }

    pub fn advertise(&self, origin: Option<String>) {
        let closed = origin.is_none();
        lock(&self.site).origin = origin;
        if closed {
            lock(&self.pairing).clear();
            self.wake.notify_waiters();
        }
        self.notify_desktop();
    }

    pub fn available(&self) -> bool {
        !self.closing.load(Ordering::Acquire) && lock(&self.site).origin.is_some()
    }

    pub fn signal(&self, kind: &'static str) {
        let now = now_ms();
        let mut signals = lock(&self.signals);
        signals.push_back((now, kind));
        while signals.len() > SIGNALS
            || signals
                .front()
                .is_some_and(|(at, _)| now - at > SIGNAL_WINDOW_MS)
        {
            signals.pop_front();
        }
        drop(signals);
        self.notify_desktop();
    }

    pub fn signals(&self) -> HashMap<&'static str, usize> {
        let now = now_ms();
        let mut counts = HashMap::new();
        for (_, kind) in lock(&self.signals)
            .iter()
            .filter(|(at, _)| now - at <= SIGNAL_WINDOW_MS)
        {
            *counts.entry(*kind).or_default() += 1;
        }
        counts
    }

    pub fn pair_start(&self, source: &str, request: PairStart) -> Result<Value, Failure> {
        let site = self.site();
        let answer = lock(&self.pairing).start(&site.host, &site.name, source, request, now_ms());
        match &answer {
            Ok(_) => self.notify_desktop(),
            Err(_) => self.signal("pairing"),
        }
        answer
    }

    pub fn pairing(&self) -> MutexGuard<'_, Pairing> {
        lock(&self.pairing)
    }

    pub fn invite(&self) -> Result<InviteView, String> {
        let site = self.site();
        let origin = site
            .origin
            .ok_or("Finish the connection check before pairing a phone.")?;
        let view = lock(&self.pairing).invite(&site.host, &origin, now_ms());
        Ok(view)
    }

    pub fn answer_pairing(&self, pending: &str, grants: Option<Grants>) -> Result<(), String> {
        const GONE: &str = "That pairing request is no longer waiting.";
        let now = now_ms();
        let mut pairing = lock(&self.pairing);
        pairing.expire(now);
        let waiting = pairing
            .pending
            .as_mut()
            .filter(|entry| entry.id == pending && entry.state == PendingState::Pending)
            .ok_or(GONE)?;
        let Some(grants) = grants else {
            waiting.state = PendingState::Denied;
            drop(pairing);
            self.signal("denied");
            return Ok(());
        };
        let grants = normalize(&grants);
        if grants.is_empty() {
            return Err("Choose at least one project.".into());
        }
        let device = Device {
            id: auth::random_id(16),
            key: serde_json::to_string(&waiting.jwk).map_err(|error| error.to_string())?,
            label: waiting.label.clone(),
            created: now,
            seen: now,
            revoked: false,
            grant_version: 1,
        };
        let db = &mut *lock(&self.db);
        db.add_device(&device, &grants)?;
        db.audit(now, &device.id, "", "pair", "approved")?;
        waiting.device = Some(device.id);
        waiting.state = PendingState::Approved;
        drop(pairing);
        self.notify_desktop();
        Ok(())
    }

    pub fn challenge(&self, device: &str) -> Result<Value, Failure> {
        let site = self.site();
        let audience = site.origin.ok_or(Failure::DISABLED)?;
        let nonce = lock(&self.pairing).challenge(device, now_ms())?;
        Ok(json!({
            "nonce": nonce, "audience": audience, "hostId": site.host,
            "expiresInMs": auth::CHALLENGE_TTL_MS,
        }))
    }

    pub fn prove(&self, request: &Prove) -> Result<Value, Failure> {
        let now = now_ms();
        let site = self.site();
        let audience = site.origin.ok_or(Failure::DISABLED)?;
        let fresh = lock(&self.pairing).consume_challenge(&request.nonce, &request.device_id, now);
        let device = lock(&self.db)
            .device(&request.device_id)
            .map_err(internal)?
            .filter(|device| !device.revoked);
        let message =
            auth::proof_message(&site.host, &request.device_id, &audience, &request.nonce);
        let proven = device
            .as_ref()
            .is_some_and(|device| auth::verify_proof(&device.key, &message, &request.signature));
        if !fresh || !proven {
            self.signal("proof");
            return Err(Failure::UNAUTHORIZED);
        }
        lock(&self.db)
            .touch(&request.device_id, now)
            .map_err(internal)?;
        let token = lock(&self.pairing).issue(&request.device_id, now);
        Ok(json!({"token": token, "expiresInMs": auth::TOKEN_TTL_MS}))
    }

    pub fn authorize(&self, token: &str) -> Result<Access, Failure> {
        let site = self.site();
        if site.origin.is_none() || self.closing.load(Ordering::Acquire) {
            return Err(Failure::DISABLED);
        }
        let device = lock(&self.pairing)
            .bearer(token, now_ms())
            .ok_or(Failure::UNAUTHORIZED)?;
        self.access(&device, site)
    }

    pub fn renew(&self, access: &Access) -> Result<Access, Failure> {
        if !self.available() {
            return Err(Failure::DISABLED);
        }
        self.access(&access.device, self.site())
    }

    fn access(&self, id: &str, site: Site) -> Result<Access, Failure> {
        let db = lock(&self.db);
        let device = db
            .device(id)
            .map_err(internal)?
            .filter(|device| !device.revoked)
            .ok_or(Failure::UNAUTHORIZED)?;
        Ok(Access {
            grants: db.grants(id).map_err(internal)?,
            device: device.id,
            label: device.label,
            version: device.grant_version,
            site,
        })
    }

    pub fn register(&self, window: &str) -> u64 {
        let generation = self.owners.register(window);
        self.refresh();
        generation
    }

    pub fn detach(&self, window: &str) {
        self.owners.detach(window);
        self.refresh();
    }

    pub fn publish(&self, window: &str, generation: u64, snapshot: Snapshot) -> bool {
        let accepted = self.owners.publish(window, generation, snapshot);
        if accepted {
            self.refresh();
        }
        accepted
    }

    fn refresh(&self) {
        let mut view = lock(&self.view);
        let next = self.owners.view();
        let changes = updates(&view, &next);
        *view = next;
        if changes.is_empty() {
            return;
        }
        let sealer = self.site().sealer;
        let mut events = lock(&self.events);
        let db = lock(&self.db);
        let mut held: HashMap<String, (i64, Grants)> = HashMap::new();
        for device in db.devices().unwrap_or_default() {
            let grants = db.grants(&device.id).unwrap_or_default();
            held.insert(device.id, (device.grant_version, grants));
        }
        for update in changes {
            let change = Change {
                id: auth::random_id(12),
                epoch: self.epoch.clone(),
                project_id: sealer.id("project", &update.cwd),
                session_id: update.session,
                revision: update.revision,
                kind: update.kind,
            };
            events.push(&change, |device, version| {
                held.get(device).is_some_and(|(current, grants)| {
                    *current == version && allows(grants, &update.cwd, Capability::View)
                })
            });
        }
        drop((events, db, view));
        self.wake.notify_waiters();
    }

    pub fn invalidate(&self, project: &str, session: Option<&str>, revision: &str) {
        let sealer = self.site().sealer;
        let change = Change {
            id: auth::random_id(12),
            epoch: self.epoch.clone(),
            project_id: sealer.id("project", project),
            session_id: session.map(str::to_string),
            revision: revision.into(),
            kind: ChangeKind::Invalidate,
        };
        let mut events = lock(&self.events);
        let db = lock(&self.db);
        events.push(&change, |device, version| {
            db.device(device)
                .ok()
                .flatten()
                .is_some_and(|held| !held.revoked && held.grant_version == version)
                && db
                    .grants(device)
                    .is_ok_and(|grants| allows(&grants, project, Capability::View))
        });
        drop((events, db));
        self.wake.notify_waiters();
    }

    pub fn subscribe(&self, access: &Access) -> (View, String) {
        let view = lock(&self.view);
        let cursor = lock(&self.events).subscribe(
            &access.site.sealer,
            &self.epoch,
            &access.device,
            access.version,
        );
        (view.clone(), cursor)
    }

    pub fn poll(&self, device: &str) -> Result<Poll, Failure> {
        let mut polls = lock(&self.polls);
        let count = polls.entry(device.to_string()).or_default();
        if *count >= POLLS {
            return Err(Failure::new(429, "too_many_polls").retry(1000));
        }
        *count += 1;
        Ok(Poll {
            device: device.into(),
            polls: self.polls.clone(),
        })
    }

    pub async fn wait<T>(
        &self,
        hold: Duration,
        mut read: impl FnMut() -> Result<(T, bool), Failure>,
    ) -> Result<T, Failure> {
        let deadline = tokio::time::Instant::now() + hold;
        loop {
            let notified = self.wake.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let (value, ready) = read()?;
            if ready || tokio::time::timeout_at(deadline, notified).await.is_err() {
                return Ok(value);
            }
        }
    }

    pub async fn changes(
        &self,
        token: &str,
        after: &str,
        hold: Duration,
    ) -> Result<Value, Failure> {
        let device = self.authorize(token)?.device;
        let _poll = self.poll(&device)?;
        self.wait(hold, || {
            let access = self.authorize(token)?;
            let page = lock(&self.events).after(
                &access.site.sealer,
                &self.epoch,
                &access.device,
                access.version,
                after,
            )?;
            let ready = !page.changes.is_empty();
            Ok((json!(page), ready))
        })
        .await
    }

    pub fn resource_lock(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = lock(&self.locks);
        locks.retain(|_, entry| Arc::strong_count(entry) > 1);
        locks.entry(key.into()).or_default().clone()
    }

    pub async fn confirm(&self, access: &Access, operation: &str, title: &str) -> bool {
        const CONFIRM_MS: i64 = 60_000;
        let id = auth::random_id(12);
        lock(&self.confirmations).push(Confirmation {
            id: id.clone(),
            device: access.label.clone(),
            operation: operation.into(),
            title: clip(&redact(title), 200).0,
            expires_at: now_ms() + CONFIRM_MS,
            answer: None,
        });
        self.notify_desktop();
        let answered = self
            .wait(Duration::from_millis(CONFIRM_MS as u64), || {
                self.access(&access.device, access.site.clone())?;
                let answer = lock(&self.confirmations)
                    .iter()
                    .find(|entry| entry.id == id)
                    .and_then(|entry| entry.answer);
                Ok((answer == Some(true), answer.is_some()))
            })
            .await;
        lock(&self.confirmations).retain(|entry| entry.id != id);
        self.notify_desktop();
        answered.unwrap_or(false)
    }

    pub fn answer_confirmation(&self, id: &str, allowed: bool) -> bool {
        let mut found = false;
        for entry in lock(&self.confirmations).iter_mut() {
            if entry.id == id && entry.answer.is_none() {
                entry.answer = Some(allowed);
                found = true;
            }
        }
        self.wake.notify_waiters();
        found
    }

    pub fn confirmations(&self) -> Vec<Confirmation> {
        lock(&self.confirmations)
            .iter()
            .filter(|entry| entry.answer.is_none())
            .cloned()
            .collect()
    }

    pub fn audit(&self, access: &Access, project: &str, operation: &str, result: &str) {
        let project = if project.is_empty() {
            String::new()
        } else {
            access.project_id(project)
        };
        let _ = lock(&self.db).audit(now_ms(), &access.device, &project, operation, result);
        self.notify_desktop();
    }

    pub fn history(&self, device: Option<&str>, limit: usize) -> Vec<AuditEntry> {
        lock(&self.db).audit_page(device, limit).unwrap_or_default()
    }

    pub fn set_grants(&self, device: &str, grants: &Grants) -> Result<(), String> {
        let grants = normalize(grants);
        if grants.is_empty() {
            return Err("Choose at least one project, or revoke the phone.".into());
        }
        {
            let mut db = lock(&self.db);
            db.set_grants(device, &grants)?;
            db.audit(now_ms(), device, "", "grants", "changed")?;
        }
        lock(&self.shells).close_where(|lease| {
            lease.device == device && !allows(&grants, &lease.project, Capability::Shell)
        });
        lock(&self.uploads).drop_device(device);
        self.wake.notify_waiters();
        self.notify_desktop();
        Ok(())
    }

    pub fn revoke(&self, device: &str) -> Result<bool, String> {
        let changed = {
            let mut db = lock(&self.db);
            let changed = db.revoke(device, now_ms())?;
            db.audit(now_ms(), device, "", "revoke", "applied")?;
            changed
        };
        lock(&self.pairing).drop_device(device);
        lock(&self.events).forget(device);
        lock(&self.uploads).drop_device(device);
        lock(&self.shells).close_where(|lease| lease.device == device);
        self.wake.notify_waiters();
        self.notify_desktop();
        Ok(changed)
    }

    pub fn grant_shell(&self, device: &str, project: &str) -> Result<Lease, String> {
        let access = self
            .access(device, self.site())
            .map_err(|_| "That phone is no longer paired.".to_string())?;
        if !access.allows(project, Capability::Shell) {
            return Err("Allow Shell for this project first.".into());
        }
        let lease = lock(&self.shells).grant(device, project, now_ms());
        self.audit(&access, project, "shellLease", "granted");
        self.invalidate(project, None, &lease.id);
        Ok(lease)
    }

    pub fn forget_everything(&self) -> Result<(), String> {
        let host = {
            let mut db = lock(&self.db);
            db.rotate_identity()?;
            db.host()?
        };
        {
            let mut site = lock(&self.site);
            site.host = host.id;
            site.sealer = Arc::new(Sealer::new(&host.secret));
        }
        self.stop_work();
        Ok(())
    }

    pub fn stop_work(&self) {
        lock(&self.pairing).clear();
        lock(&self.events).clear();
        lock(&self.uploads).clear();
        lock(&self.shells).close_where(|_| true);
        lock(&self.previews).clear();
        self.wake.notify_waiters();
        self.notify_desktop();
    }

    pub fn close(&self) {
        self.closing.store(true, Ordering::Release);
        self.advertise(None);
        self.stop_work();
    }

    pub fn tick(&self) {
        let now = now_ms();
        lock(&self.pairing).expire(now);
        lock(&self.uploads).prune(now);
        let closed = lock(&self.shells).expire(now);
        let _ = lock(&self.db).prune(now);
        if closed {
            self.notify_desktop();
        }
    }

    pub fn devices(&self) -> Result<Vec<(Device, Grants)>, String> {
        let db = lock(&self.db);
        db.devices()?
            .into_iter()
            .map(|device| {
                let grants = db.grants(&device.id)?;
                Ok((device, grants))
            })
            .collect()
    }

    pub fn projects_known(&self) -> BTreeSet<String> {
        lock(&self.view).projects.keys().cloned().collect()
    }
}

fn prune_kept(root: &Path) {
    const KEEP: Duration = Duration::from_secs(30 * 24 * 60 * 60);
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|at| at.elapsed().ok())
            .is_some_and(|age| age > KEEP);
        if old {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}
