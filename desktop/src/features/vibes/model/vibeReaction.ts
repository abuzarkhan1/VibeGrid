import { isSingleEmoji } from "../../sessions/model/emojiMessage";
import type { Block } from "../../sessions/model/session";

const OPEN = "<reaction>";
const REACTION = /^\s*<reaction>\s*([^<]{1,32}?)\s*<\/reaction>\s*$/u;

export function vibeReaction(text: string): string | undefined {
  const emoji = REACTION.exec(text)?.[1];
  return emoji && isSingleEmoji(emoji) ? emoji : undefined;
}

function partialReaction(block: Block): boolean {
  if (!block.streaming) return false;
  const text = block.text.trimStart();
  return text.length < OPEN.length
    ? OPEN.startsWith(text)
    : text.startsWith(OPEN) && !text.includes("</");
}

export function vibeReplyText(text: string): string {
  const emoji = vibeReaction(text);
  return emoji ? `Reacted ${emoji} to your message` : text;
}

const reacted = new WeakMap<Block, Map<string, Block>>();
function withReaction(block: Block, emoji: string, key: keyof Block): Block {
  let byEmoji = reacted.get(block);
  if (!byEmoji) reacted.set(block, (byEmoji = new Map()));
  const id = `${key}:${emoji}`;
  let copy = byEmoji.get(id);
  if (!copy) {
    copy = { ...block, [key]: emoji };
    byEmoji.set(id, copy);
  }
  return copy;
}

const results = new WeakMap<Block[], Block[]>();
export function vibeReactionBlocks(blocks: Block[]): Block[] {
  const cached = results.get(blocks);
  if (cached) return cached;
  const out: Block[] = [];
  let target = -1;
  let changed = false;
  for (const block of blocks) {
    if (block.role === "user") {
      if (!block.internal) target = out.length;
      out.push(block);
      continue;
    }
    if (block.role !== "assistant" || block.tool) {
      out.push(block);
      continue;
    }
    if (partialReaction(block)) {
      changed = true;
      continue;
    }
    const emoji = vibeReaction(block.text);
    if (!emoji) {
      out.push(block);
      continue;
    }
    changed = true;
    if (target >= 0) {
      const after = out.splice(target + 1);
      out.push(...after.filter((step) => step.role === "system" && step.notice));
      out[target] = withReaction(out[target], emoji, "monoReaction");
    } else out.push(withReaction(block, emoji, "text"));
  }
  const result = changed ? out : blocks;
  results.set(blocks, result);
  return result;
}
