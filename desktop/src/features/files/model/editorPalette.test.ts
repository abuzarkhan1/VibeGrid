import { describe, expect, it, vi } from "vitest";
import { ALT, MOD } from "../../../platform/tauri/platform";
import {
  activeEditor,
  editorPaletteCommands,
  focusActiveEditor,
  paletteModeFor,
  paletteQuery,
  parseGotoLine,
  registerActiveEditor,
  subscribeActiveEditor,
  type EditorPaletteContext,
} from "./editorPalette";

function context(path = "src/a.ts"): EditorPaletteContext {
  return {
    path,
    lineCount: () => 40,
    save: vi.fn(),
    revealLine: vi.fn(),
    revealOffset: vi.fn(),
    symbols: vi.fn(async () => []),
    workspaceSymbols: vi.fn(async () => []),
    problems: vi.fn(() => []),
    subscribeProblems: () => () => {},
    find: vi.fn(),
    replace: vi.fn(),
    foldAll: vi.fn(),
    unfoldAll: vi.fn(),
  };
}

describe("palette mode parsing", () => {
  it.each([
    ["", "files"],
    ["App", "files"],
    [">", "commands"],
    ["> save", "commands"],
    ["  > save", "commands"],
    [":", "gotoLine"],
    [":12", "gotoLine"],
    ["@", "symbols"],
    ["@widget", "symbols"],
    ["#", "workspaceSymbols"],
    ["#widget", "workspaceSymbols"],
    ["!", "problems"],
    ["!type", "problems"],
  ] as const)("reads %j as %s", (query, mode) => {
    expect(paletteModeFor(query)).toBe(mode);
  });

  it("strips the mode prefix and surrounding space", () => {
    expect(paletteQuery(">  save file ", "commands")).toBe("save file");
    expect(paletteQuery(": 12:4", "gotoLine")).toBe("12:4");
    expect(paletteQuery("@  Widget", "symbols")).toBe("Widget");
    expect(paletteQuery("#  Widget", "workspaceSymbols")).toBe("Widget");
    expect(paletteQuery("  App  ", "files")).toBe("  App  ");
  });
});

describe("parseGotoLine", () => {
  it("reads a line and an optional column", () => {
    expect(parseGotoLine("12")).toEqual({ line: 12, column: 1 });
    expect(parseGotoLine(" 12:5 ")).toEqual({ line: 12, column: 5 });
  });

  it("rejects empty, zero and non-numeric input", () => {
    expect(parseGotoLine("")).toBeNull();
    expect(parseGotoLine("0")).toBeNull();
    expect(parseGotoLine("12:0")).toBeNull();
    expect(parseGotoLine("twelve")).toBeNull();
    expect(parseGotoLine("12:")).toBeNull();
  });
});

describe("editor palette command catalog", () => {
  it("lists the editor commands in stable order", () => {
    expect(editorPaletteCommands.map((command) => command.id)).toEqual([
      "editor.save",
      "editor.gotoLine",
      "editor.symbols",
      "editor.workspaceSymbols",
      "editor.problems",
      "editor.find",
      "editor.replace",
      "editor.foldAll",
      "editor.unfoldAll",
    ]);
  });

  it("advertises the shortcuts the editor already binds", () => {
    const hints = new Map(
      editorPaletteCommands.map((command) => [command.id, command.hint]),
    );
    expect(hints.get("editor.save")).toBe(`${MOD}S`);
    expect(hints.get("editor.find")).toBe(`${MOD}F`);
    expect(hints.get("editor.replace")).toBe(`${MOD}${ALT}F`);
    expect(hints.get("editor.gotoLine")).toBe(":");
    expect(hints.get("editor.symbols")).toBe("@");
    expect(hints.get("editor.workspaceSymbols")).toBe("#");
    expect(hints.get("editor.problems")).toBe("!");
  });
});

describe("active editor registry", () => {
  it("returns the newest editor and falls back when it releases", () => {
    const first = context("src/a.ts");
    const second = context("src/b.ts");

    const releaseFirst = registerActiveEditor(first);
    expect(activeEditor()).toBe(first);

    const releaseSecond = registerActiveEditor(second);
    expect(activeEditor()).toBe(second);

    releaseSecond();
    expect(activeEditor()).toBe(first);

    releaseFirst();
    expect(activeEditor()).toBeNull();
  });

  it("notifies subscribers once per change and ignores a repeated release", () => {
    const release = registerActiveEditor(context());
    const listener = vi.fn();
    const unsubscribe = subscribeActiveEditor(listener);

    release();
    release();

    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(activeEditor()).toBeNull();
  });

  it("moves a focused editor to the front without duplicating it", () => {
    const first = context("src/a.ts");
    const second = context("src/b.ts");
    const releaseFirst = registerActiveEditor(first);
    const releaseSecond = registerActiveEditor(second);
    expect(activeEditor()).toBe(second);

    focusActiveEditor(first);
    expect(activeEditor()).toBe(first);

    releaseSecond();
    expect(activeEditor()).toBe(first);
    releaseFirst();
    expect(activeEditor()).toBeNull();
  });

  it("notifies when focus moves, but not when that editor is already first", () => {
    const first = context("src/a.ts");
    const second = context("src/b.ts");
    const releaseFirst = registerActiveEditor(first);
    const releaseSecond = registerActiveEditor(second);
    const listener = vi.fn();
    const unsubscribe = subscribeActiveEditor(listener);

    focusActiveEditor(second);
    expect(listener).not.toHaveBeenCalled();
    focusActiveEditor(first);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    releaseSecond();
    releaseFirst();
  });
});
