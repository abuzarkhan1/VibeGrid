// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: async () => () => {} }),
}));
vi.mock("../../../integrations/harness/core/availability", () => ({
  getHarnessAvailabilitySnapshot: () => 0,
  hasProbedHarnessAvailability: () => true,
  isHarnessAvailable: () => true,
  harnessUnavailableHint: () => "",
  probeHarnessAvailability: async () => {},
  subscribeHarnessAvailability: () => () => {},
}));
vi.mock("../../../integrations/harness/core/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../integrations/harness/core/registry")>()),
  refreshHarnessCatalogs: async () => {},
  isLiveHarness: () => true,
}));
vi.mock("../../sessions/ui/SessionReview", () => ({
  SessionReview: ({ undoLocked }: { undoLocked: boolean }) =>
    createElement("div", { "data-review-undo-locked": String(undoLocked) }),
}));
vi.mock("../model/orchestration", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model/orchestration")>()),
  orchestrator: {
    subscribe: () => () => {},
    snapshot: () => emptyRuns,
    hydrate: async () => {},
    waitingFor: () => undefined,
    pendingInput: () => undefined,
    stopForSession: vi.fn(async () => {}),
    resumeBlocker: vi.fn(() => undefined),
    resumeLeadBusy: vi.fn(() => false),
    start: vi.fn(async () => {}),
    cancelTask: vi.fn(async () => {}),
  },
}));

import { Composer } from "../../sessions/ui/Composer";
import { AgentTranscript } from "../../sessions/ui/AgentTranscript";
import { SessionPane } from "../../sessions/ui/SessionPane";
import {
  OrchestrationActions,
  OrchestrationWorkers,
} from "./OrchestrationActions";
import { newSession } from "../../sessions/model/session";
import {
  orchestrator,
  type OrchestrationRun,
  type OrchestrationTask,
} from "../model/orchestration";
import type { OrchestrationSummary } from "../model/orchestrationSummary";
import { OrchestrationSidebarAgents } from "./OrchestrationSidebarAgents";
import {
  modelsFor,
  setHarnessModels,
  resetHarnessModelOverlays,
} from "../../sessions/model/models";
import type { OrchestrationProposal } from "../model/orchestrationPlan";
import { invoke } from "@tauri-apps/api/core";

const emptyRuns: OrchestrationRun[] = [];
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.mocked(orchestrator.resumeBlocker).mockReturnValue(undefined);
  vi.mocked(orchestrator.resumeLeadBusy).mockReturnValue(false);
  setHarnessModels("codex", [
    {
      id: "codex:one",
      harness: "codex",
      name: "Worker One",
      settings: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          kind: "select",
          value: "high",
          options: [
            { value: "xhigh", label: "Extra High" },
            { value: "high", label: "High" },
          ],
        },
      ],
    },
    { id: "codex:two", harness: "codex", name: "Worker Two" },
  ]);
  setHarnessModels("claude", [
    {
      id: "claude:two",
      harness: "claude",
      name: "Worker Two",
      settings: [
        {
          id: "effort",
          label: "Effort",
          kind: "select",
          value: "high",
          options: [
            { value: "xhigh", label: "Extra High" },
            { value: "high", label: "High" },
          ],
        },
      ],
    },
  ]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetHarnessModelOverlays();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  emptyRuns.length = 0;
});
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(text),
  )!;
async function click(element: Element) {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
}
async function pickComposerMode(mode: "Standard" | "Plan" | "Orchestrator") {
  await click(document.querySelector("[data-model-picker-trigger]")!);
  await click(document.querySelector("[data-mode-picker-row]")!);
  expect(
    document.querySelector('[data-picker-modes] [aria-label="Plan"]'),
  ).not.toBeNull();
  await click(
    document.querySelector(`[data-picker-modes] [aria-label="${mode}"]`)!,
  );
}

function activeComposerMode() {
  return document.querySelector("[data-active-composer-mode]")?.textContent;
}

async function press(element: Element, key: string) {
  await act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}
