import type { Block, Session } from "../../sessions/model/session";
import { contextRatio } from "../../sessions/model/contextUsage";

export const ROTATE_RATIO = 0.8;

const VERBATIM_EXCHANGES = 2;
const VERBATIM_USER_CHARS = 2_000;
const VERBATIM_REPLY_CHARS = 3_000;
const LINE_CHARS = 280;
const EARLIER_CHARS = 3_000;

export type RotationReason = "context";

export type VibeRotation = {
  at: number;
  reason: RotationReason | "idle" | "restart";
  afterBlockId?: string;
  earlier: string[];
};

type Exchange = {
  id: string;
  at?: number;
  user: string;
  reply: string;
  habit?: string;
  completion?: string;
};

export function rotationReason(
  session: Pick<Session, "providerSessionId" | "context" | "blocks">,
): RotationReason | undefined {
  if (!session.providerSessionId) return undefined;
  const ratio = contextRatio(session.context);
  return ratio !== null && ratio >= ROTATE_RATIO ? "context" : undefined;
}

function exchanges(blocks: readonly Block[], afterId?: string): Exchange[] {
  const after = afterId
    ? blocks.findIndex((block) => block.id === afterId)
    : -1;
  const out: Exchange[] = [];
  for (const block of blocks.slice(after + 1)) {
    if (block.role === "user" && block.monoSessionCompletion) {
      out.push({
        id: block.id,
        at: block.startedAt,
        user: "",
        reply: "",
        completion: block.monoSessionCompletion.title,
      });
      continue;
    }
    if (block.internal || block.draft) continue;
    if (block.role === "user") {
      out.push({
        id: block.id,
        at: block.startedAt,
        user: block.text.trim(),
        reply: "",
      });
      continue;
    }
    if (block.monoHabit && block.text.trim()) {
      out.push({
        id: block.id,
        at: block.monoHabit.at,
        user: "",
        reply: block.text.trim(),
        habit: block.monoHabit.name,
      });
      continue;
    }
    const current = out[out.length - 1];
    if (
      current &&
      !current.habit &&
      block.role === "assistant" &&
      !block.tool &&
      !block.streaming &&
      block.text.trim()
    ) {
      current.reply = block.text.trim();
    }
  }
  return out.filter((exchange) => exchange.user || exchange.reply);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 20) / 2);
  return `${text.slice(0, half).trimEnd()} […] ${text.slice(-half).trimStart()}`;
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

const stamp = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function when(at: number | undefined): string {
  return at == null ? "" : `${stamp.format(at)} · `;
}

function exchangeLine(exchange: Exchange): string {
  if (exchange.completion)
    return `- ${when(exchange.at)}You, reviewing session "${exchange.completion}": ${oneLine(exchange.reply, LINE_CHARS)}`;
  if (exchange.habit)
    return `- ${when(exchange.at)}You, from your habit "${exchange.habit}": ${oneLine(exchange.reply, LINE_CHARS)}`;
  return `- ${when(exchange.at)}User: ${oneLine(exchange.user, LINE_CHARS)}${
    exchange.reply ? ` → You: ${oneLine(exchange.reply, LINE_CHARS)}` : ""
  }`;
}

function newestWithin(lines: string[], budget: number): string[] {
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    used += lines[i].length + 1;
    if (used > budget) break;
    kept.unshift(lines[i]);
  }
  return kept;
}

export function planRotation(
  blocks: readonly Block[],
  previous: VibeRotation | undefined,
  reason: RotationReason,
  now: number,
): { rotation: VibeRotation; brief: (sessionId: string) => string } {
  const segment = exchanges(blocks, previous?.afterBlockId);
  const verbatim = segment.slice(-VERBATIM_EXCHANGES);
  const lines = segment
    .slice(0, -VERBATIM_EXCHANGES || undefined)
    .map(exchangeLine);
  const earlier = newestWithin(
    [...(previous?.earlier ?? []), ...lines],
    EARLIER_CHARS,
  );
  const carried = [...earlier, ...verbatim.map(exchangeLine)];
  const rotation: VibeRotation = {
    at: now,
    reason,
    ...(blocks.length ? { afterBlockId: blocks[blocks.length - 1].id } : {}),
    earlier: newestWithin(carried, EARLIER_CHARS),
  };
  const brief = (sessionId: string) => {
    const parts = [
      `This is the same long-lived conversation with the user. It continues in a fresh session so your context stays small; nothing was lost. Pick up where it left off and do not mention the switch unless asked. For anything older or more detailed than this, read the chat itself with \`app sessions.read {"sessionId":"${sessionId}"}\` (pass nextBefore for older pages), and check memory with \`app memory.search\`.`,
    ];
    if (earlier.length)
      parts.push(`Earlier, oldest first:\n${earlier.join("\n")}`);
    if (verbatim.length)
      parts.push(
        `Most recent, word for word:\n\n${verbatim
          .map((exchange) =>
            exchange.habit
              ? `You, on your own from your habit "${exchange.habit}" (${when(exchange.at).replace(/ · $/, "") || "earlier"}):\n${clip(exchange.reply, VERBATIM_REPLY_CHARS)}`
              : exchange.completion
                ? `You, reviewing session "${exchange.completion}" (${when(exchange.at).replace(/ · $/, "") || "earlier"}):\n${clip(exchange.reply, VERBATIM_REPLY_CHARS)}`
                : `User (${when(exchange.at).replace(/ · $/, "") || "earlier"}):\n${clip(exchange.user, VERBATIM_USER_CHARS)}${
                    exchange.reply
                      ? `\n\nYou:\n${clip(exchange.reply, VERBATIM_REPLY_CHARS)}`
                      : ""
                  }`,
          )
          .join("\n\n---\n\n")}`,
      );
    return `<previous_conversation>\n${parts.join("\n\n")}\n</previous_conversation>`;
  };
  return { rotation, brief };
}

const ROTATIONS_KEY = "vibegrid:mono-rotations";

function readRotations(): Record<string, VibeRotation> {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROTATIONS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadVibeRotation(sessionId: string): VibeRotation | undefined {
  return readRotations()[sessionId];
}

export function saveVibeRotation(
  sessionId: string,
  rotation: VibeRotation,
): void {
  try {
    localStorage.setItem(
      ROTATIONS_KEY,
      JSON.stringify({ ...readRotations(), [sessionId]: rotation }),
    );
  } catch {
  }
}

export function forgetVibeRotation(sessionId: string): void {
  const rotations = readRotations();
  delete rotations[sessionId];
  try {
    localStorage.setItem(ROTATIONS_KEY, JSON.stringify(rotations));
  } catch {
  }
}
