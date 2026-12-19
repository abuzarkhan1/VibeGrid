import type { Block, TaskListItem, TaskListItemStatus } from "./session";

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
    if (group.length >= 2) newestValid = group;
    group = [];
  };

  for (const line of text.split(/\r?\n/)) {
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
