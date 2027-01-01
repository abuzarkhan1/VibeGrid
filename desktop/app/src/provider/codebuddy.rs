use super::*;

const PLAN_TOOLS: [&str; 2] = ["EnterPlanMode", "ExitPlanMode"];
const PLAN_EXCLUDED_TOOLS: [&str; 8] = [
    "Write",
    "Edit",
    "MultiEdit",
    "NotebookEdit",
    "Bash",
    "PowerShell",
    "WebFetch",
    "DeferExecuteTool",
];
pub(super) const DENIED_TURN_NOTICE: &str =
    "WorkBuddy Code stopped because the request was denied. Send a message to continue.";
pub(super) const AUTH_HELP: &str = "Run `codebuddy` in Terminal and enter /login to sign in, then retry. The WorkBuddy desktop app has a separate sign-in.";

// EXTERNAL(WorkBuddy Code): `--disallowedTools` silently ignores a comma-joined value, so each
// tool is its own argument. The CLI's `plan` mode still asks before writing instead of refusing,
// so planning removes every tool that changes files, runs commands or reaches outside services.
pub(super) fn launch_args(planning: bool) -> Vec<&'static str> {
    let mut args = vec!["--acp", "--disallowedTools"];
    args.extend(PLAN_TOOLS);
    if planning {
        args.extend(PLAN_EXCLUDED_TOOLS);
    }
    args
}

// EXTERNAL(WorkBuddy Code): These commands move the conversation to another session id over ACP,
// after which the old id rejects every prompt.
pub(super) fn prompt_refusal(prompt: &str) -> Option<String> {
    let command = prompt
        .trim_start()
        .strip_prefix('/')?
        .split_whitespace()
        .next()?
        .to_ascii_lowercase();
    matches!(
        command.as_str(),
        "new" | "clear" | "fork" | "branch" | "background" | "bg" | "fork-bg"
    )
    .then(|| {
        format!("/{command} is not available for WorkBuddy Code in VibeGrid. Start a new chat or fork this one from VibeGrid instead.")
    })
}

// EXTERNAL(WorkBuddy Code): MCP tools arrive wrapped in a `DeferExecuteTool` call whose input is
// `{ toolName, params }`.
fn tool_call(tool: &Value) -> (&str, &Value, bool) {
    let name = tool["_meta"]["codebuddy.ai/toolName"]
        .as_str()
        .unwrap_or("");
    let input = &tool["rawInput"];
    if name == "DeferExecuteTool" {
        (
            input["toolName"].as_str().unwrap_or(name),
            &input["params"],
            true,
        )
    } else {
        (name, input, false)
    }
}

fn tidy_result(name: &str, text: &str) -> String {
    let mut plain = text.to_owned();
    while let Some(start) = plain.find("<system-reminder") {
        let end = plain[start..]
            .find("</system-reminder>")
            .map(|at| start + at + "</system-reminder>".len())
            .unwrap_or(plain.len());
        plain.replace_range(start..end, "");
    }
    if let Some(at) = plain.rfind("[Agent ID: ").filter(|_| name == "Agent") {
        plain.truncate(at);
    }
    let plain = plain.trim_end().to_owned();
    if !matches!(name, "Bash" | "PowerShell") {
        return plain;
    }
    let shell = plain.strip_prefix("Stdout: ").and_then(|rest| {
        let (body, status) = rest.rsplit_once("\nExit Code: ")?;
        let (stdout, stderr) = body.rsplit_once("\nStderr: ")?;
        Some((stdout, stderr, status.lines().next().unwrap_or("0")))
    });
    let Some((stdout, stderr, code)) = shell else {
        return plain;
    };
    let mut parts: Vec<String> = [stdout, stderr]
        .into_iter()
        .map(str::trim_end)
        .filter(|part| !part.is_empty() && *part != "(empty)")
        .map(str::to_owned)
        .collect();
    if code.parse::<i64>().is_ok_and(|code| code != 0) {
        parts.push(format!("Exit code {code}"));
    }
    parts.join("\n")
}

