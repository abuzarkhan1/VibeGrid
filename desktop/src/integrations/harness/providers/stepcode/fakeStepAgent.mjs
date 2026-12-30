import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const storePath = process.env.FAKE_STEP_STORE;
const flag = (name) => args[args.indexOf(name) + 1];
const has = (name) => args.includes(name);
const store = existsSync(storePath)
  ? JSON.parse(readFileSync(storePath, "utf8"))
  : { sessions: [], launches: [] };
store.launches.push(args);
const save = () => writeFileSync(storePath, JSON.stringify(store));
save();

if (flag("--mode") !== "acp") process.exit(2);
const approval = has("--approval-mode") ? flag("--approval-mode") : "auto";
const excluded = has("--exclude-tools") ? flag("--exclude-tools").split(",") : [];

const LEVELS = { "step-5": ["off", "low", "high"], "step-3.7-flash": ["off"] };
const KINDS = { write_file: "edit", edit_file: "edit", run_command: "execute", read_file: "read" };
const active = new Map();
const permissions = new Map();
let nextId = 1;
let calls = 0;

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const invalid = (detail) => ({ code: -32602, message: "Invalid params", data: detail, detail });
const options = (session) => [
  {
    id: "model", name: "Model", category: "model", type: "select",
    currentValue: JSON.stringify(["step", session.model]),
    options: [{ group: "step", name: "step", options: Object.keys(LEVELS).map((id) => ({
      value: JSON.stringify(["step", id]), name: id,
    })) }],
  },
  {
    id: "thinking_level", name: "Thinking level", category: "thought_level", type: "select",
    currentValue: session.level,
    options: LEVELS[session.model].map((value) => ({ value, name: value })),
  },
];
const update = (sessionId, value) =>
  send({ method: "session/update", params: { sessionId, update: value } });
const say = (sessionId, text) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", messageId: `assistant-${++calls}`, content: { type: "text", text } });

async function useTool(session, name, rawInput) {
  const id = `call-${String(++calls).padStart(8, "0")}`;
  update(session.id, { sessionUpdate: "tool_call", toolCallId: id, title: name, name, kind: KINDS[name], status: "in_progress", rawInput });
  const dangerous = name === "run_command" && /^rm -rf/.test(rawInput.command);
  let allowed = true;
  if (dangerous || (approval === "confirm" && KINDS[name] !== "read")) {
    const requestId = nextId++;
    const answer = new Promise((resolve) => permissions.set(requestId, resolve));
    send({ id: requestId, method: "session/request_permission", params: {
      sessionId: session.id,
      toolCall: { toolCallId: id, title: `${dangerous ? "Dangerous" : "Approve"} ${name} [${id.slice(-8)}]`, status: "pending" },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    } });
    const outcome = await answer;
    allowed = outcome?.outcome === "selected" && outcome.optionId === "allow-once";
  }
  update(session.id, { sessionUpdate: "tool_call_update", toolCallId: id, status: allowed ? "completed" : "failed",
    content: [{ type: "content", content: { type: "text", text: allowed ? "ok" : `Tool call denied: ${name}` } }] });
  return allowed;
}

async function prompt(session, blocks) {
  const text = blocks.map((block) => block.text ?? "").join("");
  session.history.push(text);
  save();
  const script = /USE (\{.*\})/s.exec(text);
  if (/SIGNED OUT/.test(text)) throw { code: -32603, message: "Internal error: turn failed: No API key found for step.\n\nUse /login to log into a provider via OAuth or API key." };
  if (/NO PLAN/.test(text)) throw { code: -32603, message: 'Internal error: turn failed: 400: {"message":"you have no active step plan subscription","type":"request_params_invalid"}' };
  if (script) {
    const { tool, input } = JSON.parse(script[1]);
    if (excluded.includes(tool)) say(session.id, `${tool} unavailable`);
    else say(session.id, (await useTool(session, tool, input)) ? "done" : "denied");
  } else if (/WAIT/.test(text)) {
    await new Promise((resolve) => { session.cancel = resolve; });
    return { stopReason: "cancelled" };
  } else {
    say(session.id, `turn ${session.history.length} on ${session.model}/${session.level}`);
  }
  update(session.id, { sessionUpdate: "usage_update", used: 1200, size: 256000 });
  return { stopReason: "end_turn" };
}

async function handle(method, params) {
  if (["session/new", "session/resume"].includes(method)) {
    if (params.mcpServers?.length) throw invalid("session-level mcpServers declarations are not supported");
    if (params.additionalDirectories?.length) throw invalid("additionalDirectories is not supported");
  }
  switch (method) {
    case "initialize":
      return { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { list: {}, resume: {}, close: {} }, promptCapabilities: { image: true, audio: false, embeddedContext: false }, mcpCapabilities: {} }, authMethods: [] };
    case "session/list":
      return { sessions: store.sessions.filter((s) => !params.cwd || s.cwd === params.cwd).map((s) => ({ sessionId: s.id, cwd: s.cwd })) };
    case "session/new": {
      const session = { id: `step-session-${store.sessions.length + 1}`, cwd: params.cwd, model: "step-5", level: "low", history: [] };
      store.sessions.push(session);
      active.set(session.id, session);
      save();
      return { sessionId: session.id, configOptions: options(session) };
    }
    case "session/resume": {
      const session = store.sessions.find((s) => s.id === params.sessionId && s.cwd === params.cwd);
      if (!session) throw invalid(`session is not resumable: ${params.sessionId}`);
      active.set(session.id, session);
      return { configOptions: options(session) };
    }
    case "session/set_config_option": {
      const session = active.get(params.sessionId);
      if (params.configId === "model") {
        const [, id] = JSON.parse(params.value);
        if (!LEVELS[id]) throw invalid(`unknown model option: ${params.value}`);
        session.model = id;
        if (!LEVELS[id].includes(session.level)) session.level = LEVELS[id][0];
      } else if (params.configId === "thinking_level") {
        if (!LEVELS[session.model].includes(params.value)) throw invalid(`unknown thinking level: ${params.value}`);
        session.level = params.value;
      } else throw invalid(`unknown session config option: ${params.configId}`);
      save();
      return { configOptions: options(session) };
    }
    case "session/prompt":
      return prompt(active.get(params.sessionId), params.prompt);
    default:
      throw { code: -32601, message: `"Method not found": ${method}` };
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!message.method) {
    permissions.get(message.id)?.(message.result?.outcome);
    permissions.delete(message.id);
    return;
  }
  if (message.method === "session/cancel") {
    active.get(message.params.sessionId)?.cancel?.();
    return;
  }
  if (message.id == null) return;
  handle(message.method, message.params ?? {}).then(
    (result) => send({ id: message.id, result }),
    (error) => send({ id: message.id, error: { code: error.code ?? -32603, message: error.detail ?? error.message } }),
  );
});
process.stdin.on("end", () => process.exit(0));
