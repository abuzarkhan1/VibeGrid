// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionPane, type SessionPaneProps } from "./SessionPane";
import { clearComposerDraft, setComposerDraft } from "../model/draftCache";
import { resetComposerPredictionStore } from "../model/composerPrediction";

const textPrompt = vi.hoisted(() => vi.fn());
const mcpInvoke = vi.hoisted(() => vi.fn());
const stable = vi.hoisted(() => ({
  branches: { branches: { current: "main", detached: false, branches: [] }, settled: true },
  runs: [] as unknown[],
}));

vi.mock("../../../integrations/harness", () => ({
  canCompactHarnessContext: () => true,
  canRunHarnessTextPrompt: () => true,
  runHarnessTextPrompt: textPrompt,
}));
vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...original,
    invoke: (command: string, args?: unknown) =>
      command === "mcp_discover" || command === "claude_mcp_list"
        ? mcpInvoke(command, args)
        : original.invoke(command, args),
  };
});
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../../source-control/hooks/useProjectBranches", async (original) => ({
  ...(await original<
    typeof import("../../source-control/hooks/useProjectBranches")
  >()),
  useProjectBranchesState: () => stable.branches,
}));
vi.mock("../hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("./AgentTranscript", () => ({ AgentTranscript: () => null }));
vi.mock("../../orchestration/model/orchestration", async (original) => ({
  ...(await original<
    typeof import("../../orchestration/model/orchestration")
  >()),
  orchestrator: {
    subscribe: () => () => {},
    snapshot: () => stable.runs,
    hydrate: async () => {},
  },
}));
vi.mock("../../vibes/model/vibe", async (original) => ({
  ...(await original<typeof import("../../vibes/model/vibe")>()),
  vibeForSession: () => null,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  localStorage.clear();
  sessionStorage.clear();
  resetComposerPredictionStore();
  clearComposerDraft("chat");
  textPrompt.mockReset();
  mcpInvoke.mockReset();
  mcpInvoke.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearComposerDraft("chat");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const noop = () => {};

function props(): SessionPaneProps {
  return {
    session: {
      id: "chat",
      title: "Chat",
      cwd: "/repo",
      harness: "claude",
      model: "claude-sonnet",
      modelSettings: {},
      runtimeMode: "supervised",
      blocks: [
        { id: "u1", role: "user", text: "Fix the failing test." },
        { id: "a1", role: "assistant", text: "Updated the fixture." },
      ],
    },
    visible: true,
    focused: true,
    inSplit: false,
    composerFocused: false,
    recents: [],
    onFocus: noop,
    onClose: noop,
    onCwdChange: noop,
    onBranchChange: noop,
    onWorkspaceModeChange: noop,
    onWorktreeBaseChange: noop,
    onModelChange: noop,
    onModelSettingsChange: noop,
    onRuntimeModeChange: noop,
    onSubmit: noop,
    onSaveDraft: noop,
    onRemoveDraft: noop,
    onStop: noop,
    onCompactContext: () => false,
    onPlaceSessionInFolder: noop,
    onDeleteQueuedMessage: noop,
    onEditQueuedMessage: noop,
    onQueuedMessageEditingChange: noop,
    onSteerQueuedMessage: noop,
    onResumeQueue: noop,
    onUsageLimitResume: noop,
    onUsageLimitResumeAtReset: noop,
    onUsageLimitDismiss: noop,
    onApproval: noop,
    onQuestionReply: noop,
    onOpenFile: noop,
    onOpenDiff: noop,
    onOpenPlan: noop,
    onBuildPlan: noop,
    onNewTerminal: noop,
  };
}

function field(): HTMLTextAreaElement {
  const input = container.querySelector("textarea");
  if (!input) throw new Error("composer textarea missing");
  return input;
}

function ghost(): HTMLElement | null {
  return container.querySelector('[data-testid="composer-prediction"]');
}

async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

it("an empty settled chat asks for a prediction and Tab takes the ghost", async () => {
  textPrompt.mockResolvedValue('{"suggestion":"Commit it."}');
  act(() => root.render(createElement(SessionPane, props())));

  // The composer reports an askable state before any suggestion exists, so the
  // request may start; nothing spawns before the parity start delay.
  await advance(999);
  expect(textPrompt).not.toHaveBeenCalled();
  await advance(1);
  expect(textPrompt).toHaveBeenCalledTimes(1);
  const call = textPrompt.mock.calls[0]![0] as {
    harness: string;
    cwd: string;
    model?: string;
    ephemeral: boolean;
    prompt: string;
  };
  expect(call.harness).toBe("claude");
  expect(call.cwd).toBe("/repo");
  expect(call.model).toBe("claude-haiku-4-5");
  expect(call.ephemeral).toBe(true);
  expect(call.prompt).toContain("Updated the fixture.");

  await act(async () => {
    await Promise.resolve();
  });
  expect(ghost()?.textContent).toContain("Commit it.");

  await act(async () => {
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
  });
  expect(field().value).toBe("Commit it.");
  expect(ghost()).toBeNull();

  // The taken suggestion settles the turn: no further request, ever.
  await advance(60_000);
  expect(textPrompt).toHaveBeenCalledTimes(1);
  expect(field().value).toBe("Commit it.");
});

it("a draft in the composer keeps the request from starting", async () => {
  setComposerDraft("chat", "a draft");
  act(() => root.render(createElement(SessionPane, props())));

  await advance(5_000);
  expect(textPrompt).not.toHaveBeenCalled();
  expect(ghost()).toBeNull();
  expect(field().value).toBe("a draft");
});
