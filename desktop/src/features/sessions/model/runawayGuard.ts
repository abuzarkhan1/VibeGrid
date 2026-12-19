import { isUserTurnStart, type Block, type Session } from "./session";

export const RUNAWAY_REPEATS = 4;

const SCAN_LIMIT = 12;

export type RunawayVerdict = {
  repeats: number;
  title: string;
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

function callSignature(block: Block): string | null {
  const tool = block.tool;
  if (!tool || tool.background) return null;
  if (tool.status === "failed" || tool.status === "error") return null;
  const target = toolTarget(tool);
  if (!tool.title || !target) return null;
  return `${tool.title}\u0000${target}`;
}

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

export function runawayNotice(verdict: RunawayVerdict): string {
  return `Repeated ${verdict.title} ${verdict.repeats} times with the same input. It may be looping.`;
}