async function hover(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  });
}
async function input(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("orchestration composer and card", () => {
  it("selects modes in the model picker and submits without a team setup or execution", async () => {
    const model = modelsFor("codex")[0];
    const submit = vi.fn();
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: false,
          harness: "codex",
          model: model.id,
          runtimeMode: "supervised",
          cwd: "/repo",
          executionCwd: "/repo",
          sessionId: "lead",
          initialDraft: "Build settings",
          hideProjectPicker: true,
          hideBranchPicker: true,
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange: () => {},
          onSubmit: submit,
        }),
      ),
    );
    await pickComposerMode("Orchestrator");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(activeComposerMode()).toBe("Orchestrator");
    await pickComposerMode("Standard");
    expect(activeComposerMode()).toBeUndefined();
    await pickComposerMode("Plan");
    expect(activeComposerMode()).toBe("Plan");
    await pickComposerMode("Orchestrator");
    expect(activeComposerMode()).toBe("Orchestrator");
    const textarea = container.querySelector("textarea")!;
    await act(async () =>
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(submit).toHaveBeenCalledWith("Build settings", [], {
      intent: "orchestrate",
    });
    expect(activeComposerMode()).toBeUndefined();
    expect(
      vi
        .mocked(invoke)
        .mock.calls.some(([command]) => command === "control_enable"),
    ).toBe(false);
  });
  it("preserves the draft and selected mode when the app rejects submission", async () => {
    const model = modelsFor("codex")[0];
    const submit = vi.fn(() => false);
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: false,
          harness: "codex",
          model: model.id,
          runtimeMode: "supervised",
          cwd: "/repo",
          executionCwd: "/repo",
          sessionId: "lead",
          initialDraft: "Do not lose this message",
          hideProjectPicker: true,
          hideBranchPicker: true,
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange: () => {},
          onSubmit: submit,
        }),
      ),
    );
    await pickComposerMode("Orchestrator");
    const textarea = container.querySelector("textarea")!;
    await press(textarea, "Enter");

    expect(submit).toHaveBeenCalled();
    expect(textarea.value).toBe("Do not lose this message");
    expect(activeComposerMode()).toBe("Orchestrator");
  });
  it("lets the user change an assignment's model and waits for explicit confirmation", async () => {
    const choices = [
      { harness: "codex" as const, model: "codex:one", name: "Worker One" },
      { harness: "claude" as const, model: "claude:two", name: "Worker Two" },
    ];
    const initial: OrchestrationProposal = {
      version: 1,
      leadId: "lead",
      cwd: "/repo",
      request: "Build",
      author: choices[0],
      settings: { choices, maxWorkers: 2 },
      status: "ready",
      title: "Build settings",
      summary: "Split UI and persistence",
      tasks: [
        {
          id: "ui",
          title: "Settings UI",
          prompt: "Build the form",
          harness: "codex",
          model: "codex:one",
          files: ["src/settings"],
          dependsOn: [],
        },
      ],
    };
    const confirm = vi.fn(async (_proposal: OrchestrationProposal) => {});
    function Card() {
      const [proposal, setProposal] = useState(initial);
      return createElement(
        OrchestrationActions.Provider,
        {
          value: {
            update: (_id, _block, edited) => setProposal(edited),
            confirm: async () => confirm(proposal),
            retry: () => {},
            open: () => {},
          },
        },
        createElement(AgentTranscript, {
          blocks: [
            {
              id: "card",
              role: "plan",
              text: "Readable plan",
              orchestration: proposal,
            },
          ],
        }),
      );
    }
    await act(async () => root.render(createElement(Card)));
    expect(container.textContent).toContain("Settings UI");
    expect(
      container.querySelector("[data-orchestration-review]"),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("Readable plan");
    expect(container.textContent).toContain("Split UI and persistence");
    expect(confirm).not.toHaveBeenCalled();
    await click(
      document.querySelector('[aria-label="Model for Settings UI"]')!,
    );
    expect(document.activeElement).toBe(
      document.querySelector('[aria-label="Search assignment models"]'),
    );
    expect(
      document
        .querySelector('[aria-label="Search assignment models"]')
        ?.closest("[data-model-picker]"),
    ).not.toBeNull();
    await input(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "Claude",
    );
    expect(
      document.querySelector("[data-popover-side]")?.textContent,
    ).not.toContain("Worker One");
    await input(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "Worker",
    );
    await press(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "ArrowDown",
    );
    await press(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "Enter",
    );
    expect(
      document.querySelector('[role="menu"][aria-label="Worker Two effort"]'),
    ).not.toBeNull();
    await press(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "ArrowUp",
    );
    await press(
      document.querySelector('[aria-label="Search assignment models"]')!,
      "Enter",
    );
    expect(container.textContent).toContain("Worker Two · Extra High");
    await click(
      document.querySelector('[aria-label="Model for Settings UI"]')!,
    );
    const workerTwo = [...document.querySelectorAll('[role="option"]')].find(
      (row) => row.textContent?.includes("Worker Two"),
    )!;
    await hover(workerTwo);
    const effortMenu = document.querySelector(
      '[role="menu"][aria-label="Worker Two effort"]',
    )!;
    expect(effortMenu).toBeTruthy();
    await click(
      [...effortMenu.querySelectorAll('[role="menuitemradio"]')].find(
        (option) => option.textContent === "High",
      )!,
    );
    expect(container.textContent).toContain("Worker Two · High");
    expect(container.querySelector("textarea")).toBeNull();
    await click(
      document.querySelector('[aria-label="Details for Settings UI"]')!,
    );
    await input(
      document.querySelector('[aria-label="Instructions for task 1"]')!,
      "Build the accessible form and check keyboard navigation",
    );
    await click(
      [
        ...document.querySelectorAll('[aria-label="Parallel workers"] button'),
      ].find((option) => option.textContent === "1")!,
    );
    expect(confirm).not.toHaveBeenCalled();
    await click(button("Confirm & start"));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ maxWorkers: 1 }),
        tasks: [
          expect.objectContaining({
            harness: "claude",
            model: "claude:two",
            modelSettings: { effort: "high" },
            prompt: "Build the accessible form and check keyboard navigation",
          }),
        ],
      }),
    );
  });
  it("never offers confirmation for a proposal that is still being generated", async () => {
    const proposal: OrchestrationProposal = {
      version: 1,
      leadId: "lead",
      cwd: "/repo",
      request: "Build",
      author: { harness: "codex", model: "test", name: "Lead" },
      settings: { choices: [], maxWorkers: 2 },
      status: "planning",
      title: "Planning",
      summary: "",
      tasks: [],
    };
    await act(async () =>
      root.render(
        createElement(AgentTranscript, {
          busy: true,
          blocks: [
            {
              id: "draft",
              role: "plan",
              text: "",
              orchestration: proposal,
            },
          ],
        }),
      ),
    );
    expect(container.querySelector("[data-orchestration-review]")).toBeNull();
    expect(container.textContent).not.toContain("Confirm & start");
  });
  it("edits scope, criteria and the task list, and asks for a revision", async () => {
    const choices = [
      { harness: "codex" as const, model: "codex:one", name: "Worker One" },
    ];
    const task = {
      id: "api",
      title: "API",
      prompt: "Build it",
      harness: "codex" as const,
      model: "codex:one",
      files: ["src/api"],
      dependsOn: [] as string[],
    };
    let current: OrchestrationProposal = {
      version: 1,
      leadId: "lead",
      cwd: "/repo",
      request: "Build",
      author: choices[0],
      settings: { choices, maxWorkers: 2 },
      status: "ready",
      title: "Settings",
      summary: "API first, then UI",
      tasks: [
        task,
        { ...task, id: "ui", title: "UI", files: ["src/ui"], dependsOn: ["api"] },
        { ...task, id: "check", title: "Check", files: ["."], dependsOn: ["ui"] },
      ],
    };
    const revise = vi.fn(() => true);
    function Card() {
      const [proposal, setProposal] = useState(current);
      current = proposal;
      return createElement(
        OrchestrationActions.Provider,
        {
          value: {
            update: (_id, _block, edited) => setProposal(edited),
            confirm: async () => {},
            retry: () => {},
            revise,
            open: () => {},
          },
        },
        createElement(AgentTranscript, {
          blocks: [
            { id: "old", role: "plan", text: "", orchestration: { ...proposal, title: "Old plan" } },
            { id: "card", role: "plan", text: "", orchestration: proposal },
          ],
        }),
      );
    }
    await act(async () => root.render(createElement(Card)));
    expect(container.textContent).toContain("Replaced by a newer plan");
    expect(
      [...document.querySelectorAll("button")].filter((entry) =>
        entry.textContent?.includes("Confirm & start"),
      ),
    ).toHaveLength(1);
    const card = [...container.querySelectorAll("[data-orchestration-review]")].at(-1)!;
    expect(card.textContent).toContain("Step 3");
    await click(card.querySelector('[aria-label="Details for UI"]')!);
    await input(
      card.querySelector('[aria-label="Done when for task 2"]')!,
      "The form saves\n\nTab order works ",
    );
    await input(
      card.querySelector('[aria-label="Files for task 2"]')!,
      "src/ui\nsrc/forms",
    );
    expect(current.tasks[1]).toMatchObject({
      acceptance: ["The form saves", "Tab order works"],
      files: ["src/ui", "src/forms"],
    });
    await click(card.querySelector('[aria-label="Remove UI"]')!);
    expect(current.tasks.map((entry) => [entry.id, entry.dependsOn])).toEqual([
      ["api", []],
      ["check", ["api"]],
    ]);
    await click(button("Ask for changes"));
    const feedback = card.querySelector(
      '[aria-label="What should change in this plan"]',
    )! as HTMLTextAreaElement;
    await input(feedback, "Skip the API");
    await press(feedback, "Enter");
    expect(revise).toHaveBeenCalledWith("lead", "card", "Skip the API");
  });
  it("follows a live run on the card and stops it only after a second click", async () => {
    const live: OrchestrationTask = {
      id: "run-api",
      assignmentId: "api",
      sessionId: "worker-a",
      title: "API",
      harness: "codex",
      model: "codex:one",
      prompt: "Build it",
      files: ["src/api"],
      scopes: [],
      dependsOn: [],
      status: "completed",
      accepted: true,
      delivered: true,
      result: "",
      changedFiles: ["src/api/save.ts"],
      evidence: "npm test: 4 passed",
      lastDispatchId: "d1",
    };
    emptyRuns.push({
      version: 2,
      leadId: "lead",
      cwd: "/repo",
      status: "active",
      allowedHarnesses: ["codex"],
      proposalId: "card",
      maxWorkers: 2,
      cli: "vibegrid",
      tasks: [
        live,
        { ...live, id: "extra", assignmentId: undefined, sessionId: "worker-b", title: "Fix types", accepted: false, evidence: undefined, changedFiles: undefined },
      ],
      dispatches: [
        {
          id: "d1",
          taskId: "run-api",
          sessionId: "worker-a",
          workspace: { id: "w", projectCwd: "/repo", checkoutCwd: "/w", kind: "worktree" },
          state: "completed",
          stage: "cleaned",
          startedAt: 1_000,
          updatedAt: 900_000,
          settledAt: 66_000,
        },
      ],
      continuations: 0,
      requests: {},
    });
    await act(async () =>
      root.render(
        createElement(
          OrchestrationActions.Provider,
          { value: { update: () => {}, confirm: async () => {}, retry: () => {}, open: () => {} } },
          createElement(AgentTranscript, {
            blocks: [
              {
                id: "card",
                role: "plan",
                text: "",
                orchestration: {
                  version: 1,
                  leadId: "lead",
                  cwd: "/repo",
                  request: "Build",
                  author: { harness: "codex", model: "codex:one", name: "Lead" },
                  settings: { choices: [], maxWorkers: 2 },
                  status: "approved",
                  title: "Settings",
                  summary: "",
                  tasks: [
                    { id: "api", title: "API", prompt: "Build it", harness: "codex", model: "codex:one", files: ["src/api"], dependsOn: [] },
                  ],
                },
              },
            ],
          }),
        ),
      ),
    );
    expect(container.textContent).toContain("1 of 2 accepted · 1 in review");
    expect(container.textContent).toContain("1m 5s");
    expect(container.textContent).toContain("Added by the lead");
    await click(container.querySelector('[aria-label="Details for API"]')!);
    expect(container.textContent).toContain("npm test: 4 passed");
    expect(container.textContent).toContain("src/api/save.ts");
    await click(button("Stop run"));
    expect(orchestrator.stopForSession).not.toHaveBeenCalled();
    await click(button("Stop all agents?"));
    expect(orchestrator.stopForSession).toHaveBeenCalledWith("lead");
  });
  it("opens worker panes from View agents instead of the sidebar", async () => {
    const open = vi.fn();
    const openAgents = vi.fn();
    const task: OrchestrationTask = {
      id: "engine",
      sessionId: "worker-a",
      title: "Audit engine",
      harness: "codex",
      model: "codex:two",
      prompt: "Review the engine",
      files: [],
      scopes: [],
      dependsOn: [],
      status: "cancelled",
      accepted: false,
      delivered: false,
      result: "",
    };
    emptyRuns.push({
      version: 1,
      leadId: "lead",
      cwd: "/repo",
      status: "stopped",
      allowedHarnesses: ["codex", "cursor"],
      proposalId: "card",
      maxWorkers: 2,
      cli: "vibegrid",
      tasks: [
        task,
        {
          ...task,
          id: "ui",
          sessionId: "worker-b",
          title: "Audit UI",
          harness: "cursor",
          model: "cursor:composer-2.5",
          status: "completed",
        },
      ],
      continuations: 0,
      requests: {},
    });
    await act(async () =>
      root.render(
        createElement(
          OrchestrationActions.Provider,
          {
            value: {
              update: () => {},
              confirm: async () => {},
              retry: () => {},
              open,
              openAgents,
            },
          },
          createElement(AgentTranscript, {
            blocks: [
              {
                id: "card",
                role: "plan",
                text: "",
                orchestration: {
                  version: 1,
                  leadId: "lead",
                  cwd: "/repo",
                  request: "Review",
                  author: {
                    harness: "codex",
                    model: "codex:one",
                    name: "Lead",
                  },
                  settings: { choices: [], maxWorkers: 2 },
                  status: "approved",
                  title: "Review local-agent orchestration branch",
                  summary: "",
                  tasks: [
                    {
                      id: "engine",
                      title: "Audit engine",
                      prompt: "Review the engine",
                      harness: "codex",
                      model: "codex:two",
                      files: [],
                      dependsOn: [],
                    },
                    {
                      id: "ui",
                      title: "Audit UI",
                      prompt: "Review the UI",
                      harness: "cursor",
                      model: "cursor:composer-2.5",
                      files: [],
                      dependsOn: [],
                    },
                  ],
                },
              },
            ],
          }),
        ),
      ),
    );
    await click(button("View agents"));
    expect(open).not.toHaveBeenCalled();
    expect(openAgents).toHaveBeenCalledWith([
      {
        sessionId: "worker-a",
        leadId: "lead",
        title: "Audit engine",
        harness: "codex",
      },
      {
        sessionId: "worker-b",
        leadId: "lead",
        title: "Audit UI",
        harness: "cursor",
      },
    ]);
  });
  it("gives the lead's transcript and composer the whole pane", async () => {
    const lead = {
      ...newSession("codex", "/repo", "codex:one"),
      id: "lead",
      blocks: [
        { id: "user", role: "user" as const, text: "Build the feature" },
        {
          id: "answer",
          role: "assistant" as const,
          text: "I am coordinating the work.",
        },
      ],
    };
    const task: OrchestrationTask = {
      id: "task",
      sessionId: "worker",
      title: "UI worker",
      harness: "codex",
      model: "codex:two",
      prompt: "Build UI",
      files: ["ui"],
      scopes: ["/repo/ui"],
      dependsOn: [],
      status: "running",
      accepted: false,
      delivered: false,
      result: "",
    };
    emptyRuns.push({
      version: 1,
      leadId: lead.id,
      cwd: lead.cwd,
      status: "active",
      allowedHarnesses: ["codex"],
      maxWorkers: 2,
      cli: "vibegrid",
      tasks: [
        task,
        {
          ...task,
          id: "second-task",
          sessionId: "second",
          title: "Check worker",
        },
      ],
      continuations: 0,
      requests: {},
    });
    const submit = vi.fn();
    const approve = vi.fn();
    const reply = vi.fn();
    const open = vi.fn();
    const noop = () => {};
    function LeadPane({ id = lead.id, undoLocked = false } = {}) {
      const [selectedId, inspect] = useState<string | null>(null);
      return createElement(
        OrchestrationActions.Provider,
        { value: { update: noop, confirm: async () => {}, retry: noop, open } },
        createElement(
          OrchestrationWorkers.Provider,
          { value: { selectedId, inspect } },
          createElement(SessionPane, {
            session: { ...lead, id },
            reviewUndoLocked: undoLocked,
            visible: true,
            focused: true,
            inSplit: false,
            composerFocused: true,
            recents: [],
            onFocus: noop,
            onClose: noop,
            onCwdChange: noop,
            onBranchChange: noop,
            onModelChange: noop,
            onModelSettingsChange: noop,
            onRuntimeModeChange: noop,
            onSubmit: submit,
            onStop: noop,
            onCompactContext: () => false,
            onPlaceSessionInFolder: noop,
            onDeleteQueuedMessage: noop,
            onEditQueuedMessage: noop,
            onQueuedMessageEditingChange: noop,
            onSteerQueuedMessage: noop,
            onResumeQueue: noop,
            onApproval: approve,
            onQuestionReply: reply,
            onOpenFile: noop,
            onOpenDiff: noop,
            onOpenPlan: noop,
            onBuildPlan: noop,
            onNewTerminal: noop,
          }),
        ),
      );
    }
    await act(async () => root.render(createElement(LeadPane)));
    expect(container.querySelector("[data-orchestration-agents]")).toBeNull();
    expect(container.textContent).toContain("I am coordinating the work.");
    expect(container.textContent).not.toContain("UI worker");
    expect(open).not.toHaveBeenCalled();
    const composer = container.querySelector("textarea")!;
    await input(composer, "Ask the UI worker to check keyboard navigation.");
    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(submit).toHaveBeenCalledWith(
      "lead",
      "Ask the UI worker to check keyboard navigation.",
      [],
      { intent: "default" },
    );
    for (const status of ["active", "paused", "finished", "stopped"] as const) {
      emptyRuns[0] = { ...emptyRuns[0], status };
      for (const id of ["lead", "worker", "unrelated"]) {
        await act(async () => root.render(createElement(LeadPane, { id })));
        expect(
          container
            .querySelector("[data-review-undo-locked]")
            ?.getAttribute("data-review-undo-locked"),
        ).toBe(
          String(
            id !== "unrelated" && (status === "active" || status === "paused"),
          ),
        );
      }
    }
    await act(async () =>
      root.render(createElement(LeadPane, { undoLocked: true })),
    );
    expect(
      container
        .querySelector("[data-review-undo-locked]")
        ?.getAttribute("data-review-undo-locked"),
    ).toBe("true");
  });

  it("shows a blocked agent as the lead's to answer, not the user's", async () => {
    const summary: OrchestrationSummary = {
      status: "active",
      live: true,
      tasks: [
        {
          sessionId: "worker",
          title: "UI worker",
          harness: "codex",
          model: "codex:two",
          status: "running",
          needsInput: true,
        },
        {
          sessionId: "second",
          title: "Check worker",
          harness: "codex",
          model: "codex:two",
          status: "running",
          needsInput: true,
        },
      ],
    };
    function Card() {
      const [selectedId, inspect] = useState<string | null>(null);
      return createElement(
        OrchestrationWorkers.Provider,
        { value: { selectedId, inspect } },
        createElement(OrchestrationSidebarAgents, { leadId: "lead", summary }),
      );
    }
    await act(async () => root.render(createElement(Card)));
    expect(container.textContent).toContain("UI worker");
    expect(
      container.querySelector(
        '[data-orchestration-agent="worker"] [aria-expanded="true"]',
      ),
    ).not.toBeNull();
    expect(container.textContent).toContain("Worker Two");
    expect(button("Allow")).toBeUndefined();
    expect(button("Deny")).toBeUndefined();
    expect(container.textContent).not.toContain("Which check should I run?");
  });

  it("inspects an agent without taking the card's click or its tab", async () => {
    const summary: OrchestrationSummary = {
      status: "active",
      live: true,
      tasks: [
        {
          sessionId: "worker",
          title: "UI worker",
          harness: "codex",
          model: "codex:two",
          status: "running",
        },
      ],
    };
    const selectCard = vi.fn();
    const openDetails = vi.fn();
    function Card() {
      const [selectedId, inspect] = useState<string | null>(null);
      return createElement(
        "div",
        { onClick: selectCard },
        createElement(
          OrchestrationWorkers.Provider,
          { value: { selectedId, inspect, openDetails } },
          createElement(OrchestrationSidebarAgents, {
            leadId: "lead",
            summary,
          }),
        ),
      );
    }
    await act(async () => root.render(createElement(Card)));
    await click(
      container.querySelector('[aria-label="Agent details: UI worker"]')!,
    );
    expect(selectCard).not.toHaveBeenCalled();
    await click(button("See details"));
    expect(openDetails).toHaveBeenCalledWith({
      sessionId: "worker",
      leadId: "lead",
      title: "UI worker",
      harness: "codex",
    });
    expect(selectCard).not.toHaveBeenCalled();
  });

  it("expands any number of agents at once", async () => {
    const summary: OrchestrationSummary = {
      status: "active",
      live: true,
      tasks: ["one", "two", "three"].map((id) => ({
        sessionId: id,
        title: `Agent ${id}`,
        harness: "codex" as const,
        model: "codex:two",
        status: "running" as const,
      })),
    };
    function Card() {
      const [selectedId, inspect] = useState<string | null>(null);
      return createElement(
        OrchestrationWorkers.Provider,
        { value: { selectedId, inspect } },
        createElement(OrchestrationSidebarAgents, { leadId: "lead", summary }),
      );
    }
    await act(async () => root.render(createElement(Card)));
    const row = (id: string) =>
      container.querySelector<HTMLElement>(
        `[data-orchestration-agent="${id}"] button`,
      )!;
    const openIds = () =>
      [...container.querySelectorAll("[data-orchestration-agent]")]
        .filter((entry) => entry.querySelector("[aria-expanded=true]"))
        .map((entry) => entry.getAttribute("data-orchestration-agent"));
    await click(row("one"));
    await click(row("three"));
    expect(openIds()).toEqual(["one", "three"]);
    await click(row("one"));
    expect(openIds()).toEqual(["three"]);
  });

  it("explains paused recovery and opens the conversation blocking Resume", async () => {
    const task: OrchestrationTask = {
      id: "task",
      sessionId: "worker",
      title: "Interrupted worker",
      harness: "codex",
      model: "codex:two",
      prompt: "Implement",
      files: ["src"],
      scopes: ["/repo/src"],
      dependsOn: [],
      status: "cancelled",
      accepted: false,
      delivered: false,
      result: "",
    };
    emptyRuns.push({
      version: 1,
      leadId: "lead",
      cwd: "/repo",
      status: "paused",
      allowedHarnesses: ["codex"],
      maxWorkers: 2,
      cli: "vibegrid",
      tasks: [task],
      continuations: 0,
      requests: {},
    });
    vi.mocked(orchestrator.resumeBlocker).mockReturnValue({
      ...newSession("codex", "/repo"),
      id: "investigation",
      title: "Investigating the failure",
      busy: true,
    });
    const open = vi.fn();
    const summary: OrchestrationSummary = {
      status: "paused",
      live: true,
      tasks: [
        {
          sessionId: task.sessionId,
          title: task.title,
          harness: task.harness,
          model: task.model,
          status: task.status,
        },
      ],
    };

    await act(async () =>
      root.render(
        createElement(
          OrchestrationActions.Provider,
          {
            value: {
              update: () => {},
              confirm: async () => {},
              retry: () => {},
              open,
            },
          },
          createElement(OrchestrationSidebarAgents, {
            leadId: "lead",
            summary,
          }),
        ),
      ),
    );

    expect(container.textContent).toContain(
      "Resume continues interrupted workers from their retained checkouts",
    );
    expect(container.textContent).toContain(
      "Investigating the failure is still running in this project.",
    );
    expect(button("Resume").hasAttribute("disabled")).toBe(true);
    await click(button("Open blocker"));
    expect(open).toHaveBeenCalledWith("investigation");
  });
});
