import { expect, it, vi } from "vitest";
import type { ISearchOptions } from "@xterm/addon-search";
import {
  findInTerminal,
  terminalSearchOptions,
  type TerminalFindAddon,
} from "./terminalSearch";

function fakeAddon(found = true) {
  const calls: {
    next: [string, ISearchOptions | undefined][];
    previous: [string, ISearchOptions | undefined][];
    cleared: number;
  } = { next: [], previous: [], cleared: 0 };
  const addon: TerminalFindAddon = {
    findNext: vi.fn((query: string, options?: ISearchOptions) => {
      calls.next.push([query, options]);
      return found;
    }),
    findPrevious: vi.fn((query: string, options?: ISearchOptions) => {
      calls.previous.push([query, options]);
      return found;
    }),
    clearDecorations: vi.fn(() => {
      calls.cleared += 1;
    }),
  };
  return { addon, calls };
}

it("searches forward with case, regex and decorations pinned", () => {
  const { addon, calls } = fakeAddon();
  const result = findInTerminal(addon, "Error", "next", true);
  expect(result).toBe("found");
  expect(calls.next).toHaveLength(1);
  expect(calls.next[0][0]).toBe("Error");
  expect(calls.next[0][1]).toEqual({
    caseSensitive: true,
    regex: false,
    decorations: terminalSearchOptions(true).decorations,
  });
  expect(calls.previous).toHaveLength(0);
});

it("searches backward when asked, keeping case sensitivity", () => {
  const { addon, calls } = fakeAddon(false);
  const result = findInTerminal(addon, "warn", "previous", false);
  expect(result).toBe("missing");
  expect(calls.previous).toHaveLength(1);
  expect(calls.previous[0][0]).toBe("warn");
  expect(calls.previous[0][1]?.caseSensitive).toBe(false);
  expect(calls.next).toHaveLength(0);
});

it("clears decorations instead of searching an empty query", () => {
  const { addon, calls } = fakeAddon();
  expect(findInTerminal(addon, "", "next", false)).toBe("empty");
  expect(calls.cleared).toBe(1);
  expect(calls.next).toHaveLength(0);
  expect(calls.previous).toHaveLength(0);
});
