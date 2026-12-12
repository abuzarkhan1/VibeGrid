//! Computer Use command host. Native code creates one-shot approval tickets;
//! webview commands can only redeem a matching ticket for their real window
//! label. macOS input and window control require separate Accessibility access.

use std::collections::HashMap;
#[cfg(any(target_os = "macos", test))]
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, OnceLock};
use std::thread::{self, ThreadId};
use std::time::{Duration, Instant};

#[cfg(target_os = "macos")]
use base64::Engine as _;
#[cfg(target_os = "macos")]
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

#[cfg(all(unix, any(target_os = "macos", test)))]
use std::os::unix::fs::PermissionsExt;
#[cfg(any(target_os = "macos", test))]
use vibegrid_app::appsnap::WindowInfo;
#[cfg(target_os = "macos")]
use vibegrid_app::appsnap::{AppSnapError, ErrorCode};
#[cfg(any(target_os = "macos", test))]
use vibegrid_app::computer_use::ActionDelivery;
#[cfg(any(target_os = "macos", test))]
use vibegrid_app::computer_use::ScreenBounds;
use vibegrid_app::computer_use::{
    ActionExecutor, ActionInput, ActionKind, ActionPermit, ActionRequest, AuthorizationState,
    AuthorizationStatus, ComputerUseError, Grant, GrantRequest, Observation, ObservationContent,
    ObservedWindow, TargetWindow, UiElement, deny_reason, validate_grant_request,
};

const APPROVAL_TTL_MS: u64 = 30_000;
pub(crate) const LISTING_TTL_MS: u64 = 5 * 60_000;
const HOST_OPERATION_QUEUE_TIMEOUT: Duration = Duration::from_secs(12);

/// Told to every window when the kill switch engages, so an open settings
/// panel shows the switch as engaged without polling.
pub const KILL_EVENT: &str = "vibegrid://computer-use-kill";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseStatus {
    pub platform: &'static str,
    pub supported: bool,
    pub permission_granted: bool,
    pub accessibility_permission_granted: bool,
    pub kill_shortcut_registered: bool,
    pub authorization: AuthorizationStatus,
}

pub(crate) trait ObservationBackend: Send + Sync {
    fn platform(&self) -> &'static str;
    fn supported(&self) -> bool;
    fn permission_granted(&self) -> bool;
    fn accessibility_permission_granted(&self) -> bool;
    fn requires_focus_capability(&self) -> bool {
        false
    }
    fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError>;
    fn find_target(
        &self,
        target: &TargetWindow,
    ) -> Result<Option<ObservedWindow>, ComputerUseError> {
        Ok(self
            .list_targets()?
            .into_iter()
            .find(|window| window.target == *target))
    }
    /// Describe the target's controls, with ids the action path can address.
    ///
    /// A backend that cannot does not pretend to: refusing keeps the caller on
    /// a capture instead of handing it an empty tree that looks like an empty
    /// window.
    fn inspect(&self, _target: &TargetWindow) -> Result<Vec<UiElement>, ComputerUseError> {
        Err(ComputerUseError::UnsupportedAction)
    }
    fn capture(&self, target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError>;
    fn execute_action(
        &self,
        permit: &ActionPermit,
        action: &ActionRequest,
        permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Result<(), ComputerUseError>;
    #[cfg(test)]
    fn call_count(&self) -> usize {
        0
    }
}

struct ApprovalTicket {
    request: GrantRequest,
    expires_at_ms: u64,
    generation: u64,
    release_epoch: u64,
}

struct ListingApproval {
    expires_at_ms: u64,
    generation: u64,
    release_epoch: u64,
}

#[cfg(any(target_os = "macos", test))]
struct CaptureWorkspace {
    directory: std::path::PathBuf,
}

#[cfg(any(target_os = "macos", test))]
impl CaptureWorkspace {
    fn new(root: &std::path::Path) -> Result<Self, ComputerUseError> {
        fs::create_dir_all(root).map_err(|_| ComputerUseError::ObservationFailed)?;
        #[cfg(unix)]
        fs::set_permissions(root, fs::Permissions::from_mode(0o700))
            .map_err(|_| ComputerUseError::ObservationFailed)?;
        let directory = root.join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&directory).map_err(|_| ComputerUseError::ObservationFailed)?;
        let workspace = Self { directory };
        #[cfg(unix)]
        fs::set_permissions(&workspace.directory, fs::Permissions::from_mode(0o700))
            .map_err(|_| ComputerUseError::ObservationFailed)?;
        Ok(workspace)
    }
}

#[cfg(any(target_os = "macos", test))]
impl Drop for CaptureWorkspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

pub(crate) struct NativeWorkLease {
    state: Arc<NativeWorkState>,
    primary: bool,
}

struct NativeWorkActive {
    count: usize,
    owner: Option<ThreadId>,
}

struct NativeWorkState {
    active: Mutex<NativeWorkActive>,
    changed: Condvar,
}

static NATIVE_WORK: LazyLock<Arc<NativeWorkState>> = LazyLock::new(|| {
    Arc::new(NativeWorkState {
        active: Mutex::new(NativeWorkActive {
            count: 0,
            owner: None,
        }),
        changed: Condvar::new(),
    })
});

#[cfg(test)]
pub(crate) static NATIVE_WORK_TEST_LOCK: Mutex<()> = Mutex::new(());

impl NativeWorkLease {
    pub(crate) fn acquire_before(deadline: Instant) -> Result<Self, ComputerUseError> {
        let current = thread::current().id();
        let mut active = NATIVE_WORK
            .active
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        while active.count != 0 {
            if active.owner == Some(current) {
                active.count = active
                    .count
                    .checked_add(1)
                    .ok_or(ComputerUseError::StateUnavailable)?;
                return Ok(Self {
                    state: NATIVE_WORK.clone(),
                    primary: false,
                });
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(ComputerUseError::ObservationTimeout);
            }
            let (next, _) = NATIVE_WORK
                .changed
                .wait_timeout(active, remaining)
                .map_err(|_| ComputerUseError::StateUnavailable)?;
            active = next;
        }
        active.count = 1;
        active.owner = Some(current);
        Ok(Self {
            state: NATIVE_WORK.clone(),
            primary: true,
        })
    }
}

impl Drop for NativeWorkLease {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.active.lock() {
            if self.primary {
                active.owner = None;
            }
            active.count = active.count.saturating_sub(1);
            if active.count == 0 {
                active.owner = None;
                self.state.changed.notify_all();
            }
        }
    }
}

#[derive(Default)]
struct OperationState {
    active: Mutex<bool>,
    changed: Condvar,
}

impl OperationState {
    fn acquire_before(
        &self,
        deadline: Instant,
    ) -> Result<OperationReservation<'_>, ComputerUseError> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        while *active {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(ComputerUseError::ObservationTimeout);
            }
            let (next, _) = self
                .changed
                .wait_timeout(active, remaining)
                .map_err(|_| ComputerUseError::StateUnavailable)?;
            active = next;
        }
        *active = true;
        Ok(OperationReservation { state: self })
    }
}

struct OperationReservation<'a> {
    state: &'a OperationState,
}

impl Drop for OperationReservation<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.active.lock() {
            *active = false;
            self.state.changed.notify_one();
        }
    }
}

struct OperationGuard<'a> {
    _operation: OperationReservation<'a>,
    _native_work: NativeWorkLease,
}

pub struct ComputerUseHost {
    authorization: Arc<AuthorizationState>,
    approvals: Mutex<HashMap<String, ApprovalTicket>>,
    listing_approvals: Mutex<HashMap<String, ListingApproval>>,
    release_epochs: Mutex<HashMap<String, u64>>,
    operations: OperationState,
    backend: Box<dyn ObservationBackend>,
    clock: Arc<dyn Fn() -> u64 + Send + Sync>,
    kill_shortcut_registered: AtomicBool,
}

impl ComputerUseHost {
    fn new(backend: Box<dyn ObservationBackend>) -> Self {
        Self {
            authorization: Arc::new(AuthorizationState::default()),
            approvals: Mutex::new(HashMap::new()),
            listing_approvals: Mutex::new(HashMap::new()),
            release_epochs: Mutex::new(HashMap::new()),
            operations: OperationState::default(),
            backend,
            clock: Arc::new(system_now_ms),
            kill_shortcut_registered: AtomicBool::new(false),
        }
    }

    #[cfg(test)]
    fn with_backend_and_clock(
        backend: impl ObservationBackend + 'static,
        clock: impl Fn() -> u64 + Send + Sync + 'static,
    ) -> Self {
        Self {
            authorization: Arc::new(AuthorizationState::default()),
            approvals: Mutex::new(HashMap::new()),
            listing_approvals: Mutex::new(HashMap::new()),
            release_epochs: Mutex::new(HashMap::new()),
            operations: OperationState::default(),
            backend: Box::new(backend),
            clock: Arc::new(clock),
            kill_shortcut_registered: AtomicBool::new(false),
        }
    }

    fn now(&self) -> u64 {
        (self.clock)()
    }

    /// Called only after the native approval dialog succeeds.
    #[cfg(test)]
    pub fn approve(&self, request: GrantRequest, own_pid: i32) -> Result<String, ComputerUseError> {
        let generation = self.authorization_generation();
        self.approve_for_generation(request, own_pid, generation)
    }

    #[cfg(test)]
    pub(crate) fn approve_for_generation(
        &self,
        request: GrantRequest,
        own_pid: i32,
        generation: u64,
    ) -> Result<String, ComputerUseError> {
        let release_epoch = self.approval_epoch(&request.caller)?;
        self.approve_for_generation_at(request, own_pid, generation, release_epoch)
    }

    pub(crate) fn approval_epoch(&self, caller: &str) -> Result<u64, ComputerUseError> {
        self.release_epochs
            .lock()
            .map(|epochs| epochs.get(caller).copied().unwrap_or(0))
            .map_err(|_| ComputerUseError::StateUnavailable)
    }

    pub(crate) fn approve_for_generation_at(
        &self,
        request: GrantRequest,
        own_pid: i32,
        generation: u64,
        release_epoch: u64,
    ) -> Result<String, ComputerUseError> {
        ensure_caller(&request.caller)?;
        validate_grant_request(&request, own_pid)?;
        if self.authorization.is_killed() {
            return Err(ComputerUseError::Killed);
        }
        if self.authorization_generation() != generation {
            return Err(ComputerUseError::StaleGeneration);
        }
        let id = format!("approval-{}", uuid::Uuid::new_v4());
        let epochs = self
            .release_epochs
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        if epochs.get(&request.caller).copied().unwrap_or(0) != release_epoch {
            return Err(ComputerUseError::StaleGeneration);
        }
        let mut approvals = self
            .approvals
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        let now = self.now();
        approvals.retain(|_, ticket| now < ticket.expires_at_ms);
        approvals.insert(
            id.clone(),
            ApprovalTicket {
                request,
                expires_at_ms: now
                    .checked_add(APPROVAL_TTL_MS)
                    .ok_or(ComputerUseError::InvalidRequest)?,
                generation,
                release_epoch,
            },
        );
        Ok(id)
    }

    pub(crate) fn authorization_generation(&self) -> u64 {
        self.authorization.status(self.now()).generation
    }

    fn grant(
        &self,
        request: GrantRequest,
        approval_id: &str,
        caller: &str,
        session_id: &str,
    ) -> Result<Grant, ComputerUseError> {
        ensure_caller(caller)?;
        if request.caller != caller {
            return Err(ComputerUseError::WrongCaller);
        }
        if request.session_id != session_id {
            return Err(ComputerUseError::WrongSession);
        }
        let now = self.now();
        let release_epoch = self.approval_epoch(caller)?;
        let mut approvals = self
            .approvals
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        approvals.retain(|_, ticket| now < ticket.expires_at_ms);
        let approved = approvals.get(approval_id).is_some_and(|ticket| {
            ticket.request == request
                && ticket.generation == self.authorization_generation()
                && ticket.release_epoch == release_epoch
                && !self.authorization.is_killed()
        });
        if !approved {
            return Err(ComputerUseError::ApprovalRequired);
        }
        let grant = self
            .authorization
            .grant(request, std::process::id() as i32, now)?;
        approvals.remove(approval_id);
        Ok(grant)
    }

    fn revoke(
        &self,
        grant_id: &str,
        caller: &str,
        session_id: &str,
    ) -> Result<(), ComputerUseError> {
        ensure_caller(caller)?;
        self.authorization
            .revoke(grant_id, caller, session_id, self.now())
    }

    fn revoke_from_settings(
        &self,
        grant_id: &str,
        revoked_by: &str,
    ) -> Result<(), ComputerUseError> {
        ensure_caller(revoked_by)?;
        self.authorization
            .revoke_admin(grant_id, revoked_by, self.now())
    }

    fn kill(&self) -> AuthorizationStatus {
        if let Ok(mut approvals) = self.approvals.lock() {
            approvals.clear();
        }
        if let Ok(mut listings) = self.listing_approvals.lock() {
            listings.clear();
        }
        self.authorization.kill(self.now())
    }

    /// Called only after the native re-arm confirmation succeeds.
    pub fn rearm(&self) -> Result<AuthorizationStatus, ComputerUseError> {
        self.authorization.rearm(self.now())
    }

    fn status(&self) -> ComputerUseStatus {
        ComputerUseStatus {
            platform: self.backend.platform(),
            supported: self.backend.supported(),
            permission_granted: self.backend.supported() && self.backend.permission_granted(),
            accessibility_permission_granted: self.backend.supported()
                && self.backend.accessibility_permission_granted(),
            kill_shortcut_registered: self.kill_shortcut_registered.load(Ordering::Acquire),
            authorization: self.authorization.status(self.now()),
        }
    }

    fn observe(
        &self,
        request: &ActionRequest,
        caller: &str,
        session_id: &str,
    ) -> Result<Observation, ComputerUseError> {
        ensure_caller(caller)?;
        if !request.kind.is_read_only() {
            return Err(ComputerUseError::UnsupportedAction);
        }
        // A password manager or an OS security prompt is refused before any
        // budget, permit or backend is touched, so no spelling of the target
        // can reach it.
        refuse_protected(&request.target)?;
        if !self.backend.supported() {
            return Err(ComputerUseError::UnsupportedPlatform);
        }
        let permission_granted = match request.kind {
            ActionKind::Observe => true,
            ActionKind::Capture => self.backend.permission_granted(),
            ActionKind::Inspect => self.backend.accessibility_permission_granted(),
            _ => false,
        };
        if !permission_granted {
            return Err(ComputerUseError::PermissionDenied);
        }
        let _operation = self.lock_operations()?;
        let executor = self.executor();
        self.authorization
            .execute_with_clock(&executor, request, caller, session_id, || self.now())
    }

    fn action(
        &self,
        request: &ActionRequest,
        caller: &str,
        session_id: &str,
    ) -> Result<Observation, ComputerUseError> {
        ensure_caller(caller)?;
        if request.kind.is_read_only() {
            return Err(ComputerUseError::UnsupportedAction);
        }
        refuse_protected(&request.target)?;
        if !self.backend.supported() {
            return Err(ComputerUseError::UnsupportedPlatform);
        }
        if !self.backend.accessibility_permission_granted() {
            return Err(ComputerUseError::PermissionDenied);
        }
        let _operation = self.lock_operations()?;
        if self.backend.requires_focus_capability() {
            let grants = self
                .authorization
                .status_for(caller, session_id, self.now())
                .grants;
            if grants.iter().any(|grant| {
                grant.id == request.grant_id && !grant.actions.contains(&ActionKind::FocusWindow)
            }) {
                return Err(ComputerUseError::CapabilityDenied);
            }
        }
        let executor = self.executor();
        self.authorization
            .execute_with_clock(&executor, request, caller, session_id, || self.now())
    }

