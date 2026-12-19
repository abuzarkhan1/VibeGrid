import {
  composeToolTitle,
  isAgentTool,
  isEditTool,
  isExecuteTool,
  isReadTool,
  isSearchTool,
  isWeakToolTitle,
} from "../../../integrations/harness/core/preview";
import { leafName } from "../../files/model/fileName";
import {
  displayPath,
  pathKey,
  resolveWorkspacePath,
} from "../../../shared/lib/paths";
import { INTERRUPT_MESSAGE } from "./inFlight";
import type { Block, ToolPreview } from "./session";
import { allModels } from "./models";
import { vibegridWorkSummary } from "./vibegridToolCall";

export type ToolCallState = "pending" | "accepted" | "rejected";

export type TurnItem =
  | { type: "block"; block: Block }
  | { type: "activity"; blocks: Block[] }
  | { type: "subagents"; blocks: Block[] };

export function needsApproval(block: Block): boolean {
  return !!block.approval && !block.approval.decided;
}

export function isFailedStatus(status?: string): boolean {
  const value = status?.toLowerCase() ?? "";
  return (
    value === "failed" ||
    value === "error" ||
    value === "cancelled" ||
    value === "canceled"
  );
}

export function toolCallState(block: Block): ToolCallState {
  const status = block.tool?.status?.toLowerCase() ?? "";
  const decided = block.approval?.decided;

  if (decided === "deny") return "rejected";
  if (isFailedStatus(status)) return "rejected";
  if (needsApproval(block)) return "pending";
  if (status === "completed" || status === "success") return "accepted";
  if (
    block.streaming ||
    status === "in_progress" ||
    status === "pending" ||
    status === "running"
  ) {
    return "pending";
  }
  if (decided === "allow" || decided === "cancelled" || !status) {
    return "accepted";
  }
  return "pending";
}

export function toolCallLabel(block: Block, cwd?: string): string {
  const preview = block.tool?.preview;
  const path = preview?.path
    ? displayPath(preview.path, cwd)
    : preview?.fileName;
  return (
    composeToolTitle({
      kind: block.tool?.kind,
      title: block.text || block.tool?.title,
      path,
      query: preview?.query,
      previewKind: preview?.kind,
      cwd,
    }) || "Working"
  );
}

export function isIncompleteTool(
  block: Block,
  label: string,
  state: ToolCallState,
): boolean {
  if (state !== "pending") return false;
  const kind = block.tool?.kind?.toLowerCase();
  if (kind && kind !== "other") return false;
  if (
    block.tool?.preview?.path ||
    block.tool?.preview?.query ||
    block.tool?.preview?.lines?.length
  ) {
    return false;
  }
  return !label || isWeakToolTitle(label);
}

export function isHiddenTool(block: Block): boolean {
  if (block.role !== "tool" && block.role !== "approval") return false;
  if (block.tool?.kind?.toLowerCase() === "tasks") return true;
  if (
    isEditTool(
      block.tool?.kind,
      block.text || block.tool?.title,
      block.tool?.preview,
    )
  ) {
    return false;
  }
  const state = toolCallState(block);
  return isIncompleteTool(block, toolCallLabel(block), state);
}

export function isNoticeBlock(block: Block): boolean {
  return (
    block.role === "system" &&
    (!!block.notice || block.text === INTERRUPT_MESSAGE)
  );
}

function isStatusStep(block: Block): boolean {
  return block.role === "system" && !block.interjection;
}

export function isActivityBlock(block: Block): boolean {
  if (isThinkingBlock(block)) return true;
  if (block.role === "system") {
    return !block.interjection && !isNoticeBlock(block);
  }
  if (block.role !== "tool" && block.role !== "approval") return false;
  if (
    isEditTool(
      block.tool?.kind,
      block.text || block.tool?.title,
      block.tool?.preview,
    ) &&
    needsApproval(block)
  ) {
    return false;
  }
  return !isHiddenTool(block);
}

export function isThinkingBlock(block: Block): boolean {
  return block.role === "reasoning" && !!block.text.trim();
}

