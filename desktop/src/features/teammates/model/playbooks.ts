import { trackFeatureAction } from "../../telemetry/telemetry";
import type { TeammateProfile } from "./types";

export type PlaybookStep = {
  readonly id: string;
  readonly label: string;
  readonly roleOrTeammate: string;
  readonly promptTemplate: string;
};

export type PlaybookStage = {
  readonly id: string;
  readonly label: string;
  readonly mode: "sequential" | "parallel";
  readonly steps: readonly PlaybookStep[];
};

export type PlaybookDefinition = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly builtIn?: boolean;
  readonly stages: readonly PlaybookStage[];
};

export type PlaybookRunStageState = "pending" | "running" | "completed" | "failed" | "stopped";

export type PlaybookRun = {
  readonly graph?: import("./playbookGraph").PlaybookGraph;
  readonly nodeStates?: Record<string,import("./playbookGraphRun").NodeState>;
  readonly runId: string;
  readonly playbookId: string;
  readonly playbookName: string;
  readonly goal: string;
  readonly projectCwd: string;
  readonly stageIndex: number;
  readonly status: "running" | "completed" | "failed" | "stopped";
  readonly stages: readonly {
    readonly stageId: string;
    readonly label: string;
    readonly state: PlaybookRunStageState;
    readonly taskIds: readonly string[];
  }[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

export const BUILTIN_PLAYBOOKS: readonly PlaybookDefinition[] = [
  {
    id: "feature-ship",
    name: "Feature Ship Pipeline",
    description: "Plan with Lead/Architect, build Frontend + Backend in parallel, then verify with QA.",
    builtIn: true,
    stages: [
      {
        id: "plan",
        label: "Design & Plan",
        mode: "sequential",
        steps: [
          {
            id: "plan-1",
            label: "Architecture plan",
            roleOrTeammate: "Architect",
            promptTemplate:
              "Create a crisp, file-accurate implementation plan for: {{goal}}. Keep interfaces explicit so Frontend and Backend can implement cleanly.",
          },
        ],
      },
      {
        id: "build",
        label: "Parallel Implementation",
        mode: "parallel",
        steps: [
          {
            id: "build-fe",
            label: "Frontend implementation",
            roleOrTeammate: "Frontend",
            promptTemplate:
              "Implement the UI and client-side behavior for: {{goal}}. Match existing design tokens, light/dark/glass themes, and add component tests.",
          },
          {
            id: "build-be",
            label: "Backend implementation",
            roleOrTeammate: "Backend",
            promptTemplate:
              "Implement the API, data model, and backend logic for: {{goal}}. Keep changes backward-compatible and add unit tests.",
          },
        ],
      },
      {
        id: "verify",
        label: "QA & Verification",
        mode: "sequential",
        steps: [
          {
            id: "verify-qa",
            label: "Tests & regression audit",
            roleOrTeammate: "QA",
            promptTemplate:
              "Review and test the changes for: {{goal}}. Run typecheck and unit tests, report exact results, and fix any regressions.",
          },
        ],
      },
    ],
  },
  {
    id: "bug-triage",
    name: "Bug Triage & Fix",
    description: "QA reproduces with a failing test, Debugger/Owner fixes the root cause, QA verifies.",
    builtIn: true,
    stages: [
      {
        id: "repro",
        label: "Reproduce",
        mode: "sequential",
        steps: [
          {
            id: "repro-qa",
            label: "Write failing reproduction test",
            roleOrTeammate: "QA",
            promptTemplate:
              "Reproduce this bug with a minimal automated test and identify exact root cause: {{goal}}",
          },
        ],
      },
      {
        id: "fix",
        label: "Root-Cause Fix",
        mode: "sequential",
        steps: [
          {
            id: "fix-dev",
            label: "Implement clean fix",
            roleOrTeammate: "Debugger",
            promptTemplate:
              "Fix the root cause cleanly without workarounds and verify all related tests pass for: {{goal}}",
          },
        ],
      },
    ],
  },
  {
    id: "pr-review-squad",
    name: "PR Review Squad",
    description: "Security, QA, and Docs audit a PR or branch in parallel, then Lead consolidates.",
    builtIn: true,
    stages: [
      {
        id: "audit",
        label: "Parallel Specialist Audit",
        mode: "parallel",
        steps: [
          {
            id: "audit-sec",
            label: "Security audit",
            roleOrTeammate: "Security",
            promptTemplate: "Audit this change for security, auth, injection, and safety risks: {{goal}}",
          },
          {
            id: "audit-qa",
            label: "Quality & test audit",
            roleOrTeammate: "QA",
            promptTemplate: "Audit this change for edge cases, race conditions, and missing tests: {{goal}}",
          },
          {
            id: "audit-docs",
            label: "Docs & API clarity",
            roleOrTeammate: "Docs",
            promptTemplate: "Check whether documentation, comments, or user-facing copy need updates for: {{goal}}",
          },
        ],
      },
    ],
  },
];

const CUSTOM_PLAYBOOKS_KEY = "vibegrid:crew-custom-playbooks";

export function loadCustomPlaybooks(): PlaybookDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PLAYBOOKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PlaybookDefinition[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomPlaybook(playbook: PlaybookDefinition): PlaybookDefinition[] {
  trackFeatureAction("playbooks", "playbook_saved");
  const existing = loadCustomPlaybooks().filter((p) => p.id !== playbook.id);
  const next = [...existing, { ...playbook, builtIn: false }];
  try {
    localStorage.setItem(CUSTOM_PLAYBOOKS_KEY, JSON.stringify(next));
  } catch {
  }
  return next;
}

export function deleteCustomPlaybook(id: string): PlaybookDefinition[] {
  const next = loadCustomPlaybooks().filter((p) => p.id !== id);
  try {
    localStorage.setItem(CUSTOM_PLAYBOOKS_KEY, JSON.stringify(next));
  } catch {
  }
  return next;
}

export function resolveTeammateForStep(
  roleOrTeammate: string,
  profiles: readonly TeammateProfile[],
): TeammateProfile | undefined {
  const needle = roleOrTeammate.trim().toLowerCase();
  const exact = profiles.find((p) => p.name.toLowerCase() === needle && p.status !== "paused");
  if (exact) return exact;
  const byRole = profiles.find(
    (p) => p.role.toLowerCase().includes(needle) && p.status !== "paused",
  );
  if (byRole) return byRole;
  return (
    profiles.find((p) => p.kind === "main" && p.status !== "paused") ??
    profiles.find((p) => p.status !== "paused")
  );
}

export function renderPlaybookPrompt(template: string, goal: string): string {
  return template.replace(/\{\{\s*goal\s*\}\}/g, goal.trim());
}

export function createPlaybookRun(input: {
  readonly playbook: PlaybookDefinition;
  readonly goal: string;
  readonly projectCwd: string;
  readonly now?: number;
}): PlaybookRun {
  const now = input.now ?? Date.now();
  return {
    runId: `pb-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    playbookId: input.playbook.id,
    playbookName: input.playbook.name,
    goal: input.goal.trim(),
    projectCwd: input.projectCwd,
    stageIndex: 0,
    status: "running",
    stages: input.playbook.stages.map((stage, idx) => ({
      stageId: stage.id,
      label: stage.label,
      state: idx === 0 ? "running" : "pending",
      taskIds: [],
    })),
    createdAt: now,
    updatedAt: now,
  };
}

export function advancePlaybookRun(
  run: PlaybookRun,
  stageOutcome: "completed" | "failed" | "stopped",
  now = Date.now(),
): PlaybookRun {
  if (run.status !== "running") return run;
  const stages = run.stages.map((s, idx) =>
    idx === run.stageIndex ? { ...s, state: stageOutcome } : s,
  );
  if (stageOutcome !== "completed") {
    return {
      ...run,
      status: stageOutcome,
      stages,
      updatedAt: now,
    };
  }
  const nextIndex = run.stageIndex + 1;
  if (nextIndex >= stages.length) {
    return {
      ...run,
      status: "completed",
      stages,
      updatedAt: now,
    };
  }
  const advancedStages = stages.map((s, idx) =>
    idx === nextIndex ? { ...s, state: "running" as const } : s,
  );
  return {
    ...run,
    stageIndex: nextIndex,
    stages: advancedStages,
    updatedAt: now,
  };
}
