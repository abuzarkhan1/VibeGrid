import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const storePath = process.env.FAKE_CODEBUDDY_STORE;
const store = existsSync(storePath)
  ? JSON.parse(readFileSync(storePath, "utf8"))
  : { sessions: [], launches: [], modes: [], requests: [] };
store.launches.push(args);
const persist = !args.includes("--no-session-persistence");
const save = () => writeFileSync(storePath, JSON.stringify(store));
save();
if (!args.includes("--acp")) process.exit(2);

const start = args.indexOf("--disallowedTools");
const denied = start < 0 ? [] : args.slice(start + 1).filter((arg) => !arg.startsWith("--"));
const KINDS = { Write: "edit", Edit: "edit", Bash: "execute", Read: "read" };
const LEVELS = ["enabled", "disabled", "low", "high", "max"];
const MODELS = {
  "glm-5": { supportsReasoning: true, effortOptions: [{ value: "low" }, { value: "high" }] },
  "hy-lite": { supportsReasoning: false },
};
const active = new Map();
const pending = new Map();
const interruptions = new Map();
let canAsk = false;
let nextId = 1;
let calls = 0;

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const text = (value) => ({ type: "text", text: value });
const update = (sessionId, value) =>
  send({ method: "session/update", params: { sessionId, update: value } });
const say = (session, value, meta = {}) =>
  update(session.id, {
    sessionUpdate: "agent_message_chunk",
    content: text(value),
    _meta: { timestamp: "2026-12-31T09:33:36.323Z", ...meta },
  });
const setup = (session) => ({
  sessionId: session.id,
  models: {
    currentModelId: session.model,
    availableModels: Object.entries(MODELS).map(([modelId, _meta]) => ({ modelId, name: modelId, _meta })),
  },
  modes: { currentModeId: "default", availableModes: ["default", "plan", "bypassPermissions"].map((id) => ({ id })) },
  configOptions: [
    { id: "model", category: "model", type: "select", currentValue: session.model,
      options: Object.keys(MODELS).map((value) => ({ value, name: value })) },
    { id: "thought_level", category: "thought_level", type: "select", currentValue: session.level,
      options: LEVELS.map((value) => ({ value, name: value })) },
  ],
});

function permission(session, toolCall) {
  const id = nextId++;
  send({ id, method: "session/request_permission", params: {
    sessionId: session.id,
    toolCall,
    options: [
      { kind: "allow_always", name: "Always Allow", optionId: "allow_always" },
      { kind: "allow_once", name: "Allow", optionId: "allow" },
      { kind: "reject_once", name: "Reject", optionId: "reject" },
    ],
  } });
  return new Promise((resolve) => pending.set(id, resolve));
}

async function useTool(session, name, rawInput, result = {}) {
  const toolCallId = `call_${++calls}`;
  const meta = { "codebuddy.ai/toolName": name };
  update(session.id, { sessionUpdate: "tool_call", toolCallId, title: name, kind: "other", status: "in_progress", rawInput: {}, _meta: meta });
  update(session.id, { sessionUpdate: "tool_call_update", toolCallId, rawInput, content: [{ type: "content", content: text('{"fragment":"') }], _meta: meta });
  update(session.id, {
    sessionUpdate: "tool_call", toolCallId, status: "pending", rawInput, kind: KINDS[name] ?? "other",
    title: name === "Bash" ? `\`${rawInput.command}\`` : KINDS[name] ? `${name} ${rawInput.file_path}` : name,
    content: name === "Write" ? [{ type: "diff", path: rawInput.file_path, oldText: null, newText: rawInput.content }]
      : [{ type: "content", content: text("call description") }],
    _meta: { ...meta, "codebuddy.ai/toolArgumentsComplete": true, timestamp: "2026-12-31T09:33:36.323Z" },
  });
  if (name === "AskUserQuestion") {
    const settled = new Promise((resolve) => interruptions.set(toolCallId, resolve));
    void permission(session, { toolCallId, rawInput, _meta: meta });
    const { decision, answers } = await settled;
    say(session, decision === "allow" ? `answers ${JSON.stringify(answers)}` : "skipped");
    return true;
  }
  if (["Write", "Edit", "Bash", "DeferExecuteTool"].includes(name)) {
    const outcome = await permission(session, { toolCallId, rawInput, _meta: meta });
    if (!outcome?.optionId?.startsWith("allow")) return false;
  }
  const exitCode = result.exitCode ?? 0;
  const output = name === "Bash"
    ? `Stdout: ${result.stdout ?? "(empty)"}\nStderr: (empty)\nExit Code: ${exitCode}\nSignal: (none)\nWall Time: 0.0s`
    : `ok\n<system-reminder data-role="tool-hint">hidden hint</system-reminder>`;
  update(session.id, {
    sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: text(output),
    _meta: { ...meta, "codebuddy.ai/rawResponse": { ...(name === "Bash" ? { exitCode } : {}), ...result.raw } },
  });
  return true;
}