export function isToolBlock(block: Block): boolean {
  return block.role === "tool" || block.role === "approval";
}

export function isProseBlock(block: Block): boolean {
  return block.role === "assistant" && !!block.text.trim();
}

export function hasReadableText(text: string): boolean {
  return /[^\s\p{P}]/u.test(text);
}

export function proseSummary(text: string): string {
  const body = text.replace(/```[\s\S]*?(?:```|$)/g, " ");
  const paragraph =
    body
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .find(Boolean) ?? "";
  return paragraph
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

export function editVerb(label: string): string {
  const word = label.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (/^(delete|deleted|remove|removed)$/.test(word)) return "Delete";
  if (/^(move|moved|rename|renamed)$/.test(word)) return "Move";
  if (/^(create|created|add|added|new)$/.test(word)) return "Create";
  if (/^(write|wrote|writing)$/.test(word)) return "Write";
  return "Edit";
}

export type ToolCallDisplay = {
  action?: string;
  target?: string;
  fileName: string;
  filePath?: string;
  isFile: boolean;
  previewMatchesFile: boolean;
};

export function resolveToolCallDisplay(
  label: string,
  preview: ToolPreview | undefined,
  cwd: string | undefined,
): ToolCallDisplay {
  const parts = label.match(/^(Read|Find|Skill|List|Edit|Write)\s+(.+)$/);
  const labelVerb = parts?.[1];
  const labelTarget = parts?.[2];
  const writeTarget =
    preview?.kind === "write"
      ? preview.path
        ? displayPath(preview.path, cwd)
        : preview.fileName
      : undefined;
  const isFileVerb = (verb: string | undefined) =>
    verb === "Read" || verb === "List" || verb === "Edit" || verb === "Write";
  const trustedLabelTarget =
    labelTarget &&
    (!isFileVerb(labelVerb) || !!resolveWorkspacePath(labelTarget, cwd))
      ? labelTarget
      : undefined;
  const action =
    labelVerb ??
    (writeTarget ? editVerb(label) : undefined) ??
    (/^read$/i.test(label.trim()) && (preview?.path || preview?.fileName)
      ? "Read"
      : /^find$/i.test(label.trim()) && preview?.query
        ? "Find"
        : /^list$/i.test(label.trim()) && (preview?.path || preview?.fileName)
          ? "List"
          : /^skill$/i.test(label.trim())
            ? "Skill"
            : undefined);
  const target =
    trustedLabelTarget ??
    writeTarget ??
    (action === "Read" ||
    action === "List" ||
    action === "Edit" ||
    action === "Write"
      ? preview?.path
        ? displayPath(preview.path, cwd)
        : preview?.fileName
      : action === "Find"
        ? preview?.query
        : undefined);
  if (!action || !target) {
    return { fileName: "file", isFile: false, previewMatchesFile: true };
  }
  const isFile = action !== "Find" && action !== "Skill";
  const fileName =
    preview?.fileName ||
    target
      .replace(/[/\\]+$/, "")
      .split(/[/\\]/)
      .filter(Boolean)
      .pop() ||
    "file";
  const filePath = resolveWorkspacePath(target, cwd);
  const hasWritePreviewPath = preview?.kind === "write" && !!preview.path;
  const previewPath = hasWritePreviewPath
    ? resolveWorkspacePath(displayPath(preview.path as string, cwd), cwd)
    : undefined;
  const previewMatchesFile = !hasWritePreviewPath
    ? true
    : !!previewPath && !!filePath && pathKey(previewPath) === pathKey(filePath);
  return { action, target, fileName, filePath, isFile, previewMatchesFile };
}

export function groupTurns(blocks: Block[], managed = false): Block[][] {
  return groupTranscriptTurns(blocks, managed, false);
}

