import { isUserTurnStart, type Block, type Session } from "./session";

/**
 * A runaway loop — the agent calling the same tool with the same arguments over
 * and over — burns a turn's budget and hides the real problem. The worker
 * health ladder already catches a *stuck* worker; this catches a worker that is
 * busy but going nowhere, which no timeout can see.
 *
 * It only reports. Stopping a session on a heuristic would destroy work on a
 * false positive, and a repeated read is often legitimate (polling a build, say),
 * so the caller surfaces this and the user decides.
 */
export const RUNAWAY_REPEATS = 4;

/** How many trailing tool calls to look at. */
const SCAN_LIMIT = 12;

export type RunawayVerdict = {
  /** How many times the trailing calls repeat, at least RUNAWAY_REPEATS. */
  repeats: number;
  /** The tool title the calls share, for the notice. */
  title: string;
  /** Stable key, so one episode is reported once. */
  key: string;
};

function toolTarget(tool: NonNullable<Block["tool"]>): string | null {
  const detail = tool.detail?.trim();
  if (detail) return detail;
  const path = tool.preview?.path?.trim();
  if (path) return path;
  const query = tool.preview?.query?.trim();
  if (query) return query;
  if (tool.preview?.kind === "shell") {
    const command = tool.preview.title?.trim();
    if (command) return command;
  }
  const paths = tool.paths?.map((entry) => entry.trim()).filter(Boolean).join("\u0001");
  return paths || null;
}

/**
 * The signature of one tool call, or null when it has none worth comparing.
 *
 * Only a call with a title and comparable input (detail, preview command/path,
 * or paths) is comparable: a bare title is too weak (every `read_file` would
 * match every other) and would fire on ordinary work. A failure is excluded
 * because retrying a broken call is a fix, not a loop.
 */
function callSignature(block: Block): string | null {
  const tool = block.tool;
  if (!tool || tool.background) return null;
  if (tool.status === "failed" || tool.status === "error") return null;
  const target = toolTarget(tool);
  if (!tool.title || !target) return null;
  return `${tool.title}\u0000${target}`;
}

/**
 * The trailing run of identical tool calls, or null when the session is not
 * looping. Counting stops at the first different call, so a long session that
 * happens to read the same file early and late is not flagged.
 */
export function runawayVerdict(session: Session): RunawayVerdict | null {
  let turnStart = 0;
  for (let index = session.blocks.length - 1; index >= 0; index--) {
    if (isUserTurnStart(session.blocks[index], session.queuedMessages ?? [])) {
      turnStart = index + 1;
      break;
    }
  }
  const tools = session.blocks
    .slice(turnStart)
    .filter((block) => block.tool)
    .slice(-SCAN_LIMIT);
  if (tools.length < RUNAWAY_REPEATS) return null;

  let signature: string | null = null;
  let repeats = 0;
  for (let index = tools.length - 1; index >= 0; index--) {
    const current = callSignature(tools[index]);
    if (current === null) break;
    if (signature === null) {
      signature = current;
      repeats = 1;
      continue;
    }
    if (current !== signature) break;
    repeats++;
  }
  if (signature === null || repeats < RUNAWAY_REPEATS) return null;

  return {
    repeats,
    title: tools[tools.length - 1].tool?.title ?? "a tool",
    key: signature,
  };
}

/** The one line shown in the transcript for a detected loop. */
export function runawayNotice(verdict: RunawayVerdict): string {
  return `Repeated ${verdict.title} ${verdict.repeats} times with the same input. It may be looping.`;
}
