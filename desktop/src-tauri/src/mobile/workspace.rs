use std::time::Duration;

use serde_json::{json, Map, Value};

use super::gateway::{Access, Core};
use super::grants::Capability;
use super::owner::{CallError, OwnerPending, OwnerProject, OwnerSession, View};
use super::protocol::{Failure, MAJOR, MINOR};
use super::redact::{clip, redact};
use super::shell::Lease;

pub const PAGE: usize = 30;
const READ_TIME: Duration = Duration::from_secs(15);
const PROSE: [&str; 12] = [
    "text",
    "detail",
    "title",
    "prompt",
    "purpose",
    "goal",
    "task",
    "tool",
    "lastTool",
    "label",
    "description",
    "error",
];

pub const OPERATIONS: [(&str, Capability); 30] = [
    ("create", Capability::Chat),
    ("send", Capability::Chat),
    ("stop", Capability::Chat),
    ("steer", Capability::Chat),
    ("queueEdit", Capability::Chat),
    ("queueMove", Capability::Chat),
    ("queueCancel", Capability::Chat),
    ("queueResume", Capability::Chat),
    ("fork", Capability::Chat),
    ("regenerate", Capability::Chat),
    ("compact", Capability::Chat),
    ("decide", Capability::Decide),
    ("answer", Capability::Decide),
    ("save", Capability::Edit),
    ("stage", Capability::GitWrite),
    ("unstage", Capability::GitWrite),
    ("commit", Capability::GitWrite),
    ("push", Capability::GitWrite),
    ("openShell", Capability::Shell),
    ("closeShell", Capability::Shell),
    ("rename", Capability::Manage),
    ("pin", Capability::Manage),
    ("archive", Capability::Manage),
    ("restoreSession", Capability::Manage),
    ("deleteSession", Capability::Manage),
    ("updateGoal", Capability::Manage),
    ("createWorktree", Capability::Manage),
    ("createCheckpoint", Capability::Restore),
    ("restoreCheckpoint", Capability::Restore),
    ("delegate", Capability::Delegate),
];

fn put(object: &mut Value, key: &str, value: Option<impl Into<Value>>) {
    if let Some(value) = value {
        object[key] = value.into();
    }
}

pub fn project(access: &Access, view: &View, entry: &OwnerProject) -> Value {
    let count = |status: &str| {
        view.sessions
            .values()
            .filter(|session| {
                session.cwd == entry.path && !session.archived && session.status == status
            })
            .count()
    };
    let latest = view
        .sessions
        .values()
        .filter(|session| session.cwd == entry.path)
        .map(|session| session.updated_at)
        .max()
        .unwrap_or_default();
    let mut out = json!({
        "id": access.project_id(&entry.path),
        "name": clip(&entry.name, 200).0,
        "pinned": entry.pinned,
        "running": count("running"),
        "waiting": count("waiting"),
        "revision": latest.to_string(),
    });
    put(
        &mut out,
        "branch",
        entry.branch.as_deref().map(|branch| clip(branch, 300).0),
    );
    out
}

pub fn session(access: &Access, entry: &OwnerSession) -> Value {
    let mut out = json!({
        "id": entry.id,
        "projectId": access.project_id(&entry.cwd),
        "title": clip(&redact(&entry.title), 400).0,
        "provider": entry.provider,
        "providerLabel": clip(&entry.provider_label, 80).0,
        "model": clip(&entry.model, 256).0,
        "status": entry.status,
        "revision": entry.revision,
        "turnRevision": entry.turn_revision,
        "updatedAt": entry.updated_at.max(0),
        "live": entry.live,
        "pinned": entry.pinned,
        "archived": entry.archived,
        "canSteer": entry.can_steer,
    });
    put(&mut out, "runId", entry.run_id.clone());
    put(&mut out, "startedAt", entry.started_at.map(|at| at.max(0)));
    put(&mut out, "parentId", entry.parent_id.clone());
    put(
        &mut out,
        "branch",
        entry.branch.as_deref().map(|branch| clip(branch, 300).0),
    );
    put(
        &mut out,
        "lastTool",
        entry
            .last_tool
            .as_deref()
            .map(|tool| clip(&redact(tool), 300).0),
    );
    out
}