function groupTranscriptTurns(
  blocks: Block[],
  managed: boolean,
  retainCompletionPrompts: boolean,
): Block[][] {
  const turns: Block[][] = [];
  let current: Block[] = [];
  for (const block of blocks) {
    if (block.internal && !managed) {
      if (isMonoCompletionPrompt(block)) {
        if (current.length > 0) turns.push(current);
        current = retainCompletionPrompts ? [block] : [];
      }
      continue;
    }
    if (block.role === "handoff" || block.monoHabit) {
      if (current.length > 0) turns.push(current);
      turns.push([block]);
      current = [];
      continue;
    }
    if (block.role === "user" && current.length > 0) {
      turns.push(current);
      current = [];
    }
    current.push(block);
  }
  if (current.length > 0) turns.push(current);
  return turns;
}

export function joinedTurnStart(
  turns: Block[][],
  index: number,
): number | undefined {
  for (let i = index; i >= 0; i--) {
    const first = turns[i]?.[0];
    if (first?.role !== "user") return undefined;
    if (first.startedAt != null) return first.startedAt;
    if (first.sentAt == null) return undefined;
  }
  return undefined;
}

export function isMonoCompletionPrompt(block: Block): boolean {
  return (
    !!block.internal &&
    (!!block.monoSessionCompletion ||
      (block.role === "user" &&
        !!block.appRequestId?.startsWith("mono-completion-")))
  );
}

const STRETCH_GAP = 60 * 60 * 1000;

export function opensNewStretch(at: number, previousAt?: number): boolean {
  if (previousAt == null) return true;
  return (
    at - previousAt > STRETCH_GAP ||
    new Date(at).toDateString() !== new Date(previousAt).toDateString()
  );
}

export function monoTurnLatestStart(turn: Block[]): number | undefined {
  let latest = turn[0].monoHabit?.at ?? turn[0].startedAt;
  for (const block of turn) {
    if (
      block.role === "user" &&
      block.startedAt != null &&
      (latest == null || block.startedAt > latest)
    )
      latest = block.startedAt;
  }
  return latest;
}

export function groupMonoChatTurns(
  blocks: Block[],
  managed = false,
): Block[][] {
  const groups: Block[][] = [];
  for (const turn of groupMonoTurns(blocks, managed)) {
    const previous = groups[groups.length - 1];
    const at = turn[0].startedAt;
    if (
      previous &&
      !previous[0].monoHabit &&
      previous[0].role !== "handoff" &&
      isMonoCompletionPrompt(turn[0]) &&
      (at == null || !opensNewStretch(at, monoTurnLatestStart(previous)))
    ) {
      previous.push(...turn);
    } else groups.push(turn);
  }
  return groups;
}

export function monoTurnRuns(turn: Block[]): Block[][] {
  const runs: Block[][] = [];
  turn.forEach((block, index) => {
    if (
      index === 0 ||
      (isMonoCompletionPrompt(block) && block.startedAt != null)
    )
      runs.push([block]);
    else runs[runs.length - 1].push(block);
  });
  return runs;
}

export function groupMonoTurns(blocks: Block[], managed = false): Block[][] {
  const groups: Block[][] = [];
  for (const turn of groupTranscriptTurns(blocks, managed, true)) {
    const previous = groups[groups.length - 1];
    if (
      previous?.[0].role === "user" &&
      turn[0].role === "user" &&
      turn[0].sentAt != null &&
      turn[0].startedAt == null
    ) {
      previous.push(...turn);
    } else groups.push([...turn]);
  }
  return groups;
}

export function groupTurnItems(
  blocks: Block[],
  options?: { settled?: boolean },
): TurnItem[] {
  const settled = options?.settled ?? false;
  const visible = withoutSupersededInitialThinking(
    blocks.filter(
      (block) => !isIgnoredTurnBlock(block) && !isHiddenTool(block),
    ),
  );
  const items: TurnItem[] = [];
  let activity: Block[] = [];
  const flush = () => {
    if (activity.length > 0) {
      items.push({ type: "activity", blocks: activity });
    }
    activity = [];
  };
  visible.forEach((block) => {
    if (
      isSubagentBlock(block) &&
      (!settled || toolCallState(block) === "rejected")
    ) {
      flush();
      const last = items[items.length - 1];
      if (last?.type === "subagents") last.blocks.push(block);
      else items.push({ type: "subagents", blocks: [block] });
      return;
    }
    if (isActivityBlock(block) || (settled && !!block.interjection)) {
      activity.push(block);
      return;
    }
    flush();
    items.push({ type: "block", block });
  });
  flush();
  return items;
}