    fn lock_operations(&self) -> Result<OperationGuard<'_>, ComputerUseError> {
        self.lock_operations_before(Instant::now() + HOST_OPERATION_QUEUE_TIMEOUT)
    }

    fn lock_operations_before(
        &self,
        deadline: Instant,
    ) -> Result<OperationGuard<'_>, ComputerUseError> {
        let operation = self.operations.acquire_before(deadline)?;
        let native_work = NativeWorkLease::acquire_before(deadline)?;
        Ok(OperationGuard {
            _operation: operation,
            _native_work: native_work,
        })
    }

    fn executor(&self) -> BackendExecutor<'_> {
        BackendExecutor {
            backend: self.backend.as_ref(),
            authorization: self.authorization.clone(),
            now: self.clock.clone(),
        }
    }

    /// The desktop an agent may address, in the same words the settings panel
    /// uses. Read-only: it starts nothing and asks nobody.
    pub(crate) fn status_for_agent(&self, caller: &str, session_id: &str) -> ComputerUseStatus {
        ComputerUseStatus {
            platform: self.backend.platform(),
            supported: self.backend.supported(),
            permission_granted: self.backend.supported() && self.backend.permission_granted(),
            accessibility_permission_granted: self.backend.supported()
                && self.backend.accessibility_permission_granted(),
            kill_shortcut_registered: self.kill_shortcut_registered.load(Ordering::Acquire),
            authorization: self
                .authorization
                .status_for(caller, session_id, self.now()),
        }
    }

    /// Every window the native backend can see, minus VibeGrid's own.
    pub(crate) fn targets_for_agent(
        &self,
        caller: &str,
    ) -> Result<Vec<ObservedWindow>, ComputerUseError> {
        if !self.backend.supported() {
            return Err(ComputerUseError::UnsupportedPlatform);
        }
        let _operation = self.lock_operations()?;
        self.ensure_listing_allowed(caller)?;
        let windows = self.backend.list_targets()?;
        self.ensure_listing_allowed(caller)?;
        Ok(windows)
    }

    /// Resolve one target as it is right now.
    pub(crate) fn find_window_for_agent(
        &self,
        caller: &str,
        target: &TargetWindow,
    ) -> Result<Option<ObservedWindow>, ComputerUseError> {
        if !self.backend.supported() {
            return Err(ComputerUseError::UnsupportedPlatform);
        }
        let _operation = self.lock_operations()?;
        self.ensure_listing_allowed(caller)?;
        let found = self.backend.find_target(target)?;
        self.ensure_listing_allowed(caller)?;
        Ok(found)
    }

    pub(crate) fn listing_allowed(&self, caller: &str) -> bool {
        self.ensure_listing_allowed(caller).is_ok()
    }

    fn ensure_listing_allowed(&self, caller: &str) -> Result<(), ComputerUseError> {
        ensure_caller(caller)?;
        if self.authorization.is_killed() {
            return Err(ComputerUseError::Killed);
        }
        let release_epoch = self.approval_epoch(caller)?;
        let approvals = self
            .listing_approvals
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        let now = self.now();
        let generation = self.authorization_generation();
        let approval = approvals
            .get(caller)
            .ok_or(ComputerUseError::ApprovalRequired)?;
        if approval.generation != generation || approval.release_epoch != release_epoch {
            return Err(ComputerUseError::StaleGeneration);
        }
        if now >= approval.expires_at_ms {
            return Err(ComputerUseError::Expired);
        }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn approve_listing(
        &self,
        caller: &str,
        generation: u64,
    ) -> Result<(), ComputerUseError> {
        let release_epoch = self.approval_epoch(caller)?;
        self.approve_listing_at(caller, generation, release_epoch)
    }

    pub(crate) fn approve_listing_at(
        &self,
        caller: &str,
        generation: u64,
        release_epoch: u64,
    ) -> Result<(), ComputerUseError> {
        ensure_caller(caller)?;
        if self.authorization.is_killed() {
            return Err(ComputerUseError::Killed);
        }
        if self.authorization_generation() != generation {
            return Err(ComputerUseError::StaleGeneration);
        }
        let epochs = self
            .release_epochs
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        if epochs.get(caller).copied().unwrap_or(0) != release_epoch {
            return Err(ComputerUseError::StaleGeneration);
        }
        let mut approvals = self
            .listing_approvals
            .lock()
            .map_err(|_| ComputerUseError::StateUnavailable)?;
        let now = self.now();
        approvals.retain(|_, approval| now < approval.expires_at_ms);
        approvals.insert(
            caller.to_string(),
            ListingApproval {
                expires_at_ms: now
                    .checked_add(LISTING_TTL_MS)
                    .ok_or(ComputerUseError::InvalidRequest)?,
                generation,
                release_epoch,
            },
        );
        Ok(())
    }

    pub(crate) fn release_for_agent(&self, caller: &str, session_id: &str) -> usize {
        if let Ok(mut epochs) = self.release_epochs.lock() {
            let epoch = epochs.entry(caller.to_string()).or_default();
            *epoch = epoch.saturating_add(1);
            if let Ok(mut approvals) = self.approvals.lock() {
                approvals.retain(|_, ticket| ticket.request.caller != caller);
            }
            if let Ok(mut listings) = self.listing_approvals.lock() {
                listings.remove(caller);
            }
        }
        let status = self.status_for_agent(caller, session_id);
        let mut revoked = 0;
        for grant in status.authorization.grants {
            if self.revoke(grant.id.as_str(), caller, session_id).is_ok() {
                revoked += 1;
            }
        }
        revoked
    }

    /// Redeem that ticket for a caller the bridge authenticated.
    pub(crate) fn grant_for_agent(
        &self,
        request: GrantRequest,
        approval_id: &str,
        caller: &str,
    ) -> Result<Grant, ComputerUseError> {
        let session_id = request.session_id.clone();
        self.grant(request, approval_id, caller, &session_id)
    }

    pub(crate) fn observe_for_agent(
        &self,
        request: &ActionRequest,
        caller: &str,
        session_id: &str,
    ) -> Result<Observation, ComputerUseError> {
        self.observe(request, caller, session_id)
    }

    pub(crate) fn action_for_agent(
        &self,
        request: &ActionRequest,
        caller: &str,
        session_id: &str,
    ) -> Result<Observation, ComputerUseError> {
        self.action(request, caller, session_id)
    }

    pub(crate) fn kill_for_agent(&self, caller: &str, session_id: &str) -> AuthorizationStatus {
        self.kill();
        self.authorization
            .status_for(caller, session_id, self.now())
    }
}

struct BackendExecutor<'a> {
    backend: &'a dyn ObservationBackend,
    authorization: Arc<AuthorizationState>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl ActionExecutor for BackendExecutor<'_> {
    fn execute(
        &self,
        permit: &ActionPermit,
        action: &ActionRequest,
        now_ms: u64,
    ) -> Result<Observation, ComputerUseError> {
        let target = self
            .backend
            .find_target(permit.target())?
            .ok_or(ComputerUseError::TargetNotFound)?;
        let content = match permit.kind() {
            ActionKind::Observe => ObservationContent::Windows {
                windows: vec![target],
            },
            ActionKind::Capture => {
                let (width, height, png_base64) = self.backend.capture(permit.target())?;
                ObservationContent::Capture {
                    target: permit.target().clone(),
                    width,
                    height,
                    png_base64,
                }
            }
            ActionKind::Inspect => {
                if !self.backend.accessibility_permission_granted() {
                    return Err(ComputerUseError::PermissionDenied);
                }
                let elements = self.backend.inspect(permit.target())?;
                ObservationContent::Elements {
                    target: permit.target().clone(),
                    elements,
                }
            }
            kind => {
                if !self.backend.accessibility_permission_granted() {
                    return Err(ComputerUseError::PermissionDenied);
                }
                validate_action_bounds(&target, &action.input)?;
                let authorization = self.authorization.clone();
                let now = self.now.clone();
                let live_permit = permit.clone();
                self.backend.execute_action(
                    permit,
                    action,
                    Arc::new(move || authorization.is_current_at(&live_permit, now())),
                )?;
                ObservationContent::Action {
                    target: permit.target().clone(),
                    action: kind,
                }
            }
        };
        Ok(Observation::new(content, now_ms))
    }
}

fn validate_action_bounds(
    target: &ObservedWindow,
    input: &ActionInput,
) -> Result<(), ComputerUseError> {
    let points: &[(i32, i32)] = match input {
        ActionInput::Point { x, y } => &[(*x, *y)],
        ActionInput::Drag {
            from_x,
            from_y,
            to_x,
            to_y,
        } => &[(*from_x, *from_y), (*to_x, *to_y)],
        _ => return Ok(()),
    };
    let Some(bounds) = target.bounds.as_ref() else {
        return Err(ComputerUseError::InvalidRequest);
    };
    let right = bounds.x + bounds.width;
    let bottom = bounds.y + bounds.height;
    if !bounds.x.is_finite()
        || !bounds.y.is_finite()
        || !right.is_finite()
        || !bottom.is_finite()
        || bounds.width <= 0.0
        || bounds.height <= 0.0
        || points.iter().any(|(x, y)| {
            (*x as f64) < bounds.x
                || (*x as f64) >= right
                || (*y as f64) < bounds.y
                || (*y as f64) >= bottom
        })
    {
        return Err(ComputerUseError::InvalidRequest);
    }
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
fn validate_revalidated_target(
    current: &ObservedWindow,
    input: &ActionInput,
    require_frontmost: bool,
) -> Result<(), ComputerUseError> {
    if require_frontmost && !current.frontmost {
        return Err(ComputerUseError::TargetNotFound);
    }
    validate_action_bounds(current, input)
}

#[cfg(any(target_os = "macos", test))]
fn with_live_target<T>(
    lookup: impl FnOnce() -> Result<Option<ObservedWindow>, ComputerUseError>,
    work: impl FnOnce() -> Result<T, ComputerUseError>,
) -> Result<T, ComputerUseError> {
    if lookup()?.is_none() {
        return Err(ComputerUseError::TargetNotFound);
    }
    work()
}

#[cfg(any(target_os = "macos", test))]
fn with_foreground_focus<T>(
    delivery: ActionDelivery,
    focus: impl FnOnce() -> Result<(), ComputerUseError>,
    work: impl FnOnce() -> Result<T, ComputerUseError>,
) -> Result<T, ComputerUseError> {
    if delivery == ActionDelivery::Foreground {
        focus()?;
    }
    work()
}

#[cfg(any(target_os = "linux", target_os = "windows", test))]
pub(crate) fn window_belongs_to_target<T: Copy + Eq>(
    mut hit: T,
    target: T,
    mut parent: impl FnMut(T) -> Option<T>,
) -> bool {
    for _ in 0..128 {
        if hit == target {
            return true;
        }
        let Some(next) = parent(hit) else {
            return false;
        };
        if next == hit {
            return false;
        }
        hit = next;
    }
    false
}

/// Refuse a target the denylist protects, on every path that can reach it.
fn refuse_protected(target: &TargetWindow) -> Result<(), ComputerUseError> {
    match deny_reason(target, "") {
        Some(_) => Err(ComputerUseError::ProtectedWindow),
        None => Ok(()),
    }
}

/// The system-wide chord that engages the kill switch: Escape with the
/// platform's command modifier, so it is reachable while another app holds the
/// keyboard and the user is not looking at VibeGrid.
pub fn kill_shortcut() -> Shortcut {
    // Escape alone belongs to the focused app; the chord has to be one the
    // desktop rarely claims.
    #[cfg(target_os = "macos")]
    let modifiers = tauri_plugin_global_shortcut::Modifiers::SUPER
        | tauri_plugin_global_shortcut::Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifiers = tauri_plugin_global_shortcut::Modifiers::CONTROL
        | tauri_plugin_global_shortcut::Modifiers::SHIFT;
    Shortcut::new(Some(modifiers), tauri_plugin_global_shortcut::Code::Escape)
}

/// The chord's label, for the settings panel and the docs.
pub fn kill_shortcut_label() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "⌘⇧Esc"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "Ctrl+Shift+Esc"
    }
}

/// Answer a global chord. Returns true when it belonged to Computer Use.
pub fn hotkey_pressed(app: &AppHandle, shortcut: Shortcut) -> bool {
    if shortcut != kill_shortcut() {
        return false;
    }
    let host = app.state::<Arc<ComputerUseHost>>();
    let status = host.kill();
    let _ = app.emit(KILL_EVENT, status);
    true
}

fn ensure_caller(label: &str) -> Result<(), ComputerUseError> {
    // A harness reaches Computer Use through the loopback bridge, whose bearer
    // token is minted per session, so its caller is namespaced by that session.
    // The prefix is what keeps an agent grant from ever matching a window's.
    if let Some(session) = label.strip_prefix("agent:") {
        return if !session.is_empty() && session.len() <= 128 {
            Ok(())
        } else {
            Err(ComputerUseError::UnauthorizedCaller)
        };
    }
    let trusted_shape = label == "main"
        || label
            .strip_prefix("window-")
            .is_some_and(|suffix| !suffix.is_empty())
        || label
            .strip_prefix("quick-session-")
            .is_some_and(|suffix| !suffix.is_empty());
    if trusted_shape && crate::window::is_workspace_window(label) {
        Ok(())
    } else {
        Err(ComputerUseError::UnauthorizedCaller)
    }
}

fn system_now_ms() -> u64 {
    static ORIGIN: OnceLock<Instant> = OnceLock::new();
    ORIGIN
        .get_or_init(Instant::now)
        .elapsed()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

fn approval_message(request: &GrantRequest) -> String {
    let actions = request
        .actions
        .iter()
        .map(|kind| format!("{kind:?}"))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "Allow this session to use Computer Use on {} (window {}, PID {})?\n\nActions: {}\nExpires in: {} seconds\nAction budget: {}\n\nScreen content is untrusted. VibeGrid-owned windows are never allowed.",
        request.target.bundle_id,
        request.target.window_id,
        request.target.pid,
        actions,
        request.ttl_ms / 1_000,
        request.action_budget
    )
}

#[cfg(any(target_os = "macos", test))]
fn target_matches_window(target: &TargetWindow, window: &WindowInfo, own_pid: i32) -> bool {
    window.id == target.window_id
        && window.owner_pid > 0
        && window.owner_pid != own_pid
        && window.owner_pid == target.pid
        && window.bundle_id.as_deref() == Some(target.bundle_id.as_str())
}

#[cfg(any(target_os = "macos", test))]
fn focused_window_matches(
    target: &TargetWindow,
    frontmost_pid: Option<i32>,
    current_window_id: Option<u32>,
) -> bool {
    frontmost_pid == Some(target.pid) && current_window_id == Some(target.window_id)
}

#[cfg(target_os = "macos")]
fn map_appsnap_error(error: AppSnapError) -> ComputerUseError {
    match error.code {
        ErrorCode::PermissionDenied => ComputerUseError::PermissionDenied,
        ErrorCode::Timeout => ComputerUseError::ObservationTimeout,
        ErrorCode::ProtectedWindow => ComputerUseError::ProtectedWindow,
        ErrorCode::TooLarge => ComputerUseError::ObservationTooLarge,
        ErrorCode::NoWindows => ComputerUseError::TargetNotFound,
        ErrorCode::CaptureFailed => ComputerUseError::ObservationFailed,
    }
}

