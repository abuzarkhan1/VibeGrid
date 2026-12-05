import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerEditorReveal,
  requestEditorReveal,
  resetEditorReveal,
} from "./editorReveal";

beforeEach(() => {
  resetEditorReveal();
});

describe("editorReveal", () => {
  it("routes a request to the registered editor immediately", () => {
    const handler = vi.fn();
    const unregister = registerEditorReveal("/repo/a.ts", handler);
    expect(requestEditorReveal("/repo/a.ts", 12, 3)).toBe(true);
    expect(handler).toHaveBeenCalledWith(12, 3);
    unregister();
    expect(requestEditorReveal("/repo/a.ts", 1)).toBe(false);
  });

  it("holds a request until the editor for that path registers", () => {
    expect(requestEditorReveal("/repo/b.ts", 7)).toBe(false);
    const handler = vi.fn();
    registerEditorReveal("/repo/b.ts", handler);
    expect(handler).toHaveBeenCalledWith(7, undefined);
    // A held request is consumed once.
    expect(requestEditorReveal("/repo/b.ts", 9)).toBe(true);
  });

  it("unregistering drops only its own handler", () => {
    const first = vi.fn();
    const second = vi.fn();
    const unregisterFirst = registerEditorReveal("/repo/c.ts", first);
    registerEditorReveal("/repo/c.ts", second);
    unregisterFirst();
    expect(requestEditorReveal("/repo/c.ts", 4)).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(4, undefined);
  });
});
