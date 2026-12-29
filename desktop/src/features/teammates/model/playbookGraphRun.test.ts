import { it, expect } from "vitest";
import { graphProgress } from "./playbookGraphRun";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import type { PlaybookGraph } from "./playbookGraph";
const graph: PlaybookGraph = {
  id: "g",
  name: "Test",
  description: "",
  nodes: (
    ["trigger", "condition", "approval", "prompt", "agent", "output"] as const
  ).map((kind, i) => ({
    id: String(i),
    label: kind,
    x: 0,
    y: i,
    kind,
    conditionPattern: "yes",
  })),
  edges: [
    { id: "a", from: "0", to: "1" },
    { id: "b", from: "1", to: "2", branch: "true" },
    { id: "c", from: "1", to: "3", branch: "false" },
    { id: "d", from: "2", to: "4" },
    { id: "e", from: "4", to: "5" },
    { id: "f", from: "3", to: "5" },
  ],
};
it("blocks downstream dispatch until approval and skips the unselected branch", () => {
  const states = (goal: string, approved: string[] = []) =>
    Array.from(
      graphProgress(graph, goal, {}, new Map(), new Set(approved)).values(),
      (v) => v.state,
    );
  expect(states("yes")).toEqual([
    "completed",
    "completed",
    "waiting",
    "skipped",
    "pending",
    "pending",
  ]);
  expect(states("yes", ["2"])[4]).toBe("ready");
  expect(states("no")).toEqual([
    "completed",
    "completed",
    "skipped",
    "ready",
    "skipped",
    "pending",
  ]);
});
it("joins only after the selected work succeeds", () => {
  const steps = graphProgress(
    graph,
    "yes",
    { "4": "job" },
    new Map([
      ["job", { state: "completed", resultSummary: "result" } as const],
    ]) as unknown as Parameters<typeof graphProgress>[3],
    new Set(["2"]),
  );
  expect(steps.get("5")).toEqual({ state: "completed", output: "result" });
});
it("never hides meaningful text alongside a quiet marker", () => {
  for (const token of ["[[no-update]]", "[NO_UPDATE]", "[SILENT]"]) {
    expect(isSilentReplyText(token)).toBe(true);
    expect(isSilentReplyText("Found issues " + token)).toBe(false);
  }
});
