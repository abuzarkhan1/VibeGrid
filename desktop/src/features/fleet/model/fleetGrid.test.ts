// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { LayoutNode } from "../../workspace/model/layout";
import {
  setProjectDefaultModel,
  setProjectDefaultProvider,
} from "../../sessions/model/projectProviders";
import {
  createManagedFleet,
  createTerminalFleet,
  planFleetTree,
  selectNextSplitTarget,
} from "./fleetGrid";

type SplitNode = Extract<LayoutNode, { type: "split" }>;

let seq = 0;
const makeId = () => `id-${(seq += 1)}`;

function leafIds(node: LayoutNode): string[] {
  if (node.type === "leaf") return [node.id];
  return node.children.flatMap(leafIds);
}

function splitNodes(node: LayoutNode): SplitNode[] {
  if (node.type === "leaf") return [];
  return [node, ...node.children.flatMap(splitNodes)];
}

describe("planFleetTree", () => {
  it("returns a single leaf for one pane", () => {
    seq = 0;
    const plan = planFleetTree(1, makeId);
    expect(plan.layout).toEqual({ type: "leaf", id: "id-1" });
    expect(plan.leafIds).toEqual(["id-1"]);
  });

  it("plans a 2x2 grid for four panes", () => {
    seq = 0;
    const plan = planFleetTree(4, makeId);
    const root = plan.layout;
    if (root.type !== "split") throw new Error("expected split root");
    expect(root.dir).toBe("right");
    expect(root.children).toHaveLength(2);
    for (const column of root.children) {
      if (column.type !== "split") throw new Error("expected column split");
      expect(column.dir).toBe("down");
      expect(column.children).toHaveLength(2);
    }
    expect(plan.leafIds).toHaveLength(4);
    expect(new Set(plan.leafIds).size).toBe(4);
  });

  it("plans a 4x4 grid for sixteen panes", () => {
    seq = 0;
    const plan = planFleetTree(16, makeId);
    const root = plan.layout;
    if (root.type !== "split") throw new Error("expected split root");
    expect(root.children).toHaveLength(4);
    for (const column of root.children) {
      if (column.type !== "split") throw new Error("expected column split");
      expect(column.children).toHaveLength(4);
    }
    expect(plan.leafIds).toHaveLength(16);
  });

  it("balances seven panes into 3+2+2 with proportional widths", () => {
    seq = 0;
    const plan = planFleetTree(7, makeId);
    const root = plan.layout;
    if (root.type !== "split") throw new Error("expected split root");
    expect(
      root.children.map((child) =>
        child.type === "split" ? child.children.length : 1,
      ),
    ).toEqual([3, 2, 2]);
    expect(root.sizes).toEqual([3 / 7, 2 / 7, 2 / 7]);
  });

  it("keeps every split normalized and every leaf unique for 1..16 panes", () => {
    for (let count = 1; count <= 16; count += 1) {
      seq = 0;
      const plan = planFleetTree(count, makeId);
      expect(leafIds(plan.layout)).toHaveLength(count);
      expect(new Set(plan.leafIds).size).toBe(count);
      for (const split of splitNodes(plan.layout)) {
        const total = split.sizes.reduce((sum, size) => sum + size, 0);
        expect(total).toBeCloseTo(1, 9);
      }
    }
  });

  it("rejects counts outside 1..16", () => {
    expect(() => planFleetTree(0, makeId)).toThrow("Choose 1 to 16");
    expect(() => planFleetTree(17, makeId)).toThrow("Choose 1 to 16");
    expect(() => planFleetTree(2.5, makeId)).toThrow("Choose 1 to 16");
  });
});

describe("createManagedFleet", () => {
  it("creates one persistent managed session per layout leaf", () => {
    seq = 0;
    const managed = createManagedFleet({
      harnessId: "claude",
      cwd: "/repo",
      paneCount: 4,
      autonomous: true,
      providerAccountId: "work",
      makeId: makeId,
    });
    expect(managed.sessions).toHaveLength(4);
    expect(managed.sessions.map((session) => session.id)).toEqual(
      leafIds(managed.tab.layout),
    );
    expect(managed.tab.editorPanes).toEqual([]);
    expect(managed.tab.terminalPanes).toEqual([]);
    expect(managed.tab.browserPanes).toEqual([]);
    for (const [paneIndex, session] of managed.sessions.entries()) {
      expect(session.blocks).toEqual([]);
      expect(session.busy).toBeUndefined();
      expect(session.providerSessionId).toBeUndefined();
      expect(session.providerAccountId).toBe("work");
      expect(session.runtimeMode).toBe("full-access");
      expect(session.fleet).toEqual({
        launchGroupId: managed.config.launchGroupId,
        paneIndex,
        autonomous: true,
      });
    }
  });

  it("starts non-autonomous fleets supervised", () => {
    const managed = createManagedFleet({
      harnessId: "codex",
      cwd: "/repo",
      paneCount: 1,
      autonomous: false,
    });
    expect(managed.sessions[0]?.runtimeMode).toBe("supervised");
    expect(managed.sessions[0]?.fleet?.autonomous).toBe(false);
  });

  it("applies the chosen harness's project model without changing harnesses", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    });
    try {
      setProjectDefaultProvider("/repo", "codex", "codex:gpt-5.6-sol");
      setProjectDefaultModel("/repo", "claude", "claude:haiku-4.5");
      const managed = createManagedFleet({
        harnessId: "claude",
        cwd: "/repo",
        paneCount: 2,
        autonomous: false,
        providerAccountId: "work",
      });
      for (const session of managed.sessions) {
        expect(session.harness).toBe("claude");
        expect(session.model).toBe("claude:haiku-4.5");
        expect(session.providerAccountId).toBe("work");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("selectNextSplitTarget", () => {
  it("splits a lone leaf right, matching cmd-d", () => {
    expect(selectNextSplitTarget({ type: "leaf", id: "only" })).toEqual({
      leafId: "only",
      dir: "right",
    });
  });

  it("grows a 3-pane grid in the short column to stay balanced", () => {
    seq = 0;
    const plan = planFleetTree(3, makeId);
    // Columns: [id-1, id-2] (2/3 wide) and [id-3] (1/3 wide). All leaves tie
    // on area, so the shallower leaf in the short column wins and the split
    // runs down, perpendicular to the right-split root.
    expect(selectNextSplitTarget(plan.layout)).toEqual({
      leafId: "id-3",
      dir: "down",
    });
  });

  it("grows a 2x2 grid by nesting a right split inside a column", () => {
    seq = 0;
    const plan = planFleetTree(4, makeId);
    const target = selectNextSplitTarget(plan.layout);
    expect(target?.dir).toBe("right");
    expect(plan.leafIds).toContain(target?.leafId);
  });

  it("grows a 4x4 grid in the largest-area leaf", () => {
    seq = 0;
    const plan = planFleetTree(16, makeId);
    const target = selectNextSplitTarget(plan.layout);
    expect(target?.dir).toBe("right");
    expect(plan.leafIds).toContain(target?.leafId);
  });

  it("is a no-op on a collapsed tree", () => {
    expect(selectNextSplitTarget(null)).toBeNull();
  });
});


describe("terminal fleet provider identity", () => {
  it.each(["kimi", "commandcode"] as const)("keeps %s on each terminal tab", (harnessId) => {
    const { tab } = createTerminalFleet({ harnessId, cwd: "/repo", paneCount: 2, autonomous: false });
    expect(tab.terminalPanes.map((pane) => pane.files[0].terminalHarness)).toEqual([harnessId, harnessId]);
  });
});
