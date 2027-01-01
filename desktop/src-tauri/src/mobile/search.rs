use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use super::auth::{Ids, Sealer};
use super::owner::OwnerSession;
use super::protocol::{opaque, Failure};
use super::redact::{clip, redact};
use super::resources::{permitted, read_bytes};

const PAGE: usize = 30;
const FILE_LIMIT: u64 = 512 * 1024;
const BUDGET: Duration = Duration::from_secs(4);
const MAX_PAGE: usize = 20;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchRequest {
    pub project_ids: Vec<String>,
    pub scope: Scope,
    pub query: String,
    #[serde(default)]
    pub page: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Sessions,
    Files,
    Content,
}

impl SearchRequest {
    pub fn validate(&self) -> Result<(), Failure> {
        let length = self.query.trim().chars().count();
        if (2..=200).contains(&length)
            && self.page < MAX_PAGE
            && (1..=200).contains(&self.project_ids.len())
            && self.project_ids.iter().all(|id| opaque(id))
        {
            Ok(())
        } else {
            Err(Failure::INVALID)
        }
    }
}

pub struct Project<'a> {
    pub id: &'a str,
    pub root: &'a Path,
    pub sessions: Vec<&'a OwnerSession>,
}

pub fn search(
    sealer: &Sealer,
    projects: &[Project],
    request: &SearchRequest,
    cancel: &AtomicBool,
) -> Result<Value, Failure> {
    let needle = request.query.trim().to_lowercase();
    let wanted = (request.page + 1) * PAGE + 1;
    let deadline = Instant::now() + BUDGET;
    let mut hits: Vec<Value> = Vec::new();
    'projects: for project in projects {
        if request.scope == Scope::Sessions {
            for session in &project.sessions {
                if session.title.to_lowercase().contains(&needle) {
                    hits.push(json!({
                        "kind": "session", "projectId": project.id, "id": session.id,
                        "title": clip(&redact(&session.title), 300).0,
                    }));
                }
            }
            continue;
        }
        let files = vibegrid_app::files::list_project_files_sync_cancellable(
            &project.root.to_string_lossy(),
            Some(cancel),
        )
        .map_err(|_| Failure::new(404, "project_missing"))?;
        for file in files {
            if hits.len() >= wanted || cancel.load(Ordering::Acquire) || Instant::now() > deadline {
                break 'projects;
            }
            let relative = file.relative.replace('\\', "/");
            if !permitted(&relative) {
                continue;
            }
            let id = || Ids::new(sealer, project.id, None).seal(&relative);
            if request.scope == Scope::Files {
                if relative.to_lowercase().contains(&needle) {
                    hits.push(json!({
                        "kind": "file", "projectId": project.id, "id": id(),
                        "title": clip(&relative, 300).0,
                    }));
                }
                continue;
            }
            let Ok(bytes) = read_bytes(project.root, &relative, FILE_LIMIT) else {
                continue;
            };
            if bytes.contains(&0) {
                continue;
            }
            let text = String::from_utf8_lossy(&bytes);
            for (index, line) in text.lines().enumerate() {
                let lower = line.to_lowercase();
                let Some(at) = lower.find(&needle) else {
                    continue;
                };
                let safe = redact(line);
                if !safe.to_lowercase().contains(&needle) {
                    continue;
                }
                let start = lower[..at].chars().count().saturating_sub(60);
                let snippet: String = safe.chars().skip(start).take(200).collect();
                hits.push(json!({
                    "kind": "content", "projectId": project.id, "id": id(),
                    "title": clip(&relative, 300).0, "line": index + 1, "snippet": snippet.trim(),
                }));
                if hits.len() >= wanted {
                    break 'projects;
                }
            }
        }
    }
    if cancel.load(Ordering::Acquire) {
        return Err(Failure::new(499, "cancelled"));
    }
    let more = hits.len() > (request.page + 1) * PAGE;
    let page: Vec<Value> = hits
        .into_iter()
        .skip(request.page * PAGE)
        .take(PAGE)
        .collect();
    let mut answer = json!({"hits": page});
    if more && request.page + 1 < MAX_PAGE {
        answer["nextPage"] = json!(request.page + 1);
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(root: &Path, scope: Scope, query: &str, page: usize) -> Value {
        let request = SearchRequest {
            project_ids: vec!["p".into()],
            scope,
            query: query.into(),
            page,
        };
        request.validate().unwrap();
        let root = &crate::mobile::resources::root(&root.to_string_lossy()).unwrap();
        search(
            &Sealer::new(b"k"),
            &[Project {
                id: "p",
                root,
                sessions: vec![],
            }],
            &request,
            &AtomicBool::new(false),
        )
        .unwrap()
    }

    fn repo() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        let ran = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(home.path())
            .status()
            .unwrap();
        assert!(ran.success());
        home
    }

    #[test]
    fn secrets_never_reach_a_result_or_a_snippet() {
        let dir = repo();
        std::fs::write(dir.path().join(".env"), "TOKEN=findme").unwrap();
        std::fs::write(
            dir.path().join("a.ts"),
            "const findme = 1\napi_key = \"findme-secret-value\"\n",
        )
        .unwrap();
        let content = run(dir.path(), Scope::Content, "findme", 0);
        let hits = content["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["line"], 1);
        assert_eq!(
            run(dir.path(), Scope::Files, ".env", 0)["hits"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
    }

    #[test]
    fn results_are_paged_and_cancellation_is_honored() {
        let dir = repo();
        for at in 0..45 {
            std::fs::write(dir.path().join(format!("cart{at}.ts")), "x").unwrap();
        }
        let first = run(dir.path(), Scope::Files, "cart", 0);
        assert_eq!(first["hits"].as_array().unwrap().len(), 30);
        assert_eq!(first["nextPage"], 1);
        let second = run(dir.path(), Scope::Files, "cart", 1);
        assert_eq!(second["hits"].as_array().unwrap().len(), 15);
        assert!(second.get("nextPage").is_none());
        let request = SearchRequest {
            project_ids: vec!["p".into()],
            scope: Scope::Files,
            query: "cart".into(),
            page: 0,
        };
        let cancelled = search(
            &Sealer::new(b"k"),
            &[Project {
                id: "p",
                root: dir.path(),
                sessions: vec![],
            }],
            &request,
            &AtomicBool::new(true),
        );
        assert_eq!(cancelled.unwrap_err().code, "cancelled");
    }

    #[test]
    fn a_one_character_query_is_refused() {
        let request = SearchRequest {
            project_ids: vec!["p".into()],
            scope: Scope::Files,
            query: " a ".into(),
            page: 0,
        };
        assert!(request.validate().is_err());
    }
}
