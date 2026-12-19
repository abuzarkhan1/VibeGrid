import type { Block, Session } from "./session";
import { contextRatio } from "./contextUsage";

export const AUTO_COMPACT_RATIO = 0.85;

export const COMPACTION_MAX_TRANSCRIPT_CHARS = 24_000;
export const COMPACTION_MAX_BLOCK_CHARS = 4_000;

export const COMPACTION_STATUS_KEY = "vibegrid-compaction";

export type AutoCompactInput = {
  usage?: { used: number; window?: number };
  busy?: boolean;
  pendingQuestion?: boolean;
  queued?: number;
  worktreeRemoved?: boolean;
  remote?: boolean;
  alreadyAttempted?: boolean;
};

export function shouldAutoCompact(input: AutoCompactInput): boolean {
  if (input.alreadyAttempted) return false;
  if (
    input.busy ||
    input.pendingQuestion ||
    (input.queued ?? 0) > 0 ||
    input.worktreeRemoved ||
    input.remote
  ) return false;
  const ratio = contextRatio(input.usage);
  return ratio !== null && ratio >= AUTO_COMPACT_RATIO;
}

const SNAPSHOT_ROLES: Record<Block["role"], true | undefined> = {
  user: true,
  assistant: true,
  tasks: true,
  plan: true,
  tool: true,
  image: true,
  system: undefined,
  reasoning: undefined,
  approval: undefined,
  handoff: undefined,
};

function normalize(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

function oneBlock(block: Block, cwd?: string): string {
  const label =
    block.role === "user"
      ? "User"
      : block.role === "assistant"
        ? "Assistant"
        : block.role === "tasks"
          ? "Task list"
          : block.role === "plan"
            ? "Plan"
            : block.role === "image"
              ? "Image"
              : "Tool";
  const body = normalize(block.text);
  const detail = normalize(block.tool?.detail ?? "");
  const header = block.tool?.title
    ? `${label} (${normalize(block.tool.title)})`
    : label;
  const lines = [header, body, detail].filter(Boolean);
  if (cwd && block.tool?.preview?.path) {
    lines.push(`File: ${block.tool.preview.path}`);
  }
  return lines.join("\n");
}

export function serializeCompactionTranscript(
  blocks: readonly Block[],
  cwd?: string,
): string {
  let start = 0;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index]?.statusKey === COMPACTION_STATUS_KEY) {
      start = index + 1;
      break;
    }
  }
  const visible = blocks
    .slice(start)
    .filter((block) => {
      if (block.internal || block.draft || block.orchestration) return false;
      return SNAPSHOT_ROLES[block.role] === true;
    })
    .map((block) => oneBlock(block, cwd).slice(0, COMPACTION_MAX_BLOCK_CHARS))
    .filter(Boolean);

  const bounded: string[] = [];
  let size = 0;
  for (let index = visible.length - 1; index >= 0; index -= 1) {
    const separator = bounded.length > 0 ? 2 : 0;
    const remaining = COMPACTION_MAX_TRANSCRIPT_CHARS - size - separator;
    if (remaining <= 0) break;
    const piece = visible[index]!.slice(0, remaining);
    bounded.unshift(piece);
    size += separator + piece.length;
    if (piece.length < visible[index]!.length) break;
  }
  return bounded.join("\n\n");
}

export function buildCompactionPrompt(transcript: string): string {
  return [
    "Summarize this VibeGrid coding session so another agent can continue it with a fresh context window.",
    "Write only the brief. Do not answer the conversation or change any files.",
    "Include: the user's goal, decisions already made, files changed and why, tests or commands run with their results, what is unfinished, and any constraints the user gave.",
    "Prefer concrete paths, names and outcomes over prose. Omit everything that is not needed to continue the work.",
    "",
    "## Conversation since the last compaction",
    transcript.trim() || "(no conversation recorded)",
  ].join("\n");
}

export function compactionMarkerBlock(summary: string): Block {
  return {
    id: crypto.randomUUID(),
    role: "system",
    text: summary,
    statusKey: COMPACTION_STATUS_KEY,
  };
}

export function applyVibeGridCompaction(
  session: Session,
  summary: string,
): Session {
  const brief = normalize(summary);
  return {
    ...session,
    providerSessionId: undefined,
    context: undefined,
    blocks: [...session.blocks, compactionMarkerBlock(brief)],
    ...(brief ? { compactionBrief: brief } : {}),
  };
}

export function wrapCompactionPrompt(brief: string, userText: string): string {
  const body = normalize(brief);
  const request = userText.trim();
  if (!body) return request;
  return [
    "You are continuing an existing VibeGrid conversation whose context was compacted. This is not a new session. Do not say you have no prior context.",
    "",
    request,
    "",
    "## Summary of the earlier conversation",
    "<compaction>",
    body,
    "</compaction>",
  ].join("\n");
}

export function consumeCompactionBrief(session: Session): Session {
  if (!session.compactionBrief) return session;
  const { compactionBrief: _consumed, ...rest } = session;
  return rest as Session;
}