#[cfg(target_os = "macos")]
mod macos_backend {
    use super::*;
    use objc2::MainThreadMarker;
    use objc2::rc::autoreleasepool;
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSScreen};
    use objc2_application_services::{AXError, AXUIElement};
    use objc2_core_foundation::{CFBoolean, CFRetained, CFString, CGPoint};
    use objc2_core_graphics::{
        CGError, CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID,
        CGEventType, CGKeyCode, CGMouseButton, CGScrollEventUnit, CGWarpMouseCursorPosition,
    };
    use objc2_foundation::{NSDate, NSRunLoop};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, mpsc};
    use std::time::{Duration, Instant};

    #[derive(Clone)]
    pub(super) struct MacOsBackend {
        app: AppHandle,
        /// Element ids handed out by the last inspection of each window. Shared
        /// across clones: an id an earlier call returned must still resolve in
        /// the call that acts on it.
        elements: Arc<crate::computer_use_ax::AxElements>,
    }

    type MainThreadWork = Box<dyn FnOnce() + Send>;

    fn press_twice(
        permit_current: &dyn Fn() -> bool,
        mut press: impl FnMut() -> Result<(), crate::computer_use_ax::AxFailure>,
    ) -> Result<(), crate::computer_use_ax::AxFailure> {
        if !permit_current() {
            return Err(crate::computer_use_ax::AxFailure::Stale);
        }
        press()?;
        if !permit_current() {
            return Err(crate::computer_use_ax::AxFailure::Stale);
        }
        press()
    }

    impl ObservationBackend for MacOsBackend {
        fn platform(&self) -> &'static str {
            "macos"
        }

        fn supported(&self) -> bool {
            true
        }

        fn permission_granted(&self) -> bool {
            vibegrid_app::appsnap::macos::screen_recording_granted()
        }

        fn accessibility_permission_granted(&self) -> bool {
            unsafe { objc2_application_services::AXIsProcessTrusted() }
        }

        fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError> {
            autoreleasepool(|_| {
                let own_pid = std::process::id() as i32;
                Ok(vibegrid_app::appsnap::macos::list_windows(&[])
                    .into_iter()
                    .filter_map(|window: WindowInfo| {
                        let bundle_id = window.bundle_id?;
                        if window.owner_pid <= 0 || window.owner_pid == own_pid {
                            return None;
                        }
                        // A protected surface is not enumerated: an agent
                        // cannot ask for what it was never shown, and the
                        // grant path refuses it again anyway.
                        let target = TargetWindow {
                            window_id: window.id,
                            pid: window.owner_pid,
                            bundle_id,
                        };
                        if deny_reason(&target, &window.app_name).is_some() {
                            return None;
                        }
                        Some(ObservedWindow {
                            target,
                            app_name: window.app_name,
                            bounds: Some(ScreenBounds {
                                x: window.bounds.x,
                                y: window.bounds.y,
                                width: window.bounds.width,
                                height: window.bounds.height,
                            }),
                            frontmost: window.frontmost,
                        })
                    })
                    .collect())
            })
        }

        fn find_target(
            &self,
            target: &TargetWindow,
        ) -> Result<Option<ObservedWindow>, ComputerUseError> {
            autoreleasepool(|_| {
                let Some(window) =
                    vibegrid_app::appsnap::macos::find_window_by_id(target.window_id)
                else {
                    return Ok(None);
                };
                if !target_matches_window(target, &window, std::process::id() as i32) {
                    return Ok(None);
                }
                if deny_reason(target, &window.app_name).is_some() {
                    return Err(ComputerUseError::ProtectedWindow);
                }
                Ok(Some(ObservedWindow {
                    target: target.clone(),
                    app_name: window.app_name,
                    bounds: Some(ScreenBounds {
                        x: window.bounds.x,
                        y: window.bounds.y,
                        width: window.bounds.width,
                        height: window.bounds.height,
                    }),
                    frontmost: window.frontmost,
                }))
            })
        }

        fn inspect(&self, target: &TargetWindow) -> Result<Vec<UiElement>, ComputerUseError> {
            if !self.accessibility_permission_granted() {
                return Err(ComputerUseError::PermissionDenied);
            }
            if self.find_target(target)?.is_none() {
                return Err(ComputerUseError::TargetNotFound);
            }
            self.elements.inspect(target).map_err(ax_failure)
        }

        fn capture(&self, target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError> {
            if !self.permission_granted() {
                return Err(ComputerUseError::PermissionDenied);
            }
            if self.find_target(target)?.is_none() {
                return Err(ComputerUseError::TargetNotFound);
            }
            let root = std::env::temp_dir().join("vibegrid-computer-use");
            let workspace = CaptureWorkspace::new(&root)?;
            let path = workspace.directory.join("capture.png");
            (|| {
                let metadata = vibegrid_app::appsnap::macos::capture_window(
                    target.window_id,
                    &workspace.directory,
                    &path,
                )
                .map_err(map_appsnap_error)?;
                if self.find_target(target)?.is_none() {
                    return Err(ComputerUseError::TargetNotFound);
                }
                let bytes =
                    vibegrid_app::appsnap::read_capture(&path).map_err(map_appsnap_error)?;
                Ok((metadata.width, metadata.height, BASE64.encode(bytes)))
            })()
        }

        fn execute_action(
            &self,
            permit: &ActionPermit,
            action: &ActionRequest,
            permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
        ) -> Result<(), ComputerUseError> {
            let backend = self.clone();
            let target = permit.target().clone();
            let action = action.clone();
            self.on_main(move |canceled| {
                backend.execute_native(&target, &action, move || {
                    !canceled.load(Ordering::Acquire) && permit_current()
                })
            })
        }
    }

    impl MacOsBackend {
        pub(super) fn new(app: AppHandle) -> Self {
            Self {
                app,
                elements: Arc::new(crate::computer_use_ax::AxElements::default()),
            }
        }

        fn on_main(
            &self,
            work: impl FnOnce(Arc<AtomicBool>) -> Result<(), ComputerUseError> + Send + 'static,
        ) -> Result<(), ComputerUseError> {
            if MainThreadMarker::new().is_some() {
                return autoreleasepool(|_| work(Arc::new(AtomicBool::new(false))));
            }

            let app = self.app.clone();
            run_main_work(
                work,
                move |task| {
                    app.run_on_main_thread(task)
                        .map_err(|_| ComputerUseError::ObservationFailed)
                },
                Duration::from_secs(12),
            )
        }

        fn execute_native(
            &self,
            target: &TargetWindow,
            action: &ActionRequest,
            permit_current: impl Fn() -> bool,
        ) -> Result<(), ComputerUseError> {
            if !self.accessibility_permission_granted() {
                return Err(ComputerUseError::PermissionDenied);
            }
            ensure_permit(&permit_current)?;
            if action.kind.is_read_only() {
                return Err(ComputerUseError::UnsupportedAction);
            }
            // Element actions still revalidate after main-thread queueing. An
            // explicit foreground request must raise the exact target first;
            // background AX actions continue to run without changing focus.
            match &action.input {
                ActionInput::Element { id } => {
                    return with_live_target(
                        || self.find_target(target),
                        || {
                            with_foreground_focus(
                                action.delivery,
                                || self.focus_window(target, &permit_current),
                                || {
                                    self.element_action(
                                        target,
                                        action.kind,
                                        *id,
                                        action.delivery,
                                        &permit_current,
                                    )
                                },
                            )
                        },
                    );
                }
                ActionInput::ElementText { id, value } => {
                    return with_live_target(
                        || self.find_target(target),
                        || {
                            with_foreground_focus(
                                action.delivery,
                                || self.focus_window(target, &permit_current),
                                || {
                                    self.element_text(
                                        target,
                                        *id,
                                        value,
                                        action.delivery,
                                        &permit_current,
                                    )
                                },
                            )
                        },
                    );
                }
                _ => {}
            }
            if action.kind == ActionKind::FocusWindow {
                return self.focus_window(target, &permit_current);
            }
            // Background delivery is the default: an event posted to the target's
            // pid reaches the app without reordering the user's windows. Only an
            // explicit foreground request raises it first.
            if action.delivery == ActionDelivery::Foreground {
                self.focus_window(target, &permit_current)?;
            }
            let source = CGEventSource::new(CGEventSourceStateID::Private)
                .ok_or(ComputerUseError::ObservationFailed)?;
            let revalidate = |input: &ActionInput| {
                self.revalidate_target(
                    target,
                    input,
                    action.delivery == ActionDelivery::Foreground,
                    &permit_current,
                )
                .map(|_| ())
            };
            let revalidate_action = || revalidate(&action.input);
            let post = |pid: i32, event: &CGEvent| {
                let release = matches!(
                    CGEvent::r#type(Some(event)),
                    CGEventType::LeftMouseUp | CGEventType::KeyUp
                );
                post_checked(
                    release,
                    &permit_current,
                    || revalidate(&action.input),
                    || {
                        CGEvent::post_to_pid(pid, Some(event));
                        Ok(())
                    },
                )
            };
            let pid = target.pid;
            let screen_height = main_screen_height()?;
            match (&action.kind, &action.input) {
                (ActionKind::Click, ActionInput::Point { x, y }) => click(
                    Some(&source),
                    pid,
                    event_point((*x, *y), screen_height),
                    1,
                    &permit_current,
                    &post,
                ),
                (ActionKind::DoubleClick, ActionInput::Point { x, y }) => double_click(
                    Some(&source),
                    pid,
                    event_point((*x, *y), screen_height),
                    &permit_current,
                    &post,
                ),
                (ActionKind::Move, ActionInput::Point { x, y }) => {
                    revalidate(&action.input)?;
                    let (event_x, event_y) = event_point((*x, *y), screen_height);
                    let point = CGPoint {
                        x: event_x as f64,
                        y: event_y as f64,
                    };
                    ensure_permit(&permit_current)?;
                    if action.delivery == ActionDelivery::Foreground
                        && CGWarpMouseCursorPosition(point) != CGError::Success
                    {
                        return Err(ComputerUseError::ObservationFailed);
                    }
                    move_pointer(Some(&source), pid, (event_x, event_y), &post)
                }
                (
                    ActionKind::Drag,
                    ActionInput::Drag {
                        from_x,
                        from_y,
                        to_x,
                        to_y,
                    },
                ) => drag(
                    Some(&source),
                    pid,
                    event_point((*from_x, *from_y), screen_height),
                    event_point((*to_x, *to_y), screen_height),
                    &permit_current,
                    &revalidate_action,
                    &post,
                ),
                (ActionKind::Type, ActionInput::Text { value }) => {
                    type_text(Some(&source), pid, value, &permit_current, &post)
                }
                (ActionKind::KeyPress, ActionInput::Key { value }) => {
                    press_key(Some(&source), pid, value, &permit_current, &post)
                }
                (ActionKind::Scroll, ActionInput::Scroll { delta_x, delta_y }) => {
                    let current = self.revalidate_target(
                        target,
                        &action.input,
                        action.delivery == ActionDelivery::Foreground,
                        &permit_current,
                    )?;
                    let bounds = current.bounds.ok_or(ComputerUseError::InvalidRequest)?;
                    let point = event_point(
                        (
                            (bounds.x + bounds.width / 2.0).round() as i32,
                            (bounds.y + bounds.height / 2.0).round() as i32,
                        ),
                        screen_height,
                    );
                    scroll(Some(&source), pid, point, *delta_x, *delta_y, &post)
                }
                _ => Err(ComputerUseError::InvalidRequest),
            }
            .and_then(|()| {
                ensure_permit(&permit_current)?;
                Ok(())
            })
        }

        /// Act on a control an inspection named.
        ///
        /// The press is performed by the app itself, so it lands on the control
        /// the model chose rather than on whatever pixel happens to be at that
        /// point now, and it works while the window stays in the background.
        fn element_action(
            &self,
            target: &TargetWindow,
            kind: ActionKind,
            id: u64,
            delivery: ActionDelivery,
            permit_current: &dyn Fn() -> bool,
        ) -> Result<(), ComputerUseError> {
            ensure_permit(permit_current)?;
            let window_id = target.window_id;
            match kind {
                ActionKind::Click => self
                    .elements
                    .with_element(id, window_id, permit_current, crate::computer_use_ax::press)
                    .map_err(ax_failure)?,
                ActionKind::FocusWindow => self
                    .elements
                    .with_element(id, window_id, permit_current, crate::computer_use_ax::focus)
                    .map_err(ax_failure)?,
                ActionKind::DoubleClick => press_twice(permit_current, || {
                    self.elements.with_element(
                        id,
                        window_id,
                        permit_current,
                        crate::computer_use_ax::press,
                    )
                })
                .map_err(ax_failure)?,
                ActionKind::Move => {
                    let bounds = self
                        .elements
                        .with_element(id, window_id, permit_current, |element| {
                            Ok(crate::computer_use_ax::bounds(element))
                        })
                        .map_err(ax_failure)?
                        .ok_or(ComputerUseError::ElementNotFound)?;
                    let current = self.revalidate_target(
                        target,
                        &ActionInput::None,
                        delivery == ActionDelivery::Foreground,
                        permit_current,
                    )?;
                    let target_bounds = current.bounds.ok_or(ComputerUseError::InvalidRequest)?;
                    let screen = main_screen_bounds()?;
                    let move_point = checked_element_center(&bounds, &target_bounds, &screen)?;
                    let point = event_point(move_point, screen.height);
                    ensure_permit(permit_current)?;
                    if delivery == ActionDelivery::Foreground
                        && CGWarpMouseCursorPosition(CGPoint {
                            x: point.0 as f64,
                            y: point.1 as f64,
                        }) != CGError::Success
                    {
                        return Err(ComputerUseError::ObservationFailed);
                    }
                    let source = CGEventSource::new(CGEventSourceStateID::Private)
                        .ok_or(ComputerUseError::ObservationFailed)?;
                    let post = |pid: i32, event: &CGEvent| {
                        let release = matches!(
                            CGEvent::r#type(Some(event)),
                            CGEventType::LeftMouseUp | CGEventType::KeyUp
                        );
                        post_checked(
                            release,
                            permit_current,
                            || {
                                let current = self.revalidate_target(
                                    target,
                                    &ActionInput::None,
                                    delivery == ActionDelivery::Foreground,
                                    permit_current,
                                )?;
                                validate_action_bounds(
                                    &current,
                                    &ActionInput::Point {
                                        x: move_point.0,
                                        y: move_point.1,
                                    },
                                )
                            },
                            || {
                                CGEvent::post_to_pid(pid, Some(event));
                                Ok(())
                            },
                        )
                    };
                    move_pointer(Some(&source), target.pid, point, &post)?;
                }
                _ => return Err(ComputerUseError::UnsupportedAction),
            }
            ensure_permit(permit_current)?;
            Ok(())
        }

        /// Type into a control an inspection named.
        ///
        /// Setting `AXValue` is a single call that no mid-typing focus change
        /// can split. A field that refuses the write is focused instead and
        /// typed into, which is what a person would do.
        fn element_text(
            &self,
            target: &TargetWindow,
            id: u64,
            value: &str,
            delivery: ActionDelivery,
            permit_current: &dyn Fn() -> bool,
        ) -> Result<(), ComputerUseError> {
            ensure_permit(permit_current)?;
            let window_id = target.window_id;
            let wrote_directly = self
                .elements
                .with_element(id, window_id, permit_current, |element| {
                    Ok(crate::computer_use_ax::set_value(element, value).is_ok())
                })
                .map_err(ax_failure)?;
            if !wrote_directly {
                self.elements
                    .with_element(id, window_id, permit_current, crate::computer_use_ax::focus)
                    .map_err(ax_failure)?;
                let source = CGEventSource::new(CGEventSourceStateID::Private)
                    .ok_or(ComputerUseError::ObservationFailed)?;
                let post = |pid: i32, event: &CGEvent| {
                    let release = matches!(CGEvent::r#type(Some(event)), CGEventType::KeyUp);
                    post_checked(
                        release,
                        permit_current,
                        || {
                            self.revalidate_target(
                                target,
                                &ActionInput::None,
                                delivery == ActionDelivery::Foreground,
                                permit_current,
                            )
                            .map(|_| ())
                        },
                        || {
                            CGEvent::post_to_pid(pid, Some(event));
                            Ok(())
                        },
                    )
                };
                type_text(Some(&source), target.pid, value, permit_current, &post)?;
            }
            ensure_permit(permit_current)?;
            Ok(())
        }

        fn revalidate_target(
            &self,
            target: &TargetWindow,
            input: &ActionInput,
            require_frontmost: bool,
            permit_current: &dyn Fn() -> bool,
        ) -> Result<ObservedWindow, ComputerUseError> {
            ensure_permit(permit_current)?;
            if !self.accessibility_permission_granted() {
                return Err(ComputerUseError::PermissionDenied);
            }
            let current = self
                .find_target(target)?
                .ok_or(ComputerUseError::TargetNotFound)?;
            if require_frontmost && (!current.frontmost || !self.exact_window_focused(target)?) {
                return Err(ComputerUseError::TargetNotFound);
            }
            validate_revalidated_target(&current, input, require_frontmost)?;
            Ok(current)
        }

        fn exact_window_focused(&self, target: &TargetWindow) -> Result<bool, ComputerUseError> {
            let frontmost_pid = vibegrid_app::appsnap::macos::frontmost().map(|app| app.pid);
            let current_window_id = vibegrid_app::appsnap::macos::current_window_id(&[]);
            Ok(focused_window_matches(
                target,
                frontmost_pid,
                current_window_id,
            ))
        }

        fn focus_window(
            &self,
            target: &TargetWindow,
            permit_current: &impl Fn() -> bool,
        ) -> Result<(), ComputerUseError> {
            if self.find_target(target)?.is_none() {
                return Err(ComputerUseError::TargetNotFound);
            }
            let previous = vibegrid_app::appsnap::macos::frontmost();
            let application =
                NSRunningApplication::runningApplicationWithProcessIdentifier(target.pid)
                    .ok_or(ComputerUseError::TargetNotFound)?;
            ensure_permit(permit_current)?;
            application.activateWithOptions(NSApplicationActivationOptions::empty());

            let result = (|| {
                if !self.exact_window_focused(target)? {
                    if let Ok(exact_window) = self.exact_ax_window(target.pid, target.window_id) {
                        ensure_permit(permit_current)?;
                        let _ = Self::raise_window(&exact_window);
                    }
                }
                let deadline = Instant::now() + Duration::from_millis(750);
                loop {
                    ensure_permit(permit_current)?;
                    match self.revalidate_target(target, &ActionInput::None, true, permit_current) {
                        Ok(_) => return Ok(()),
                        Err(
                            error @ (ComputerUseError::Killed | ComputerUseError::StaleGeneration),
                        ) => {
                            return Err(error);
                        }
                        Err(_) => {}
                    }
                    if Instant::now() >= deadline {
                        return Err(ComputerUseError::TargetNotFound);
                    }
                    autoreleasepool(|_| {
                        NSRunLoop::currentRunLoop()
                            .runUntilDate(&NSDate::dateWithTimeIntervalSinceNow(0.02));
                    });
                }
            })();
            if result.is_err() {
                if let Some(previous) = previous.filter(|app| app.pid != target.pid) {
                    if let Some(application) =
                        NSRunningApplication::runningApplicationWithProcessIdentifier(previous.pid)
                    {
                        application.activateWithOptions(NSApplicationActivationOptions::empty());
                    }
                }
            }
            result
        }

        fn exact_ax_window(
            &self,
            pid: i32,
            window_id: u32,
        ) -> Result<CFRetained<AXUIElement>, ComputerUseError> {
            crate::computer_use_ax::find_window_for_pid(pid, window_id)
                .map_err(|_| ComputerUseError::TargetNotFound)?
                .ok_or(ComputerUseError::TargetNotFound)
        }

        fn raise_window(element: &AXUIElement) -> Result<(), ComputerUseError> {
            let main_attribute = CFString::from_static_str("AXMain");
            let raise_action = CFString::from_static_str("AXRaise");
            let main = CFBoolean::new(true);
            let main_status = unsafe { element.set_attribute_value(&main_attribute, main) };
            let raise_status = unsafe { element.perform_action(&raise_action) };
            if main_status != AXError::Success && raise_status != AXError::Success {
                Err(ComputerUseError::UnsupportedAction)
            } else {
                Ok(())
            }
        }
    }

    struct MainWorkGate {
        active: Mutex<bool>,
        changed: Condvar,
    }

    impl MainWorkGate {
        fn acquire_before(
            &self,
            deadline: Instant,
        ) -> Result<MainWorkReservation<'_>, ComputerUseError> {
            let mut active = self.active.lock().unwrap();
            while *active {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err(ComputerUseError::ObservationTimeout);
                }
                let (next, _) = self.changed.wait_timeout(active, remaining).unwrap();
                active = next;
            }
            *active = true;
            Ok(MainWorkReservation { gate: self })
        }
    }

    struct MainWorkReservation<'a> {
        gate: &'a MainWorkGate,
    }

    impl Drop for MainWorkReservation<'_> {
        fn drop(&mut self) {
            *self.gate.active.lock().unwrap() = false;
            self.gate.changed.notify_one();
        }
    }

    static MAIN_WORK_GATE: LazyLock<MainWorkGate> = LazyLock::new(|| MainWorkGate {
        active: Mutex::new(false),
        changed: Condvar::new(),
    });

    fn run_main_work(
        work: impl FnOnce(Arc<AtomicBool>) -> Result<(), ComputerUseError> + Send + 'static,
        dispatch: impl FnOnce(MainThreadWork) -> Result<(), ComputerUseError>,
        timeout: Duration,
    ) -> Result<(), ComputerUseError> {
        let deadline = Instant::now() + timeout;
        let reservation = MAIN_WORK_GATE.acquire_before(deadline)?;
        let worker_lease = NativeWorkLease::acquire_before(deadline)?;
        let canceled = Arc::new(AtomicBool::new(false));
        let task_canceled = canceled.clone();
        let (sender, receiver) = mpsc::channel();
        let task: MainThreadWork = Box::new(move || {
            let _reservation = reservation;
            let _worker_lease = worker_lease;
            if task_canceled.load(Ordering::Acquire) {
                let _ = sender.send(Err(ComputerUseError::StaleGeneration));
                return;
            }
            let result = autoreleasepool(|_| work(task_canceled));
            let _ = sender.send(result);
        });
        dispatch(task)?;
        receiver
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| {
                canceled.store(true, Ordering::Release);
                ComputerUseError::ObservationFailed
            })?
    }

    fn key_binding(value: &str) -> Option<(CGKeyCode, CGEventFlags)> {
        let (modifiers, key) = value.rsplit_once('+').unwrap_or(("", value));
        let mut flags = CGEventFlags::empty();
        for modifier in modifiers.split('+').filter(|part| !part.is_empty()) {
            let flag = match modifier {
                "cmd" | "command" => CGEventFlags::MaskCommand,
                "ctrl" | "control" => CGEventFlags::MaskControl,
                "alt" | "option" => CGEventFlags::MaskAlternate,
                "shift" => CGEventFlags::MaskShift,
                _ => return None,
            };
            if flags.contains(flag) {
                return None;
            }
            flags |= flag;
        }
        Some((key_code(key)?, flags))
    }

    fn key_code(key: &str) -> Option<CGKeyCode> {
        let code = match key {
            "enter" | "return" => 36,
            "tab" => 48,
            "space" => 49,
            "backspace" => 51,
            "escape" | "esc" => 53,
            "up" => 126,
            "down" => 125,
            "left" => 123,
            "right" => 124,
            "home" => 115,
            "end" => 119,
            "pageup" => 116,
            "pagedown" => 121,
            "delete" => 117,
            "f1" => 122,
            "f2" => 120,
            "f3" => 99,
            "f4" => 118,
            "f5" => 96,
            "f6" => 97,
            "f7" => 98,
            "f8" => 100,
            "f9" => 101,
            "f10" => 109,
            "f11" => 103,
            "f12" => 111,
            _ if key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric() => {
                return Some(match key.as_bytes()[0].to_ascii_lowercase() {
                    b'a' => 0,
                    b'b' => 11,
                    b'c' => 8,
                    b'd' => 2,
                    b'e' => 14,
                    b'f' => 3,
                    b'g' => 5,
                    b'h' => 4,
                    b'i' => 34,
                    b'j' => 38,
                    b'k' => 40,
                    b'l' => 37,
                    b'm' => 46,
                    b'n' => 45,
                    b'o' => 31,
                    b'p' => 35,
                    b'q' => 12,
                    b'r' => 15,
                    b's' => 1,
                    b't' => 17,
                    b'u' => 32,
                    b'v' => 9,
                    b'w' => 13,
                    b'x' => 7,
                    b'y' => 16,
                    b'z' => 6,
                    b'0' => 29,
                    b'1' => 18,
                    b'2' => 19,
                    b'3' => 20,
                    b'4' => 21,
                    b'5' => 23,
                    b'6' => 22,
                    b'7' => 26,
                    b'8' => 28,
                    b'9' => 25,
                    _ => return None,
                });
            }
            _ => return None,
        };
        Some(code)
    }

    fn utf16_chunks(text: &str) -> Vec<Vec<u16>> {
        let mut chunks = Vec::new();
        let mut chunk = Vec::with_capacity(256);
        for unit in text.encode_utf16() {
            let starts_pair = (0xd800..=0xdbff).contains(&unit);
            if chunk.len() == 256 || (chunk.len() == 255 && starts_pair) {
                chunks.push(std::mem::take(&mut chunk));
                chunk.reserve(256);
            }
            chunk.push(unit);
        }
        if !chunk.is_empty() {
            chunks.push(chunk);
        }
        chunks
    }

    fn event_point(point: (i32, i32), screen_height: f64) -> (i32, i32) {
        (point.0, (screen_height - point.1 as f64).round() as i32)
    }

    fn checked_element_center(
        element: &ScreenBounds,
        target: &ScreenBounds,
        screen: &ScreenBounds,
    ) -> Result<(i32, i32), ComputerUseError> {
        fn valid(bounds: &ScreenBounds) -> bool {
            let right = bounds.x + bounds.width;
            let bottom = bounds.y + bounds.height;
            bounds.x.is_finite()
                && bounds.y.is_finite()
                && right.is_finite()
                && bottom.is_finite()
                && bounds.width > 0.0
                && bounds.height > 0.0
        }
        fn contains(bounds: &ScreenBounds, x: f64, y: f64) -> bool {
            x >= bounds.x
                && x < bounds.x + bounds.width
                && y >= bounds.y
                && y < bounds.y + bounds.height
        }
        if !valid(element) || !valid(target) || !valid(screen) {
            return Err(ComputerUseError::InvalidRequest);
        }
        let x = element.x + element.width / 2.0;
        let y = element.y + element.height / 2.0;
        if !x.is_finite()
            || !y.is_finite()
            || !contains(element, x, y)
            || !contains(target, x, y)
            || !contains(screen, x, y)
        {
            return Err(ComputerUseError::InvalidRequest);
        }
        let x = x.round();
        let y = y.round();
        if x < i32::MIN as f64
            || x > i32::MAX as f64
            || y < i32::MIN as f64
            || y > i32::MAX as f64
            || !contains(target, x, y)
            || !contains(screen, x, y)
        {
            return Err(ComputerUseError::InvalidRequest);
        }
        Ok((x as i32, y as i32))
    }

    fn main_screen_bounds() -> Result<ScreenBounds, ComputerUseError> {
        let frame = NSScreen::screens(
            MainThreadMarker::new().ok_or(ComputerUseError::UnsupportedPlatform)?,
        )
        .firstObject()
        .map(|screen| screen.frame())
        .ok_or(ComputerUseError::UnsupportedPlatform)?;
        Ok(ScreenBounds {
            x: 0.0,
            y: 0.0,
            width: frame.size.width,
            height: frame.size.height,
        })
    }

    fn main_screen_height() -> Result<f64, ComputerUseError> {
        main_screen_bounds().map(|bounds| bounds.height)
    }

    fn ensure_permit(permit_current: &dyn Fn() -> bool) -> Result<(), ComputerUseError> {
        if permit_current() {
            Ok(())
        } else {
            Err(ComputerUseError::StaleGeneration)
        }
    }

    fn post_checked(
        release: bool,
        permit_current: &dyn Fn() -> bool,
        revalidate: impl FnOnce() -> Result<(), ComputerUseError>,
        post: impl FnOnce() -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        if !release {
            ensure_permit(permit_current)?;
            revalidate()?;
            ensure_permit(permit_current)?;
        }
        post()
    }

    /// An inspection failure in the app's own vocabulary.
    fn ax_failure(failure: crate::computer_use_ax::AxFailure) -> ComputerUseError {
        use crate::computer_use_ax::AxFailure;
        match failure {
            AxFailure::WindowNotFound => ComputerUseError::ElementNotFound,
            AxFailure::Timeout => ComputerUseError::ObservationTimeout,
            AxFailure::Incomplete => ComputerUseError::ObservationFailed,
            AxFailure::Stale => ComputerUseError::StaleGeneration,
        }
    }

    fn mouse_event(
        source: Option<&CGEventSource>,
        event_type: CGEventType,
        point: (i32, i32),
        click_state: i64,
    ) -> Result<CFRetained<CGEvent>, ComputerUseError> {
        let event = CGEvent::new_mouse_event(
            source,
            event_type,
            CGPoint {
                x: point.0 as f64,
                y: point.1 as f64,
            },
            CGMouseButton::Left,
        )
        .ok_or(ComputerUseError::ObservationFailed)?;
        CGEvent::set_integer_value_field(
            Some(&event),
            CGEventField::MouseEventClickState,
            click_state,
        );
        Ok(event)
    }

    fn click(
        source: Option<&CGEventSource>,
        pid: i32,
        point: (i32, i32),
        click_state: i64,
        permit_current: &dyn Fn() -> bool,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        ensure_permit(permit_current)?;
        let down = mouse_event(source, CGEventType::LeftMouseDown, point, click_state)?;
        let up = mouse_event(source, CGEventType::LeftMouseUp, point, click_state)?;
        post(pid, &down)?;
        if !permit_current() {
            let _ = post(pid, &up);
            return Err(ComputerUseError::StaleGeneration);
        }
        post(pid, &up)
    }

    fn double_click(
        source: Option<&CGEventSource>,
        pid: i32,
        point: (i32, i32),
        permit_current: &dyn Fn() -> bool,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        click(source, pid, point, 1, permit_current, post)?;
        click(source, pid, point, 2, permit_current, post)
    }

    fn drag(
        source: Option<&CGEventSource>,
        pid: i32,
        from: (i32, i32),
        to: (i32, i32),
        permit_current: &dyn Fn() -> bool,
        revalidate: &dyn Fn() -> Result<(), ComputerUseError>,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        ensure_permit(permit_current)?;
        let down = mouse_event(source, CGEventType::LeftMouseDown, from, 1)?;
        let up = mouse_event(source, CGEventType::LeftMouseUp, from, 1)?;
        post(pid, &down)?;
        let distance = ((to.0 as f64) - (from.0 as f64)).hypot((to.1 as f64) - (from.1 as f64));
        let steps = (distance / 12.0).ceil().clamp(1.0, 64.0) as usize;
        let mut current = from;
        let mut result = Ok(());
        for step in 1..=steps {
            if !permit_current() {
                result = Err(ComputerUseError::StaleGeneration);
                break;
            }
            if let Err(error) = revalidate() {
                result = Err(error);
                break;
            }
            let next = (
                (from.0 as f64 + ((to.0 - from.0) as f64 * step as f64 / steps as f64)).round()
                    as i32,
                (from.1 as f64 + ((to.1 - from.1) as f64 * step as f64 / steps as f64)).round()
                    as i32,
            );
            let event = match mouse_event(source, CGEventType::LeftMouseDragged, next, 1) {
                Ok(event) => event,
                Err(error) => {
                    result = Err(error);
                    break;
                }
            };
            if let Err(error) = post(pid, &event) {
                result = Err(error);
                break;
            }
            current = next;
        }
        CGEvent::set_location(
            Some(&up),
            CGPoint {
                x: current.0 as f64,
                y: current.1 as f64,
            },
        );
        let _ = post(pid, &up);
        result
    }

    fn type_text(
        source: Option<&CGEventSource>,
        pid: i32,
        text: &str,
        permit_current: &dyn Fn() -> bool,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        if text.is_empty() {
            return Err(ComputerUseError::InvalidRequest);
        }
        for chunk in utf16_chunks(text) {
            ensure_permit(permit_current)?;
            let down = CGEvent::new_keyboard_event(source, 0, true)
                .ok_or(ComputerUseError::ObservationFailed)?;
            let up = CGEvent::new_keyboard_event(source, 0, false)
                .ok_or(ComputerUseError::ObservationFailed)?;
            CGEvent::set_flags(Some(&down), CGEventFlags::empty());
            CGEvent::set_flags(Some(&up), CGEventFlags::empty());
            unsafe {
                CGEvent::keyboard_set_unicode_string(
                    Some(&down),
                    chunk.len() as u64,
                    chunk.as_ptr(),
                );
            }
            post(pid, &down)?;
            if !permit_current() {
                let _ = post(pid, &up);
                return Err(ComputerUseError::StaleGeneration);
            }
            post(pid, &up)?;
        }
        Ok(())
    }

    fn press_key(
        source: Option<&CGEventSource>,
        pid: i32,
        value: &str,
        permit_current: &dyn Fn() -> bool,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        ensure_permit(permit_current)?;
        let (key, flags) = key_binding(value).ok_or(ComputerUseError::InvalidRequest)?;
        let down = CGEvent::new_keyboard_event(source, key, true)
            .ok_or(ComputerUseError::ObservationFailed)?;
        let up = CGEvent::new_keyboard_event(source, key, false)
            .ok_or(ComputerUseError::ObservationFailed)?;
        CGEvent::set_flags(Some(&down), flags);
        CGEvent::set_flags(Some(&up), flags);
        post(pid, &down)?;
        if !permit_current() {
            let _ = post(pid, &up);
            return Err(ComputerUseError::StaleGeneration);
        }
        post(pid, &up)
    }

    fn move_pointer(
        source: Option<&CGEventSource>,
        pid: i32,
        point: (i32, i32),
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        let event = mouse_event(source, CGEventType::MouseMoved, point, 0)?;
        post(pid, &event)
    }

    fn scroll(
        source: Option<&CGEventSource>,
        pid: i32,
        point: (i32, i32),
        delta_x: i32,
        delta_y: i32,
        post: &dyn Fn(i32, &CGEvent) -> Result<(), ComputerUseError>,
    ) -> Result<(), ComputerUseError> {
        if delta_x == 0 && delta_y == 0 {
            return Err(ComputerUseError::InvalidRequest);
        }
        let wheel_count = if delta_x != 0 && delta_y != 0 { 2 } else { 1 };
        let event = CGEvent::new_scroll_wheel_event2(
            source,
            CGScrollEventUnit::Line,
            wheel_count,
            delta_y,
            delta_x,
            0,
        )
        .ok_or(ComputerUseError::ObservationFailed)?;
        CGEvent::set_location(
            Some(&event),
            CGPoint {
                x: point.0 as f64,
                y: point.1 as f64,
            },
        );
        post(pid, &event)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use objc2_core_graphics::{CGEventField, CGEventFlags, CGEventType};
        use std::cell::{Cell, RefCell};

        #[test]
        fn an_element_move_cannot_warp_to_an_off_window_center() {
            let target = ScreenBounds {
                x: 0.0,
                y: 0.0,
                width: 800.0,
                height: 600.0,
            };
            let screen = ScreenBounds {
                x: 0.0,
                y: 0.0,
                width: 1_000.0,
                height: 800.0,
            };
            let outside = ScreenBounds {
                x: 900.0,
                y: 100.0,
                width: 20.0,
                height: 20.0,
            };
            assert_eq!(
                checked_element_center(&outside, &target, &screen),
                Err(ComputerUseError::InvalidRequest)
            );

            let inside = ScreenBounds {
                x: 100.0,
                y: 50.0,
                width: 20.0,
                height: 40.0,
            };
            assert_eq!(
                checked_element_center(&inside, &target, &screen),
                Ok((110, 70))
            );
        }

        #[test]
        fn element_move_geometry_rejects_non_finite_and_overflowing_bounds() {
            let target = ScreenBounds {
                x: 0.0,
                y: 0.0,
                width: 800.0,
                height: 600.0,
            };
            let screen = target.clone();
            for element in [
                ScreenBounds {
                    x: f64::NAN,
                    y: 1.0,
                    width: 1.0,
                    height: 1.0,
                },
                ScreenBounds {
                    x: f64::MAX,
                    y: 1.0,
                    width: f64::MAX,
                    height: 1.0,
                },
                ScreenBounds {
                    x: 1.0,
                    y: 1.0,
                    width: 0.0,
                    height: 1.0,
                },
            ] {
                assert_eq!(
                    checked_element_center(&element, &target, &screen),
                    Err(ComputerUseError::InvalidRequest)
                );
            }
        }

        #[test]
        fn screen_points_convert_to_core_graphics_event_coordinates() {
            assert_eq!(event_point((100, 200), 900.0), (100, 700));
            assert_eq!(event_point((100, 900), 900.0), (100, 0));
        }

        #[test]
        fn key_bindings_map_native_codes_and_modifier_aliases() {
            let (key, flags) = key_binding("command+control+option+shift+f12").unwrap();
            assert_eq!(key, 111);
            assert_eq!(
                flags,
                CGEventFlags::MaskCommand
                    | CGEventFlags::MaskControl
                    | CGEventFlags::MaskAlternate
                    | CGEventFlags::MaskShift
            );
            assert_eq!(key_binding("a").unwrap().0, 0);
            assert_eq!(key_binding("enter").unwrap().0, 36);
            assert_eq!(key_binding("cmd+command+a"), None);
            assert_eq!(key_binding("cmd+unknown"), None);
        }

        #[test]
        fn unicode_chunks_never_split_a_surrogate_pair() {
            let chunks = utf16_chunks(&format!("{}😀b", "a".repeat(255)));
            assert_eq!(chunks.len(), 2);
            assert!(chunks[0].len() <= 256);
            assert_eq!(*chunks[0].last().unwrap(), u16::from(b'a'));
            assert_eq!(chunks[1], vec![0xd83d, 0xde00, u16::from(b'b')]);
        }

        #[test]
        fn native_revalidation_cannot_race_past_the_final_permit_check() {
            let current = Cell::new(true);
            let posted = Cell::new(false);
            let result = post_checked(
                false,
                &|| current.get(),
                || {
                    current.set(false);
                    Ok(())
                },
                || {
                    posted.set(true);
                    Ok(())
                },
            );
            assert_eq!(result, Err(ComputerUseError::StaleGeneration));
            assert!(!posted.get());
        }

        #[test]
        fn a_stale_permit_never_blocks_release_events() {
            let posted = Cell::new(false);
            let result = post_checked(
                true,
                &|| false,
                || panic!("release must not revalidate focus or target"),
                || {
                    posted.set(true);
                    Ok(())
                },
            );
            assert_eq!(result, Ok(()));
            assert!(posted.get());
        }

        #[test]
        fn canceled_click_always_releases_the_mouse_button() {
            let posted = RefCell::new(Vec::new());
            let canceled = Cell::new(false);
            let post = |_: i32, event: &objc2_core_graphics::CGEvent| {
                let mut posted = posted.borrow_mut();
                posted.push(CGEvent::r#type(Some(event)));
                canceled.set(posted.len() == 1);
                Ok(())
            };
            let result = click(None, 200, (10, 20), 1, &|| !canceled.get(), &post);
            assert_eq!(result, Err(ComputerUseError::StaleGeneration));
            assert_eq!(
                *posted.borrow(),
                vec![CGEventType::LeftMouseDown, CGEventType::LeftMouseUp]
            );
        }

        #[test]
        fn semantic_double_click_checks_authorization_between_presses() {
            let presses = Cell::new(0);
            let canceled = Cell::new(false);
            let result = press_twice(&|| !canceled.get(), || {
                presses.set(presses.get() + 1);
                canceled.set(presses.get() == 1);
                Ok(())
            });
            assert!(matches!(
                result,
                Err(crate::computer_use_ax::AxFailure::Stale)
            ));
            assert_eq!(presses.get(), 1);
        }

        #[test]
        fn double_click_marks_both_presses_as_the_second_click() {
            let click_states = RefCell::new(Vec::new());
            let post = |_: i32, event: &objc2_core_graphics::CGEvent| {
                click_states.borrow_mut().push(CGEvent::integer_value_field(
                    Some(event),
                    CGEventField::MouseEventClickState,
                ));
                Ok(())
            };
            double_click(None, 200, (10, 20), &|| true, &post).unwrap();
            assert_eq!(*click_states.borrow(), vec![1, 1, 2, 2]);
        }

        #[test]
        fn canceled_drag_always_posts_mouse_up() {
            let posted = RefCell::new(Vec::new());
            let revalidations = Cell::new(0);
            let revalidate = || {
                let count = revalidations.get() + 1;
                revalidations.set(count);
                if count == 2 {
                    Err(ComputerUseError::TargetNotFound)
                } else {
                    Ok(())
                }
            };
            let post = |_: i32, event: &objc2_core_graphics::CGEvent| {
                posted.borrow_mut().push(CGEvent::r#type(Some(event)));
                Ok(())
            };
            let result = drag(
                None,
                200,
                (10, 20),
                (100, 100),
                &|| true,
                &revalidate,
                &post,
            );
            assert_eq!(result, Err(ComputerUseError::TargetNotFound));
            let posted = posted.borrow();
            assert_eq!(posted.first(), Some(&CGEventType::LeftMouseDown));
            assert!(posted.contains(&CGEventType::LeftMouseDragged));
            assert_eq!(posted.last(), Some(&CGEventType::LeftMouseUp));
        }

        #[test]
        fn canceled_key_press_releases_modified_key() {
            let posted = RefCell::new(Vec::new());
            let canceled = Cell::new(false);
            let post = |_: i32, event: &CGEvent| {
                let mut posted = posted.borrow_mut();
                posted.push((CGEvent::r#type(Some(event)), CGEvent::flags(Some(event))));
                canceled.set(posted.len() == 1);
                Ok(())
            };
            let result = press_key(None, 200, "cmd+c", &|| !canceled.get(), &post);
            assert_eq!(result, Err(ComputerUseError::StaleGeneration));
            let posted = posted.borrow();
            assert_eq!(posted[0].0, CGEventType::KeyDown);
            assert_eq!(posted[1].0, CGEventType::KeyUp);
            assert_eq!(posted[0].1, CGEventFlags::MaskCommand);
            assert_eq!(posted[1].1, CGEventFlags::MaskCommand);
        }

        #[test]
        fn move_and_scroll_events_keep_their_target_and_axes() {
            let events = RefCell::new(Vec::new());
            let post = |_: i32, event: &CGEvent| {
                events.borrow_mut().push(CGEvent::r#type(Some(event)));
                if CGEvent::r#type(Some(event)) == CGEventType::ScrollWheel {
                    assert_eq!(CGEvent::location(Some(event)).x, 30.0);
                    assert_eq!(CGEvent::location(Some(event)).y, 40.0);
                    assert_eq!(
                        CGEvent::integer_value_field(
                            Some(event),
                            CGEventField::ScrollWheelEventDeltaAxis1,
                        ),
                        3,
                    );
                    assert_eq!(
                        CGEvent::integer_value_field(
                            Some(event),
                            CGEventField::ScrollWheelEventDeltaAxis2,
                        ),
                        -2,
                    );
                }
                Ok(())
            };
            move_pointer(None, 200, (30, 40), &post).unwrap();
            scroll(None, 200, (30, 40), -2, 3, &post).unwrap();
            assert_eq!(
                *events.borrow(),
                vec![CGEventType::MouseMoved, CGEventType::ScrollWheel]
            );
        }

        #[test]
        fn canceled_unicode_input_always_posts_key_up() {
            let posted = RefCell::new(Vec::new());
            let canceled = Cell::new(false);
            let post = |_: i32, event: &objc2_core_graphics::CGEvent| {
                let mut posted = posted.borrow_mut();
                posted.push(CGEvent::r#type(Some(event)));
                canceled.set(posted.len() == 1);
                Ok(())
            };
            let result = type_text(None, 200, "approved", &|| !canceled.get(), &post);
            assert_eq!(result, Err(ComputerUseError::StaleGeneration));
            assert_eq!(
                *posted.borrow(),
                vec![CGEventType::KeyDown, CGEventType::KeyUp]
            );
        }
    }

    #[cfg(test)]
    mod dispatch_tests {
        use super::*;
        use std::sync::mpsc;
        use std::thread;
        use std::time::Duration;

        struct ListingBackend {
            calls: std::sync::atomic::AtomicUsize,
        }

        impl ObservationBackend for ListingBackend {
            fn platform(&self) -> &'static str {
                "macos"
            }

            fn supported(&self) -> bool {
                true
            }

            fn permission_granted(&self) -> bool {
                true
            }

            fn accessibility_permission_granted(&self) -> bool {
                true
            }

            fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError> {
                self.calls.fetch_add(1, Ordering::SeqCst);
                Ok(Vec::new())
            }

            fn capture(
                &self,
                _target: &TargetWindow,
            ) -> Result<(u32, u32, String), ComputerUseError> {
                Err(ComputerUseError::UnsupportedAction)
            }

            fn execute_action(
                &self,
                _permit: &ActionPermit,
                _action: &ActionRequest,
                _permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
            ) -> Result<(), ComputerUseError> {
                Err(ComputerUseError::UnsupportedAction)
            }

            #[cfg(test)]
            fn call_count(&self) -> usize {
                self.calls.load(Ordering::SeqCst)
            }
        }

        #[test]
        fn a_host_operation_can_hand_its_lease_to_a_detached_worker() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let host = ComputerUseHost::with_backend_and_clock(
                ListingBackend {
                    calls: std::sync::atomic::AtomicUsize::new(0),
                },
                || 0,
            );
            let operation = host.lock_operations().unwrap();
            let worker_lease =
                NativeWorkLease::acquire_before(Instant::now() + Duration::from_millis(200));
            drop(operation);

            assert!(
                worker_lease.is_ok(),
                "a backend must be able to hand native work to its detached worker"
            );
        }

        #[test]
        fn a_host_operation_queue_wait_observes_the_call_deadline() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let host = Arc::new(ComputerUseHost::with_backend_and_clock(
                ListingBackend {
                    calls: std::sync::atomic::AtomicUsize::new(0),
                },
                || 0,
            ));
            let operation = host.lock_operations().unwrap();
            let started = Instant::now();
            let queued_host = host.clone();
            let (result_tx, result_rx) = mpsc::channel();
            let queued = thread::spawn(move || {
                let result = queued_host
                    .lock_operations_before(started + Duration::from_millis(40))
                    .map(|_| ());
                result_tx.send(result).unwrap();
            });
            let result = result_rx
                .recv_timeout(Duration::from_secs(1))
                .expect("a queued host operation must not block indefinitely");
            drop(operation);
            queued.join().unwrap();

            assert_eq!(result, Err(ComputerUseError::ObservationTimeout));
        }

        #[test]
        fn a_timed_out_host_operation_cannot_reenter_the_workers_lease() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let host = ComputerUseHost::with_backend_and_clock(
                ListingBackend {
                    calls: std::sync::atomic::AtomicUsize::new(0),
                },
                || 0,
            );
            let operation = host.lock_operations().unwrap();
            let worker_lease =
                NativeWorkLease::acquire_before(Instant::now() + Duration::from_secs(1)).unwrap();
            let (release_tx, release_rx) = mpsc::channel();
            let worker = thread::spawn(move || {
                let _worker_lease = worker_lease;
                release_rx.recv().unwrap();
            });
            drop(operation);

            let result =
                NativeWorkLease::acquire_before(Instant::now() + Duration::from_millis(40))
                    .map(|_| ());
            release_tx.send(()).unwrap();
            worker.join().unwrap();
            assert_eq!(result, Err(ComputerUseError::ObservationTimeout));
        }

        #[test]
        fn a_main_thread_queue_wait_observes_the_call_deadline() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let held = MAIN_WORK_GATE
                .acquire_before(Instant::now() + Duration::from_secs(2))
                .unwrap();
            let dispatched = Arc::new(AtomicBool::new(false));
            let dispatch_flag = dispatched.clone();
            let (result_tx, result_rx) = mpsc::channel();
            let caller = thread::spawn(move || {
                let result = run_main_work(
                    |_| Ok(()),
                    move |_| {
                        dispatch_flag.store(true, Ordering::SeqCst);
                        Ok(())
                    },
                    Duration::from_millis(40),
                );
                result_tx.send(result).unwrap();
            });
            let early_result = result_rx.recv_timeout(Duration::from_millis(200));
            let returned_while_held = early_result.is_ok();
            drop(held);
            let result = match early_result {
                Ok(result) => result,
                Err(_) => {
                    let _ = result_rx
                        .recv_timeout(Duration::from_secs(2))
                        .expect("the queued caller must finish after the gate is released");
                    Err(ComputerUseError::ObservationTimeout)
                }
            };
            caller.join().unwrap();

            assert!(
                returned_while_held,
                "the main-thread queue must honor its deadline"
            );
            assert!(!dispatched.load(Ordering::SeqCst));
            assert_eq!(result, Err(ComputerUseError::ObservationTimeout));
        }

        #[test]
        fn a_native_worker_queue_wait_observes_the_call_deadline() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let held =
                NativeWorkLease::acquire_before(Instant::now() + Duration::from_secs(2)).unwrap();
            let dispatched = Arc::new(AtomicBool::new(false));
            let dispatch_flag = dispatched.clone();
            let (result_tx, result_rx) = mpsc::channel();
            let caller = thread::spawn(move || {
                let result = run_main_work(
                    |_| Ok(()),
                    move |_| {
                        dispatch_flag.store(true, Ordering::SeqCst);
                        Ok(())
                    },
                    Duration::from_millis(40),
                );
                result_tx.send(result).unwrap();
            });
            let result = result_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("a busy native worker must not block its caller indefinitely");
            drop(held);
            caller.join().unwrap();

            assert!(!dispatched.load(Ordering::SeqCst));
            assert_eq!(result, Err(ComputerUseError::ObservationTimeout));
        }

        #[test]
        fn a_timed_out_dispatch_blocks_later_host_work_of_another_kind() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let backend = ListingBackend {
                calls: std::sync::atomic::AtomicUsize::new(0),
            };
            let host = Arc::new(ComputerUseHost::with_backend_and_clock(backend, || 0));
            host.approve_listing_at("main", host.authorization_generation(), 0)
                .unwrap();

            let (first_task_tx, first_task_rx) = mpsc::channel();
            let (started_tx, started_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let first = thread::spawn(move || {
                run_main_work(
                    move |_| {
                        started_tx.send(()).unwrap();
                        release_rx.recv_timeout(Duration::from_secs(2)).unwrap();
                        Ok(())
                    },
                    |task| {
                        first_task_tx
                            .send(task)
                            .map_err(|_| ComputerUseError::ObservationFailed)
                    },
                    Duration::from_secs(1),
                )
            });
            let first_runner =
                thread::spawn(first_task_rx.recv_timeout(Duration::from_secs(2)).unwrap());
            started_rx.recv_timeout(Duration::from_secs(2)).unwrap();

            let listing_host = host.clone();
            let (listing_result_tx, listing_result_rx) = mpsc::channel();
            let listing = thread::spawn(move || {
                let _ = listing_result_tx.send(listing_host.targets_for_agent("main"));
            });
            let early_listing_result = listing_result_rx
                .recv_timeout(Duration::from_millis(200))
                .ok();
            let overlapped = early_listing_result.is_some();

            assert_eq!(
                first.join().unwrap(),
                Err(ComputerUseError::ObservationFailed)
            );
            release_tx.send(()).unwrap();
            first_runner.join().unwrap();
            let listing_result = match early_listing_result {
                Some(result) => result,
                None => listing_result_rx
                    .recv_timeout(Duration::from_secs(2))
                    .unwrap(),
            };
            listing.join().unwrap();

            assert!(
                !overlapped,
                "a timed-out native worker must block later listing until it exits"
            );
            assert_eq!(listing_result, Ok(Vec::new()));
            assert_eq!(host.backend.call_count(), 1);
        }

        #[test]
        fn a_timed_out_dispatch_blocks_later_host_work_until_native_work_exits() {
            let _test_lock = NATIVE_WORK_TEST_LOCK
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let (first_task_tx, first_task_rx) = mpsc::channel();
            let (started_tx, started_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let first = thread::spawn(move || {
                run_main_work(
                    move |canceled| {
                        started_tx.send(()).unwrap();
                        release_rx.recv_timeout(Duration::from_secs(2)).unwrap();
                        if canceled.load(Ordering::Acquire) {
                            Err(ComputerUseError::Killed)
                        } else {
                            Ok(())
                        }
                    },
                    |task| {
                        first_task_tx
                            .send(task)
                            .map_err(|_| ComputerUseError::ObservationFailed)
                    },
                    Duration::from_secs(1),
                )
            });
            let first_task = first_task_rx.recv_timeout(Duration::from_secs(2)).unwrap();
            let first_runner = thread::spawn(first_task);
            started_rx.recv_timeout(Duration::from_secs(2)).unwrap();

            let (second_task_tx, second_task_rx) = mpsc::channel();
            let queued_timeout = Duration::from_secs(1) + Duration::from_secs(2);
            let second = thread::spawn(move || {
                run_main_work(
                    |canceled| {
                        if canceled.load(Ordering::Acquire) {
                            Err(ComputerUseError::Killed)
                        } else {
                            Ok(())
                        }
                    },
                    |task| {
                        second_task_tx
                            .send(task)
                            .map_err(|_| ComputerUseError::ObservationFailed)
                    },
                    queued_timeout,
                )
            });
            let dispatched_while_blocked = second_task_rx.recv_timeout(Duration::from_millis(200));
            let overlapped = dispatched_while_blocked.is_ok();
            assert_eq!(
                first.join().unwrap(),
                Err(ComputerUseError::ObservationFailed)
            );

            release_tx.send(()).unwrap();
            first_runner.join().unwrap();
            let second_task = match dispatched_while_blocked {
                Ok(task) => task,
                Err(_) => second_task_rx.recv_timeout(Duration::from_secs(2)).unwrap(),
            };
            second_task();
            assert_eq!(second.join().unwrap(), Ok(()));
            assert!(
                !overlapped,
                "later native work must wait for the timed-out task to exit"
            );
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
struct UnsupportedBackend;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
impl ObservationBackend for UnsupportedBackend {
    fn platform(&self) -> &'static str {
        if cfg!(target_os = "linux") {
            "linux"
        } else {
            "unknown"
        }
    }

    fn supported(&self) -> bool {
        false
    }

    fn permission_granted(&self) -> bool {
        false
    }

    fn accessibility_permission_granted(&self) -> bool {
        false
    }

    fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError> {
        Err(ComputerUseError::UnsupportedPlatform)
    }

    fn capture(&self, _target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError> {
        Err(ComputerUseError::UnsupportedPlatform)
    }

    fn execute_action(
        &self,
        _permit: &ActionPermit,
        _action: &ActionRequest,
        _permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Result<(), ComputerUseError> {
        Err(ComputerUseError::UnsupportedPlatform)
    }
}

fn default_backend(app: AppHandle) -> Box<dyn ObservationBackend> {
    #[cfg(target_os = "macos")]
    {
        Box::new(macos_backend::MacOsBackend::new(app))
    }
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        Box::new(crate::computer_use_windows::WindowsBackend::new())
    }
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        match crate::computer_use_linux::LinuxBackend::new() {
            Ok(backend) => Box::new(backend),
            // No display to drive: a headless session reports the platform as
            // unsupported instead of failing every call one by one.
            Err(_) => Box::new(UnsupportedBackend),
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = app;
        Box::new(UnsupportedBackend)
    }
}

pub fn init(app: &AppHandle) {
    let host = Arc::new(ComputerUseHost::new(default_backend(app.clone())));
    // The kill switch must work while another app has focus, so it is a system
    // chord rather than a key handler in a VibeGrid window. A desktop that
    // refuses the chord leaves the settings panel and the agent's own
    // `computer_kill` as the routes, so this is reported rather than fatal.
    let registered = app.global_shortcut().register(kill_shortcut()).is_ok();
    if !registered {
        eprintln!(
            "vibegrid: could not claim the Computer Use kill switch {}",
            kill_shortcut_label()
        );
    }
    host.kill_shortcut_registered
        .store(registered, Ordering::Release);
    app.manage(host);
}

#[tauri::command]
pub async fn computer_use_request_approval(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
    request: GrantRequest,
) -> Result<String, ComputerUseError> {
    crate::crash_report::require_policy(window.app_handle(), "computer_use", None)
        .map_err(|_| ComputerUseError::ObservationFailed)?;
    let caller = window.label().to_string();
    ensure_caller(&caller)?;
    if request.caller != caller {
        return Err(ComputerUseError::WrongCaller);
    }
    if !state.backend.supported() {
        return Err(ComputerUseError::UnsupportedPlatform);
    }
    let generation = state.authorization_generation();
    let release_epoch = state.approval_epoch(&request.caller)?;
    let message = approval_message(&request);
    let approved = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .message(message)
            .title("Computer Use approval")
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Allow".into(),
                "Cancel".into(),
            ))
            .parent(&window)
            .blocking_show()
    })
    .await
    .map_err(|_| ComputerUseError::StateUnavailable)?;
    if !approved {
        return Err(ComputerUseError::ApprovalRequired);
    }
    state.approve_for_generation_at(
        request,
        std::process::id() as i32,
        generation,
        release_epoch,
    )
}

