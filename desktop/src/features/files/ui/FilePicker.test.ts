// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { projectFiles, remoteFiles, loadProjectFiles, rankProjectFiles } = vi.hoisted(() => {
  const projectFiles = [
    {
      path: "/repo/src/App.tsx",
      relative: "src/App.tsx",
      name: "App.tsx",
    },
  ];
  const remoteFiles = [{
    path: "remote://env/home/me/repo/src/App.tsx",
    relative: "src/App.tsx",
    name: "App.tsx",
  }];
  return {
    projectFiles,
    remoteFiles,
    loadProjectFiles: vi.fn((cwd: string) =>
      cwd.startsWith("remote://") ? Promise.resolve(remoteFiles) : new Promise(() => {}),
    ),
    rankProjectFiles: vi.fn((_files: unknown[], query: string) =>
      query.trim() && !query.toLowerCase().includes("app")
        ? []
        : (_files as typeof projectFiles).map((file) => ({
            ...file,
            score: 1,
            positions: [],
          })),
    ),
  };
});

vi.mock("../model/fileIndex", () => ({
  loadProjectFiles,
  peekProjectFiles: vi.fn((cwd: string) => cwd.startsWith("remote://") ? null : projectFiles),
  rankProjectFiles,
  recentOpenedFiles: vi.fn(() => []),
  rememberOpenedFile: vi.fn(),
}));

vi.mock("../../projects/model/recents", () => ({
  looksLikeProject: (path: string) => path !== "~",
}));

import { FilePicker, reloadActionHint } from "./FilePicker";
import {
  registerActiveEditor,
  type EditorPaletteContext,
  type PaletteProblem,
} from "../model/editorPalette";

let container: HTMLDivElement;
let root: Root;
let releases: Array<() => void> = [];

const FIXTURE_PROBLEMS: PaletteProblem[] = [
  {
    from: 4,
    to: 9,
    line: 1,
    severity: "error",
    message: "Type 'string' is not assignable to type 'number'.",
    source: "TypeScript",
  },
];

