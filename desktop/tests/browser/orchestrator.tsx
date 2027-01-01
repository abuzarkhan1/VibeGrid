import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  orchestrator,
  type OrchestrationRun,
  type OrchestrationTask,
} from "../../src/features/orchestration/model/orchestration";
import type {
  OrchestrationProposal,
  ProposedTask,
} from "../../src/features/orchestration/model/orchestrationPlan";
import { OrchestrationActions } from "../../src/features/orchestration/ui/OrchestrationActions";
import { AgentTranscript } from "../../src/features/sessions/ui/AgentTranscript";
import { saveTranscriptAnchor } from "../../src/features/settings/model/appearance";
import "../../src/styles/index.css";

saveTranscriptAnchor(false);
const live = new URLSearchParams(location.search).has("live");
const choices = [
  { harness: "codex" as const, model: "codex:fast", name: "Fast" },
  { harness: "claude" as const, model: "claude:deep", name: "Deep" },
];
const plan = (
  id: string,
  title: string,
  files: string[],
  dependsOn: string[] = [],
  choice = choices[0],
): ProposedTask => ({
  id,
  title,
  prompt: `Implement ${title.toLowerCase()} and follow the existing conventions.`,
  acceptance: ["npm test passes", "The new setting survives a restart"],
  harness: choice.harness,
  model: choice.model,
  files,
  dependsOn,
});
const tasks = [
  plan("schema", "Settings schema", ["src/settings/schema.ts"]),
  plan("screen", "Settings screen", ["src/settings/ui"], ["schema"], choices[1]),
  plan("storage", "Settings storage", ["src/settings/store"], ["schema"]),
  plan("search", "Settings search", ["src/search"], ["schema"]),
  plan("verify", "Check everything together", ["."], ["screen", "storage", "search"]),
];
const initial: OrchestrationProposal = {
  version: 1,
  leadId: "lead",
  cwd: "/repo",
  request: "Build a settings screen",
  author: choices[1],
  settings: { choices, maxWorkers: 3 },
  status: live ? "approved" : "ready",
  title: "Build the settings screen",
  summary:
    "The schema comes first because the other three tasks build on it. Screen, storage and search then run side by side, and the last task checks the combined result.",
  tasks,
};

if (live) {
  const now = Date.now();
  const state: Record<string, Partial<OrchestrationTask>> = {
    schema: {
      status: "completed",
      accepted: true,
      changedFiles: ["src/settings/schema.ts", "src/settings/schema.test.ts"],
      evidence: "npm test: 42 passed. Read the schema diff.",
      lastDispatchId: "d-schema",
    },
    screen: { status: "running", activeDispatchId: "d-screen" },
    storage: { status: "completed", lastDispatchId: "d-storage" },
    search: {
      status: "failed",
      error: "The worker ran out of context.",
      lastDispatchId: "d-search",
    },
    verify: { status: "queued" },
  };
  const run: OrchestrationRun = {
    version: 2,
    leadId: "lead",
    cwd: "/repo",
    status: "active",
    allowedHarnesses: ["codex", "claude"],
    proposalId: "card",
    maxWorkers: 3,
    cli: "vibegrid",
    continuations: 0,
    requests: {},
    tasks: tasks.map((task) => ({
      ...task,
      id: `run-${task.id}`,
      assignmentId: task.id,
      sessionId: `worker-${task.id}`,
      scopes: task.files,
      dependsOn: task.dependsOn.map((id) => `run-${id}`),
      status: "queued",
      accepted: false,
      delivered: true,
      result: "",
      ...state[task.id],
    })),
    dispatches: ["schema", "screen", "storage", "search"].map((id) => ({
      id: `d-${id}`,
      taskId: `run-${id}`,
      sessionId: `worker-${id}`,
      workspace: {
        id,
        projectCwd: "/repo",
        checkoutCwd: `/work/${id}`,
        kind: "worktree",
      },
      state: id === "screen" ? "running" : "completed",
      stage: "settled",
      startedAt: now - 134_000,
      updatedAt: now,
      ...(id === "screen" ? {} : { settledAt: now - 30_000 }),
    })),
  };
  Object.assign(orchestrator, { runs: [run] });
}

function Fixture() {
  const [proposal, setProposal] = useState(initial);
  return (
    <OrchestrationActions.Provider
      value={{
        update: (_lead, _block, next) => setProposal(next),
        confirm: async () => {},
        retry: () => {},
        revise: () => true,
        open: () => {},
        openAgents: () => {},
      }}
    >
      <AgentTranscript
        blocks={[
          { id: "ask", role: "user", text: "Build a settings screen" },
          { id: "card", role: "plan", text: "", orchestration: proposal },
        ]}
      />
    </OrchestrationActions.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
