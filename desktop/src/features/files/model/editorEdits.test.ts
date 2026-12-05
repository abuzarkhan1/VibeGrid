import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyEditorEdits,
  registerEditorEdits,
  resetEditorEdits,
} from "./editorEdits";

afterEach(() => resetEditorEdits());

describe("editor edit registry", () => {
  it("applies edits to the editor mounted for that path", () => {
    const apply = vi.fn();
    registerEditorEdits("/repo/src/a.ts", apply);

    expect(
      applyEditorEdits("/repo/src/a.ts", [{ from: 0, to: 1, text: "x" }]),
    ).toBe(true);
    expect(apply).toHaveBeenCalledWith([{ from: 0, to: 1, text: "x" }]);
  });

  it("reports when no editor holds the file", () => {
    expect(applyEditorEdits("/repo/src/missing.ts", [])).toBe(false);
  });

  it("unregisters only its own handler", () => {
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = registerEditorEdits("/repo/src/a.ts", first);
    registerEditorEdits("/repo/src/a.ts", second);
    releaseFirst();

    applyEditorEdits("/repo/src/a.ts", [{ from: 0, to: 0, text: "x" }]);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("stops applying after the editor unmounts", () => {
    const apply = vi.fn();
    const release = registerEditorEdits("/repo/src/a.ts", apply);
    release();

    expect(applyEditorEdits("/repo/src/a.ts", [])).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});