#[tauri::command]
pub async fn computer_use_request_rearm(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
) -> Result<AuthorizationStatus, ComputerUseError> {
    ensure_caller(window.label())?;
    if !state.status().authorization.killed {
        return Err(ComputerUseError::InvalidRequest);
    }
    let approved = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .message("Re-arm Computer Use? Existing approvals stay revoked, and every new action will need a fresh approval.")
            .title("Computer Use re-arm")
            .buttons(MessageDialogButtons::OkCancelCustom("Re-arm".into(), "Cancel".into()))
            .parent(&window)
            .blocking_show()
    })
    .await
    .map_err(|_| ComputerUseError::StateUnavailable)?;
    if !approved {
        return Err(ComputerUseError::ApprovalRequired);
    }
    state.rearm()
}

#[tauri::command]
pub fn computer_use_status(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
) -> Result<ComputerUseStatus, ComputerUseError> {
    ensure_caller(window.label())?;
    Ok(state.status())
}

#[tauri::command]
pub fn computer_use_grant(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
    request: GrantRequest,
    approval_id: String,
) -> Result<Grant, ComputerUseError> {
    let session_id = request.session_id.clone();
    state.grant(request, &approval_id, window.label(), &session_id)
}

#[tauri::command]
pub fn computer_use_revoke(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
    grant_id: String,
) -> Result<(), ComputerUseError> {
    state.revoke_from_settings(&grant_id, window.label())
}

