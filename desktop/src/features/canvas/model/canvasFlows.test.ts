import { expect, it } from "vitest";
import {
  screenGroups,
  relevantStates,
  splitState,
  frameLinks,
  suggestState,
  states,
  transitions,
} from "./canvasFlows";
import type { DesignFrame } from "./types";

const base: DesignFrame = {
  id: "1",
  title: "Cart",
  width: 390,
  height: 844,
  x: 0,
  y: 0,
  revision: 1,
  layers: {
    roots: ["pay"],
    nodes: [
      {
        type: "element",
        id: "pay",
        tag: "button",
        attributes: { "data-name": "Pay → Checkout · Loading" },
        children: [],
      },
    ],
  },
};

it("groups named variants without losing duplicate screens or including hidden frames", () => {
  const groups = screenGroups([
    base,
    { ...base, id: "2", title: "Cart · error" },
    { ...base, id: "3" },
    { ...base, id: "4", title: "Cart · Empty", hidden: true },
  ]);
  expect(groups).toHaveLength(2);
  expect([...groups[0].frames.keys()]).toEqual(["Default", "Error"]);
  expect(groups[1].frames.get("Default")?.id).toBe("3");
});
it("keeps the source immutable and suppresses links behind blocking states", () => {
  const original = structuredClone(base);
  for (const state of states) {
    const preview = suggestState(base, "Cart", state);
    expect(preview.title).toBe("Cart · " + state);
    expect(transitions[state].length).toBeGreaterThan(0);
    if (["Loading", "Empty", "Error", "Success", "Disabled"].includes(state))
      expect(
        frameLinks(preview).some((link) => link.target.startsWith("Checkout")),
      ).toBe(false);
    else
      expect(frameLinks(preview)).toEqual([
        { action: "Pay", target: "Checkout · Loading" },
      ]);
  }
  expect(base).toEqual(original);
});

it("offers relevant states for a dashboard with data and form controls", () => {
  const screen = {
    ...base,
    title: "Dashboard",
    layers: {
      roots: ["table", "field"],
      nodes: [
        { type: "element" as const, id: "table", tag: "table" },
        { type: "element" as const, id: "field", tag: "input" },
      ],
    },
  };
  const options = relevantStates(screen);
  expect(options).toEqual(
    expect.arrayContaining([
      "Filled",
      "Invalid",
      "Valid",
      "Filtered",
      "Offline",
      "Partial",
      "Timeout",
    ]),
  );
  expect(options).not.toContain("Uploading");
  for (const state of options) {
    const preview = suggestState(screen, "Dashboard", state);
    expect(splitState(preview.title).state).toBe(state);
    const ids = new Set(preview.layers.nodes.map((n) => n.id));
    expect(ids.size).toBe(preview.layers.nodes.length);
    for (const n of preview.layers.nodes)
      if (n.type === "element")
        for (const child of n.children ?? []) expect(ids.has(child)).toBe(true);
  }
});
it("groups domain and custom states and links timer controls", () => {
  const screens = ["Idle", "Running", "Paused", "Saved", "Lap recorded"].map(
    (s, i) => ({ ...base, id: String(i), title: "Stopwatch · " + s }),
  );
  const groups = screenGroups(screens);
  expect(groups).toHaveLength(1);
  expect(groups[0].frames.get("Lap recorded")?.id).toBe("4");
  expect(frameLinks(suggestState(base, "Stopwatch", "Paused"))).toContainEqual({
    action: "Resume",
    target: "Stopwatch · Running",
  });
});