function registerEditor(
  overrides: Partial<EditorPaletteContext> = {},
): EditorPaletteContext {
  const context: EditorPaletteContext = {
    path: "/repo/src/App.tsx",
    lineCount: () => 40,
    save: vi.fn(),
    revealLine: vi.fn(),
    revealOffset: vi.fn(),
    symbols: vi.fn(async () => [
      { name: "Widget", kind: "class", depth: 0, line: 3, from: 12, to: 18 },
    ]),
    workspaceSymbols: vi.fn(async () => []),
    problems: vi.fn(() => FIXTURE_PROBLEMS),
    subscribeProblems: () => () => {},
    find: vi.fn(),
    replace: vi.fn(),
    foldAll: vi.fn(),
    unfoldAll: vi.fn(),
    ...overrides,
  };
  releases.push(registerActiveEditor(context));
  return context;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  for (const release of releases) release();
  releases = [];
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function renderPicker(initialQuery = "", commands?: Parameters<typeof FilePicker>[0]["commands"]) {
  const onOpenFile = vi.fn();
  const onRunAction = vi.fn();
  const onClose = vi.fn();
  act(() =>
    root.render(
      createElement(FilePicker, {
        open: true,
        cwd: "/repo",
        initialQuery,
        commands,
        onOpenFile,
        onRunAction,
        onClose,
      }),
    ),
  );
  return { onOpenFile, onRunAction, onClose };
}

function inputText(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(input: HTMLInputElement, key: string) {
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

describe("file picker command mode", () => {
  it("previews the selected command before running it", () => {
    const run = vi.fn();
    const { onClose } = renderPicker(">", {
      project: { label: "Open Project", description: "Choose a folder.", run },
    });
    const input = document.querySelector("input")!;
    expect(document.querySelector(".palette-preview")?.textContent).toContain("Choose a folder.");
    press(input, "PageDown");
    expect(document.querySelector(".palette-preview")?.textContent).toContain("Reload");
    expect(run).not.toHaveBeenCalled();
    press(input, "PageUp");
    press(input, "Enter");
    expect(run).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("formats reload shortcut hints for macOS and non-macOS", () => {
    expect(reloadActionHint("⌘", "⇧")).toBe("⌘⇧R");
    expect(reloadActionHint("Ctrl+", "Shift+")).toBe("Ctrl+Shift+R");
  });
  it("opens from an initial > query without ranking project files", () => {
    renderPicker(">");

    const dialog = document.querySelector<HTMLElement>("[data-file-picker]")!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    expect(dialog.getAttribute("aria-label")).toBe("Command Palette");
    expect(input.value).toBe(">");
    expect(input.placeholder).toBe("Type a command");
    expect(
      dialog.querySelector('[role="listbox"][aria-label="Commands"]'),
    ).not.toBeNull();
    expect(dialog.textContent).toContain("Reload VibeGrid");
    expect(dialog.textContent).toContain(reloadActionHint());
    expect(rankProjectFiles).not.toHaveBeenCalled();
  });

  it("only treats a leading > as command mode and reverts when it is deleted", () => {
    renderPicker();
    const dialog = document.querySelector<HTMLElement>("[data-file-picker]")!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;

    inputText(input, "App>");
    expect(dialog.getAttribute("aria-label")).toBe("Go to File");
    expect(
      dialog.querySelector('[role="listbox"][aria-label="Files"]'),
    ).not.toBeNull();

    rankProjectFiles.mockClear();
    inputText(input, ">");
    expect(dialog.getAttribute("aria-label")).toBe("Command Palette");
    expect(dialog.textContent).toContain("Reload VibeGrid");
    expect(rankProjectFiles).not.toHaveBeenCalled();

    inputText(input, "App");
    expect(dialog.getAttribute("aria-label")).toBe("Go to File");
    expect(
      dialog.querySelector('[role="listbox"][aria-label="Files"]'),
    ).not.toBeNull();
    expect(rankProjectFiles).toHaveBeenCalled();
  });

  it("fuzzy-filters and highlights commands with palette-specific empty copy", () => {
    renderPicker(">");
    const dialog = document.querySelector<HTMLElement>("[data-file-picker]")!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;

    inputText(input, "> rvg");
    const reload = [
      ...dialog.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes("Reload VibeGrid"))!;
    expect(reload).not.toBeUndefined();
    expect(reload.querySelectorAll(".text-accent")).toHaveLength(3);

    inputText(input, "> missing");
    expect(dialog.textContent).toContain("No matching commands");
    expect(dialog.textContent).not.toContain("No matching files");
  });

  it.each(["click", "Enter"] as const)(
    "runs the selected command and closes on %s",
    (method) => {
      const callbacks = renderPicker(">");
      const dialog = document.querySelector<HTMLElement>("[data-file-picker]")!;
      const input = dialog.querySelector<HTMLInputElement>("input")!;
      const reload = dialog.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      )!;

      if (method === "click") act(() => reload.click());
      else press(input, "Enter");

      expect(callbacks.onRunAction).toHaveBeenCalledExactlyOnceWith("reload");
      expect(callbacks.onClose).toHaveBeenCalledOnce();
      expect(callbacks.onOpenFile).not.toHaveBeenCalled();
    },
  );
});

describe("file picker on a remote project", () => {
  const cwd = "remote://env/home/me/repo";

  it("uses the shared file list and opens its remote path", async () => {
    const onOpenFile = vi.fn();
    const onClose = vi.fn();
    await act(async () =>
      root.render(
        createElement(FilePicker, {
          open: true,
          cwd,
          initialQuery: "app",
          onOpenFile,
          onRunAction: vi.fn(),
          onClose,
        }),
      ),
    );
    const dialog = document.querySelector<HTMLElement>("[data-file-picker]")!;
    expect(loadProjectFiles).toHaveBeenCalledWith(cwd, true);
    expect(dialog.textContent).toContain("App.tsx");

    press(dialog.querySelector<HTMLInputElement>("input")!, "Enter");
    expect(onOpenFile).toHaveBeenCalledExactlyOnceWith(remoteFiles[0].path, undefined, { exact: true });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows a connection error from the shared file list", async () => {
    loadProjectFiles.mockRejectedValueOnce(new Error("Machine is not connected"));
    await act(async () =>
      root.render(
        createElement(FilePicker, {
          open: true,
          cwd,
          onOpenFile: vi.fn(),
          onRunAction: vi.fn(),
          onClose: vi.fn(),
        }),
      ),
    );
    expect(document.body.textContent).toContain("Machine is not connected");
  });
});

describe("file picker editor commands", () => {
  function dialog() {
    return document.querySelector<HTMLElement>("[data-file-picker]")!;
  }
  function input() {
    return dialog().querySelector<HTMLInputElement>("input")!;
  }
  function rowWith(text: string) {
    return [
      ...dialog().querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes(text));
  }

  it("leaves editor commands out when no editor is active", () => {
    renderPicker(">");
    expect(dialog().textContent).not.toContain("Save File");
    expect(dialog().textContent).toContain("Reload VibeGrid");
  });

  it("adds editor commands while an editor is active", () => {
    registerEditor();
    renderPicker(">");
    expect(dialog().textContent).toContain("Save File");
    expect(dialog().textContent).toContain("Go to Line…");
    expect(dialog().textContent).toContain("Go to Symbol in File…");
    expect(dialog().textContent).toContain("Go to Symbol in Workspace…");
    expect(dialog().textContent).toContain("Show Problems");
  });

  it("saves the active editor and closes", () => {
    const editor = registerEditor();
    const callbacks = renderPicker("> save");

    press(input(), "Enter");

    expect(editor.save).toHaveBeenCalledOnce();
    expect(callbacks.onClose).toHaveBeenCalledOnce();
    expect(callbacks.onRunAction).not.toHaveBeenCalled();
  });

  it("switches to line mode from the Go to Line command", () => {
    registerEditor();
    const callbacks = renderPicker(">");

    act(() => rowWith("Go to Line…")!.click());

    expect(input().value).toBe(":");
    expect(dialog().getAttribute("aria-label")).toBe("Go to Line");
    expect(callbacks.onClose).not.toHaveBeenCalled();
  });

  it("switches to workspace symbol mode from its command", () => {
    registerEditor();
    const callbacks = renderPicker(">");

    act(() => rowWith("Go to Symbol in Workspace…")!.click());

    expect(input().value).toBe("#");
    expect(dialog().getAttribute("aria-label")).toBe("Go to Symbol in Workspace");
    expect(callbacks.onClose).not.toHaveBeenCalled();
  });

  it("lists workspace symbols and opens the file at the symbol", async () => {
    const editor = registerEditor({
      workspaceSymbols: vi.fn(async () => [
        {
          name: "Widget",
          kind: "class",
          path: "/repo/src/other.ts",
          line: 4,
          column: 5,
        },
      ]),
    });
    const callbacks = renderPicker("#wid");
    await act(async () => {
      await Promise.resolve();
    });

    expect(dialog().getAttribute("aria-label")).toBe("Go to Symbol in Workspace");
    expect(dialog().textContent).toContain("Widget");
    expect(dialog().textContent).toContain("src/other.ts:4");

    press(input(), "Enter");

    expect(editor.workspaceSymbols).toHaveBeenCalledWith("wid");
    expect(callbacks.onOpenFile).toHaveBeenCalledWith("/repo/src/other.ts", {
      line: 4,
      column: 5,
    });
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it("asks for a query before searching the workspace", () => {
    const editor = registerEditor();
    renderPicker("#");

    expect(dialog().textContent).toContain("Type a symbol name");
    expect(editor.workspaceSymbols).not.toHaveBeenCalled();
  });

  it("explains when no editor is active for workspace symbol mode", () => {
    renderPicker("#wid");
    expect(dialog().textContent).toContain("No editor is open");
  });

  it("reveals the line typed in : mode", () => {
    const editor = registerEditor();
    const callbacks = renderPicker(":12");

    expect(dialog().getAttribute("aria-label")).toBe("Go to Line");
    expect(dialog().textContent).toContain("Go to line 12");

    press(input(), "Enter");

    expect(editor.revealLine).toHaveBeenCalledWith(12, 1);
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it("asks for a line number in : mode", () => {
    registerEditor();
    renderPicker(":");
    expect(dialog().textContent).toContain("Type a line number");
  });

  it("lists symbols in @ mode and jumps to the chosen one", async () => {
    const editor = registerEditor();
    const callbacks = renderPicker("@wid");
    await act(async () => {
      await Promise.resolve();
    });

    expect(dialog().getAttribute("aria-label")).toBe("Go to Symbol");
    expect(dialog().textContent).toContain("Widget");
    expect(dialog().textContent).toContain("class");

    press(input(), "Enter");

    expect(editor.revealOffset).toHaveBeenCalledWith(12, 18);
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it("lists problems in ! mode and jumps to the diagnostic", () => {
    const editor = registerEditor();
    const callbacks = renderPicker("!");

    expect(dialog().getAttribute("aria-label")).toBe("Problems");
    expect(dialog().textContent).toContain("Type 'string' is not assignable");

    press(input(), "Enter");

    expect(editor.revealOffset).toHaveBeenCalledWith(4, 9);
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it("follows diagnostics that arrive after the palette opened", () => {
    let rows: PaletteProblem[] = [];
    const listeners = new Set<() => void>();
    registerEditor({
      problems: () => rows,
      subscribeProblems: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    renderPicker("!");

    expect(dialog().textContent).toContain("No problems in this file");

    act(() => {
      rows = FIXTURE_PROBLEMS;
      for (const listener of listeners) listener();
    });

    expect(dialog().textContent).toContain("Type 'string' is not assignable");
  });

  it("explains when no editor is active for symbol mode", () => {
    renderPicker("@");
    expect(dialog().textContent).toContain("No editor is open");
  });
});
