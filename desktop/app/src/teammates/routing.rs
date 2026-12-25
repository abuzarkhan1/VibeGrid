use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, OnceLock};

use regex::Regex;
use serde::{Deserialize, Serialize};

use super::{ScopeProjects, TeammateKind, TeammateScope};

static GLOB_CACHE: OnceLock<Mutex<HashMap<String, Regex>>> = OnceLock::new();

fn glob_cache() -> &'static Mutex<HashMap<String, Regex>> {
    GLOB_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn compile_glob(glob: &str) -> Result<Regex, regex::Error> {
    let trimmed = glob.trim();
    let base = trimmed.strip_prefix("./").unwrap_or(trimmed);
    let without_trailing = base.trim_end_matches('/');
    let normalized = if without_trailing.len() < base.len() {
        format!("{without_trailing}/**")
    } else {
        base.to_string()
    };
    if let Ok(cache) = glob_cache().lock() {
        if let Some(re) = cache.get(&normalized) {
            return Ok(re.clone());
        }
    }
    compile_glob_normalized(&normalized)
}

fn compile_glob_normalized(normalized: &str) -> Result<Regex, regex::Error> {
    if let Ok(cache) = glob_cache().lock() {
        if let Some(re) = cache.get(normalized) {
            return Ok(re.clone());
        }
    }
    let chars: Vec<char> = normalized.chars().collect();
    let mut pattern = String::from("^");
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if ch == '*' {
            if chars.get(index + 1) == Some(&'*') {
                let slash_after = chars.get(index + 2) == Some(&'/');
                if slash_after {
                    pattern.push_str("(?:.*/)?");
                    index += 3;
                } else {
                    pattern.push_str(".*");
                    index += 2;
                }
            } else {
                pattern.push_str("[^/]*");
                index += 1;
            }
        } else if ch == '?' {
            pattern.push_str("[^/]");
            index += 1;
        } else {
            if matches!(
                ch,
                '.' | '+' | '^' | '$' | '{' | '}' | '(' | ')' | '|' | '[' | ']' | '\\'
            ) {
                pattern.push('\\');
            }
            pattern.push(ch);
            index += 1;
        }
    }
    pattern.push('$');
    let re = Regex::new(&pattern)?;
    if let Ok(mut cache) = glob_cache().lock() {
        if cache.len() > 512 {
            cache.clear();
        }
        cache.insert(normalized.to_string(), re.clone());
    }
    Ok(re)
}

pub fn teammate_glob_specificity(glob: &str) -> usize {
    let trimmed = glob.trim();
    let no_dot = trimmed.strip_prefix("./").unwrap_or(trimmed);
    let no_slash = no_dot.trim_end_matches('/');
    if no_slash.is_empty() {
        return 0;
    }
    let mut count = 0;
    for segment in no_slash.split('/').filter(|s| !s.is_empty()) {
        if segment.contains('*') || segment.contains('?') {
            break;
        }
        count += 1;
    }
    count
}

pub fn teammate_scope_path_matches(path: &str, globs: &[String]) -> bool {
    if globs.is_empty() {
        return true;
    }
    let raw = path.replace('\\', "/");
    let normalized = raw.strip_prefix("./").unwrap_or(&raw);
    globs.iter().any(|glob| {
        let trimmed = glob.trim();
        let trimmed = trimmed.strip_prefix("./").unwrap_or(trimmed);
        if trimmed.is_empty() {
            return false;
        }
        if !trimmed.contains('*') && !trimmed.contains('?') {
            let folder = trimmed.trim_end_matches('/');
            return normalized == folder
                || (!folder.is_empty()
                    && normalized
                        .strip_prefix(folder)
                        .is_some_and(|rest| rest.starts_with('/')));
        }
        compile_glob(trimmed)
            .map(|re| re.is_match(normalized))
            .unwrap_or(false)
    })
}