export function groupMonoTurnItems(
  blocks: Block[],
  options?: { live?: boolean; undeliveredMessageIds?: ReadonlySet<string> },
): TurnItem[] {
  const followUpReplies = new Set<string>();
  let interactive = false;
  for (const block of blocks) {
    if (
      block.role === "user" &&
      block.sentAt != null &&
      block.startedAt == null &&
      !block.internal &&
      !block.draft &&
      !options?.undeliveredMessageIds?.has(block.id)
    )
      interactive = true;
    if (interactive && isProseBlock(block)) followUpReplies.add(block.id);
  }
  const items = groupTurnItems([
    ...blocks.filter((block) => block.role === "user"),
    ...blocks.filter((block) => block.role !== "user"),
  ]);
  const start = items.findIndex(
    (item) => item.type !== "block" || item.block.role !== "user",
  );
  if (start < 0) return items;
  let end = -1;
  const boundary = yieldedAt(items);
  for (let index = start; index < items.length; index += 1) {
    const item = items[index];
    if (
      item.type !== "block"
        ? item.blocks.some(
            (block) => isToolBlock(block) || isThinkingBlock(block),
          )
        : isToolBlock(item.block) || (options?.live && isProseBlock(item.block))
    )
      end = index;
  }
  if (end < start) return items;

  const grouped: TurnItem[] = [];
  let work: Block[] = [];
  const flush = () => {
    if (work.length) grouped.push({ type: "activity", blocks: work });
    work = [];
  };
  items.forEach((item, index) => {
    if (
      index >= start &&
      index <= end &&
      !(item.type === "block" && followUpReplies.has(item.block.id)) &&
      !(boundary < items.length && index === boundary - 1) &&
      (item.type !== "block" ||
        isProseBlock(item.block) ||
        isToolBlock(item.block))
    ) {
      work.push(...(item.type === "block" ? [item.block] : item.blocks));
    } else {
      flush();
      grouped.push(item);
    }
  });
  flush();
  return grouped;
}

function withoutSupersededInitialThinking(blocks: Block[]): Block[] {
  let start = 0;
  while (
    start < blocks.length &&
    (blocks[start].role === "user" || blocks[start].role === "system")
  ) {
    start += 1;
  }

  let end = start;
  while (end < blocks.length && isThinkingBlock(blocks[end])) end += 1;
  if (end === start) return blocks;

  const following = blocks.slice(end);
  const proseIndex = following.findIndex(isProseBlock);
  if (proseIndex < 0) return blocks;
  const toolIndex = following.findIndex(isToolBlock);
  if (toolIndex >= 0 && toolIndex < proseIndex) return blocks;

  return [...blocks.slice(0, start), ...blocks.slice(end)];
}

export function initialThinkingIndex(items: TurnItem[]): number {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (
      item.type === "block" &&
      (item.block.role === "user" || item.block.role === "system")
    ) {
      continue;
    }
    if (
      item.type === "activity" &&
      item.blocks.length > 0 &&
      item.blocks.every(isThinkingBlock)
    ) {
      return index;
    }
    return -1;
  }
  return -1;
}

function isIgnoredTurnBlock(block: Block): boolean {
  if (block.role === "reasoning") return !block.text.trim();
  return block.role === "assistant" && !block.text.trim();
}

export function turnCopyText(blocks: Block[]): string {
  return blocks
    .filter(
      (block) =>
        block.role === "assistant" ||
        block.role === "tasks" ||
        block.role === "plan",
    )
    .map((block) => block.text.replace(/\r\n?/g, "\n").trim())
    .filter(Boolean)
    .join("\n\n");
}

export function lastActivityIndex(items: TurnItem[]): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index].type === "activity") return index;
  }
  return -1;
}

export function activityStillRunning(blocks: Block[]): boolean {
  return blocks.some(
    (block) =>
      (isToolBlock(block) &&
        !isHiddenTool(block) &&
        toolCallState(block) === "pending") ||
      needsApproval(block),
  );
}

