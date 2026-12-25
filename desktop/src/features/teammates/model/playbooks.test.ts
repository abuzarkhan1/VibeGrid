import { describe, expect, it } from "vitest";
import {
  BUILTIN_PLAYBOOKS,
  advancePlaybookRun,
  createPlaybookRun,
  renderPlaybookPrompt,
  resolveTeammateForStep,
} from "./playbooks";
import type { TeammateProfile } from "./types";

function mate(id: string, name: string, kind: "main" | "specialist" = "specialist"): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: name,
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "codex", model: "gpt-5" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

describe("playbooks", () => {
  it("advances sequential/parallel stages until completion and halts cleanly on failure", () => {
    const pb = BUILTIN_PLAYBOOKS[0]!; // 3 stages
    const r0 = createPlaybookRun({ playbook: pb, goal: "Add dark mode", projectCwd: "/repo", now: 100 });
    expect(r0.stageIndex).toBe(0);
    expect(r0.stages[0]!.state).toBe("running");
    expect(r0.stages[1]!.state).toBe("pending");

    const r1 = advancePlaybookRun(r0, "completed", 200);
    expect(r1.stageIndex).toBe(1);
    expect(r1.stages[0]!.state).toBe("completed");
    expect(r1.stages[1]!.state).toBe("running");

    const failed = advancePlaybookRun(r1, "failed", 300);
    expect(failed.status).toBe("failed");
    expect(failed.stages[1]!.state).toBe("failed");
    expect(failed.stages[2]!.state).toBe("pending");

    const r2 = advancePlaybookRun(r1, "completed", 300);
    const done = advancePlaybookRun(r2, "completed", 400);
    expect(done.status).toBe("completed");
    expect(done.stages.every((s) => s.state === "completed")).toBe(true);
  });

  it("matches specialist by name and falls back to Lead when missing", () => {
    const profiles = [mate("lead", "Lead", "main"), mate("qa", "QA")];
    expect(resolveTeammateForStep("QA", profiles)?.id).toBe("qa");
    expect(resolveTeammateForStep("Security", profiles)?.id).toBe("lead");
    expect(renderPlaybookPrompt("Fix {{goal}}", "login crash")).toBe("Fix login crash");
  });
});
