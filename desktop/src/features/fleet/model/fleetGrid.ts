import {
  firstLeafId,
  leaf,
  newTerminalFile,
  removePane,
  type LayoutNode,
  type SplitDir,
  type WorkspaceTab,
} from "../../workspace/model/layout";
import {
  HARNESS_TITLE,
  newSession,
  type HarnessId,
  type Session,
} from "../../sessions/model/session";
import { loadProjectProviderSettings } from "../../sessions/model/projectProviders";
import { validateFleetPaneCount, type FleetConfig } from "./fleetTypes";

/**
 * Fleet grid planning over the workspace split tree. The tree groups
 * same-direction splits (n-ary children with normalized sizes), so a grid is
 * one outer split per axis rather than a binary tree: columns run across
 * (dir "right") and panes stack inside a column (dir "down").
 */

export type FleetGridPlan = {
  /** Complete tree, ready for a single tab commit. */
  layout: LayoutNode;
  /** Leaf ids in visual order: columns left to right, top to bottom. */
  leafIds: string[];
};

function equalSizes(n: number): number[] {
  return Array.from({ length: n }, () => 1 / n);
}

/**
 * Plan a balanced grid for `count` panes in one pass: 4 -> 2x2, 16 -> 4x4,
 * 7 -> 3+2+2. Column widths are proportional to their pane counts so every
 * pane gets as close to an equal area share as the count allows. Split nodes
 * get ids from `makeId` because panes are pre-allocated before the tree
 * commits: each leaf id becomes a managed Session id in the same state commit.
 */
export function planFleetTree(
  count: number,
  makeId: () => string,
): FleetGridPlan {
  validateFleetPaneCount(count);
  const leafIds = Array.from({ length: count }, () => makeId());
  if (count === 1) return { layout: leaf(leafIds[0]), leafIds };

  const cols = Math.ceil(Math.sqrt(count));
  const base = Math.floor(count / cols);
  const extra = count % cols;

  let next = 0;
  const columns: LayoutNode[] = [];
  const heights: number[] = [];
  for (let col = 0; col < cols; col += 1) {
    const height = base + (col < extra ? 1 : 0);
    const ids = leafIds.slice(next, next + height);
    next += height;
    heights.push(height);
    columns.push(
      height === 1
        ? leaf(ids[0])
        : {
            type: "split",
            id: makeId(),
            dir: "down",
            children: ids.map((paneId) => leaf(paneId)),
            sizes: equalSizes(height),
          },
    );
  }

  return {
    layout: {
      type: "split",
      id: makeId(),
      dir: "right",
      children: columns,
      // Proportional widths keep pane areas equal: a 3+2+2 grid gives the
      // taller columns more width, not more cramped panes.
      sizes: heights.map((height) => height / count),
    },
    leafIds,
  };
}

export type ManagedFleetPlan = {
  tab: WorkspaceTab;
  sessions: Session[];
  config: FleetConfig;
};

/** Create blank managed conversations; providers start on each first prompt. */
export function createManagedFleet({
  harnessId,
  cwd,
  paneCount,
  autonomous,
  providerAccountId,
  makeId = () => crypto.randomUUID(),
}: {
  harnessId: HarnessId;
  cwd: string;
  paneCount: number;
  autonomous: boolean;
  providerAccountId?: string;
  makeId?: () => string;
}): ManagedFleetPlan {
  const plan = planFleetTree(paneCount, makeId);
  const launchGroupId = makeId();
  const project = loadProjectProviderSettings(cwd);
  const projectModel =
    project.models?.[harnessId] ??
    (project.defaultHarness === harnessId ? project.defaultModel : undefined);
  const sessions = plan.leafIds.map((paneId, paneIndex) => {
    const session = newSession(
      harnessId,
      cwd,
      projectModel,
      autonomous ? "full-access" : "supervised",
    );
    return {
      ...session,
      id: paneId,
      title: `${HARNESS_TITLE[harnessId]} ${paneIndex + 1}`,
      ...(providerAccountId ? { providerAccountId } : {}),
      fleet: { launchGroupId, paneIndex, autonomous },
    };
  });
  return {
    tab: {
      kind: "session",
      id: makeId(),
      layout: plan.layout,
      focusedId: plan.leafIds[0],
      browserPanes: [],
      editorPanes: [],
      terminalPanes: [],
    },
    sessions,
    config: {
      launchGroupId,
      harnessId,
      autonomous,
      panes: sessions.map((session) => ({ paneId: session.id, cwd })),
    },
  };
}