pub fn pending(access: &Access, cwd: &str, entry: &OwnerPending) -> Value {
    let mut out = json!({
        "id": entry.id,
        "kind": entry.kind,
        "projectId": access.project_id(cwd),
        "sessionId": entry.session_id,
        "runId": entry.run_id,
        "title": clip(&redact(&entry.title), 400).0,
        "detail": clip(&redact(&entry.detail), 20_000).0,
        "paths": entry.paths.iter().take(100).map(|path| clip(path, 1024).0).collect::<Vec<_>>(),
        "category": entry.category,
        "decidable": entry.decidable && access.allows(cwd, Capability::Decide),
        "createdAt": entry.created_at.max(0),
        "questions": entry.questions,
    });
    put(&mut out, "reason", entry.reason.clone());
    out
}

fn ordered<'a>(
    access: &Access,
    view: &'a View,
    project: Option<&str>,
    archived: bool,
) -> Vec<&'a OwnerSession> {
    let mut found: Vec<&OwnerSession> = view
        .sessions
        .values()
        .filter(|session| {
            session.archived == archived
                && access.allows(&session.cwd, Capability::View)
                && project.is_none_or(|project| project == session.cwd)
        })
        .collect();
    found.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    found
}

pub fn sessions(
    access: &Access,
    view: &View,
    project: Option<&str>,
    archived: bool,
    after: Option<&str>,
) -> Result<(Vec<Value>, Option<String>), Failure> {
    let scope = format!("sessions:{}:{archived}", project.unwrap_or_default());
    let sealer = &access.site.sealer;
    let from = match after {
        Some(cursor) => {
            let value = sealer.open(&scope, cursor).ok_or(Failure::RESET)?;
            let (at, id) = value.split_once(':').ok_or(Failure::RESET)?;
            Some((
                at.parse::<i64>().map_err(|_| Failure::RESET)?,
                id.to_string(),
            ))
        }
        None => None,
    };
    let rest: Vec<&OwnerSession> = ordered(access, view, project, archived)
        .into_iter()
        .filter(|session| {
            from.as_ref().is_none_or(|(at, id)| {
                session.updated_at < *at || (session.updated_at == *at && session.id > *id)
            })
        })
        .collect();
    let next = (rest.len() > PAGE).then(|| {
        let last = rest[PAGE - 1];
        sealer.seal(&scope, &format!("{}:{}", last.updated_at, last.id))
    });
    let page = rest
        .into_iter()
        .take(PAGE)
        .map(|entry| session(access, entry))
        .collect();
    Ok((page, next))
}

pub fn bootstrap(
    core: &Core,
    access: &Access,
    view: &View,
    cursor: String,
    leases: &[Lease],
) -> Result<Value, Failure> {
    let (page, next) = sessions(access, view, None, false, None)?;
    let waiting: Vec<Value> = view
        .pending
        .iter()
        .filter_map(|entry| {
            let cwd = &view.sessions.get(&entry.session_id)?.cwd;
            access
                .allows(cwd, Capability::View)
                .then(|| pending(access, cwd, entry))
        })
        .take(200)
        .collect();
    let projects: Vec<Value> = view
        .projects
        .values()
        .filter(|entry| access.allows(&entry.path, Capability::View))
        .take(200)
        .map(|entry| project(access, view, entry))
        .collect();
    let grants: Vec<Value> = access
        .grants
        .iter()
        .map(|(path, held)| json!({"projectId": access.project_id(path), "capabilities": held}))
        .collect();
    let leases: Vec<Value> = leases
        .iter()
        .filter(|lease| lease.device == access.device)
        .map(|lease| {
            json!({
                "id": lease.id,
                "projectId": access.project_id(&lease.project),
                "expiresAt": lease.expires,
            })
        })
        .collect();
    let mut out = json!({
        "protocol": {"major": MAJOR, "minor": MINOR},
        "hostId": access.site.host,
        "hostName": clip(&access.site.name, 120).0,
        "desktopVersion": env!("CARGO_PKG_VERSION"),
        "epoch": core.epoch,
        "ownerReady": core.owners.ready(),
        "grants": grants,
        "features": ["search", "files", "media", "git", "shell", "preview", "crew", "workspace", "export"],
        "projects": projects,
        "sessions": page,
        "pending": waiting,
        "leases": leases,
        "cursor": cursor,
    });
    put(&mut out, "nextCursor", next);
    Ok(out)
}

fn failure(error: CallError) -> Failure {
    match error {
        CallError::Missing | CallError::Lost => Failure::OWNER,
        CallError::Busy => Failure::new(503, "owner_busy").retry(1000),
        CallError::TimedOut => Failure::new(503, "owner_timeout").retry(2000),
        CallError::Rejected(code) if code == "not_found" => Failure::MISSING,
        CallError::Rejected(_) => Failure::new(503, "unavailable"),
    }
}