export function hasRunningSubagent(blocks: Block[]): boolean {
  return blocks.some(
    (block) => isSubagentBlock(block) && toolCallState(block) === "pending",
  );
}

export function isSubagentBlock(block: Block): boolean {
  return (
    isToolBlock(block) &&
    !needsApproval(block) &&
    isAgentTool(block.tool?.kind, block.text || block.tool?.title)
  );
}

export function subagentBrief(block: Block): string {
  const name =
    block.agentRun?.name?.trim() ||
    (block.text || block.tool?.title || "").trim();
  const stripped = name
    .replace(/^(?:agent|task|subagent)\b[\s:·-]*/i, "")
    .trim();
  return stripped || "Subagent";
}

const MAX_SUBAGENT_NAME = 56;

export function subagentName(block: Block): string {
  const brief = subagentBrief(block);
  const sentence = (brief.match(/^[^.!?]*[.!?]?/)?.[0] ?? brief).trim();
  const name = sentence || brief;
  if (name.length <= MAX_SUBAGENT_NAME) return name;
  const cut = name.slice(0, MAX_SUBAGENT_NAME);
  const space = cut.lastIndexOf(" ");
  const trimmed = space > MAX_SUBAGENT_NAME / 2 ? cut.slice(0, space) : cut;
  return `${trimmed.replace(/[\s,;:]+$/, "")}\u2026`;
}

export function subagentModelName(block: Block): string | undefined {
  const id = block.agentRun?.model?.trim();
  if (!id || /^(?:auto|default|inherit|unspecified)$/i.test(id))
    return undefined;
  return (
    allModels().find((model) => model.id === id || model.nativeId === id)
      ?.name ?? id
  );
}

export function subagentReport(
  block: Block,
  detail = block.tool?.detail,
): string | undefined {
  if (toolCallState(block) === "pending") return undefined;
  return detail?.trim() || undefined;
}

export function subagentFailureSummary(blocks: Block[]): string | undefined {
  const failed = blocks.filter(
    (block) =>
      isToolBlock(block) &&
      isAgentTool(block.tool?.kind, block.text || block.tool?.title) &&
      toolCallState(block) === "rejected",
  ).length;
  if (failed === 0) return undefined;
  return failed === 1 ? "Subagent failed" : `${failed} subagents failed`;
}

export type ActivityWorkKind = "research" | "edit" | "run" | "agent" | "other";

export type ActivityPhaseKind = ActivityWorkKind | "think" | "note";

export type ActivityPhase = {
  id: string;
  kind: ActivityPhaseKind;
  headline?: Block;
  steps: Block[];
};

const WORK_KIND_ORDER: ActivityWorkKind[] = [
  "edit",
  "run",
  "agent",
  "research",
  "other",
];

export function toolCategory(block: Block): ActivityWorkKind {
  const kind = block.tool?.kind;
  const title = block.text || block.tool?.title;
  const preview = block.tool?.preview;
  const label = toolCallLabel(block);
  if (isAgentTool(kind, title)) return "agent";
  if (isEditTool(kind, title, preview)) return "edit";
  if (isSearchTool(kind, title, preview)) return "research";
  if (isReadTool(kind, title, preview)) return "research";
  if (/^(?:Edit|Write)\s+\S/i.test(label)) return "edit";
  if (/^(?:Read|List|Find)\b/i.test(label)) return "research";
  if (isExecuteTool(kind, title)) return "run";
  return "other";
}

