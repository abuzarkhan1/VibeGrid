// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const restoreComposerSize = vi.hoisted(() => vi.fn());
const resizeComposer = vi.hoisted(() => vi.fn());

vi.mock("../model/composerResize", () => ({
  COMPOSER_MAX_HEIGHT: 160,
  resizeComposer,
  restoreComposerSize,
}));
vi.mock("../model/attachments", async (original) => ({
  ...(await original<typeof import("../model/attachments")>()),
  pickAttachments: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...original,
    invoke: (command: string, args?: unknown) =>
      command === "mcp_discover" || command === "claude_mcp_list"
        ? Promise.resolve([])
        : original.invoke(command, args),
  };
});
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({
  useProjectBranchesState: () => ({
    branches: {
      current: "main",
      detached: false,
      branches: [{ name: "main", remote: null, current: true }],
    },
    settled: true,
  }),
}));

import { Composer } from "./Composer";
import { clearMcpSettingsCache } from "../../settings/model/mcpSettingsCache";

type ObserverRecord = {
  callback: ResizeObserverCallback;
  targets: Element[];
};

describe("Composer ResizeObserver sizing", () => {
  let container: HTMLDivElement;
  let root: Root;
  let observers: ObserverRecord[];
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;

  beforeEach(() => {
    localStorage.clear();
    clearMcpSettingsCache();
    restoreComposerSize.mockReset();
    resizeComposer.mockReset();
    observers = [];
    frames = new Map();
    nextFrame = 1;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly record: ObserverRecord;
        constructor(callback: ResizeObserverCallback) {
          this.record = { callback, targets: [] };
          observers.push(this.record);
        }
        observe(target: Element) {
          this.record.targets.push(target);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = nextFrame;
      nextFrame += 1;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      frames.delete(id);
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("defers measuring the observed textarea until the next animation frame", async () => {
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: true,
          harness: "claude",
          model: "claude-sonnet",
          runtimeMode: "supervised",
          executionCwd: "/repo",
          hideProjectPicker: true,
          hideBranchPicker: true,
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange: () => {},
          onSubmit: vi.fn(),
        }),
      ),
    );

    const textarea = container.querySelector("textarea")!;
    const record = observers.find((observer) =>
      observer.targets.includes(textarea),
    );
    expect(record).toBeDefined();
    frames.clear();
    restoreComposerSize.mockClear();

    record!.callback(
      [
        {
          target: textarea,
          contentRect: { width: 420, height: 80 },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    );

    expect(restoreComposerSize).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);

    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(performance.now());
    });
    expect(restoreComposerSize).toHaveBeenCalledWith(textarea);
  });

  it("coalesces burst notifications into one frame", async () => {
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: true,
          harness: "claude",
          model: "claude-sonnet",
          runtimeMode: "supervised",
          executionCwd: "/repo",
          hideProjectPicker: true,
          hideBranchPicker: true,
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange: () => {},
          onSubmit: vi.fn(),
        }),
      ),
    );
    const textarea = container.querySelector("textarea")!;
    const record = observers.find((observer) =>
      observer.targets.includes(textarea),
    )!;
    frames.clear();
    restoreComposerSize.mockClear();
    const entry = [
      {
        target: textarea,
        contentRect: { width: 420, height: 80 },
      } as unknown as ResizeObserverEntry,
    ] as unknown as ResizeObserverEntry[];

    record.callback(entry, {} as ResizeObserver);
    record.callback(entry, {} as ResizeObserver);
    expect(frames.size).toBe(1);

    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(performance.now());
    });
    expect(restoreComposerSize).toHaveBeenCalledTimes(1);
  });
});