#[tauri::command]
pub fn computer_use_kill(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
) -> Result<AuthorizationStatus, ComputerUseError> {
    ensure_caller(window.label())?;
    Ok(state.kill())
}

#[tauri::command]
pub async fn computer_use_observe(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
    request: ActionRequest,
) -> Result<Observation, ComputerUseError> {
    crate::crash_report::require_policy(window.app_handle(), "computer_use", None)
        .map_err(|_| ComputerUseError::ObservationFailed)?;
    let caller = window.label().to_string();
    ensure_caller(&caller)?;
    let session_id = request.session_id.clone();
    let host = state.inner().clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || host.observe(&request, &caller, &session_id))
            .await
            .map_err(|_| ComputerUseError::ObservationFailed)?;
    crate::observability::complete_action(
        window.app_handle(),
        "computer_use",
        if result.is_ok() {
            "computer_observe_completed"
        } else {
            "computer_observe_failed"
        },
        if result.is_ok() {
            "completed"
        } else {
            "failed"
        },
        None,
        None,
        Some("observe"),
        None,
        None,
    );
    result
}
#[tauri::command]
pub async fn computer_use_action(
    window: Window,
    state: State<'_, Arc<ComputerUseHost>>,
    request: ActionRequest,
) -> Result<Observation, ComputerUseError> {
    let action = request.kind;
    crate::crash_report::require_policy(window.app_handle(), "computer_use", None)
        .map_err(|_| ComputerUseError::ObservationFailed)?;
    let caller = window.label().to_string();
    ensure_caller(&caller)?;
    let session_id = request.session_id.clone();
    let host = state.inner().clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || host.action(&request, &caller, &session_id))
            .await
            .map_err(|_| ComputerUseError::ObservationFailed)?;
    crate::observability::complete_action(
        window.app_handle(),
        "computer_use",
        if result.is_ok() {
            "computer_action_completed"
        } else {
            "computer_action_failed"
        },
        if result.is_ok() {
            "completed"
        } else {
            "failed"
        },
        None,
        None,
        Some(action_kind_label(action)),
        None,
        None,
    );
    result
}

