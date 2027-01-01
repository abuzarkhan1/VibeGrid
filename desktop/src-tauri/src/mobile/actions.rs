use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use super::auth::{sha256_hex, Ids};
use super::db::Claim;
use super::gateway::{lock, now_ms, Access, Core};
use super::grants::required;
use super::owner::{CallError, View};
use super::protocol::{Action, Failure, Operation, Receipt, ReceiptState};
use super::{git, resources, write};

const OWNER_TIME: Duration = Duration::from_secs(30);
const ANSWER_TIME: Duration = Duration::from_secs(20);
const STALE_EPOCH: Failure = Failure::new(409, "stale_epoch");

struct Job {
    access: Access,
    action: Action,
    project: String,
    files: Vec<PathBuf>,
    context: Vec<String>,
}

fn granted(access: &Access, op: &Operation) -> Result<String, Failure> {
    let mut project = None;
    for capability in required(op) {
        project = Some(access.project(op.project(), *capability)?);
    }
    project.ok_or(Failure::FORBIDDEN)
}

pub async fn act(core: Arc<Core>, access: Access, action: Action) -> Result<Receipt, Failure> {
    let project = granted(&access, &action.op)?;
    let digest = sha256_hex(&serde_json::to_vec(&action).map_err(|_| Failure::INTERNAL)?);
    if let Some(receipt) = previous(&core, &access, &action.id, &digest)? {
        return Ok(receipt);
    }
    if action.epoch != core.epoch {
        return Err(STALE_EPOCH);
    }
    let key = match action.op.session() {
        Some(session) => format!("session:{session}"),
        None => format!("project:{project}"),
    };
    let gate = core.resource_lock(&key).lock_owned().await;
    if let Some(receipt) = previous(&core, &access, &action.id, &digest)? {
        return Ok(receipt);
    }
    let access = core.renew(&access)?;
    let project = granted(&access, &action.op)?;
    check(&core.view(), &access, &project, &action)?;
    let context = context(&access, &project, &action)?;
    let files = attach(&core, &access, &action)?;
    let claimed = lock(&core.db)
        .claim(&access.device, &action.id, &digest, &project, now_ms())
        .map_err(|_| Failure::INTERNAL)?;
    match claimed {
        Claim::New => {}
        Claim::Existing(receipt) => return Ok(receipt),
        Claim::Conflict => return Err(Failure::new(409, "action_reused")),
    }
    let accepted = Receipt::new(&action.id, ReceiptState::Accepted);
    let device = access.device.clone();
    let id = action.id.clone();
    let worker = core.clone();
    let job = Job {
        access,
        action,
        project,
        files,
        context,
    };
    let running = tokio::spawn(async move {
        let _gate = gate;
        let receipt = dispatch(&worker, &job).await;
        let _ = lock(&worker.db).finish(&job.access.device, &receipt);
        let result = receipt.code.as_deref().unwrap_or(receipt.state.key());
        worker.audit(&job.access, &job.project, &job.action.op.kind(), result);
        worker.wake.notify_waiters();
        receipt
    });
    match tokio::time::timeout(ANSWER_TIME, running).await {
        Ok(Ok(receipt)) => Ok(receipt),
        Ok(Err(_)) => {
            let unknown = Receipt::new(&id, ReceiptState::Unknown);
            let _ = lock(&core.db).finish(&device, &unknown);
            Ok(unknown)
        }
        Err(_) => Ok(accepted),
    }
}

fn previous(
    core: &Core,
    access: &Access,
    action: &str,
    digest: &str,
) -> Result<Option<Receipt>, Failure> {
    match lock(&core.db)
        .existing(&access.device, action, digest)
        .map_err(|_| Failure::INTERNAL)?
    {
        Some(Claim::Existing(receipt)) => Ok(Some(receipt)),
        Some(_) => Err(Failure::new(409, "action_reused")),
        None => Ok(None),
    }
}

pub fn receipt(core: &Core, access: &Access, action: &str) -> Result<Receipt, Failure> {
    let (project, receipt) = lock(&core.db)
        .receipt(&access.device, action)
        .map_err(|_| Failure::INTERNAL)?
        .ok_or(Failure::MISSING)?;
    if access.allows(&project, super::grants::Capability::View) {
        Ok(receipt)
    } else {
        Err(Failure::MISSING)
    }
}