async function prompt(session, blocks) {
  const value = blocks.map((block) => block.text ?? "").join("");
  session.history.push(value);
  save();
  const script = /USE (\{.*\})/s.exec(value);
  if (script) {
    const { tool, input, result } = JSON.parse(script[1]);
    if (denied.includes(tool) || (tool === "AskUserQuestion" && !canAsk)) say(session, `${tool} unavailable`);
    else if (await useTool(session, tool, input, result)) say(session, "done");
    else return { stopReason: "cancelled", _meta: { "codebuddy.ai/outcome": "PERMISSION_DENIED" } };
  } else if (/WAIT/.test(value)) {
    session.running = true;
    await new Promise((resolve) => { session.finish = resolve; });
    session.running = false;
    return { stopReason: session.steered ? "end_turn" : "cancelled" };
  } else if (/SUBAGENT/.test(value)) {
    say(session, "inner thoughts", { "codebuddy.ai/parentToolCallId": "call_parent" });
    say(session, "outer reply");
  } else {
    say(session, `turn ${session.history.length} on ${session.model}/${session.level}`);
  }
  update(session.id, { sessionUpdate: "usage_update", used: 0, size: 200000, _meta: { "codebuddy.ai/usageByCategory": {} } });
  update(session.id, { sessionUpdate: "usage_update", used: 0, size: 0, cost: { amount: 0.63, currency: "" }, _meta: { usage: { prompt_tokens: 1190, completion_tokens: 10, total_tokens: 1200 } } });
  return { stopReason: "end_turn", _meta: { "codebuddy.ai/outcome": "SUCCESS" } };
}

async function handle(method, params) {
  store.requests.push(method);
  save();
  const session = active.get(params.sessionId);
  switch (method) {
    case "initialize":
      canAsk = params.clientCapabilities?._meta?.["codebuddy.ai"]?.question === true;
      return { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "external" }] };
    case "session/new": {
      if (existsSync(`${storePath}.signed-out`)) throw { code: -32000, message: "Authentication required" };
      const created = { id: `wb-${store.sessions.length + 1}`, cwd: params.cwd, model: "glm-5", level: "enabled", history: [], mcp: params.mcpServers };
      if (persist) store.sessions.push(created);
      active.set(created.id, created);
      save();
      return setup(created);
    }
    case "session/load": {
      const saved = store.sessions.find((item) => item.id === params.sessionId);
      const loaded = saved ?? { id: params.sessionId, model: "glm-5", level: "enabled", history: [] };
      active.set(loaded.id, loaded);
      for (const item of loaded.history) update(loaded.id, { sessionUpdate: "user_message_chunk", content: text(item) });
      return setup(loaded);
    }
    case "session/set_mode":
      store.modes.push(params.modeId);
      save();
      return {};
    case "session/set_config_option":
      if (params.configId === "model") session.model = params.value;
      else session.level = params.value;
      save();
      return setup(session);
    case "session/steer":
      if (!session.running) return { steered: false, reason: "idle" };
      session.steered = true;
      say(session, `steered ${params.contentBlocks[0].text}`);
      session.finish();
      return { steered: true };
    case "_codebuddy.ai/resolveInterruption":
      interruptions.get(params.toolCallId)?.(params);
      return { success: true };
    case "session/prompt":
      return prompt(session, params.prompt);
    default:
      throw { code: -32601, message: `"Method not found": ${method}` };
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!message.method) {
    pending.get(message.id)?.(message.result?.outcome);
    pending.delete(message.id);
    return;
  }
  if (message.method === "session/cancel") {
    active.get(message.params.sessionId)?.finish?.();
    return;
  }
  if (message.id == null) return;
  handle(message.method, message.params ?? {}).then(
    (result) => send({ id: message.id, result }),
    (error) => send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } }),
  );
});
process.stdin.on("end", () => process.exit(0));