pub async fn ask(
    core: &Core,
    session: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value, Failure> {
    core.owners
        .call(session, method, params, READ_TIME)
        .await
        .map_err(failure)
}

pub fn scrub(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(scrub),
        Value::Object(object) => {
            for (key, value) in object.iter_mut() {
                match value {
                    Value::String(text) if PROSE.contains(&key.as_str()) => *text = redact(text),
                    _ => scrub(value),
                }
            }
        }
        _ => {}
    }
}

pub fn scope(access: &Access, value: &mut Value, capability: Capability) {
    match value {
        Value::Array(items) => {
            items.retain(|item| {
                item.get("projectPath")
                    .and_then(Value::as_str)
                    .is_none_or(|path| access.allows(path, capability))
            });
            items
                .iter_mut()
                .for_each(|item| scope(access, item, capability));
        }
        Value::Object(object) => {
            rename(access, object, capability);
            object
                .values_mut()
                .for_each(|value| scope(access, value, capability));
        }
        _ => {}
    }
}

fn rename(access: &Access, object: &mut Map<String, Value>, capability: Capability) {
    if let Some(Value::String(path)) = object.remove("projectPath") {
        if access.allows(&path, capability) {
            object.insert("projectId".into(), json!(access.project_id(&path)));
        }
    }
    if let Some(Value::Array(paths)) = object.remove("projectPaths") {
        let ids: Vec<String> = paths
            .iter()
            .filter_map(Value::as_str)
            .filter(|path| access.allows(path, capability))
            .map(|path| access.project_id(path))
            .collect();
        object.insert("projectIds".into(), json!(ids));
    }
}

pub fn seal_attachments(access: &Access, session: &OwnerSession, page: &mut Value) {
    let scope = format!("resource:{}", access.project_id(&session.cwd));
    let blocks = page.get_mut("blocks").and_then(Value::as_array_mut);
    for block in blocks.into_iter().flatten() {
        let Some(attachments) = block.get_mut("attachments").and_then(Value::as_array_mut) else {
            continue;
        };
        attachments.retain_mut(|attachment| {
            let Some(object) = attachment.as_object_mut() else {
                return false;
            };
            let Some(Value::String(path)) = object.remove("path") else {
                return false;
            };
            let id = access
                .site
                .sealer
                .seal(&scope, &format!("{}\n{path}", session.id));
            let fits = id.len() <= 512;
            object.insert("id".into(), json!(id));
            fits
        });
    }
}

pub fn catalog(access: &Access, path: &str, mut providers: Value) -> Value {
    let allowed: Vec<&str> = OPERATIONS
        .iter()
        .filter(|(_, capability)| access.allows(path, *capability))
        .map(|(name, _)| *name)
        .collect();
    for provider in providers.as_array_mut().into_iter().flatten() {
        if let Some(Value::Array(operations)) = provider.get_mut("operations") {
            operations.retain(|name| name.as_str().is_some_and(|name| allowed.contains(&name)));
        }
    }
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "projectId": access.project_id(path),
        "providers": providers,
        "operations": allowed,
        "limits": {
            "attachments": if access.allows(path, Capability::Attach) { 4 } else { 0 },
            "fileBytes": 10 * 1024 * 1024,
            "turnBytes": super::media::TURN_BYTES,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mobile::grants::required;
    use crate::mobile::protocol::Action;

    #[test]
    fn the_advertised_grant_of_every_operation_matches_the_enforced_one() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/mobile/v1/fixtures/valid");
        let mut seen = std::collections::BTreeSet::new();
        for entry in std::fs::read_dir(root).unwrap() {
            let fixture: Value =
                serde_json::from_slice(&std::fs::read(entry.unwrap().path()).unwrap()).unwrap();
            if fixture["schema"] != "action" {
                continue;
            }
            let action = Action::parse(&serde_json::to_vec(&fixture["value"]).unwrap()).unwrap();
            let kind = action.op.kind();
            let advertised = OPERATIONS
                .iter()
                .find(|(name, _)| *name == kind)
                .unwrap_or_else(|| panic!("{kind} is not advertised"));
            assert_eq!(required(&action.op)[0], advertised.1, "{kind}");
            seen.insert(kind);
        }
        assert_eq!(seen.len(), OPERATIONS.len());
    }
}