// EXTERNAL(WorkBuddy Code): Each call is announced once with an empty input and again when its
// arguments are complete; updates without a status stream fragments of the argument JSON. A
// command that exits non-zero is still reported as `completed`.
pub(super) fn readable_update(update: &Value) -> Option<Value> {
    let meta = &update["_meta"];
    let mut next = update.clone();
    if let Some(object) = next.as_object_mut() {
        object.remove("_meta");
    }
    match update["sessionUpdate"].as_str().unwrap_or("") {
        "agent_message_chunk" | "agent_thought_chunk" => meta["codebuddy.ai/parentToolCallId"]
            .as_str()
            .is_none()
            .then_some(next),
        // EXTERNAL(WorkBuddy Code): `used` and `size` are 0 whenever they are unknown, including in
        // the update after every model request, where the measured tokens are in `_meta.usage`.
        "usage_update" => {
            let known = |value: &Value| value.as_u64().filter(|count| *count > 0);
            let used = known(&meta["usage"]["total_tokens"]).or_else(|| known(&update["used"]));
            let window = known(&update["size"]);
            if used.is_none() && window.is_none() {
                return None;
            }
            let mut usage = json!({"sessionUpdate": "usage_update"});
            if let Some(used) = used {
                usage["used"] = used.into();
            }
            if let Some(window) = window {
                usage["size"] = window.into();
            }
            Some(usage)
        }
        "tool_call" => {
            if meta["codebuddy.ai/toolArgumentsComplete"] != true {
                return None;
            }
            let (name, input, deferred) = tool_call(update);
            match name {
                "Write" | "Edit" | "MultiEdit" | "NotebookEdit" => next["kind"] = "edit".into(),
                "Bash" | "PowerShell" => next["kind"] = "execute".into(),
                _ => {}
            }
            if name == "AskUserQuestion" {
                next["title"] = "Question".into();
            } else if deferred {
                next["title"] = name
                    .strip_prefix("mcp__")
                    .and_then(|rest| rest.split_once("__"))
                    .map(|(server, tool)| format!("{server}: {tool}"))
                    .unwrap_or_else(|| name.to_owned())
                    .into();
            }
            next["rawInput"] = input.clone();
            // EXTERNAL(WorkBuddy Code): Before a call runs, its text content repeats the call's
            // description, which would otherwise stay as the output of a silent command.
            if let Some(content) = next["content"].as_array_mut() {
                content.retain(|part| part["type"] == "diff");
            }
            Some(next)
        }
        "tool_call_update" => {
            let status = update["status"].as_str()?;
            let (name, _, _) = tool_call(update);
            let failed = status == "completed"
                && meta["codebuddy.ai/rawResponse"]["exitCode"]
                    .as_i64()
                    .is_some_and(|code| code != 0);
            let text = update["rawOutput"]["text"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| acp::content_text(&update["content"]));
            Some(json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": update["toolCallId"],
                "status": if failed { "failed" } else { status },
                "content": tidy_result(name, &text),
            }))
        }
        _ => Some(next),
    }
}

// EXTERNAL(WorkBuddy Code): AskUserQuestion arrives as a permission request and its answers are
// keyed by question position.
pub(super) fn question(params: &Value) -> Option<Value> {
    let tool = &params["toolCall"];
    let (name, input, _) = tool_call(tool);
    if name != "AskUserQuestion" {
        return None;
    }
    let questions: Vec<Value> = input["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(ix, row)| {
            let mut row = row.clone();
            if row.is_object() {
                row["id"] = format!("q_{ix}").into();
            }
            row
        })
        .collect();
    Some(json!({
        "questions": questions,
        "sessionId": params["sessionId"],
        "toolCallId": tool["toolCallId"],
    }))
}

// EXTERNAL(WorkBuddy Code): Answers go in a separate request. Choosing "allow" alone leaves the
// turn waiting for ever, and "reject" ends it.
pub(super) fn answer(
    stdin: &mut impl Write,
    wire: Value,
    request: &Value,
    question: &crate::agent::Question,
    answers: &[Vec<String>],
) -> Result<(), String> {
    let mut given = serde_json::Map::new();
    for (item, chosen) in question.items.iter().zip(answers) {
        let Some(first) = chosen.first() else {
            continue;
        };
        given.insert(
            item.id.clone(),
            if item.multiple {
                json!(chosen)
            } else {
                json!(first)
            },
        );
    }
    let mut params = json!({
        "sessionId": request["sessionId"],
        "toolCallId": request["toolCallId"],
        "decision": if given.is_empty() { "deny" } else { "allow" },
    });
    if !given.is_empty() {
        params["answers"] = given.into();
    }
    write_json(
        stdin,
        json!({"jsonrpc":"2.0","id":format!("codebuddy-question-{wire}"),"method":"_codebuddy.ai/resolveInterruption","params":params}),
    )?;
    write_json(
        stdin,
        json!({"jsonrpc":"2.0","id":wire,"result":{"outcome":{"outcome":"cancelled"}}}),
    )
}
