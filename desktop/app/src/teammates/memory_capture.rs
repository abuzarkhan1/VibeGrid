use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MEMORY_CAPTURE_QUIET_MS: i64 = 2 * 60_000;
pub const MEMORY_CAPTURE_MIN_MESSAGES: usize = 3;
pub const MEMORY_CAPTURE_EAGER_MESSAGES: usize = 6;
pub const MEMORY_CAPTURE_BATCH_MAX: usize = 12;
pub const MEMORY_CAPTURE_LOOKBACK_MS: i64 = 24 * 60 * 60_000;
pub const MEMORY_CAPTURE_RETRY_MS: i64 = 10 * 60_000;
pub const MEMORY_NOTES_EXTRACTION_MAX: usize = 5;

const MEMORY_NOTES_MESSAGE_CHARS: usize = 2_000;
const MEMORY_NOTES_MESSAGES_CHARS: usize = 16_000;
const TITLE_MAX: usize = 60;
const NOTE_MAX: usize = 400;
const QUOTE_MAX: usize = 300;
const QUOTE_MIN: usize = 8;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMessage {
    pub id: String,
    pub text: String,
    pub created_at_ms: i64,
    #[serde(default)]
    pub declined_approval: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCaptureCursor {
    pub message_id: String,
    pub created_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedNote {
    pub title: String,
    pub note: String,
    pub quote: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum MemoryCapturePlan {
    Wait,
    Review {
        batch: Vec<CaptureMessage>,
        cursor: MemoryCaptureCursor,
    },
}

fn secret_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|xox[a-z]-[a-z0-9-]{8,}|AKIA[0-9A-Z]{12,})|[A-Za-z0-9]{32,}|password\s*[:=]|api[_ -]?key\s*[:=]|secret\s*[:=]|token\s*[:=]")
            .expect("secret regex")
    })
}

fn preference_cue_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?iu)^(?:please |per favore )?(?:remember (?:that |for )|i (?:always )?prefer |from now on[, ]|ricorda(?:ti)? (?:che |per |di |la mia )|preferisco |da ora in poi[, ])")
            .expect("cue regex")
    })
}

fn control_ws_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\x00-\x1F\x7F-\x9F]+").expect("ctrl"))
}

fn ws_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").expect("ws"))
}

fn non_alnum_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[^\p{L}\p{N}]+").expect("non alnum"))
}

fn index_entry_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^- \[(.*)\]\([^)]*\)(?: — (.*))?$").expect("index"))
}