export function buildActivityPhases(blocks: Block[]): ActivityPhase[] {
  const phases: ActivityPhase[] = [];
  let current: ActivityPhase | undefined;
  const counts = new Map<ActivityWorkKind, number>();

  const open = (kind: ActivityPhaseKind, headline?: Block) => {
    current = { id: headline?.id ?? "", kind, headline, steps: [] };
    counts.clear();
    phases.push(current);
    return current;
  };

  for (const block of blocks) {
    if (isThinkingBlock(block)) {
      if (!current) current = open("think");
      current.steps.push(block);
      if (!current.id) current.id = block.id;
      continue;
    }
    if (isProseBlock(block)) {
      const narrating = current?.kind === "think" || current?.kind === "note";
      if (!current || !narrating) {
        current = open("note", block);
      } else if (!current.headline) {
        current.headline = block;
        current.kind = "note";
      } else {
        current.steps.push(block);
      }
      continue;
    }
    if (block.role === "system") {
      if (!current) current = open("note");
      current.steps.push(block);
      if (!current.id) current.id = block.id;
      continue;
    }
    if (!current) current = open(toolCategory(block));
    current.steps.push(block);
    if (isToolBlock(block)) {
      const kind = toolCategory(block);
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      current.kind = dominantCountedWorkKind(counts) ?? current.kind;
    }
    if (!current.id) current.id = block.id;
  }

  return phases;
}

function dominantWorkKind(steps: Block[]): ActivityWorkKind | undefined {
  const counts = new Map<ActivityWorkKind, number>();
  for (const block of steps) {
    if (!isToolBlock(block)) continue;
    const kind = toolCategory(block);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return dominantCountedWorkKind(counts);
}

function dominantCountedWorkKind(
  counts: ReadonlyMap<ActivityWorkKind, number>,
): ActivityWorkKind | undefined {
  let best: ActivityWorkKind | undefined;
  for (const kind of WORK_KIND_ORDER) {
    const count = counts.get(kind) ?? 0;
    if (count > 0 && (!best || count > (counts.get(best) ?? 0))) best = kind;
  }
  return best;
}

type PhaseTally = {
  order: ActivityWorkKind[];
  reads: Set<string>;
  edits: Set<string>;
  searches: number;
  runs: number;
  background: number;
  backgroundLive: number;
  agents: number;
  others: number;
  notes: number;
};

function tallySteps(steps: Block[]): PhaseTally {
  const tally: PhaseTally = {
    order: [],
    reads: new Set(),
    edits: new Set(),
    searches: 0,
    runs: 0,
    background: 0,
    backgroundLive: 0,
    agents: 0,
    others: 0,
    notes: 0,
  };
  for (const block of steps) {
    if (block.interjection) {
      tally.notes += 1;
      continue;
    }
    if (!isToolBlock(block)) continue;
    const kind = block.tool?.kind;
    const title = block.text || block.tool?.title;
    const preview = block.tool?.preview;
    const label = toolCallLabel(block);
    const labelledTarget = label.match(
      /^(?:Read|List|Edit|Write)\s+(.+)$/i,
    )?.[1];
    const target =
      preview?.path ?? preview?.fileName ?? labelledTarget ?? block.id;
    const category = toolCategory(block);
    if (!tally.order.includes(category)) tally.order.push(category);
    switch (category) {
      case "edit":
        tally.edits.add(target);
        break;
      case "agent":
        tally.agents += 1;
        break;
      case "run":
        if (block.tool?.background) {
          tally.background += 1;
          if (toolCallState(block) === "pending") tally.backgroundLive += 1;
        } else tally.runs += 1;
        break;
      case "research":
        if (/^Find\b/i.test(label) || isSearchTool(kind, title, preview)) {
          tally.searches += 1;
        } else tally.reads.add(target);
        break;
      default:
        tally.others += 1;
    }
  }
  return tally;
}

function fileLabel(paths: Set<string>): string {
  const [first] = paths;
  if (paths.size === 1 && first) return leafName(first) || first;
  return `${paths.size} files`;
}

function workSummary(
  kind: ActivityWorkKind,
  tally: PhaseTally,
  live: boolean,
): string {
  switch (kind) {
    case "edit":
      return `${live ? "Editing" : "Edited"} ${fileLabel(tally.edits)}`;
    case "research":
      if (tally.reads.size > 0 && tally.searches === 0) {
        return `${live ? "Reading" : "Read"} ${fileLabel(tally.reads)}`;
      }
      if (tally.reads.size === 0) {
        return live ? "Searching the project" : "Searched the project";
      }
      return live ? "Exploring the project" : "Explored the project";
    case "run":
      if (tally.backgroundLive > 0) return "Running in background";
      if (tally.runs === 0 && tally.background > 0) {
        return "Finished in background";
      }
      return tally.runs === 1
        ? live
          ? "Running a command"
          : "Ran a command"
        : `${live ? "Running" : "Ran"} ${tally.runs} commands`;
    case "agent":
      return tally.agents === 1
        ? live
          ? "Running a subagent"
          : "Ran a subagent"
        : `${live ? "Running" : "Ran"} ${tally.agents} subagents`;
    default:
      return tally.others === 1
        ? live
          ? "Running a tool"
          : "Ran a tool"
        : `${live ? "Running" : "Ran"} ${tally.others} tools`;
  }
}

function currentWorkKind(steps: Block[]): ActivityWorkKind | undefined {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    if (isToolBlock(steps[index])) return toolCategory(steps[index]);
  }
  return undefined;
}

