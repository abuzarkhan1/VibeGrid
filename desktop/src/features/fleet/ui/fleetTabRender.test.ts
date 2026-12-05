// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ITerminalOptions } from "@xterm/xterm";

const pty = vi.hoisted(() => ({
  spawnPty: vi.fn(async (_id: string, _cwd: string) => {}),
  killPty: vi.fn(async () => {}),
  detachPty: vi.fn(async () => {}),
  resizePty: vi.fn(async () => {}),
  writePty: vi.fn(async (_id: string, _input: string) => {}),
  subscribePty: vi.fn(() => () => {}),
  getPtyStatus: vi.fn(async () => ({ foreground: null })),
}));
vi.mock("../../../platform/tauri/pty", () => pty);
vi.mock("../../terminal/model/terminalLayout", () => ({
  fitTerminal: () => null,
  applyTerminalChrome: () => {},
  resetGridStretch: () => {},
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    constructor(options: ITerminalOptions) {
      void options;
    }
    cols = 80;
    rows = 24;
    options = {};
    parser = { registerOscHandler: () => ({ dispose() {} }) };
    buffer = {
      active: { type: "normal" },
      onBufferChange: () => ({ dispose() {} }),
    };
    open() {}
    loadAddon() {}
    focus() {}
    dispose() {}
    write() {}
    writeln() {}
    paste() {}
    input() {}
    clear() {}
    hasSelection() {
      return false;
    }
    onData() {
      return { dispose() {} };
    }
    onRender() {
      return { dispose() {} };
    }
    attachCustomKeyEventHandler() {}
    attachCustomWheelEventHandler() {}
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) =>
    command === "control_load" ? null : [],
  ),
  isTauri: () => false,
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async () => () => {},
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(async () => {}),
}));

import { PaneTree } from "../../workspace/ui/PaneTree";
import { createManagedFleet, createTerminalFleet } from "../model/fleetGrid";
import { fleetTerminalInput } from "../model/fleetCommand";

let container: HTMLDivElement;
let root: Root;
const noop = () => {};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fleetProps() {
  const managed = createManagedFleet({
    harnessId: "claude",
    cwd: "/repo",
    paneCount: 4,
    autonomous: false,
  });
  return {
    visible: true,
    layout: managed.tab.layout,
    sessions: managed.sessions,
    editorPanes: [],
    dirtyFileIds: new Set<string>(),
    fileErrorCounts: new Map<string, number>(),
    focusedId: managed.tab.focusedId,
    composerFocused: false,
    recents: [],
    onFocus: noop,
    onClose: noop,
    onSelectFile: noop,
    onCloseFile: noop,
    onCloseOtherFiles: noop,
    onReorderFiles: noop,
    onFileDirtyChange: noop,
    onFileErrorCountChange: noop,
    onRatio: noop,
    onCwdChange: noop,
    onBranchChange: noop,
    onModelChange: noop,
    onModelSettingsChange: noop,
    onRuntimeModeChange: noop,
    onSubmit: noop,
    onStop: noop,
    onCompactContext: noop,
    onPlaceSessionInFolder: noop,
    onDeleteQueuedMessage: noop,
    onEditQueuedMessage: noop,
    onQueuedMessageEditingChange: noop,
    onSteerQueuedMessage: noop,
    onResumeQueue: noop,
    onApproval: noop,
    onQuestionReply: noop,
    onOpenFile: noop,
    onOpenDiff: noop,
    onOpenPlan: noop,
    onUpdatePlan: noop,
    onBuildPlan: noop,
    onMovePane: noop,
    onDetachPane: noop,
    onNewTerminal: noop,
  };
}

it("renders a 2x2 fleet as four managed session panes without spawning PTYs", async () => {
  const props = fleetProps();
  await act(async () => {
    root.render(createElement(PaneTree, props));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.querySelectorAll("[data-pane-content]")).toHaveLength(4);
  expect(container.querySelectorAll("[data-session-drop]")).toHaveLength(4);
  expect(container.querySelectorAll("[data-session-composer]")).toHaveLength(4);
  expect(pty.spawnPty).not.toHaveBeenCalled();
  expect(pty.writePty).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Claude Code 1");
  expect(container.textContent).toContain("Claude Code 4");
});

it("launches four interactive Antigravity terminals without mounting composers", async () => {
  const { tab, config } = createTerminalFleet({
    harnessId: "antigravity",
    cwd: "/repo",
    paneCount: 4,
    autonomous: false,
  });
  const fileIds = new Set(config.panes.map(({ paneId }) => paneId));
  const input = fleetTerminalInput(
    "/Applications/Agent Tools/agy",
    "antigravity",
    false,
    false,
  );
  const props = {
    ...fleetProps(),
    layout: tab.layout,
    focusedId: tab.focusedId,
    sessions: [],
    editorPanes: tab.terminalPanes,
    terminalInitialInput: (id: string) => (fileIds.has(id) ? input : undefined),
  };
  await act(async () => {
    root.render(createElement(PaneTree, props));
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });

  expect(container.querySelectorAll("[data-pane-content]")).toHaveLength(4);
  expect(container.querySelectorAll("[data-session-composer]")).toHaveLength(0);
  expect(pty.spawnPty).toHaveBeenCalledTimes(4);
  expect(pty.writePty).not.toHaveBeenCalled();
  for (const id of fileIds) {
    expect(pty.spawnPty).toHaveBeenCalledWith(id, "/repo", 80, 24, {
      id,
      initialInput: "clear; '/Applications/Agent Tools/agy'\r",
    });
  }
});