fn check(view: &View, access: &Access, project: &str, action: &Action) -> Result<(), Failure> {
    let Some(id) = action.op.session() else {
        return Ok(());
    };
    let session = view
        .sessions
        .get(id)
        .filter(|session| session.cwd == project)
        .ok_or(Failure::MISSING)?;
    debug_assert!(access.allows(&session.cwd, super::grants::Capability::View));
    let same_run = |run: &str| session.run_id.as_deref() == Some(run);
    let waiting = |pending: &str, run: &str, kind: &str| {
        let found = view
            .pending
            .iter()
            .find(|entry| entry.id == pending && entry.session_id == id && entry.kind == kind)
            .ok_or(Failure::new(409, "already_resolved"))?;
        if found.run_id != run || action.expected_revision != found.id {
            return Err(Failure::STALE);
        }
        if found.decidable {
            Ok(())
        } else {
            Err(Failure::new(403, "desktop_only"))
        }
    };
    match &action.op {
        Operation::Decide {
            decision_id,
            run_id,
            ..
        } => waiting(decision_id, run_id, "approval"),
        Operation::Answer {
            question_id,
            run_id,
            ..
        } => waiting(question_id, run_id, "question"),
        Operation::Stop { run_id, .. } if same_run(run_id) => Ok(()),
        Operation::Stop { .. } => Err(Failure::STALE),
        Operation::Steer { run_id, .. } if !same_run(run_id) => Err(Failure::STALE),
        Operation::Steer { .. } if !session.can_steer => {
            Err(Failure::new(409, "steer_unsupported"))
        }
        Operation::DeleteSession { confirm_title, .. } if *confirm_title != session.title => {
            Err(Failure::new(409, "title_mismatch"))
        }
        _ if action.expected_revision == session.turn_revision => Ok(()),
        _ => Err(Failure::STALE),
    }
}

fn attach(core: &Core, access: &Access, action: &Action) -> Result<Vec<PathBuf>, Failure> {
    let ids = action.op.resources();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let found = lock(&core.uploads).resolve(&access.device, action.op.project(), ids, now_ms())?;
    let full = |_| Failure::new(507, "storage_full");
    found
        .into_iter()
        .zip(ids)
        .map(|(resource, id)| {
            let folder = core.kept.join(id);
            std::fs::create_dir_all(&folder).map_err(full)?;
            let path = folder.join(&resource.name);
            std::fs::copy(&resource.path, &path).map_err(full)?;
            Ok(path)
        })
        .collect()
}

fn context(access: &Access, project: &str, action: &Action) -> Result<Vec<String>, Failure> {
    let project_id = access.project_id(project);
    action
        .op
        .context()
        .iter()
        .map(|id| {
            Ids::open(&access.site.sealer, &project_id, id)
                .map(|(_, relative)| relative)
                .ok_or(Failure::MISSING)
        })
        .collect()
}

async fn dispatch(core: &Arc<Core>, job: &Job) -> Receipt {
    let id = job.action.id.as_str();
    match &job.action.op {
        Operation::Save { .. }
        | Operation::Stage { .. }
        | Operation::Unstage { .. }
        | Operation::Commit { .. }
        | Operation::Push { .. }
        | Operation::OpenShell { .. }
        | Operation::CloseShell { .. } => {
            let core = core.clone();
            let action = job.action.clone();
            let access = job.access.clone();
            let project = job.project.clone();
            let done = tokio::task::spawn_blocking(move || {
                let result = local(&core, &access, &project, &action);
                if result.is_ok() {
                    core.invalidate(&project, None, "");
                }
                result
            })
            .await;
            match done {
                Ok(Ok(receipt)) => receipt,
                Ok(Err(failure)) => Receipt::rejected(id, failure.code),
                Err(_) => Receipt::new(id, ReceiptState::Unknown),
            }
        }
        op => {
            if matches!(
                op,
                Operation::DeleteSession { .. } | Operation::RestoreCheckpoint { .. }
            ) {
                let title = op
                    .session()
                    .and_then(|session| core.view().sessions.get(session).cloned())
                    .map(|session| session.title)
                    .unwrap_or_default();
                if !core.confirm(&job.access, &op.kind(), &title).await {
                    return Receipt::rejected(id, "not_confirmed");
                }
                let current = core
                    .renew(&job.access)
                    .and_then(|access| granted(&access, op));
                if let Err(failure) = current {
                    return Receipt::rejected(id, failure.code);
                }
            }
            owner(core, job).await
        }
    }
}