fn char_take(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

pub fn clip_chars(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let sliced = char_take(text, max.saturating_sub(1));
    format!("{}…", sliced.trim_end())
}

fn one_line(text: &str) -> String {
    let no_ctrl = control_ws_re().replace_all(text, " ");
    ws_re().replace_all(&no_ctrl, " ").trim().to_string()
}

fn comparable(text: &str) -> String {
    let lower = text.to_lowercase();
    let normalized: String = lower
        .chars()
        .map(|ch| match ch {
            '‘' | '’' | '`' | '´' => '\'',
            '“' | '”' | '«' | '»' => '"',
            other => other,
        })
        .collect();
    let ws = ws_re().replace_all(&normalized, " ");
    ws.trim_matches(|c: char| c == '"' || c == '\'' || c.is_whitespace() || c == '.')
        .to_string()
}

pub fn can_review_for_memory(text: &str) -> bool {
    !secret_re().is_match(text)
}

pub fn normalize_memory_note(value: &str) -> String {
    non_alnum_re()
        .replace_all(&value.to_lowercase(), " ")
        .trim()
        .to_string()
}

pub fn memory_notes_overlap(have: &str, wanted: &str) -> bool {
    have == wanted
        || (have.chars().count() >= 40
            && wanted.chars().count() >= 40
            && (have.contains(wanted) || wanted.contains(have)))
}

pub fn pending_capture_messages(
    messages: &[CaptureMessage],
    cursor: Option<&MemoryCaptureCursor>,
    now_ms: i64,
) -> Vec<CaptureMessage> {
    let mut pending: Vec<CaptureMessage> = messages
        .iter()
        .filter(|message| !message.text.trim().is_empty())
        .filter(|message| !message.declined_approval)
        .filter(|message| can_review_for_memory(&message.text))
        .filter(|message| match cursor {
            Some(after) => {
                (message.created_at_ms, message.id.as_str())
                    > (after.created_at_ms, after.message_id.as_str())
            }
            None => now_ms - message.created_at_ms <= MEMORY_CAPTURE_LOOKBACK_MS,
        })
        .cloned()
        .collect();
    pending.sort_by(|a, b| (a.created_at_ms, &a.id).cmp(&(b.created_at_ms, &b.id)));
    pending
}

pub fn memory_notes_messages_in_prompt(messages: &[String]) -> usize {
    let mut used = 0usize;
    let mut count = 0usize;
    for (index, message) in messages.iter().enumerate() {
        let entry = format!(
            "[{}] {}",
            index + 1,
            clip_chars(message.trim(), MEMORY_NOTES_MESSAGE_CHARS)
        );
        let size = entry.chars().count() + if index > 0 { 2 } else { 0 };
        if count > 0 && used + size > MEMORY_NOTES_MESSAGES_CHARS {
            break;
        }
        used += size;
        count += 1;
    }
    count
}

pub fn plan_memory_capture(
    pending: &[CaptureMessage],
    last_activity_ms: i64,
    turn_running: bool,
    now_ms: i64,
) -> MemoryCapturePlan {
    let clean: Vec<CaptureMessage> = pending
        .iter()
        .filter(|m| !m.declined_approval && can_review_for_memory(&m.text))
        .cloned()
        .collect();
    let pending = clean.as_slice();
    let count = pending.len();
    let quiet = !turn_running && now_ms - last_activity_ms >= MEMORY_CAPTURE_QUIET_MS;
    let due_after_quiet = quiet
        && (count >= MEMORY_CAPTURE_MIN_MESSAGES
            || pending.iter().any(|m| {
                preference_cue_re().is_match(m.text.trim_start()) && can_review_for_memory(&m.text)
            }));
    if count < MEMORY_CAPTURE_EAGER_MESSAGES && !due_after_quiet {
        return MemoryCapturePlan::Wait;
    }
    let capped: Vec<CaptureMessage> = pending
        .iter()
        .take(MEMORY_CAPTURE_BATCH_MAX)
        .cloned()
        .collect();
    let texts: Vec<String> = capped.iter().map(|entry| entry.text.clone()).collect();
    let take = memory_notes_messages_in_prompt(&texts).min(capped.len());
    let batch = capped[..take].to_vec();
    let Some(last) = batch.last() else {
        return MemoryCapturePlan::Wait;
    };
    let cursor = MemoryCaptureCursor {
        message_id: last.id.clone(),
        created_at_ms: last.created_at_ms,
    };
    MemoryCapturePlan::Review { batch, cursor }
}

fn indexed_notes(memory_index: &str) -> Vec<String> {
    let mut notes = Vec::new();
    for raw in memory_index.split('\n') {
        let line = raw.trim();
        if !line.starts_with("- ") {
            continue;
        }
        let text = if let Some(caps) = index_entry_re().captures(line) {
            caps.get(2)
                .or_else(|| caps.get(1))
                .map(|m| m.as_str())
                .unwrap_or("")
        } else {
            line.get(2..).unwrap_or("")
        };
        let normalized = normalize_memory_note(text);
        if !normalized.is_empty() {
            notes.push(normalized);
        }
    }
    notes
}

pub fn accept_captured_notes(
    candidates: &[Value],
    messages: &[CaptureMessage],
    memory_index: &str,
) -> Vec<CapturedNote> {
    let comparable_messages: Vec<String> = messages.iter().map(|m| comparable(&m.text)).collect();
    let known = indexed_notes(memory_index);
    let mut accepted: Vec<CapturedNote> = Vec::new();
    let mut seen_quotes: HashSet<String> = HashSet::new();

    for candidate in candidates {
        if accepted.len() >= MEMORY_NOTES_EXTRACTION_MAX {
            break;
        }
        let (Some(raw_note), Some(raw_quote)) = (
            candidate.get("note").and_then(Value::as_str),
            candidate.get("quote").and_then(Value::as_str),
        ) else {
            continue;
        };
        let note = clip_chars(&one_line(raw_note), NOTE_MAX);
        let quote = one_line(raw_quote);
        let quote_key = comparable(&quote);
        if note.is_empty()
            || quote_key.chars().count() < QUOTE_MIN
            || quote.chars().count() > QUOTE_MAX
        {
            continue;
        }
        if !comparable_messages.iter().any(|m| m.contains(&quote_key)) {
            continue;
        }
        let title = candidate
            .get("title")
            .and_then(Value::as_str)
            .map(|t| clip_chars(&one_line(t), TITLE_MAX))
            .unwrap_or_default();
        if !can_review_for_memory(&note)
            || !can_review_for_memory(&quote)
            || !can_review_for_memory(&title)
        {
            continue;
        }
        let note_key = normalize_memory_note(&note);
        if note_key.is_empty() || seen_quotes.contains(&quote_key) {
            continue;
        }
        let mut already = known.clone();
        for entry in &accepted {
            already.push(normalize_memory_note(&entry.note));
        }
        let quote_norm = normalize_memory_note(&quote);
        if already.iter().any(|have| {
            memory_notes_overlap(have, &note_key) || memory_notes_overlap(have, &quote_norm)
        }) {
            continue;
        }
        seen_quotes.insert(quote_key);
        accepted.push(CapturedNote {
            title: if title.is_empty() {
                clip_chars(&note, TITLE_MAX)
            } else {
                title
            },
            note,
            quote,
        });
    }
    accepted
}

pub fn build_memory_extraction_prompt(messages: &[CaptureMessage], memory_index: &str) -> String {
    let take = memory_notes_messages_in_prompt(
        &messages.iter().map(|m| m.text.clone()).collect::<Vec<_>>(),
    );
    let rendered: Vec<String> = messages
        .iter()
        .take(take)
        .enumerate()
        .map(|(index, m)| {
            format!(
                "[{}] {}",
                index + 1,
                clip_chars(m.text.trim(), MEMORY_NOTES_MESSAGE_CHARS)
            )
        })
        .collect();
    let index_excerpt = if memory_index.trim().is_empty() {
        "(empty)".to_string()
    } else {
        clip_chars(memory_index.trim(), 6_000)
    };
    format!(
        "You review messages a user sent to their coding assistant and pick what is worth remembering in later conversations: conventions, preferences, standing rules, and facts about the user or their projects.\n\
Return a JSON object with key: notes (an array, possibly empty). Each note has keys: title, note, quote.\n\
Respond with only the JSON object, no prose and no code fences.\n\
Rules:\n\
- quote is the user's own words copied exactly from one message (a phrase or a sentence, at most 200 characters). A note whose quote is not in the messages is thrown away.\n\
- note states the convention, preference or fact in one short sentence, in the language the user wrote in.\n\
- title is 2 to 6 words.\n\
- Never include passwords, API keys, tokens or credentials. Return notes: [] when nothing is worth remembering.\n\n\
Existing memory index (do not repeat what it already says):\n{index_excerpt}\n\n\
User messages:\n{}",
        rendered.join("\n\n")
    )
}

pub fn extract_notes_json(raw: &str) -> Vec<Value> {
    let trimmed = raw.trim();
    let body = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed);
    let unfenced = body.strip_suffix("```").unwrap_or(body).trim();
    let parsed: Option<Value> = serde_json::from_str(unfenced).ok().or_else(|| {
        let start = unfenced.find('{')?;
        let end = unfenced.rfind('}')?;
        serde_json::from_str(&unfenced[start..=end]).ok()
    });
    match parsed {
        Some(Value::Object(mut obj)) => obj
            .remove("notes")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default(),
        Some(Value::Array(items)) => items,
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn msg(id: &str, at: i64, text: &str) -> CaptureMessage {
        CaptureMessage {
            id: id.into(),
            text: text.into(),
            created_at_ms: at,
            declined_approval: false,
        }
    }

    #[test]
    fn capture_timing_quiet_eager_and_cue() {
        let now = 10_000_000;
        let two = vec![
            msg("a", now - 200_000, "hello"),
            msg("b", now - 190_000, "world"),
        ];
        assert_eq!(
            plan_memory_capture(&two, now - 10_000, false, now),
            MemoryCapturePlan::Wait
        );
        assert_eq!(
            plan_memory_capture(&two, now - 150_000, false, now),
            MemoryCapturePlan::Wait
        );
        let cue = vec![msg(
            "c",
            now - 200_000,
            "Remember that we use pnpm for everything",
        )];
        assert!(matches!(
            plan_memory_capture(&cue, now - 150_000, false, now),
            MemoryCapturePlan::Review { .. }
        ));
        assert!(matches!(
            plan_memory_capture(&cue, now - 150_000, true, now),
            MemoryCapturePlan::Wait
        ));
        let six: Vec<_> = (0..6)
            .map(|i| msg(&format!("m{i}"), now - 1_000 + i, "plain text"))
            .collect();
        assert!(matches!(
            plan_memory_capture(&six, now - 100, true, now),
            MemoryCapturePlan::Review { .. }
        ));
    }

    #[test]
    fn declined_approvals_and_secrets_never_enter_capture() {
        let now = 10_000_000;
        let mut declined = msg(
            "d1",
            now - 5_000,
            "Please run rm -rf build and remember I hate CI",
        );
        declined.declined_approval = true;
        let all = vec![
            declined,
            msg("s1", now - 4_000, "Remember password = hunter2secret"),
            msg("ok1", now - 3_000, "Remember that we deploy with pnpm"),
            msg("ok2", now - 2_000, "Also remember to run vitest"),
            msg("ok3", now - 1_000, "Remember we prefer small PRs"),
        ];
        let pending = pending_capture_messages(&all, None, now);
        assert_eq!(pending.len(), 3);
        assert!(pending.iter().all(|m| m.id != "d1" && m.id != "s1"));
        assert!(matches!(
            plan_memory_capture(&all, now - 300_000, false, now),
            MemoryCapturePlan::Review { .. }
        ));
        let mut only_declined = all.clone();
        only_declined.truncate(2);
        assert_eq!(
            plan_memory_capture(&only_declined, now - 300_000, false, now),
            MemoryCapturePlan::Wait
        );
    }

    #[test]
    fn secret_filter_and_quote_verification_and_dedup() {
        assert!(!can_review_for_memory("Use token = abc123 in config"));
        assert!(!can_review_for_memory("my key is sk-abcdefgh12345"));
        assert!(!can_review_for_memory("ghp_abcdefghijklmnop"));
        assert!(!can_review_for_memory("AKIA1234567890ABCDEF"));
        assert!(can_review_for_memory(
            "I prefer pnpm over npm in every repo"
        ));

        let source = msg(
            "m1",
            1,
            "I prefer pnpm over npm in every repo, and please run vitest before pushing code.",
        );
        let candidates = vec![
            json!({ "title": "Package manager", "note": "Use pnpm instead of npm in every repo", "quote": "I prefer pnpm over npm in every repo" }),
            json!({ "title": "Invented", "note": "User loves tabs", "quote": "I use tabs everywhere in code" }),
            json!({ "title": "Short", "note": "Short", "quote": "pnpm" }),
            json!({ "title": "Leak", "note": "password=secret123", "quote": "I prefer pnpm over npm in every repo" }),
        ];
        let accepted = accept_captured_notes(&candidates, std::slice::from_ref(&source), "");
        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0].note, "Use pnpm instead of npm in every repo");

        let dup = vec![
            json!({ "note": "Use pnpm instead of npm in every repo", "quote": "I prefer pnpm over npm in every repo" }),
            json!({ "note": "Favor pnpm for installing dependencies", "quote": "I prefer pnpm over npm in every repo" }),
        ];
        assert_eq!(accept_captured_notes(&dup, &[source], "").len(), 1);

        let overlap = accept_captured_notes(
            &candidates[..1],
            &[msg("m1", 1, "I prefer pnpm over npm in every repo")],
            "- [Existing](memory/pnpm.md) — Use pnpm instead of npm in every repo",
        );
        assert!(overlap.is_empty());
    }
}
