// Adapted from a reference implementation of openSubagentThread.logic.ts (PR #2116, SYN-142) onto
// VibeGrid's n-ary split tree. Decides where a delegated run opens. A subagent
// never replaces the surface that launched it: it opens as the right pane of a
// split beside its launcher (the parent session, or the subagent above it when
// nested), and opening a sibling swaps that pane. With no room for another
// column, a launcher's child opens under it, and otherwise the pane beside the
// launcher takes it. Runs already on screen get focus; anything that is not a
// subagent keeps plain navigation.
//
// VibeGrid subagents are not sessions: a run is `agentRun` metadata on the
// parent's Agent tool block, identified by `subagent:<parentSessionId>:<blockId>`
// (see subagentTabKey in layout.ts). The pane that shows one is a read-only
// SubagentTabSource tab, live only.
//
// Geometry adaptation: VibeGrid's binary tree caps subdivision at depth < 2 and
// only nests perpendicular splits. VibeGrid groups are n-ary, so the depth cap
// becomes a MIN_SIZE check on the leaf's rect (each half must keep at least
// MIN_SIZE of the tab), and the planner still nests perpendicular rather than
// stacking columns into a same-direction group.
import {
  MIN_SIZE,
  layoutLeaves,
  leafIds,
  subagentTabKey,
  type LayoutNode,
  type SplitDir,
  type WorkspaceTab,
} from "./layout";

/** What a subagent pane (or a target key) resolves to. */
export interface SubagentBesideLink {
  /** The session whose transcript holds the Agent block. */
  readonly parentSessionId: string;
  /** The Agent block whose agentRun the pane shows. */
  readonly sourceBlockId: string;
  /**
   * Its launcher: the parent session, or for a nested spawn the subagent that
   * launched it (a subagent key). Absent means the parent launched it.
   */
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
      /** The full-width tab to split, or null when the host is not open yet. */
      tabId: string | null;
      /** The launcher that goes on the left: a session id or a subagent key. */
      sourceSessionId: string;
      targetKey: string;
    };

/** The launcher of a run: its source first, so nested spawns keep their parent. */
function launcherOf(link: SubagentBesideLink): string {
  return link.sourceSessionId ?? link.parentSessionId;
}

type SplitNode = Extract<LayoutNode, { type: "split" }>;

/** The group whose direct child is this leaf, if any. */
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

/**
 * Whether the leaf can take a child in `dir`: both halves keep MIN_SIZE of the
 * tab, and the split nests perpendicular to the leaf's group (a same-direction
 * group already divides that axis; the planner does not stack columns).
 */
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

/** The leaf's neighbor in its group: the next child, else the previous one. */
function siblingNode(layout: LayoutNode, leafId: string): LayoutNode | null {
  const parent = parentGroup(layout, leafId);
  if (!parent) return null;
  const index = parent.children.findIndex(
    (child) => child.type === "leaf" && child.id === leafId,
  );
  return parent.children[index + 1] ?? parent.children[index - 1] ?? null;
}

export function resolveSubagentBesidePlan(input: {
  /** The run to open, as `subagent:<parentSessionId>:<blockId>`. */
  targetKey: string;
  /**
   * The surface whose transcript asked to open it: the owning session id, or
   * a subagent key when a subagent pane asked. Null when unknown.
   */
  hostSessionId: string | null;
  /** The workspace tab on screen, if the host is open in one. */
  tab: WorkspaceTab | null;
  /**
   * Resolves a subagent key to its link, and an on-screen leaf id to the link
   * of the subagent pane it shows. Anything else (sessions, files, terminals)
   * resolves to null.
   */
  readLink: (key: string) => SubagentBesideLink | null;
}): SubagentBesidePlan {
  const { targetKey, hostSessionId, tab, readLink } = input;
  const navigate: SubagentBesidePlan = { kind: "navigate", targetKey };
  const leaves = tab ? leafIds(tab.layout) : [];
  // What a leaf shows: a subagent pane's key, else its own id (a session leaf
  // is its session id; file and terminal panes never match a host or target).
  const identityOf = (leafId: string): string => {
    const link = readLink(leafId);
    return link ? subagentTabKey(link.parentSessionId, link.sourceBlockId) : leafId;
  };
  const targetLeaf = leaves.find((leafId) => identityOf(leafId) === targetKey);
  if (tab && targetLeaf) {
    return { kind: "focus-pane", tabId: tab.id, paneId: targetLeaf, targetKey };
  }

  const target = readLink(targetKey);
  // Only subagents open beside their launcher; parent rows, links and other
  // surfaces keep the usual navigation.
  if (!target) return navigate;
  const isSubagent = (key: string | null) => key !== null && readLink(key) !== null;
  // Opened from the surface that launched it: that surface must stay on screen.
  const hostLaunchedTarget =
    hostSessionId !== null && launcherOf(target) === hostSessionId;

  if (tab && tab.layout.type === "split") {
    const layout = tab.layout;
    const hostLeaf =
      leaves.find((leafId) => identityOf(leafId) === hostSessionId) ?? null;
    // Another subagent pane is the subagent slot: swap it rather than stacking
    // panes. A subagent pane opening a sibling is itself the slot, but never
    // when it launched the target.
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
    // Nested launches and an already divided neighboring column use the space
    // below the launcher. A root chat with a single neighbor uses that pane.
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
    // A nested run cannot replace the parent chat when its own tiny pane and
    // the parent already fill the tab. Keep both visible and open a fresh tab.
    if (hostLaunchedTarget && isSubagent(hostLeaf)) {
      return {
        kind: "create-split",
        tabId: null,
        sourceSessionId: hostSessionId!,
        targetKey,
      };
    }
    // No room for another column: the pane beside the launcher takes the
    // subagent, so the launcher itself always stays on screen.
    if (sibling?.type === "leaf") {
      return { kind: "replace-pane", tabId: tab.id, paneId: sibling.id, targetKey };
    }
    return navigate;
  }

  // Full width (no tab, or a single-leaf tab): the launcher goes on the left.
  // From a subagent opened full-width that did not launch the target (a
  // sibling), that is its parent.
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

// --- request bus -----------------------------------------------------------
// The transcript's "Open beside" action lives deep inside pooled transcripts;
// a module-level request (the transcriptJump pattern) reaches the App executor
// without prop-drilling through the pane tree. The planner above stays pure.

export type SubagentBesideRequest = {
  /** The session whose transcript asked (the run's parent today). */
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