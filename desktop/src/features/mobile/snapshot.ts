import { canSteerHarness } from "../../integrations/harness/core/registry";
import { projectName } from "../../shared/lib/paths";
import { visibleUserPrompt } from "../orchestration/model/orchestration";
import type { SessionSummary } from "../sessions/data/sessionStore";
import {
  HARNESS_TITLE,
  isUserTurnStart,
  sessionDisplayTitle,
  type Block,
  type Session,
} from "../sessions/model/session";
import {
  toolCallLabel,
  toolCallState,
} from "../sessions/model/transcriptActivity";

const PAGE_BLOCKS = 50;
const PAGE_TEXT = 200_000;
const BLOCK_TEXT = 60_000;
const TOOL_TEXT = 8_000;
const SESSION_CAP = 400;
const DECIDABLE = new Set([
  "edit",
  "write",
  "delete",
  "move",
  "execute",
  "command",
  "shell",
  "read",
  "search",
  "fetch",
]);
const ELEVATED = /(^|[\s;&|(`])(sudo|doas|su|runas|pkexec)(\s|$)/i;
const CREDENTIAL =
  /(^|[\s/\\"'=])(\.env(\.[\w-]+)?|\.ssh|\.aws|\.netrc|\.npmrc|id_(rsa|ed25519|ecdsa|dsa)|credentials(\.json)?|[\w.-]+\.(pem|p12|pfx|key|jks|keystore))($|[\s"'/\\:;])/i;
const OPAQUE = /^[A-Za-z0-9._:~=-]{1,400}$/;

export type MobileProject = {
  path: string;
  name: string;
  branch?: string;
  pinned: boolean;
};

export type MobileSession = {
  id: string;
  cwd: string;
  title: string;
  provider: string;
  providerLabel: string;
  model: string;
  status: "idle" | "running" | "waiting" | "stopped" | "failed" | "completed";
  runId?: string;
  revision: string;
  turnRevision: string;
  updatedAt: number;
  startedAt?: number;
  live: boolean;
  pinned: boolean;
  archived: boolean;
  parentId?: string;
  branch?: string;
  lastTool?: string;
  canSteer: boolean;
  workCwd?: string;
};

export type MobilePending = {
  id: string;
  kind: "approval" | "question";
  sessionId: string;
  runId: string;
  title: string;
  detail: string;
  paths: string[];
  category: string;
  decidable: boolean;
  reason?: string;
  createdAt: number;
  questions: {
    id: string;
    prompt: string;
    multi: boolean;
    allowCustom: boolean;
    options: { id: string; label: string; description?: string }[];
  }[];
};

export type MobileSnapshot = {
  projects: MobileProject[];
  sessions: MobileSession[];
  pending: MobilePending[];
};

const WIRE_BYTES = 280;

export function shortHash(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1)
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16);
}

export function wireId(id: string): string {
  if (OPAQUE.test(id) && !id.startsWith("x~")) return id;
  const encoder = new TextEncoder();
  const full = encoder.encode(id);
  const bytes =
    full.length <= WIRE_BYTES
      ? full
      : Uint8Array.from([
          ...full.subarray(0, WIRE_BYTES - 9),
          ...encoder.encode(`~${shortHash(id)}`),
        ]);
  return `x~${btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "")}`;
}

const boot = Math.random().toString(36).slice(2, 8);
const versions = new WeakMap<object, string>();
let counter = 0;

export function version(value: object): string {
  let known = versions.get(value);
  if (!known) {
    known = `${boot}.${++counter}`;
    versions.set(value, known);
  }
  return known;
}

export function currentRun(session: Session): Block | undefined {
  for (let index = session.blocks.length - 1; index >= 0; index -= 1) {
    const block = session.blocks[index];
    if (isUserTurnStart(block, session.queuedMessages)) return block;
  }
  return undefined;
}

export const runIdOf = (session: Session): string => {
  const run = currentRun(session);
  return run ? wireId(run.id) : "none";
};

export const turnRevisionOf = (session: Session): string =>
  `${runIdOf(session)}:${session.busy ? "r" : "i"}`;

export function pendingApprovals(session: Session): Block[] {
  return session.blocks.filter(
    (block) => block.approval && !block.approval.decided,
  );
}

export const approvalId = (block: Block): string =>
  wireId(`${block.id}:${block.approval?.requestId ?? 0}`);

export const questionId = (session: Session): string =>
  wireId(`q:${runIdOf(session)}:${session.pendingQuestion?.requestId ?? 0}`);

export function approvalPolicy(block: Block): {
  category: string;
  decidable: boolean;
  reason?: string;
} {
  const category = (block.tool?.kind ?? "other").toLowerCase().slice(0, 40);
  const text = [
    block.text,
    block.tool?.title,
    block.tool?.detail,
    ...(block.tool?.paths ?? []),
  ].join("\n");
  const refuse = (reason: string) => ({ category, decidable: false, reason });
  if (!DECIDABLE.has(category))
    return refuse("This kind of request can only be answered on the desktop.");
  if (block.tool?.detailOmitted)
    return refuse("Open the desktop to read the full request first.");
  if (ELEVATED.test(text))
    return refuse("Elevated access can only be approved on the desktop.");
  if (CREDENTIAL.test(text))
    return refuse("Credential access can only be approved on the desktop.");
  return { category, decidable: true };
}

function statusOf(session: Session): MobileSession["status"] {
  if (pendingApprovals(session).length > 0 || session.pendingQuestion)
    return "waiting";
  if (session.busy) return "running";
  if (session.turnState === "interrupted") return "stopped";
  if (session.turnState === "failed") return "failed";
  if (session.turnState === "completed") return "completed";
  return "idle";
}

function lastActivity(session: Session): number {
  let latest = session.turnStateAt ?? 0;
  for (let index = session.blocks.length - 1; index >= 0; index -= 1) {
    const block = session.blocks[index];
    const at = block.startedAt ?? block.sentAt;
    if (at) return Math.max(latest, at + (block.durationMs ?? 0));
  }
  return latest;
}

export function liveSession(
  session: Session,
  stored?: SessionSummary,
): MobileSession {
  const run = currentRun(session);
  const latest = session.busy
    ? mobileBlocks(session)
        .reverse()
        .find((block) => block.role !== "reasoning")
    : undefined;
  const tool = latest?.role === "tool" ? latest : undefined;
  return {
    id: session.id,
    cwd: session.cwd,
    title: sessionDisplayTitle(session.title, session.harness),
    provider: session.harness,
    providerLabel: HARNESS_TITLE[session.harness],
    model: session.model,
    status: statusOf(session),
    runId: runIdOf(session),
    revision: version(session),
    turnRevision: turnRevisionOf(session),
    updatedAt: Math.round(
      Math.max(lastActivity(session), stored?.updatedAt ?? 0),
    ),
    ...(session.busy && run?.startedAt
      ? { startedAt: Math.round(run.startedAt) }
      : {}),
    live: true,
    pinned: stored?.pinned ?? false,
    archived: false,
    ...(session.orchestrationLeadId || session.parentSessionId
      ? { parentId: session.orchestrationLeadId ?? session.parentSessionId }
      : {}),
    ...(session.branch ? { branch: session.branch } : {}),
    ...(tool ? { lastTool: toolCallLabel(tool, session.cwd).slice(0, 300) } : {}),
    canSteer: !!session.busy && canSteerHarness(session.harness),
    ...(session.worktreeCwd && !session.worktreeRemoved
      ? { workCwd: session.worktreeCwd }
      : {}),
  };
}

export function storedSession(summary: SessionSummary): MobileSession {
  return {
    id: summary.id,
    cwd: summary.cwd,
    title: sessionDisplayTitle(summary.title, summary.harness),
    provider: summary.harness,
    providerLabel: HARNESS_TITLE[summary.harness],
    model: summary.model,
    status:
      summary.turnState === "failed"
        ? "failed"
        : summary.turnState === "interrupted"
          ? "stopped"
          : "idle",
    revision: `s.${summary.updatedAt}`,
    turnRevision: "stored",
    updatedAt: Math.round(summary.updatedAt),
    live: false,
    pinned: !!summary.pinned,
    archived: !!summary.archived,
    ...(summary.parentSessionId ? { parentId: summary.parentSessionId } : {}),
    ...(summary.branch ? { branch: summary.branch } : {}),
    canSteer: false,
    ...(summary.worktreeCwd && !summary.worktreeRemoved
      ? { workCwd: summary.worktreeCwd }
      : {}),
  };
}

export function pendingOf(session: Session): MobilePending[] {
  const runId = runIdOf(session);
  const startedAt = currentRun(session)?.startedAt ?? 0;
  const approvals = pendingApprovals(session).map((block): MobilePending => ({
    id: approvalId(block),
    kind: "approval",
    sessionId: session.id,
    runId,
    title: toolCallLabel(block, session.cwd) || block.text || "Approval needed",
    detail: (block.tool?.detail || block.text || block.tool?.title || "").slice(
      0,
      20_000,
    ),
    paths: (block.tool?.paths ?? []).slice(0, 100),
    ...approvalPolicy(block),
    createdAt: Math.round(block.startedAt ?? startedAt),
    questions: [],
  }));
  const prompt = session.pendingQuestion;
  if (!prompt) return approvals;
  return [
    ...approvals,
    {
      id: questionId(session),
      kind: "question",
      sessionId: session.id,
      runId,
      title: prompt.title ?? prompt.questions[0]?.prompt ?? "Question",
      detail: "",
      paths: [],
      category: "question",
      decidable: true,
      createdAt: Math.round(startedAt),
      questions: prompt.questions.slice(0, 20).map((question) => ({
        id: question.id,
        prompt: question.prompt,
        multi: question.multiSelect,
        allowCustom: question.allowCustom,
        options: question.options.slice(0, 64).map((option) => ({
          id: option.id,
          label: option.label,
          ...(option.description ? { description: option.description } : {}),
        })),
      })),
    },
  ];
}

export type SnapshotInput = {
  sessions: readonly Session[];
  stored: readonly SessionSummary[];
  projects: readonly string[];
  pinned: readonly string[];
  hidden: (session: Session | SessionSummary) => boolean;
};

export function buildSnapshot(input: SnapshotInput): MobileSnapshot {
  const paths = new Set(input.projects);
  const visible = (session: Session | SessionSummary) =>
    paths.has(session.cwd) &&
    OPAQUE.test(session.id) &&
    !session.sidebarHidden &&
    !input.hidden(session);
  const summaries = new Map(input.stored.map((entry) => [entry.id, entry]));
  const live = input.sessions.filter(visible);
  const liveIds = new Set(live.map((session) => session.id));
  const stored = input.stored
    .filter((entry) => !liveIds.has(entry.id) && !entry.draft && visible(entry))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(0, SESSION_CAP - live.length));
  return {
    projects: [...paths].map((path) => ({
      path,
      name: projectName(path),
      pinned: input.pinned.includes(path),
    })),
    sessions: [
      ...live.map((session) => liveSession(session, summaries.get(session.id))),
      ...stored.map(storedSession),
    ],
    pending: live.flatMap(pendingOf),
  };
}

const ROLES = {
  user: "user",
  assistant: "assistant",
  image: "image",
  reasoning: "reasoning",
  tool: "tool",
  approval: "approval",
  tasks: "tasks",
  plan: "plan",
  system: "notice",
  handoff: "notice",
} as const;

const TOOL_STATUS = {
  pending: "running",
  accepted: "done",
  rejected: "failed",
} as const;

function clipped(text: string, limit: number): [string, boolean] {
  return text.length > limit ? [text.slice(0, limit), true] : [text, false];
}

function blockText(block: Block): string {
  if (block.role === "user") return visibleUserPrompt(block.text);
  if (block.taskList)
    return block.taskList.items
      .map(
        (item) => `- [${item.status === "completed" ? "x" : " "}] ${item.text}`,
      )
      .join("\n");
  return block.text;
}

export function mobileBlock(block: Block, cwd: string) {
  const [text, cut] = clipped(blockText(block), BLOCK_TEXT);
  const metrics = block.turnMetrics;
  const files = [
    ...(block.attachments ?? []),
    ...(block.image ? [block.image] : []),
  ].flatMap((file) =>
    file.path
      ? [
          {
            path: file.path,
            name: file.name.slice(0, 255),
            mimeType: file.mimeType,
            size: Math.max(0, Math.round(file.size)),
          },
        ]
      : [],
  );
  const [detail, detailCut] = clipped(block.tool?.detail ?? "", TOOL_TEXT);
  return {
    id: wireId(block.id),
    role: ROLES[block.role],
    text,
    revision: version(block),
    ...(block.startedAt ? { at: Math.round(block.startedAt) } : {}),
    ...(block.streaming ? { streaming: true } : {}),
    ...(cut ? { truncated: true } : {}),
    ...(block.notice === "error" ? { error: true } : {}),
    ...(block.tool
      ? {
          tool: {
            title: toolCallLabel(block, cwd).slice(0, 400),
            kind: (block.tool.kind ?? "other").slice(0, 60),
            status:
              block.approval?.decided === "cancelled"
                ? "cancelled"
                : block.approval && !block.approval.decided
                  ? "pending"
                  : TOOL_STATUS[toolCallState(block)],
            detail,
            paths: (block.tool.paths ?? []).slice(0, 100),
            truncated: detailCut || !!block.tool.detailOmitted,
          },
        }
      : {}),
    ...(files.length > 0 ? { attachments: files.slice(0, 20) } : {}),
    ...(metrics || block.turnModel || block.durationMs
      ? {
          turn: {
            ...(block.turnModel
              ? {
                  provider: block.turnModel.harness,
                  model: block.turnModel.name,
                }
              : {}),
            ...(block.durationMs
              ? { durationMs: Math.round(block.durationMs) }
              : {}),
            ...(metrics?.inputTokens != null
              ? { inputTokens: Math.round(metrics.inputTokens) }
              : {}),
            ...(metrics?.outputTokens != null
              ? { outputTokens: Math.round(metrics.outputTokens) }
              : {}),
            ...(metrics?.cacheReadTokens != null
              ? { cachedTokens: Math.round(metrics.cacheReadTokens) }
              : {}),
            ...(metrics?.reportedCostUsd != null
              ? { costUsd: metrics.reportedCostUsd }
              : {}),
          },
        }
      : {}),
  };
}

export function mobileBlocks(session: Session): Block[] {
  const queued = new Set(
    session.queuedMessages?.map((message) => message.blockId ?? message.id),
  );
  return session.blocks.filter(
    (block) => !block.internal && !block.draft && !queued.has(block.id),
  );
}

export function sessionPage(session: Session, before?: string | null) {
  const blocks = mobileBlocks(session);
  const end = before
    ? blocks.findIndex((block) => wireId(block.id) === before)
    : blocks.length;
  if (end < 0) throw new MobileFailure("not_found");
  const page = [];
  let size = 0;
  let start = end;
  while (start > 0 && page.length < PAGE_BLOCKS) {
    const next = mobileBlock(blocks[start - 1], session.cwd);
    size += next.text.length + (next.tool?.detail.length ?? 0);
    if (page.length > 0 && size > PAGE_TEXT) break;
    page.unshift(next);
    start -= 1;
  }
  return {
    blocks: page,
    ...(start > 0 ? { before: wireId(blocks[start].id) } : {}),
    queue: (session.queuedMessages ?? []).slice(0, 50).map((message) => ({
      id: wireId(message.id),
      text: message.text.slice(0, 48_000),
    })),
    queuePaused: session.queueStatus === "paused",
    ...(session.context
      ? {
          context: {
            used: Math.max(0, Math.round(session.context.used)),
            ...(session.context.window
              ? { limit: Math.round(session.context.window) }
              : {}),
          },
        }
      : {}),
  };
}

export function sessionExport(
  session: Session,
  from?: string | null,
  to?: string | null,
) {
  const blocks = mobileBlocks(session);
  const at = (id: string | null | undefined, fallback: number) => {
    if (!id) return fallback;
    const index = blocks.findIndex((block) => wireId(block.id) === id);
    if (index < 0) throw new MobileFailure("not_found");
    return index;
  };
  const title = sessionDisplayTitle(session.title, session.harness);
  const text = blocks
    .slice(at(from, 0), at(to, blocks.length - 1) + 1)
    .filter((block) => block.role === "user" || block.role === "assistant")
    .map(
      (block) =>
        `## ${block.role === "user" ? "You" : HARNESS_TITLE[session.harness]}\n\n${blockText(block)}`,
    )
    .join("\n\n");
  return { title, text: `# ${title}\n\n${text}\n` };
}

export class MobileFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
