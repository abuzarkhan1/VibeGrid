// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { HarnessId } from "../../sessions/model/session";
import type { Skill } from "../../skills/model/skills";
import { QuickComposer } from "./QuickComposer";

const native = vi.hoisted(() => ({
  shown: () => {},
  skills: [] as Skill[],
  projects: ["/tmp/project"],
  harness: "codex" as HarnessId,
  lastContext: null as null | {
    harness: HarnessId;
    executionCwd: string;
    sessionId?: string;
    pickerOpen: boolean;
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(async (name, callback) => {
    if (name === "quick_composer_shown") native.shown = callback;
    return () => {};
  }),
}));
vi.mock("./useQuickPickerMotion", () => ({ useQuickPickerMotion: () => {} }));
vi.mock("./QuickWorkspaceControls", () => ({
  QuickWorkspaceControls: () => null,
}));
vi.mock("./QuickProjectIcon", () => ({
  QuickProjectIcon: () => null,
  loadQuickProjectAppearance: () => ({}),
}));
vi.mock("./QuickModelSelector", () => ({ QuickModelSelector: () => null }));
vi.mock("./useQuickAttachments", () => ({
  useQuickAttachments: () => ({ files: [], clear: () => {} }),
}));
vi.mock("../model/quickComposer", async (actual) => ({
  ...(await actual<object>()),
  loadQuickProjects: () => native.projects,
  initialQuickChoice: () => ({ harness: native.harness, model: "test" }),
  resolveQuickModel: () => ({
    harness: native.harness,
    id: "test",
    name: "Test model",
  }),
}));
vi.mock("../../sessions/ui/useComposerSkills", () => ({
  useComposerSkills: (input: {
    harness: HarnessId;
    executionCwd: string;
    sessionId?: string;
    pickerOpen: boolean;
  }) => {
    native.lastContext = input;
    return { skills: native.skills };
  },
}));
vi.mock("../../skills/model/skills", async (actual) => ({
  ...(await actual<object>()),
  hasNativeCommands: (harness: HarnessId) => harness === "omp",
}));

let root: Root;
let container: HTMLDivElement;
let prompt: HTMLTextAreaElement;

function commands() {
  return container.querySelector('[role="listbox"][aria-label="Commands"]');
}

function input(text: string, cursor = text.length) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(prompt, text);
    prompt.setSelectionRange(cursor, cursor);
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function key(key: string, options: KeyboardEventInit = {}) {
  await act(async () => {
    prompt.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  });
}

beforeEach(async () => {
  native.skills = [];
  native.projects = ["/tmp/project"];
  native.harness = "codex";
  native.lastContext = null;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 0;
  });
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(QuickComposer, { onShown: () => {} })),
  );
  prompt = container.querySelector("textarea")!;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(["Enter", "Tab"])(
  "offers /operator and completes it with %s before submitting the prompt",
  async (completionKey) => {
    input("/");
    expect(commands()?.textContent).toContain("Operator");
    input("/op");
    await key("ArrowDown");
    await key("ArrowUp");
    expect(
      commands()?.querySelector('[aria-selected="true"]')?.textContent,
    ).toContain("Operator");
    await key(completionKey);
    expect(prompt.value).toBe("/operator ");
    expect(prompt.selectionStart).toBe(prompt.value.length);
    expect(commands()).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith(
      "quick_composer_submit",
      expect.anything(),
    );

    input("/operator list my notes");
    await key("Enter");
    expect(invoke).toHaveBeenCalledWith("quick_composer_submit", {
      request: expect.objectContaining({
        prompt: "/operator list my notes",
        reveal: false,
      }),
    });
    expect(prompt.value).toBe("");
  },
);

it("completes a command by mouse while preserving the rest of the prompt and caret", async () => {
  input("  /op list my notes", 5);
  await act(async () =>
    commands()!.querySelector<HTMLButtonElement>('[role="option"]')!.click(),
  );
  expect(prompt.value).toBe("  /operator list my notes");
  expect(prompt.selectionStart).toBe("  /operator ".length);
  expect(prompt.selectionEnd).toBe(prompt.selectionStart);
  expect(document.activeElement).toBe(prompt);
  expect(commands()).toBeNull();
});

it("closes command suggestions with Escape before dismissing the composer", async () => {
  input("/op");
  await key("Escape");
  expect(commands()).toBeNull();
  expect(prompt.value).toBe("/op");
  expect(invoke).not.toHaveBeenCalledWith("quick_composer_dismiss");
  await key("Escape");
  expect(invoke).toHaveBeenCalledWith("quick_composer_dismiss");
});

it("does not suggest Operator inside normal text or paths and filters unknown commands", () => {
  for (const text of [
    "Explain /op",
    "/tmp/project",
    "https://example.com",
    "> /op",
  ]) {
    input(text);
    expect(commands()).toBeNull();
  }
  input("/unknown");
  expect(commands()?.textContent).toContain("No matching commands");
  expect(commands()?.querySelector('[role="option"]')).toBeNull();
});