/** Allocate a terminal in every slot before mounting the fleet tab. */
export function createTerminalFleet({
  harnessId,
  cwd,
  paneCount,
  autonomous,
  resumeSession,
}: Pick<FleetConfig, "harnessId" | "autonomous"> & {
  cwd: string;
  paneCount: number;
  resumeSession?: { id: string; title: string };
}): { tab: WorkspaceTab; config: FleetConfig } {
  const makeId = () => crypto.randomUUID();
  const plan = planFleetTree(paneCount, makeId);
  const terminalPanes = plan.leafIds.map((paneId, index) => {
    const file = newTerminalFile(
      cwd,
      resumeSession?.title ?? `${HARNESS_TITLE[harnessId]} ${index + 1}`,
    );
    return {
      id: paneId,
      files: [
        {
          ...file,
          terminalAgentSessionId: resumeSession?.id ?? file.id,
          terminalHarness: harnessId,
        },
      ],
      activeFileId: file.id,
    };
  });
  return {
    tab: {
      kind: "session",
      id: makeId(),
      layout: plan.layout,
      focusedId: plan.leafIds[0],
      browserPanes: [],
      editorPanes: [],
      terminalPanes,
    },
    config: {
      launchGroupId: makeId(),
      harnessId,
      autonomous,
      terminal: true,
      panes: terminalPanes.map((pane) => ({
        paneId: pane.activeFileId,
        cwd,
        title: pane.files[0].path,
      })),
    },
  };
}

export function terminalFileIds(tab: WorkspaceTab): string[] {
  return (tab.terminalPanes ?? []).flatMap((pane) =>
    pane.files.map((file) => file.id),
  );
}

/** Remove only the fleet's terminals when its panes have been moved or joined. */
export function removeFleetTerminals(
  tab: WorkspaceTab,
  fileIds: ReadonlySet<string>,
): WorkspaceTab | null {
  let layout: LayoutNode | null = tab.layout;
  let focusedId = tab.focusedId;
  const terminalPanes = tab.terminalPanes.flatMap((pane) => {
    const files = pane.files.filter((file) => !fileIds.has(file.id));
    if (files.length === pane.files.length) return [pane];
    if (files.length === 0) {
      if (layout) layout = removePane(layout, pane.id);
      return [];
    }
    const activeFileId = files.some((file) => file.id === pane.activeFileId)
      ? pane.activeFileId
      : files[0].id;
    return [{ ...pane, files, activeFileId }];
  });
  if (!layout) return null;
  if (
    !terminalPanes.some((pane) => pane.id === focusedId) &&
    tab.terminalPanes.some((pane) => pane.id === focusedId)
  ) {
    focusedId = firstLeafId(layout);
  }
  return { ...tab, layout, focusedId, terminalPanes };
}

export type FleetSplitTarget = {
  leafId: string;
  dir: SplitDir;
};

type FleetSplitCandidate = {
  leafId: string;
  area: number;
  depth: number;
  parentDir: SplitDir;
};

/**
 * Pick the next leaf to split when growing an existing grid one pane at a
 * time: the largest-area leaf, split perpendicular to its parent's axis.
 * Equal-area ties go to the shallower leaf, which grows the shorter column
 * and keeps the grid as balanced as the count allows (2x2 grows to 3+2, not
 * 4+1). Single-leaf roots split right, matching cmd-d.
 */
export function selectNextSplitTarget(
  root: LayoutNode | null,
): FleetSplitTarget | null {
  // removePane collapses fully-closed trees to null; growing nothing is a no-op.
  if (!root) return null;
  if (root.type === "leaf") return { leafId: root.id, dir: "right" };

  const AREA_EPSILON = 1e-9;

  const better = (next: FleetSplitCandidate, best: FleetSplitCandidate) =>
    next.area > best.area + AREA_EPSILON ||
    (next.area >= best.area - AREA_EPSILON && next.depth < best.depth);

  const bestLeaf = (
    node: LayoutNode,
    area: number,
    depth: number,
    parentDir: SplitDir,
  ): FleetSplitCandidate | null => {
    if (node.type === "leaf") {
      return { leafId: node.id, area, depth, parentDir };
    }
    let best: FleetSplitCandidate | null = null;
    for (let i = 0; i < node.children.length; i += 1) {
      const size = node.sizes[i] ?? 1 / node.children.length;
      const candidate = bestLeaf(
        node.children[i],
        area * size,
        depth + 1,
        node.dir,
      );
      if (candidate && (!best || better(candidate, best))) best = candidate;
    }
    return best;
  };

  const found = bestLeaf(root, 1, 0, "right");
  if (!found) return null;
  return {
    leafId: found.leafId,
    dir: found.parentDir === "right" ? "down" : "right",
  };
}