fn action_kind_label(kind: ActionKind) -> &'static str {
    match kind {
        ActionKind::Capture => "capture",
        ActionKind::Observe => "observe",
        ActionKind::Click => "click",
        ActionKind::Type => "type",
        ActionKind::Scroll => "scroll",
        ActionKind::Drag => "drag",
        ActionKind::KeyPress => "hotkey",
        ActionKind::Inspect => "inspect",
        ActionKind::DoubleClick => "click",
        ActionKind::Move => "move",
        ActionKind::FocusWindow => "focusWindow",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
    use std::sync::{Arc, mpsc};

    const OWN_PID: i32 = 100;

    fn target() -> TargetWindow {
        TargetWindow {
            window_id: 42,
            pid: 200,
            bundle_id: "com.example.notes".into(),
        }
    }

    fn request() -> GrantRequest {
        GrantRequest {
            caller: "main".into(),
            session_id: "session-a".into(),
            target: target(),
            actions: vec![ActionKind::Observe, ActionKind::Capture],
            ttl_ms: 1_000,
            action_budget: 2,
        }
    }

    fn action(grant: &Grant, kind: ActionKind) -> ActionRequest {
        ActionRequest {
            grant_id: grant.id.clone(),
            session_id: grant.session_id.clone(),
            kind,
            target: grant.target.clone(),
            input: ActionInput::None,
            delivery: ActionDelivery::Background,
        }
    }

    fn host(backend: FakeBackend, now: Arc<AtomicU64>) -> ComputerUseHost {
        ComputerUseHost::with_backend_and_clock(backend, move || now.load(Ordering::SeqCst))
    }

    fn approved(host: &ComputerUseHost, request: GrantRequest) -> (Grant, String) {
        let approval = host.approve(request.clone(), OWN_PID).unwrap();
        let grant = host.grant(request, &approval, "main", "session-a").unwrap();
        (grant, approval)
    }

    #[test]
    fn native_work_queue_wait_observes_the_call_deadline() {
        let _test_lock = NATIVE_WORK_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let held =
            NativeWorkLease::acquire_before(Instant::now() + Duration::from_secs(2)).unwrap();
        let started = Instant::now();
        let (result_tx, result_rx) = mpsc::channel();
        let waiter = std::thread::spawn(move || {
            let result =
                NativeWorkLease::acquire_before(started + Duration::from_millis(40)).map(|_| ());
            result_tx.send(result).unwrap();
        });
        let error = match result_rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Err(error)) => error,
            Ok(Ok(())) => panic!("a busy native-work lease must respect its deadline"),
            Err(_) => panic!("a queued native-work caller did not return"),
        };
        assert_eq!(error, ComputerUseError::ObservationTimeout);
        assert!(started.elapsed() < Duration::from_secs(1));
        drop(held);
        waiter.join().unwrap();
        assert!(NativeWorkLease::acquire_before(Instant::now() + Duration::from_secs(1)).is_ok());
    }

    #[test]
    fn native_approval_copy_names_the_exact_scope() {
        let message = approval_message(&request());
        assert!(message.contains("com.example.notes"));
        assert!(message.contains("window 42"));
        assert!(message.contains("PID 200"));
        assert!(message.contains("Observe, Capture"));
        assert!(message.contains("Action budget: 2"));
        assert!(message.contains("untrusted"));
    }

    #[test]
    fn only_workspace_window_labels_are_trusted_callers() {
        for label in ["main", "window-2", "quick-session-123"] {
            assert!(ensure_caller(label).is_ok(), "trusted {label}");
        }
        for label in [
            "browser-popup",
            "window-",
            "quick-session-",
            "quick-composer",
            "quick-composer-git",
            "mono-chat",
            "mono-chat-2",
        ] {
            assert_eq!(
                ensure_caller(label),
                Err(ComputerUseError::UnauthorizedCaller)
            );
        }
    }

    #[test]
    fn grant_requires_a_matching_one_time_native_approval() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let request = request();

        assert_eq!(
            host.grant(request.clone(), "invented", "main", "session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );
        let approval = host.approve(request.clone(), OWN_PID).unwrap();
        let mut changed = request.clone();
        changed.target.window_id += 1;
        assert_eq!(
            host.grant(changed, &approval, "main", "session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );
        host.grant(request.clone(), &approval, "main", "session-a")
            .unwrap();
        assert_eq!(
            host.grant(request, &approval, "main", "session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );
    }

    #[test]
    fn webview_caller_identity_cannot_forge_the_approved_caller() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let approval = host.approve(request(), OWN_PID).unwrap();

        assert_eq!(
            host.grant(request(), &approval, "window-2", "session-a"),
            Err(ComputerUseError::WrongCaller)
        );
        assert_eq!(
            host.grant(request(), &approval, "browser-popup", "session-a"),
            Err(ComputerUseError::UnauthorizedCaller)
        );
        assert!(host.status().authorization.grants.is_empty());
    }

    #[test]
    fn approvals_expire_and_kill_clears_pending_native_approvals() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now.clone());
        let approval = host.approve(request(), OWN_PID).unwrap();
        now.store(APPROVAL_TTL_MS, Ordering::SeqCst);
        assert_eq!(
            host.grant(request(), &approval, "main", "session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );

        let approval = host.approve(request(), OWN_PID).unwrap();
        host.kill();
        host.rearm().unwrap();
        assert_eq!(
            host.grant(request(), &approval, "main", "session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );
    }

    #[test]
    fn an_approval_dialog_cannot_redeem_after_a_kill_and_rearm() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let generation = host.authorization_generation();
        host.kill();
        host.rearm().unwrap();

        assert_eq!(
            host.approve_for_generation(request(), OWN_PID, generation),
            Err(ComputerUseError::StaleGeneration)
        );
    }

    #[test]
    fn listing_consent_is_generation_bound_and_release_revokes_it() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let generation = host.authorization_generation();
        host.approve_listing("agent:session-a", generation).unwrap();
        assert!(host.listing_allowed("agent:session-a"));

        host.kill();
        host.rearm().unwrap();
        assert!(!host.listing_allowed("agent:session-a"));
        host.approve_listing("agent:session-a", generation)
            .unwrap_err();
        host.approve_listing("agent:session-a", host.authorization_generation())
            .unwrap();

        let mut agent_request = request();
        agent_request.caller = "agent:session-a".into();
        let approval = host.approve(agent_request.clone(), OWN_PID).unwrap();
        host.grant_for_agent(agent_request, &approval, "agent:session-a")
            .unwrap();
        assert_eq!(host.release_for_agent("agent:session-a", "session-a"), 1);
        assert!(!host.listing_allowed("agent:session-a"));
        assert!(
            host.status_for_agent("agent:session-a", "session-a")
                .authorization
                .grants
                .is_empty()
        );
    }

    #[test]
    fn release_revokes_unredeemed_approval_tickets() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let mut agent_request = request();
        agent_request.caller = "agent:session-a".into();
        let approval = host.approve(agent_request.clone(), OWN_PID).unwrap();

        assert_eq!(host.release_for_agent("agent:session-a", "session-a"), 0);
        assert_eq!(
            host.grant_for_agent(agent_request, &approval, "agent:session-a"),
            Err(ComputerUseError::ApprovalRequired)
        );
    }

    #[test]
    fn release_invalidates_an_approval_dialog_that_finishes_later() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let mut agent_request = request();
        agent_request.caller = "agent:session-a".into();
        let generation = host.authorization_generation();
        let epoch = host.approval_epoch("agent:session-a").unwrap();

        host.release_for_agent("agent:session-a", "session-a");
        assert_eq!(
            host.approve_for_generation_at(agent_request, OWN_PID, generation, epoch),
            Err(ComputerUseError::StaleGeneration)
        );
    }

    #[test]
    fn release_does_not_invalidate_another_sessions_pending_approval() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let mut agent_request = request();
        agent_request.caller = "agent:session-b".into();
        agent_request.session_id = "session-b".into();
        let approval = host.approve(agent_request.clone(), OWN_PID).unwrap();

        host.release_for_agent("agent:session-a", "session-a");
        host.grant_for_agent(agent_request, &approval, "agent:session-b")
            .unwrap();
    }

    #[test]
    fn agent_kill_status_does_not_disclose_other_sessions_audit_activity() {
        let host = host(FakeBackend::new(), Arc::new(AtomicU64::new(0)));
        for (caller, session, window_id) in [
            ("agent:session-a", "session-a", 42),
            ("agent:session-b", "session-b", 43),
        ] {
            let mut grant_request = request();
            grant_request.caller = caller.into();
            grant_request.session_id = session.into();
            grant_request.target.window_id = window_id;
            let approval = host.approve(grant_request.clone(), OWN_PID).unwrap();
            let grant = host
                .grant_for_agent(grant_request, &approval, caller)
                .unwrap();
            host.authorization
                .begin_action(&action(&grant, ActionKind::Observe), caller, session, 0)
                .unwrap();
        }

        let status = host.kill_for_agent("agent:session-a", "session-a");
        let scoped = host
            .status_for_agent("agent:session-a", "session-a")
            .authorization;
        let global = host.status().authorization;

        assert!(status.killed);
        assert!(status.grants.is_empty());
        assert_eq!(status.queued_actions, 0);
        assert_eq!(status.audit_events, scoped.audit_events);
        assert!(global.audit_events > status.audit_events);
    }

    #[test]
    fn kill_discards_a_window_listing_that_finishes_after_the_switch() {
        let now = Arc::new(AtomicU64::new(0));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let backend = FakeBackend::new().listing_gate(started_tx, release_rx);
        let host = Arc::new(host(backend, now));
        let caller = "agent:session-a";
        host.approve_listing(caller, host.authorization_generation())
            .unwrap();
        let listing = {
            let host = host.clone();
            std::thread::spawn(move || host.targets_for_agent(caller))
        };
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();

        host.kill();
        release_tx.send(()).unwrap();
        assert_eq!(
            listing.join().unwrap(),
            Err(ComputerUseError::Killed),
            "a pre-kill enumeration must not escape after the switch"
        );
    }

    #[test]
    fn agent_target_resolution_requires_listing_consent_and_honors_kill() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let caller = "agent:session-a";

        assert_eq!(
            host.find_window_for_agent(caller, &target()),
            Err(ComputerUseError::ApprovalRequired)
        );
        assert_eq!(host.backend_calls(), 0);

        host.approve_listing(caller, host.authorization_generation())
            .unwrap();
        assert!(
            host.find_window_for_agent(caller, &target())
                .unwrap()
                .is_some()
        );

        host.kill();
        assert_eq!(
            host.find_window_for_agent(caller, &target()),
            Err(ComputerUseError::Killed)
        );
    }

    #[test]
    fn kill_discards_agent_target_resolution_that_finishes_after_the_switch() {
        let now = Arc::new(AtomicU64::new(0));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let backend = FakeBackend::new().listing_gate(started_tx, release_rx);
        let host = Arc::new(host(backend, now));
        let caller = "agent:session-a";
        host.approve_listing(caller, host.authorization_generation())
            .unwrap();
        let resolution = {
            let host = host.clone();
            std::thread::spawn(move || host.find_window_for_agent(caller, &target()))
        };
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();

        host.kill();
        release_tx.send(()).unwrap();
        assert_eq!(
            resolution.join().unwrap(),
            Err(ComputerUseError::Killed),
            "a pre-kill target lookup must not escape after the switch"
        );
    }

    #[test]
    fn settings_revokes_an_agent_grant_without_using_the_agent_identity() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let mut agent_request = request();
        agent_request.caller = "agent:session-a".into();
        let approval = host.approve(agent_request.clone(), OWN_PID).unwrap();
        let grant = host
            .grant_for_agent(agent_request, &approval, "agent:session-a")
            .unwrap();

        host.revoke_from_settings(&grant.id, "main").unwrap();
        assert!(host.status().authorization.grants.is_empty());
    }

    #[test]
    fn backend_observations_are_serialized() {
        let now = Arc::new(AtomicU64::new(0));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let backend = FakeBackend::new().capture_gate(started_tx, release_rx);
        let host = Arc::new(host(backend, now));
        let (grant, _) = approved(&host, request());
        let first = {
            let host = host.clone();
            let request = action(&grant, ActionKind::Capture);
            std::thread::spawn(move || host.observe(&request, "main", "session-a"))
        };
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();

        let (second_started_tx, second_started_rx) = mpsc::channel();
        let (second_done_tx, second_done_rx) = mpsc::channel();
        let second = {
            let host = host.clone();
            let request = action(&grant, ActionKind::Capture);
            std::thread::spawn(move || {
                second_started_tx.send(()).unwrap();
                second_done_tx
                    .send(host.observe(&request, "main", "session-a"))
                    .unwrap();
            })
        };
        second_started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        assert!(
            second_done_rx
                .recv_timeout(std::time::Duration::from_millis(200))
                .is_err()
        );
        release_tx.send(()).unwrap();
        assert!(first.join().unwrap().is_ok());
        assert!(second.join().is_ok());
        assert!(
            second_done_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap()
                .is_ok()
        );
    }

    #[test]
    fn accessibility_inspection_does_not_require_screen_recording() {
        let now = Arc::new(AtomicU64::new(0));
        let backend = FakeBackend::new().permission(false);
        let host = host(backend, now);
        let mut inspect_request = request();
        inspect_request.actions = vec![ActionKind::Inspect];
        let (grant, _) = approved(&host, inspect_request);

        let observation = host
            .observe(&action(&grant, ActionKind::Inspect), "main", "session-a")
            .unwrap();
        assert!(matches!(
            observation.content,
            ObservationContent::Elements { .. }
        ));
        assert_eq!(host.backend_calls(), 1);
    }

    #[test]
    fn unsupported_platform_action_and_permission_are_explicit() {
        let now = Arc::new(AtomicU64::new(0));
        let unsupported = host(FakeBackend::new().supported(false), now.clone());
        let (grant, _) = approved(&unsupported, request());
        assert_eq!(
            unsupported.observe(&action(&grant, ActionKind::Observe), "main", "session-a"),
            Err(ComputerUseError::UnsupportedPlatform)
        );
        assert!(!unsupported.status().supported);

        let denied = host(FakeBackend::new().permission(false), now.clone());
        let (grant, _) = approved(&denied, request());
        assert_eq!(
            denied.observe(&action(&grant, ActionKind::Capture), "main", "session-a"),
            Err(ComputerUseError::PermissionDenied)
        );

        let mut input_request = request();
        input_request.actions = vec![ActionKind::Click];
        let supported = host(FakeBackend::new(), now.clone());
        let (grant, _) = approved(&supported, input_request.clone());
        let mut click = action(&grant, ActionKind::Click);
        click.input = ActionInput::Point { x: 100, y: 100 };
        let observation = supported.action(&click, "main", "session-a").unwrap();
        assert!(observation.untrusted());
        assert_eq!(supported.backend_calls(), 1);

        let unsupported_input = host(FakeBackend::new().supported(false), now);
        let (_grant, _) = approved(&unsupported_input, input_request);
        assert_eq!(
            unsupported_input.action(&click, "main", "session-a"),
            Err(ComputerUseError::UnsupportedPlatform)
        );
        assert_eq!(unsupported_input.backend_calls(), 0);
    }

    #[test]
    fn input_actions_execute_only_inside_the_revalidated_target_bounds() {
        let now = Arc::new(AtomicU64::new(0));
        let backend = FakeBackend::new();
        let host = host(backend, now);
        let mut click_request = request();
        click_request.actions = vec![ActionKind::Click];
        click_request.action_budget = 8;
        let (grant, _) = approved(&host, click_request);

        for point in [(-1, 100), (100, -1), (800, 100), (100, 600)] {
            let mut click = action(&grant, ActionKind::Click);
            click.input = ActionInput::Point {
                x: point.0,
                y: point.1,
            };
            assert_eq!(
                host.action(&click, "main", "session-a"),
                Err(ComputerUseError::InvalidRequest)
            );
        }
        assert_eq!(host.backend_calls(), 0);
    }

    #[test]
    fn background_actions_on_focusing_platforms_require_focus_capability() {
        let now = Arc::new(AtomicU64::new(0));
        let mut backend = FakeBackend::new();
        backend.platform = "windows";
        let host = host(backend, now);
        let mut click_request = request();
        click_request.actions = vec![ActionKind::Click];
        let (grant, _) = approved(&host, click_request);
        let mut click = action(&grant, ActionKind::Click);
        click.input = ActionInput::Point { x: 100, y: 100 };

        assert_eq!(
            host.action(&click, "main", "session-a"),
            Err(ComputerUseError::CapabilityDenied)
        );
        assert_eq!(host.backend_calls(), 0);
    }

    #[test]
    fn background_actions_with_focus_capability_reach_the_backend() {
        let now = Arc::new(AtomicU64::new(0));
        let mut backend = FakeBackend::new();
        backend.platform = "linux";
        let host = host(backend, now);
        let mut click_request = request();
        click_request.actions = vec![ActionKind::Click, ActionKind::FocusWindow];
        let (grant, _) = approved(&host, click_request);
        let mut click = action(&grant, ActionKind::Click);
        click.input = ActionInput::Point { x: 100, y: 100 };

        assert!(matches!(
            host.action(&click, "main", "session-a").unwrap().content,
            vibegrid_app::computer_use::ObservationContent::Action {
                action: ActionKind::Click,
                ..
            }
        ));
        assert_eq!(host.backend_calls(), 1);
    }

    #[test]
    fn input_actions_require_accessibility_permission() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new().input_permission(false), now);
        let mut click_request = request();
        click_request.actions = vec![ActionKind::Click];
        let (grant, _) = approved(&host, click_request);
        let mut click = action(&grant, ActionKind::Click);
        click.input = ActionInput::Point { x: 100, y: 100 };

        assert_eq!(
            host.action(&click, "main", "session-a"),
            Err(ComputerUseError::PermissionDenied)
        );
        assert_eq!(host.backend_calls(), 0);
    }

    #[test]
    fn input_actions_refuse_a_disappeared_target_before_execution() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new().with_targets(Vec::new()), now);
        let mut click_request = request();
        click_request.actions = vec![ActionKind::Click];
        let (grant, _) = approved(&host, click_request);
        let mut click = action(&grant, ActionKind::Click);
        click.input = ActionInput::Point { x: 100, y: 100 };

        assert_eq!(
            host.action(&click, "main", "session-a"),
            Err(ComputerUseError::TargetNotFound)
        );
        assert_eq!(host.backend_calls(), 0);
    }

    #[test]
    fn all_supported_input_and_window_actions_return_untrusted_receipts() {
        let now = Arc::new(AtomicU64::new(0));
        let host = host(FakeBackend::new(), now);
        let mut input_request = request();
        input_request.actions = vec![
            ActionKind::Click,
            ActionKind::DoubleClick,
            ActionKind::Move,
            ActionKind::Drag,
            ActionKind::Type,
            ActionKind::KeyPress,
            ActionKind::Scroll,
            ActionKind::FocusWindow,
        ];
        input_request.action_budget = 16;
        let (grant, _) = approved(&host, input_request);
        let inputs = [
            (ActionKind::Click, ActionInput::Point { x: 100, y: 100 }),
            (
                ActionKind::DoubleClick,
                ActionInput::Point { x: 100, y: 100 },
            ),
            (ActionKind::Move, ActionInput::Point { x: 100, y: 100 }),
            (
                ActionKind::Drag,
                ActionInput::Drag {
                    from_x: 100,
                    from_y: 100,
                    to_x: 200,
                    to_y: 150,
                },
            ),
            (
                ActionKind::Type,
                ActionInput::Text {
                    value: "approved text".into(),
                },
            ),
            (
                ActionKind::KeyPress,
                ActionInput::Key {
                    value: "cmd+c".into(),
                },
            ),
            (
                ActionKind::Scroll,
                ActionInput::Scroll {
                    delta_x: 2,
                    delta_y: -3,
                },
            ),
            (ActionKind::FocusWindow, ActionInput::None),
        ];

        for (kind, input) in inputs {
            let mut act = action(&grant, kind);
            act.input = input;
            let observation = host.action(&act, "main", "session-a").unwrap();
            assert!(observation.untrusted(), "{kind:?}");
            let encoded = serde_json::to_value(&observation).unwrap();
            assert_eq!(encoded["content"]["kind"], "action", "{kind:?}");
            assert_eq!(
                encoded["content"]["action"],
                serde_json::to_value(kind).unwrap()
            );
            assert_eq!(encoded["content"]["target"]["windowId"], 42);
            assert!(encoded["content"].get("input").is_none());
            assert!(encoded["content"].get("text").is_none());
        }
        assert_eq!(host.backend_calls(), 8);
    }

    #[test]
    fn observation_revalidates_the_exact_target_and_is_always_untrusted() {
        let now = Arc::new(AtomicU64::new(0));
        let backend = FakeBackend::new();
        let host = host(backend, now);
        let (grant, _) = approved(&host, request());

        let observation = host
            .observe(&action(&grant, ActionKind::Observe), "main", "session-a")
            .unwrap();
        assert!(observation.untrusted());
        let ObservationContent::Windows { windows } = observation.content else {
            panic!("expected window observation");
        };
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].target, target());
        let encoded = serde_json::to_string(&windows).unwrap();
        assert!(!encoded.contains("title"));
        assert!(!encoded.contains("sensitive-window-title"));

        let mut wrong = action(&grant, ActionKind::Observe);
        wrong.target.pid += 1;
        assert_eq!(
            host.observe(&wrong, "main", "session-a"),
            Err(ComputerUseError::WrongTarget)
        );
    }

    #[test]
    fn kill_during_capture_invalidates_the_permit_and_drops_pixels() {
        let now = Arc::new(AtomicU64::new(0));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let backend = FakeBackend::new().capture_gate(started_tx, release_rx);
        let host = Arc::new(host(backend, now));
        let (grant, _) = approved(&host, request());
        let act = action(&grant, ActionKind::Capture);

        let worker = {
            let host = host.clone();
            std::thread::spawn(move || host.observe(&act, "main", "session-a"))
        };
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        host.kill();
        release_tx.send(()).unwrap();

        assert_eq!(worker.join().unwrap(), Err(ComputerUseError::Killed));
        assert_eq!(host.status().authorization.queued_actions, 0);
        assert!(host.status().authorization.grants.is_empty());
    }

    #[test]
    fn kill_revoke_and_expiry_during_input_drop_successful_action_receipts() {
        for invalidation in ["kill", "revoke", "expire"] {
            let now = Arc::new(AtomicU64::new(0));
            let (started_tx, started_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let backend = FakeBackend::new().action_gate(started_tx, release_rx);
            let host = Arc::new(host(backend, now.clone()));
            let mut click_request = request();
            click_request.actions = vec![ActionKind::Click];
            let (grant, _) = approved(&host, click_request);
            let mut act = action(&grant, ActionKind::Click);
            act.input = ActionInput::Point { x: 100, y: 100 };

            let worker = {
                let host = host.clone();
                std::thread::spawn(move || host.action(&act, "main", "session-a"))
            };
            started_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap();
            match invalidation {
                "kill" => {
                    host.kill();
                }
                "revoke" => {
                    host.revoke(&grant.id, "main", "session-a").unwrap();
                }
                "expire" => now.store(60_000, Ordering::SeqCst),
                _ => unreachable!(),
            }
            release_tx.send(()).unwrap();

            let expected = match invalidation {
                "kill" => ComputerUseError::Killed,
                "revoke" => ComputerUseError::StaleGeneration,
                "expire" => ComputerUseError::Expired,
                _ => unreachable!(),
            };
            assert_eq!(worker.join().unwrap(), Err(expected), "{invalidation}");
            assert_eq!(host.status().authorization.queued_actions, 0);
        }
    }

    #[test]
    fn background_coordinate_delivery_does_not_require_frontmost_focus() {
        let mut current = FakeBackend::new().targets[0].clone();
        current.frontmost = false;
        let point = ActionInput::Point { x: 100, y: 100 };

        assert!(validate_revalidated_target(&current, &point, false).is_ok());
        assert_eq!(
            validate_revalidated_target(&current, &point, true),
            Err(ComputerUseError::TargetNotFound)
        );
    }

    #[test]
    fn exact_focus_requires_the_frontmost_app_and_exact_cg_window() {
        let target = target();
        assert!(!focused_window_matches(
            &target,
            Some(target.pid + 1),
            Some(target.window_id)
        ));
        assert!(!focused_window_matches(
            &target,
            Some(target.pid),
            Some(target.window_id + 1)
        ));
        assert!(!focused_window_matches(&target, Some(target.pid), None));
        assert!(focused_window_matches(
            &target,
            Some(target.pid),
            Some(target.window_id)
        ));
    }

    #[test]
    fn queued_element_work_revalidates_the_live_target_first() {
        let calls = std::cell::RefCell::new(Vec::new());
        let result = with_live_target(
            || {
                calls.borrow_mut().push("lookup");
                Ok(None)
            },
            || {
                calls.borrow_mut().push("work");
                Ok(())
            },
        );
        assert_eq!(result, Err(ComputerUseError::TargetNotFound));
        assert_eq!(calls.borrow().as_slice(), &["lookup"]);

        let current = ObservedWindow {
            target: target(),
            app_name: "Notes".into(),
            bounds: None,
            frontmost: false,
        };
        let result = with_live_target(
            || Ok(Some(current)),
            || {
                calls.borrow_mut().push("work");
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(calls.borrow().as_slice(), &["lookup", "work"]);
    }

    #[test]
    fn foreground_element_focus_failure_prevents_the_mutation() {
        let calls = std::cell::RefCell::new(Vec::new());
        let result = with_foreground_focus(
            ActionDelivery::Foreground,
            || {
                calls.borrow_mut().push("focus");
                Err(ComputerUseError::TargetNotFound)
            },
            || {
                calls.borrow_mut().push("work");
                Ok(())
            },
        );
        assert_eq!(result, Err(ComputerUseError::TargetNotFound));
        assert_eq!(calls.borrow().as_slice(), &["focus"]);

        let result = with_foreground_focus(
            ActionDelivery::Foreground,
            || {
                calls.borrow_mut().push("focus");
                Ok(())
            },
            || {
                calls.borrow_mut().push("work");
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(calls.borrow().as_slice(), &["focus", "focus", "work"]);

        let result = with_foreground_focus(
            ActionDelivery::Background,
            || {
                calls.borrow_mut().push("focus");
                Ok(())
            },
            || {
                calls.borrow_mut().push("work");
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(
            calls.borrow().as_slice(),
            &["focus", "focus", "work", "work"]
        );
    }

    #[test]
    fn pointer_hit_testing_accepts_only_the_target_or_its_descendants() {
        let parent = |window| match window {
            90 => Some(40),
            40 => Some(20),
            20 => None,
            _ => None,
        };
        assert!(window_belongs_to_target(20, 20, parent));
        assert!(window_belongs_to_target(90, 20, parent));
        assert!(!window_belongs_to_target(91, 20, parent));
        assert!(!window_belongs_to_target(90, 20, |window| {
            (window == 90).then_some(90)
        }));
        assert!(!window_belongs_to_target(90, 20, |window: u64| {
            Some(window.saturating_add(1))
        }));
    }

    #[test]
    fn status_reports_an_unregistered_global_kill_shortcut() {
        let host = host(FakeBackend::new(), Arc::new(AtomicU64::new(0)));
        let status = serde_json::to_value(host.status()).unwrap();
        assert_eq!(status["killShortcutRegistered"], false);
    }

    #[test]
    fn capture_workspace_is_removed_when_its_scope_unwinds() {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-computer-use-workspace-test-{}",
            uuid::Uuid::new_v4()
        ));
        let observed = Arc::new(std::sync::Mutex::new(None));
        std::panic::catch_unwind({
            let observed = observed.clone();
            move || {
                let workspace = CaptureWorkspace::new(&root).unwrap();
                assert!(workspace.directory.exists());
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    assert_eq!(
                        fs::metadata(&root).unwrap().permissions().mode() & 0o777,
                        0o700
                    );
                    assert_eq!(
                        fs::metadata(&workspace.directory)
                            .unwrap()
                            .permissions()
                            .mode()
                            & 0o777,
                        0o700
                    );
                }
                *observed.lock().unwrap() = Some(workspace.directory.clone());
                panic!("unwind through capture workspace");
            }
        })
        .unwrap_err();
        let directory = observed.lock().unwrap().clone().unwrap();
        assert!(!directory.exists());
    }

    #[test]
    fn exact_target_requires_matching_window_owner_and_bundle() {
        let target = target();
        let window = vibegrid_app::appsnap::WindowInfo {
            id: 42,
            owner_pid: 200,
            app_name: "Notes".into(),
            bundle_id: Some("com.example.notes".into()),
            title: "Exact note".into(),
            bounds: vibegrid_app::appsnap::Bounds {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            frontmost: true,
            icon_png: None,
        };
        assert!(target_matches_window(&target, &window, 100));

        let mut wrong_owner = window.clone();
        wrong_owner.owner_pid = 201;
        assert!(!target_matches_window(&target, &wrong_owner, 100));

        let mut wrong_bundle = window.clone();
        wrong_bundle.bundle_id = Some("com.example.mail".into());
        assert!(!target_matches_window(&target, &wrong_bundle, 100));

        assert!(!target_matches_window(&target, &window, 200));
    }

    struct FakeBackend {
        platform: &'static str,
        supported: bool,
        permission: AtomicBool,
        input_permission: AtomicBool,
        targets: Vec<ObservedWindow>,
        capture: Option<(u32, u32, String)>,
        calls: AtomicUsize,
        capture_started: Mutex<Option<mpsc::Sender<()>>>,
        capture_release: Mutex<Option<mpsc::Receiver<()>>>,
        listing_started: Mutex<Option<mpsc::Sender<()>>>,
        listing_release: Mutex<Option<mpsc::Receiver<()>>>,
        action_started: Mutex<Option<mpsc::Sender<()>>>,
        action_release: Mutex<Option<mpsc::Receiver<()>>>,
    }

    impl FakeBackend {
        fn new() -> Self {
            Self {
                platform: "macos",
                supported: true,
                permission: AtomicBool::new(true),
                input_permission: AtomicBool::new(true),
                targets: vec![ObservedWindow {
                    target: target(),
                    app_name: "Notes".into(),
                    bounds: Some(ScreenBounds {
                        x: 0.0,
                        y: 0.0,
                        width: 800.0,
                        height: 600.0,
                    }),
                    frontmost: true,
                }],
                capture: Some((2, 2, "cGl4ZWxz".into())),
                calls: AtomicUsize::new(0),
                capture_started: Mutex::new(None),
                capture_release: Mutex::new(None),
                listing_started: Mutex::new(None),
                listing_release: Mutex::new(None),
                action_started: Mutex::new(None),
                action_release: Mutex::new(None),
            }
        }

        fn supported(mut self, supported: bool) -> Self {
            self.supported = supported;
            self
        }

        fn permission(mut self, permission: bool) -> Self {
            self.permission = AtomicBool::new(permission);
            self
        }

        fn input_permission(mut self, permission: bool) -> Self {
            self.input_permission = AtomicBool::new(permission);
            self
        }

        fn with_targets(mut self, targets: Vec<ObservedWindow>) -> Self {
            self.targets = targets;
            self
        }

        fn capture_gate(mut self, started: mpsc::Sender<()>, release: mpsc::Receiver<()>) -> Self {
            self.capture_started = Mutex::new(Some(started));
            self.capture_release = Mutex::new(Some(release));
            self
        }

        fn listing_gate(mut self, started: mpsc::Sender<()>, release: mpsc::Receiver<()>) -> Self {
            self.listing_started = Mutex::new(Some(started));
            self.listing_release = Mutex::new(Some(release));
            self
        }

        fn action_gate(mut self, started: mpsc::Sender<()>, release: mpsc::Receiver<()>) -> Self {
            self.action_started = Mutex::new(Some(started));
            self.action_release = Mutex::new(Some(release));
            self
        }
    }

    impl ObservationBackend for FakeBackend {
        fn platform(&self) -> &'static str {
            self.platform
        }

        fn supported(&self) -> bool {
            self.supported
        }

        fn permission_granted(&self) -> bool {
            self.permission.load(Ordering::SeqCst)
        }

        fn accessibility_permission_granted(&self) -> bool {
            self.input_permission.load(Ordering::SeqCst)
        }

        fn requires_focus_capability(&self) -> bool {
            matches!(self.platform, "windows" | "linux")
        }

        fn list_targets(&self) -> Result<Vec<ObservedWindow>, ComputerUseError> {
            if let Some(started) = self.listing_started.lock().unwrap().take() {
                let _ = started.send(());
                if let Some(release) = self.listing_release.lock().unwrap().take() {
                    release
                        .recv_timeout(std::time::Duration::from_secs(2))
                        .unwrap();
                }
            }
            Ok(self.targets.clone())
        }

        fn inspect(&self, _target: &TargetWindow) -> Result<Vec<UiElement>, ComputerUseError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            Ok(Vec::new())
        }

        fn capture(&self, _target: &TargetWindow) -> Result<(u32, u32, String), ComputerUseError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if let Some(started) = self.capture_started.lock().unwrap().take() {
                let _ = started.send(());
                if let Some(release) = self.capture_release.lock().unwrap().take() {
                    release
                        .recv_timeout(std::time::Duration::from_secs(2))
                        .unwrap();
                }
            }
            self.capture
                .clone()
                .ok_or(ComputerUseError::ObservationFailed)
        }

        fn execute_action(
            &self,
            _permit: &ActionPermit,
            _action: &ActionRequest,
            permit_current: Arc<dyn Fn() -> bool + Send + Sync>,
        ) -> Result<(), ComputerUseError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let started = self.action_started.lock().unwrap().take();
            if let Some(started) = started {
                let _ = started.send(());
                if let Some(release) = self.action_release.lock().unwrap().take() {
                    release
                        .recv_timeout(std::time::Duration::from_secs(2))
                        .unwrap();
                }
                return Ok(());
            }
            if permit_current() {
                Ok(())
            } else {
                Err(ComputerUseError::StaleGeneration)
            }
        }

        #[cfg(test)]
        fn call_count(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    impl ComputerUseHost {
        fn backend_calls(&self) -> usize {
            self.backend.call_count()
        }
    }

    #[test]
    fn a_password_manager_target_is_refused_before_any_backend_is_touched() {
        let now = Arc::new(AtomicU64::new(0));
        let backend = FakeBackend::new();
        let host = host(backend, now);
        let (grant, _) = approved(&host, request());

        // The grant names an ordinary app, so the refusal is the denylist's
        // and not the grant's: the identity a caller types is what is refused.
        let mut secret = action(&grant, ActionKind::Click);
        secret.target.bundle_id = "com.1password.1password".into();
        assert_eq!(
            host.action(&secret, "main", "session-a"),
            Err(ComputerUseError::ProtectedWindow)
        );
        let mut read = action(&grant, ActionKind::Observe);
        read.target.bundle_id = "com.apple.keychainaccess".into();
        assert_eq!(
            host.observe(&read, "main", "session-a"),
            Err(ComputerUseError::ProtectedWindow)
        );
        // Nothing was spent: the refusal happens before a permit is taken, so
        // the grant still holds its whole budget.
        let remaining = host
            .status()
            .authorization
            .grants
            .into_iter()
            .find(|candidate| candidate.id == grant.id)
            .map(|candidate| candidate.remaining_actions);
        assert_eq!(remaining, Some(2));
    }
}
