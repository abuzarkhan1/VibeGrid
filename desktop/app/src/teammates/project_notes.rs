use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

pub const PROJECT_NOTES_LINES: usize = 12;
pub const PROJECT_NOTES_IN_FLIGHT: usize = 6;
pub const PROJECT_NOTES_WINDOW_MS: i64 = 7 * 24 * 60 * 60_000;
pub const PROJECT_NOTES_MAX_PROJECTS: usize = 4;

const TITLE_MAX: usize = 80;
const SUMMARY_MAX: usize = 140;
const NAME_MAX: usize = 40;
const BRANCH_MAX: usize = 80;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectNotePr {
    pub number: i64,
    pub state: String,
    #[serde(default)]
    pub is_draft: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectNotesTask {
    pub project_id: String,
    pub mate_name: String,
    pub title: String,
    pub state: String,
    pub updated_at_ms: i64,
    #[serde(default)]
    pub thread_id: Option<String>,
    #[serde(default)]
    pub attention: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub pr: Option<ProjectNotePr>,
    #[serde(default)]
    pub result_summary: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectNotes {
    pub project_id: String,
    pub project_name: String,
    pub lines: Vec<String>,
}

pub fn is_project_note_id(id: &str) -> bool {
    let len = id.chars().count();
    (1..=256).contains(&len)
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

fn is_in_flight(state: &str) -> bool {
    matches!(state, "queued" | "starting" | "working" | "waiting")
}

fn one_line(text: &str, max: usize) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        if (ch.is_control() && ch != ' ') || (('\u{7f}'..='\u{9f}').contains(&ch)) {
            out.push(' ');
        } else if ch == '<' {
            out.push('‹');
        } else if ch == '>' {
            out.push('›');
        } else {
            out.push(ch);
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= max {
        collapsed
    } else {
        let sliced: String = collapsed.chars().take(max.saturating_sub(1)).collect();
        format!("{}…", sliced.trim_end())
    }
}

fn attention_text(attention: &str) -> &'static str {
    match attention {
        "approval" => "Needs approval",
        "question" => "Needs an answer",
        "resuming" => "Resuming automatically",
        "limit" => "Waiting for usage limit reset",
        "interrupted" => "Interrupted",
        "error" => "Last turn failed",
        _ => "Working",
    }
}

fn pr_part(task: &ProjectNotesTask) -> String {
    match &task.pr {
        None => "no PR".to_string(),
        Some(pr) => match pr.state.as_str() {
            "merged" => format!("PR #{} merged", pr.number),
            "closed" => format!("PR #{} closed, not merged", pr.number),
            _ => format!(
                "PR #{} {}, not merged",
                pr.number,
                if pr.is_draft { "draft" } else { "open" }
            ),
        },
    }
}

fn in_flight_line(task: &ProjectNotesTask) -> String {
    let lead = match task.attention.as_deref() {
        Some(att) => attention_text(att).to_string(),
        None => match task.state.as_str() {
            "queued" => "Queued".to_string(),
            "starting" => "Starting".to_string(),
            "working" => "Working".to_string(),
            "waiting" => "Waiting on the user".to_string(),
            _ => "Working".to_string(),
        },
    };
    let mut parts = vec![
        format!("{lead}: \"{}\"", one_line(&task.title, TITLE_MAX)),
        one_line(&task.mate_name, NAME_MAX),
    ];
    if let Some(branch) = task.branch.as_deref().filter(|b| !b.trim().is_empty()) {
        parts.push(format!("branch {}", one_line(branch, BRANCH_MAX)));
    }
    if task.pr.is_some() {
        parts.push(pr_part(task));
    }
    parts.join(" · ")
}

fn finished_line(task: &ProjectNotesTask) -> String {
    let outcome = if task.pr.as_ref().is_some_and(|pr| pr.state == "merged") {
        "Merged".to_string()
    } else {
        match task.state.as_str() {
            "failed" => "Failed".to_string(),
            "cancelled" => "Stopped".to_string(),
            _ => match task.attention.as_deref() {
                Some(att) => attention_text(att).to_string(),
                None if task.state == "idle" => "Idle".to_string(),
                None => "Done".to_string(),
            },
        }
    };
    let date = DateTime::<Utc>::from_timestamp_millis(task.updated_at_ms)
        .map(|dt| dt.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "1970-01-01".to_string());
    let mut parts = vec![
        date,
        format!("{outcome} \"{}\"", one_line(&task.title, TITLE_MAX)),
        one_line(&task.mate_name, NAME_MAX),
        pr_part(task),
    ];
    if let Some(branch) = task.branch.as_deref().filter(|b| !b.trim().is_empty()) {
        parts.push(format!("branch {}", one_line(branch, BRANCH_MAX)));
    }
    if let Some(summary) = task
        .result_summary
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        parts.push(one_line(summary, SUMMARY_MAX));
    }
    parts.join(" · ")
}

pub fn build_project_notes(
    tasks: &[ProjectNotesTask],
    project_names: &HashMap<String, String>,
    covered_project_ids: &[String],
    now_ms: i64,
) -> Vec<ProjectNotes> {
    let covered: std::collections::HashSet<&str> =
        covered_project_ids.iter().map(String::as_str).collect();
    let mut by_project: BTreeMap<String, Vec<&ProjectNotesTask>> = BTreeMap::new();
    for task in tasks {
        if !covered.contains(task.project_id.as_str()) {
            continue;
        }
        if !is_in_flight(&task.state) && now_ms - task.updated_at_ms > PROJECT_NOTES_WINDOW_MS {
            continue;
        }
        by_project
            .entry(task.project_id.clone())
            .or_default()
            .push(task);
    }

    let mut projects: Vec<(i64, ProjectNotes)> = by_project
        .into_iter()
        .filter_map(|(project_id, mut list)| {
            list.sort_by_key(|b| std::cmp::Reverse(b.updated_at_ms));
            let newest = list.first().map(|t| t.updated_at_ms)?;
            let in_flight: Vec<&&ProjectNotesTask> = list
                .iter()
                .filter(|t| is_in_flight(&t.state))
                .take(PROJECT_NOTES_IN_FLIGHT)
                .collect();
            let finished: Vec<&&ProjectNotesTask> =
                list.iter().filter(|t| !is_in_flight(&t.state)).collect();
            let name = project_names
                .get(&project_id)
                .cloned()
                .unwrap_or_else(|| project_id.clone());
            let mut lines = Vec::new();
            for task in in_flight.into_iter().chain(finished) {
                if lines.len() >= PROJECT_NOTES_LINES {
                    break;
                }
                let mut line = if is_in_flight(&task.state) {
                    in_flight_line(task)
                } else {
                    finished_line(task)
                };
                if let Some(thread_id) = task
                    .thread_id
                    .as_deref()
                    .filter(|id| is_project_note_id(id))
                {
                    line.push_str(&format!(" [thread://{thread_id}]"));
                }
                lines.push(line);
            }
            Some((
                newest,
                ProjectNotes {
                    project_name: one_line(&name, NAME_MAX),
                    project_id,
                    lines,
                },
            ))
        })
        .collect();

    projects.sort_by_key(|b| std::cmp::Reverse(b.0));
    projects
        .into_iter()
        .take(PROJECT_NOTES_MAX_PROJECTS)
        .map(|(_, notes)| notes)
        .collect()
}

pub fn render_project_notes_section(notes: &[ProjectNotes]) -> String {
    if notes.is_empty() {
        return String::new();
    }
    let mut out = String::from("## Finished work & in-flight work across your projects\n");
    for note in notes {
        if note.lines.is_empty() {
            continue;
        }
        out.push_str(&format!("\n### {}\n", note.project_name));
        for line in &note.lines {
            out.push_str(&format!("- {line}\n"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_sanitize_angles_group_and_cap_projects() {
        let now = 1_800_000_000_000i64;
        let mut tasks = Vec::new();
        for p in 0..5 {
            let pid = format!("p{p}");
            tasks.push(ProjectNotesTask {
                project_id: pid.clone(),
                mate_name: "Frontend".into(),
                title: "<script>alert(1)</script> fix nav".into(),
                state: "working".into(),
                updated_at_ms: now - p,
                thread_id: Some(format!("s-{p}")),
                attention: None,
                branch: Some("feat/nav".into()),
                pr: Some(ProjectNotePr {
                    number: 4,
                    state: "open".into(),
                    is_draft: true,
                }),
                result_summary: None,
            });
            tasks.push(ProjectNotesTask {
                project_id: pid,
                mate_name: "Backend".into(),
                title: "old work".into(),
                state: "completed".into(),
                updated_at_ms: now - 8 * 24 * 3600 * 1000,
                thread_id: None,
                attention: None,
                branch: None,
                pr: None,
                result_summary: None,
            });
        }
        let covered: Vec<String> = (0..5).map(|p| format!("p{p}")).collect();
        let names = HashMap::new();
        let notes = build_project_notes(&tasks, &names, &covered, now);
        assert_eq!(notes.len(), PROJECT_NOTES_MAX_PROJECTS);
        assert_eq!(notes[0].lines.len(), 1);
        assert!(notes[0].lines[0].contains('‹') && !notes[0].lines[0].contains("<script>"));
        assert!(notes[0].lines[0].contains("PR #4 draft, not merged"));
        assert!(notes[0].lines[0].contains("[thread://s-0]"));
    }
}
