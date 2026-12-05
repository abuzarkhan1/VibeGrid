import { describe, expect, it } from "vitest";
import {
  leaf,
  newEditorPane,
  newSubagentTab,
  subagentTabKey,
  type EditorPane,
  type LayoutNode,
  type WorkspaceTab,
} from "./layout";
import {
  clearSubagentBeside,
  peekSubagentBeside,
  requestSubagentBeside,
  resolveSubagentBesidePlan,
  subscribeSubagentBeside,
  type SubagentBesideLink,
} from "./openSubagentBeside.logic";

const childA = subagentTabKey("parent", "block-a");
const childB = subagentTabKey("parent", "block-b");
// Launched by child-a: a nested subagent of the same parent.
const grandchild = subagentTabKey("parent", "block-g");

const links: Record<string, SubagentBesideLink> = {
  [childA]: { parentSessionId: "parent", sourceBlockId: "block-a" },
  [childB]: { parentSessionId: "parent", sourceBlockId: "block-b" },
  [grandchild]: {
    parentSessionId: "parent",
    sourceBlockId: "block-g",
    sourceSessionId: childA,
  },
  // On-screen leaves showing those runs.
  "pane-a": { parentSessionId: "parent", sourceBlockId: "block-a" },
  "pane-b": { parentSessionId: "parent", sourceBlockId: "block-b" },
};
const readLink = (key: string) => links[key] ?? null;

const split = (
  dir: "right" | "down",
  children: LayoutNode[],
  sizes?: number[],
): LayoutNode => ({
  type: "split",
  id: `split-${dir}-${children.length}`,
  dir,
  children,
  sizes: sizes ?? children.map(() => 1 / children.length),
});

const subagentPane = (id: string, key: string): EditorPane => {
  const [parentSessionId, blockId] = key.slice("subagent:".length).split(":");
  const pane = newEditorPane(newSubagentTab("Run", "/repo", { parentSessionId, blockId }));
  return { ...pane, id };
};

const tabWith = (layout: LayoutNode, editorPanes: EditorPane[] = []): WorkspaceTab => ({
  kind: "session",
  id: "tab",
  layout,
  focusedId: layout.type === "leaf" ? layout.id : "parent",
  editorPanes,
  terminalPanes: [],
  browserPanes: [],
});