it("preserves typed /operator for start-and-open and retains it after a failed launch", async () => {
  input("/operator list my notes");
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Could not start session"));
  await key("Enter", { metaKey: true });
  expect(invoke).toHaveBeenCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "/operator list my notes",
      reveal: true,
    }),
  });
  expect(prompt.value).toBe("/operator list my notes");
  expect(container.textContent).toContain("Could not start session");
  await act(async () => native.shown());
  expect(prompt.value).toBe("/operator list my notes");
  await key("Enter", { metaKey: true });
  expect(prompt.value).toBe("");
});

it("does not consume command selection keys during IME composition", async () => {
  input("/op");
  await key("Enter", { isComposing: true });
  expect(prompt.value).toBe("/op");
  expect(commands()).not.toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    "quick_composer_submit",
    expect.anything(),
  );
});

function modePill() {
  return container.querySelector('[aria-label^="Turn off"]');
}

it("lists every mode command and launches each in its mode", async () => {
  input("/");
  const listed = commands()!.textContent;
  for (const name of ["Plan", "Operator", "Orchestrator", "Draft"])
    expect(listed).toContain(name);

  input("/orch");
  await key("Enter");
  expect(prompt.value).toBe("/orchestrator ");
  // The command shows in the prompt only; the floating UI has no mode pill.
  expect(modePill()).toBeNull();
  input("/orchestrator ship it");
  await key("Enter");
  expect(invoke).toHaveBeenLastCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "ship it",
      intent: "orchestrate",
    }),
  });

  input("/draft remember this");
  expect(container.textContent).toContain("Save draft");
  await key("Enter");
  expect(invoke).toHaveBeenLastCalledWith("quick_composer_submit", {
    request: expect.objectContaining({ prompt: "remember this", draft: true }),
  });
});

it("keeps /plan in the prompt and sends the plan intent", async () => {
  input("/pla");
  await key("Enter");
  expect(prompt.value).toBe("/plan ");
  input("/plan sketch the refactor");
  await key("Enter");
  expect(invoke).toHaveBeenLastCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "sketch the refactor",
      intent: "plan",
    }),
  });
});

it("discovers project skills without duplicating modes or offering skill creation", async () => {
  native.skills = [
    {
      kind: "file",
      name: "review",
      description: "Review the current change",
      invocation: "review",
      path: "/tmp/project/.agents/skills/review/SKILL.md",
      scope: "project",
      source: "agents",
    },
    {
      kind: "file",
      name: "plan",
      description: "A provider plan command",
      invocation: "plan",
      path: "/tmp/project/.agents/skills/plan/SKILL.md",
      scope: "project",
      source: "agents",
    },
    {
      kind: "builtin",
      name: "create-skill",
      description: "Create a skill",
      invocation: "create-skill",
      scope: "builtin",
      source: "vibegrid",
    },
  ];

  input("/");
  expect(commands()?.textContent).toContain("Review the current change");
  expect(commands()?.textContent).not.toContain("Create a skill");
  expect(commands()?.textContent).not.toContain("A provider plan command");
  expect(native.lastContext).toEqual({
    harness: "codex",
    executionCwd: "/tmp/project",
    pickerOpen: true,
  });

  input("/rev");
  await key("Enter");
  expect(prompt.value).toBe("/review ");
  input("/review inspect this change");
  await key("Enter");
  expect(invoke).toHaveBeenLastCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "/review inspect this change",
      cwd: "/tmp/project",
      harness: "codex",
    }),
  });
});

it("completes and submits provider-native commands with their exact invocation", async () => {
  native.harness = "omp";
  native.skills = [
    {
      kind: "native",
      name: "compact",
      description: "Compact the provider context",
      invocation: "omp:compact",
      source: "omp",
    },
  ];
  await act(async () => native.shown());

  input("/OmP:COMP");
  expect(commands()?.textContent).toContain("Compact the provider context");
  await key("Tab");
  expect(prompt.value).toBe("/omp:compact ");
  input("/omp:compact keep the recent decisions");
  await key("Enter");
  expect(invoke).toHaveBeenLastCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "/omp:compact keep the recent decisions",
      harness: "omp",
    }),
  });
});

it("reloads the command catalog when the shown composer changes project and harness", async () => {
  native.projects = ["/tmp/other"];
  native.harness = "omp";
  await act(async () => native.shown());

  expect(native.lastContext).toEqual({
    harness: "omp",
    executionCwd: "/tmp/other",
    pickerOpen: false,
  });
  input("/");
  expect(native.lastContext).toEqual({
    harness: "omp",
    executionCwd: "/tmp/other",
    pickerOpen: true,
  });
});
