import type { Block, TaskListItem, TaskListItemStatus } from "./session";

/**
 * Task lists the agent typed into its own reply as Markdown checkboxes:
 *
 *     - [x] Read the pricing module
 *     - [ ] Add the cache layer
 *
 * Many models do this unprompted instead of calling a todo tool, and it is the
 * cheapest signal available: no tool, no schema, no cooperation beyond writing
 * a list. Only the newest list in the newest prose block counts, so a long
 * answer full of unrelated bullets does not become a task list.
 */
const CHECKBOX = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX~…-])\]\s+(.+)$/;

export function markdownTaskList(blocks: Block[]): TaskListItem[] | null {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role !== "assistant") continue;
    const items = parseCheckboxList(block.text);
    if (items) return items;
  }
  return null;
}

export function parseCheckboxList(text: string): TaskListItem[] | null {
  let group: TaskListItem[] = [];
  let newestValid: TaskListItem[] | null = null;
  let fenced = false;
  const finishGroup = () => {
    // One stray checkbox is a sentence, not a plan.
    if (group.length >= 2) newestValid = group;
    group = [];
  };

  for (const line of text.split(/\r?\n/)) {
    // A fenced code block or a blockquote shows a checklist without doing
    // one; quoting the repo's TODO list must not become the agent's plan.
    if (/^\s*(```|~~~)/.test(line)) {
      finishGroup();
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*>/.test(line)) {
      finishGroup();
      continue;
    }
    const match = line.match(CHECKBOX);
    if (!match) {
      finishGroup();
      continue;
    }
    const label = match[2].trim();
    if (!label) {
      finishGroup();
      continue;
    }
    group.push({ text: label, status: statusFromMark(match[1]) });
  }
  finishGroup();
  return newestValid;
}

function statusFromMark(mark: string): TaskListItemStatus {
  if (mark.toLowerCase() === "x") return "completed";
  if (mark === "~" || mark === "…") return "in_progress";
  if (mark === "-") return "cancelled";
  return "pending";
}