describe("resolveSubagentBesidePlan", () => {
  it("opens a subagent in a split to the right of its full-width parent", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: tabWith(leaf("parent")),
        readLink,
      }),
    ).toEqual({
      kind: "create-split",
      tabId: "tab",
      sourceSessionId: "parent",
      targetKey: childA,
    });
  });

  it("puts the parent back on the left when opened from a full-width subagent", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childB,
        hostSessionId: childA,
        tab: tabWith(leaf("pane-a"), [subagentPane("pane-a", childA)]),
        readLink,
      }),
    ).toMatchObject({
      kind: "create-split",
      tabId: "tab",
      sourceSessionId: "parent",
      targetKey: childB,
    });
  });

  it("swaps the subagent pane instead of stacking another one", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childB,
        hostSessionId: "parent",
        tab: tabWith(split("right", [leaf("parent"), leaf("pane-a")]), [
          subagentPane("pane-a", childA),
        ]),
        readLink,
      }),
    ).toEqual({ kind: "replace-pane", tabId: "tab", paneId: "pane-a", targetKey: childB });
  });

  it("uses the subagent pane itself when it asks to open a sibling", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childB,
        hostSessionId: childA,
        tab: tabWith(split("right", [leaf("parent"), leaf("pane-a")]), [
          subagentPane("pane-a", childA),
        ]),
        readLink,
      }),
    ).toMatchObject({ kind: "replace-pane", paneId: "pane-a" });
  });

  it("focuses a run that is already on screen", () => {
    const tab = tabWith(split("right", [leaf("parent"), leaf("pane-a")]), [
      subagentPane("pane-a", childA),
    ]);
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab,
        readLink,
      }),
    ).toEqual({ kind: "focus-pane", tabId: "tab", paneId: "pane-a", targetKey: childA });
    // Sessions on screen focus too, the way VibeGrid focuses any thread leaf.
    expect(
      resolveSubagentBesidePlan({
        targetKey: "parent",
        hostSessionId: childA,
        tab,
        readLink,
      }),
    ).toEqual({ kind: "focus-pane", tabId: "tab", paneId: "parent", targetKey: "parent" });
  });

  it("splits the host pane when the split has no subagent pane yet", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: tabWith(split("down", [leaf("parent"), leaf("other")])),
        readLink,
      }),
    ).toEqual({
      kind: "split-pane",
      tabId: "tab",
      paneId: "parent",
      dir: "right",
      targetKey: childA,
    });
  });

  it("opens the root chat's subagent in the pane beside it when no column is free", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: tabWith(split("right", [leaf("parent"), leaf("other")])),
        readLink,
      }),
    ).toEqual({ kind: "replace-pane", tabId: "tab", paneId: "other", targetKey: childA });
  });

  it("keeps the launcher and the two other chats when the adjacent column is split", () => {
    const adjacentColumn = split("down", [leaf("other"), leaf("third")]);
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: tabWith(split("right", [leaf("parent"), adjacentColumn])),
        readLink,
      }),
    ).toEqual({
      kind: "split-pane",
      tabId: "tab",
      paneId: "parent",
      dir: "down",
      targetKey: childA,
    });
  });

  it("keeps a subagent on screen when it opens a subagent it launched", () => {
    // Opened full-width, the launcher goes on the left, not its own parent.
    expect(
      resolveSubagentBesidePlan({
        targetKey: grandchild,
        hostSessionId: childA,
        tab: tabWith(leaf("pane-a"), [subagentPane("pane-a", childA)]),
        readLink,
      }),
    ).toMatchObject({
      kind: "create-split",
      sourceSessionId: childA,
      targetKey: grandchild,
    });
    // In the subagent slot, the launcher keeps its pane and shows its child under it.
    expect(
      resolveSubagentBesidePlan({
        targetKey: grandchild,
        hostSessionId: childA,
        tab: tabWith(split("right", [leaf("parent"), leaf("pane-a")]), [
          subagentPane("pane-a", childA),
        ]),
        readLink,
      }),
    ).toEqual({
      kind: "split-pane",
      tabId: "tab",
      paneId: "pane-a",
      dir: "down",
      targetKey: grandchild,
    });
    // Beside another subagent pane, that pane takes the child instead.
    expect(
      resolveSubagentBesidePlan({
        targetKey: grandchild,
        hostSessionId: childA,
        tab: tabWith(split("right", [leaf("pane-a"), leaf("pane-b")]), [
          subagentPane("pane-a", childA),
          subagentPane("pane-b", childB),
        ]),
        readLink,
      }),
    ).toMatchObject({ kind: "replace-pane", paneId: "pane-b", targetKey: grandchild });
  });

  it("navigates normally to surfaces that are not subagents", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: "parent",
        hostSessionId: childA,
        tab: null,
        readLink,
      }),
    ).toEqual({ kind: "navigate", targetKey: "parent" });
    expect(
      resolveSubagentBesidePlan({
        targetKey: "unknown",
        hostSessionId: "parent",
        tab: null,
        readLink,
      }),
    ).toEqual({ kind: "navigate", targetKey: "unknown" });
  });

  it("navigates when the host is not in the split on screen", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: tabWith(split("right", [leaf("other"), leaf("third")])),
        readLink,
      }),
    ).toEqual({ kind: "navigate", targetKey: childA });
  });

  it("creates the split without a tab when the host is not open yet", () => {
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab: null,
        readLink,
      }),
    ).toEqual({
      kind: "create-split",
      tabId: null,
      sourceSessionId: "parent",
      targetKey: childA,
    });
  });

  it("opens a new split rather than replacing the original parent when no room remains", () => {
    // The launcher's row is already short: halving it again would drop under
    // MIN_SIZE, so the pane beside it takes the child instead.
    const tab = tabWith(
      split(
        "down",
        [split("right", [leaf("parent"), leaf("pane-a")]), leaf("bottom")],
        [0.1, 0.9],
      ),
      [subagentPane("pane-a", childA)],
    );
    expect(
      resolveSubagentBesidePlan({
        targetKey: grandchild,
        hostSessionId: childA,
        tab,
        readLink,
      }),
    ).toEqual({ kind: "create-split", tabId: null, sourceSessionId: childA, targetKey: grandchild });
  });

  it("refuses a vertical split that would halve a pane under MIN_SIZE", () => {
    // The adjacent column is split, so the launcher would normally open its
    // child below — but the row is too short to halve, and with no leaf
    // neighbor to take the child there is nothing to do but navigate.
    const tab = tabWith(
      split(
        "down",
        [
          split("right", [leaf("parent"), split("down", [leaf("other"), leaf("third")])]),
          leaf("bottom"),
        ],
        [0.1, 0.9],
      ),
    );
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: "parent",
        tab,
        readLink,
      }),
    ).toEqual({ kind: "navigate", targetKey: childA });
  });

  it("navigates when a degenerate link would put the target beside itself", () => {
    const selfLaunched: Record<string, SubagentBesideLink> = {
      [childA]: {
        parentSessionId: "parent",
        sourceBlockId: "block-a",
        sourceSessionId: childA,
      },
    };
    expect(
      resolveSubagentBesidePlan({
        targetKey: childA,
        hostSessionId: childA,
        tab: null,
        readLink: (key) => selfLaunched[key] ?? null,
      }),
    ).toEqual({ kind: "navigate", targetKey: childA });
  });
});

describe("subagent beside request bus", () => {
  it("delivers a request once and clears it by token", () => {
    let notifications = 0;
    const unsubscribe = subscribeSubagentBeside(() => {
      notifications += 1;
    });
    requestSubagentBeside({
      hostSessionId: "parent",
      parentSessionId: "parent",
      blockId: "block-a",
    });
    const request = peekSubagentBeside();
    expect(request).toMatchObject({
      hostSessionId: "parent",
      parentSessionId: "parent",
      blockId: "block-a",
    });
    expect(notifications).toBe(1);
    // A stale token must not clear a newer request.
    clearSubagentBeside((request?.token ?? 0) + 1);
    expect(peekSubagentBeside()).toBe(request);
    clearSubagentBeside(request!.token);
    expect(peekSubagentBeside()).toBeNull();
    expect(notifications).toBe(2);
    unsubscribe();
  });
});