export function workSummaryLine(steps: Block[], live = false): string {
  const appSummary = vibegridWorkSummary(steps, live);
  if (appSummary) return appSummary;
  const tally = tallySteps(steps);
  const notes =
    tally.notes === 1
      ? "1 note"
      : tally.notes > 1
        ? `${tally.notes} notes`
        : "";
  if (tally.order.length === 0) {
    if (notes) return notes;
    if (steps.length > 0 && steps.every(isStatusStep)) return "Status update";
    return live ? "Thinking" : "Thought";
  }
  const running = live ? currentWorkKind(steps) : undefined;
  return [
    ...tally.order.map((kind) => workSummary(kind, tally, kind === running)),
    ...(notes ? [notes] : []),
  ].join(" · ");
}

export function workKind(steps: Block[]): ActivityPhaseKind {
  return (
    dominantWorkKind(steps) ??
    (steps.some((block) => block.interjection) ||
    (steps.length > 0 && steps.every(isStatusStep))
      ? "note"
      : "think")
  );
}

export function activityPhaseTitle(phase: ActivityPhase, live = false): string {
  const failure = subagentFailureSummary(phase.steps);
  if (failure) return failure;
  if (phase.headline) {
    const summary = proseSummary(phase.headline.text);
    if (hasReadableText(summary)) return summary;
    if (!summary)
      return phase.headline.role === "reasoning" ? "Thinking" : "Working";
  }
  return workSummaryLine(phase.steps, live);
}

export type WorkFold = { start: number; end: number };

export function foldableWork(items: TurnItem[]): WorkFold | undefined {
  let end = -1;
  let answered = false;
  for (let index = yieldedAt(items) - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.type === "activity") {
      if (answered && isFoldableItem(item)) {
        end = index;
        break;
      }
      continue;
    }
    if (item.type === "block" && isProseBlock(item.block)) answered = true;
  }
  if (end < 0) return undefined;
  let start = end;
  while (start > 0 && isFoldableItem(items[start - 1])) start -= 1;
  return { start, end };
}

function yieldedAt(items: TurnItem[]): number {
  const index = items.findIndex((item, at) => {
    const before = items[at - 1];
    return (
      item.type === "activity" &&
      item.blocks.some((block) => !!block.tool?.background) &&
      before?.type === "block" &&
      isProseBlock(before.block)
    );
  });
  return index < 0 ? items.length : index;
}

function isFoldableItem(item: TurnItem): boolean {
  if (item.type === "subagents") return true;
  return item.type === "activity"
    ? !item.blocks.some(needsApproval)
    : isProseBlock(item.block);
}

export function firstFoldableIndex(items: TurnItem[]): number {
  return items.findIndex(isFoldableItem);
}

export function foldedBlocks(items: TurnItem[], fold: WorkFold): Block[] {
  return items.slice(fold.start, fold.end + 1).flatMap((item) =>
    item.type === "block"
      ? [item.block]
      :
        item.type === "subagents"
        ? []
        : item.blocks,
  );
}

export function nestedScrollAbsorbsWheel(
  el: { scrollTop: number; scrollHeight: number; clientHeight: number },
  deltaY: number,
): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const atTop = el.scrollTop <= 0;
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  return (deltaY < 0 && !atTop) || (deltaY > 0 && !atBottom);
}
