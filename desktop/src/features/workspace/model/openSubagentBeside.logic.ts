import {
  MIN_SIZE,
  layoutLeaves,
  leafIds,
  subagentTabKey,
  type LayoutNode,
  type SplitDir,
  type WorkspaceTab,
} from "./layout";

export interface SubagentBesideLink {
  readonly parentSessionId: string;
  readonly sourceBlockId: string;
  readonly sourceSessionId?: string | null;
}

export type SubagentBesidePlan =
  | { kind: "navigate"; targetKey: string }
  | { kind: "focus-pane"; tabId: string; paneId: string; targetKey: string }
  | { kind: "replace-pane"; tabId: string; paneId: string; targetKey: string }
  | {
      kind: "split-pane";
      tabId: string;
      paneId: string;
      dir: SplitDir;
      targetKey: string;
    }
  | {
      kind: "create-split";
      tabId: string | null;
      sourceSessionId: string;
      targetKey: string;
    };

function launcherOf(link: SubagentBesideLink): string {
  return link.sourceSessionId ?? link.parentSessionId;
}

type SplitNode = Extract<LayoutNode, { type: "split" }>;

function parentGroup(node: LayoutNode, leafId: string): SplitNode | null {
  if (node.type === "leaf") return null;
  if (node.children.some((child) => child.type === "leaf" && child.id === leafId)) {
    return node;
  }
  for (const child of node.children) {
    const found = parentGroup(child, leafId);
    if (found) return found;
  }
  return null;
}

function canSubdivide(
  layout: LayoutNode,
  leafId: string,
  dir: SplitDir,
): boolean {
  const leaf = layoutLeaves(layout).find((entry) => entry.id === leafId);
  if (!leaf) return false;
  const size = dir === "right" ? leaf.rect.w : leaf.rect.h;
  if (size / 2 < MIN_SIZE) return false;
  const parent = parentGroup(layout, leafId);
  return !parent || parent.dir !== dir;
}

function siblingNode(layout: LayoutNode, leafId: string): LayoutNode | null {
  const parent = parentGroup(layout, leafId);
  if (!parent) return null;
  const index = parent.children.findIndex(
    (child) => child.type === "leaf" && child.id === leafId,
  );
  return parent.children[index + 1] ?? parent.children[index - 1] ?? null;
}

export function resolveSubagentBesidePlan(input: {
  targetKey: string;
  hostSessionId: string | null;
  tab: WorkspaceTab | null;
  readLink: (key: string) => SubagentBesideLink | null;
}): SubagentBesidePlan {
  const { targetKey, hostSessionId, tab, readLink } = input;
  const navigate: SubagentBesidePlan = { kind: "navigate", targetKey };
  const leaves = tab ? leafIds(tab.layout) : [];
  const identityOf = (leafId: string): string => {
    const link = readLink(leafId);
    return link ? subagentTabKey(link.parentSessionId, link.sourceBlockId) : leafId;
  };
  const targetLeaf = leaves.find((leafId) => identityOf(leafId) === targetKey);
  if (tab && targetLeaf) {
    return { kind: "focus-pane", tabId: tab.id, paneId: targetLeaf, targetKey };
  }

  const target = readLink(targetKey);
  if (!target) return navigate;
  const isSubagent = (key: string | null) => key !== null && readLink(key) !== null;
  const hostLaunchedTarget =
    hostSessionId !== null && launcherOf(target) === hostSessionId;

  if (tab && tab.layout.type === "split") {
    const layout = tab.layout;
    const hostLeaf =
      leaves.find((leafId) => identityOf(leafId) === hostSessionId) ?? null;
    const subagentLeaf =
      (hostLeaf && !hostLaunchedTarget && isSubagent(hostLeaf) ? hostLeaf : null) ??
      leaves.find((leafId) => leafId !== hostLeaf && isSubagent(leafId)) ??
      null;
    if (subagentLeaf) {
      return { kind: "replace-pane", tabId: tab.id, paneId: subagentLeaf, targetKey };
    }
    if (!hostLeaf) return navigate;
    if (canSubdivide(layout, hostLeaf, "right")) {
      return {
        kind: "split-pane",
        tabId: tab.id,
        paneId: hostLeaf,
        dir: "right",
        targetKey,
      };
    }
    const sibling = siblingNode(layout, hostLeaf);
    if (
      hostLaunchedTarget &&
      (isSubagent(hostLeaf) || sibling?.type === "split") &&
      canSubdivide(layout, hostLeaf, "down")
    ) {
      return {
        kind: "split-pane",
        tabId: tab.id,
        paneId: hostLeaf,
        dir: "down",
        targetKey,
      };
    }
    if (hostLaunchedTarget && isSubagent(hostLeaf)) {
      return {
        kind: "create-split",
        tabId: null,
        sourceSessionId: hostSessionId!,
        targetKey,
      };
    }
    if (sibling?.type === "leaf") {
      return { kind: "replace-pane", tabId: tab.id, paneId: sibling.id, targetKey };
    }
    return navigate;
  }

  const host = hostSessionId ? readLink(hostSessionId) : null;
  const sourceSessionId = hostLaunchedTarget
    ? hostSessionId
    : (host?.parentSessionId ?? hostSessionId);
  if (!sourceSessionId || sourceSessionId === targetKey) return navigate;
  return {
    kind: "create-split",
    tabId: tab?.id ?? null,
    sourceSessionId,
    targetKey,
  };
}

export type SubagentBesideRequest = {
  hostSessionId: string;
  parentSessionId: string;
  blockId: string;
  token: number;
};

let pendingRequest: SubagentBesideRequest | null = null;
const requestListeners = new Set<() => void>();

function emitRequest() {
  for (const listener of requestListeners) listener();
}

export function requestSubagentBeside(request: {
  hostSessionId: string;
  parentSessionId: string;
  blockId: string;
}): void {
  pendingRequest = { ...request, token: (pendingRequest?.token ?? 0) + 1 };
  emitRequest();
}

export function subscribeSubagentBeside(listener: () => void): () => void {
  requestListeners.add(listener);
  return () => requestListeners.delete(listener);
}

export function peekSubagentBeside(): SubagentBesideRequest | null {
  return pendingRequest;
}

export function clearSubagentBeside(token: number): void {
  if (pendingRequest?.token !== token) return;
  pendingRequest = null;
  emitRequest();
}