pub fn files_outside_teammate_scope(files: &[String], globs: &[String]) -> Vec<String> {
    if globs.is_empty() {
        return Vec::new();
    }
    files
        .iter()
        .filter(|file| !teammate_scope_path_matches(file, globs))
        .cloned()
        .collect()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutableTeammate {
    pub id: String,
    pub kind: TeammateKind,
    pub scope: TeammateScope,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateOwner {
    pub owner_id: Option<String>,
    pub reason: String,
    pub tied: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Fit {
    paths: usize,
    projects: usize,
}

fn compare_fit(left: Fit, right: Fit) -> std::cmp::Ordering {
    left.paths
        .cmp(&right.paths)
        .then(left.projects.cmp(&right.projects))
}

fn covers(glob: &str, path: &str) -> bool {
    let trimmed = path.trim().replace('\\', "/");
    let no_dot = trimmed.strip_prefix("./").unwrap_or(&trimmed);
    let normalized = no_dot.trim_end_matches('/');
    if normalized.is_empty() {
        return false;
    }
    let globs = vec![glob.to_string()];
    teammate_scope_path_matches(normalized, &globs)
        || teammate_scope_path_matches(&format!("{normalized}/_"), &globs)
}

fn fit(mate: &RoutableTeammate, project_id: &str, paths: &[String]) -> Option<Fit> {
    let projects = match &mate.scope.projects {
        ScopeProjects::All => 1,
        ScopeProjects::List(ids) => {
            if ids.iter().any(|id| id == project_id) {
                2
            } else {
                0
            }
        }
    };
    if projects == 0 {
        return None;
    }
    let globs: Vec<String> = mate
        .scope
        .paths
        .iter()
        .filter(|glob| !glob.trim().is_empty())
        .cloned()
        .collect();
    if globs.is_empty() {
        return if projects == 2 {
            Some(Fit { paths: 0, projects })
        } else {
            None
        };
    }
    if paths.is_empty() {
        return None;
    }
    let mut best: isize = -1;
    for glob in &globs {
        if paths.iter().any(|path| covers(glob, path)) {
            best = best.max(teammate_glob_specificity(glob) as isize);
        }
    }
    if best < 0 {
        None
    } else {
        Some(Fit {
            paths: (1 + best) as usize,
            projects,
        })
    }
}

pub fn resolve_teammate_owner(
    mates: &[RoutableTeammate],
    project_id: &str,
    paths: &[String],
) -> TeammateOwner {
    let paths: Vec<String> = paths
        .iter()
        .filter(|path| !path.trim().is_empty())
        .cloned()
        .collect();
    let mut top: Option<Fit> = None;
    let mut found: Vec<&RoutableTeammate> = Vec::new();
    for mate in mates {
        if mate.kind == TeammateKind::Main {
            continue;
        }
        let Some(candidate) = fit(mate, project_id, &paths) else {
            continue;
        };
        let order = match top {
            None => std::cmp::Ordering::Greater,
            Some(current) => compare_fit(candidate, current),
        };
        if order.is_gt() {
            top = Some(candidate);
            found = vec![mate];
        } else if order.is_eq() {
            found.push(mate);
        }
    }
    if found.is_empty() {
        return TeammateOwner {
            owner_id: None,
            reason: "none".to_string(),
            tied: Vec::new(),
        };
    }
    if found.len() > 1 {
        return TeammateOwner {
            owner_id: None,
            reason: "tie".to_string(),
            tied: found.iter().map(|mate| mate.id.clone()).collect(),
        };
    }
    TeammateOwner {
        owner_id: Some(found[0].id.clone()),
        reason: if top.map(|t| t.paths).unwrap_or(0) > 0 {
            "path".to_string()
        } else {
            "project".to_string()
        },
        tied: Vec::new(),
    }
}

pub fn projects_owned_by(
    mates: &[RoutableTeammate],
    project_ids: &[String],
) -> BTreeMap<String, Vec<String>> {
    let mut owned: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for project_id in project_ids {
        let owner = resolve_teammate_owner(mates, project_id, &[]);
        if let Some(owner_id) = owner.owner_id {
            owned.entry(owner_id).or_default().push(project_id.clone());
        }
    }
    owned
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routable(
        id: &str,
        kind: TeammateKind,
        projects: ScopeProjects,
        paths: &[&str],
    ) -> RoutableTeammate {
        RoutableTeammate {
            id: id.to_string(),
            kind,
            scope: TeammateScope {
                projects,
                paths: paths.iter().map(|p| p.to_string()).collect(),
            },
        }
    }

    #[test]
    fn glob_matching_handles_double_star_and_folders() {
        let globs = vec!["src/**".to_string()];
        assert!(teammate_scope_path_matches("src/lib/mod.rs", &globs));
        assert!(teammate_scope_path_matches("src/main.rs", &globs));
        assert!(!teammate_scope_path_matches("other/main.rs", &globs));

        let folder = vec!["apps/web".to_string()];
        assert!(teammate_scope_path_matches("apps/web/index.ts", &folder));
        assert!(teammate_scope_path_matches("./apps/web", &folder));
        assert!(!teammate_scope_path_matches("apps/web2/index.ts", &folder));

        let nested = vec!["src/**/*.rs".to_string()];
        assert!(teammate_scope_path_matches("src/a.rs", &nested));
        assert!(teammate_scope_path_matches("src/deep/a.rs", &nested));
        assert!(!teammate_scope_path_matches("src/deep/a.ts", &nested));

        let q = vec!["src/?.ts".to_string()];
        assert!(teammate_scope_path_matches("src/a.ts", &q));
        assert!(!teammate_scope_path_matches("src/ab.ts", &q));

        assert!(teammate_scope_path_matches("anything/at/all", &[]));
        assert_eq!(teammate_glob_specificity("./src/components/**"), 2);
        assert_eq!(teammate_glob_specificity("src/*/button/*.tsx"), 1);
    }

    #[test]
    fn narrowest_glob_beats_project_then_main_falls_back() {
        let mates = vec![
            routable("main", TeammateKind::Main, ScopeProjects::All, &["src/**"]),
            routable(
                "all-scope",
                TeammateKind::Specialist,
                ScopeProjects::All,
                &["src/**"],
            ),
            routable(
                "proj-ui",
                TeammateKind::Specialist,
                ScopeProjects::List(vec!["p1".into()]),
                &["src/ui/**"],
            ),
            routable(
                "proj",
                TeammateKind::Specialist,
                ScopeProjects::List(vec!["p1".into()]),
                &[],
            ),
        ];
        let paths = vec!["src/ui/Button.tsx".to_string()];
        let owner = resolve_teammate_owner(&mates, "p1", &paths);
        assert_eq!(owner.owner_id.as_deref(), Some("proj-ui"));
        assert_eq!(owner.reason, "path");

        let other_project = resolve_teammate_owner(&mates, "p2", &[]);
        assert_eq!(other_project.owner_id, None);
        assert_eq!(other_project.reason, "none");

        let proj_only = resolve_teammate_owner(&mates, "p1", &[]);
        assert_eq!(proj_only.owner_id.as_deref(), Some("proj"));
        assert_eq!(proj_only.reason, "project");
    }

    #[test]
    fn ties_are_reported_with_tied_ids() {
        let mates = vec![
            routable(
                "a",
                TeammateKind::Specialist,
                ScopeProjects::List(vec!["p1".into()]),
                &["src/**"],
            ),
            routable(
                "b",
                TeammateKind::Specialist,
                ScopeProjects::List(vec!["p1".into()]),
                &["src/**"],
            ),
        ];
        let owner = resolve_teammate_owner(&mates, "p1", &["src/a.rs".into()]);
        assert_eq!(owner.reason, "tie");
        assert_eq!(owner.tied, vec!["a".to_string(), "b".to_string()]);
        assert_eq!(owner.owner_id, None);
    }
}