async fn owner(core: &Core, job: &Job) -> Receipt {
    let id = job.action.id.as_str();
    let params = json!({
        "actionId": id,
        "projectPath": job.project,
        "expectedRevision": job.action.expected_revision,
        "op": job.action.op,
        "files": job.files,
        "context": job.context,
        "phone": job.access.label,
    });
    let answer = core
        .owners
        .call(job.action.op.session(), "action", params, OWNER_TIME)
        .await;
    match answer {
        Ok(value) => {
            let mut receipt = serde_json::from_value::<Receipt>(merged(id, value))
                .unwrap_or_else(|_| Receipt::new(id, ReceiptState::Unknown));
            receipt.id = id.into();
            receipt
        }
        Err(CallError::Missing | CallError::Busy) => Receipt::rejected(id, "owner_unavailable"),
        Err(CallError::Rejected(code)) => Receipt::rejected(id, &code),
        Err(CallError::Lost | CallError::TimedOut) => Receipt::new(id, ReceiptState::Unknown),
    }
}

fn merged(id: &str, mut value: Value) -> Value {
    if let Some(object) = value.as_object_mut() {
        object.insert("id".into(), json!(id));
        object.entry("state").or_insert(json!("applied"));
        object.retain(|_, value| !value.is_null());
    }
    value
}

fn local(core: &Core, access: &Access, project: &str, action: &Action) -> Result<Receipt, Failure> {
    let root = resources::root(project)?;
    let project_id = access.project_id(project);
    let sealer = &access.site.sealer;
    let ids = Ids::new(sealer, &project_id, None);
    let applied = || Receipt::new(&action.id, ReceiptState::Applied);
    let open = |file: &str| match Ids::open(sealer, &project_id, file) {
        Some((None, relative)) => Ok(relative),
        _ => Err(Failure::MISSING),
    };
    match &action.op {
        Operation::Save { file_id, text, .. } => {
            let revision = write::save(&root, &open(file_id)?, &action.expected_revision, text)?;
            Ok(Receipt::result(&action.id, revision))
        }
        Operation::Stage { file_ids, .. } | Operation::Unstage { file_ids, .. } => {
            let paths = file_ids
                .iter()
                .map(|file| open(file))
                .collect::<Result<Vec<_>, _>>()?;
            let staging = matches!(action.op, Operation::Stage { .. });
            git::stage(&ids, &root, &paths, staging, &action.expected_revision)?;
            Ok(applied())
        }
        Operation::Commit {
            message, index_id, ..
        } => git::commit(
            &ids,
            &root,
            &action.id,
            message,
            index_id,
            &action.expected_revision,
        ),
        Operation::Push {
            upstream_id, head, ..
        } => git::push(&ids, &root, &action.id, upstream_id, head),
        Operation::OpenShell { lease_id, .. } => {
            lock(&core.shells).open(&access.device, project, lease_id, &root, now_ms())?;
            Ok(applied())
        }
        Operation::CloseShell { lease_id, .. } => {
            lock(&core.shells).close(&access.device, lease_id)?;
            Ok(applied())
        }
        _ => Err(Failure::INVALID),
    }
}

pub fn location(
    core: &Core,
    access: &Access,
    project: &str,
    session: Option<&str>,
) -> Result<PathBuf, Failure> {
    let Some(session) = session else {
        return resources::root(project);
    };
    let view = core.view();
    let found = access.session(&view, session, super::grants::Capability::View)?;
    if found.cwd != project {
        return Err(Failure::MISSING);
    }
    resources::root(found.work_cwd.as_deref().unwrap_or(&found.cwd))
}

pub fn target(
    core: &Core,
    access: &Access,
    project: &str,
    file: &str,
) -> Result<(PathBuf, Option<String>, String), Failure> {
    let project_id = access.project_id(project);
    let (session, relative) =
        Ids::open(&access.site.sealer, &project_id, file).ok_or(Failure::MISSING)?;
    let root = location(core, access, project, session.as_deref())?;
    Ok((root, session, relative))
}

pub fn contained(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
}
