import type { ISearchOptions } from "@xterm/addon-search";

/** How long typing settles before the incremental search runs. */
export const TERMINAL_SEARCH_DEBOUNCE_MS = 90;

export type TerminalFindDirection = "next" | "previous";

/** The whole SearchAddon surface the find bar needs. */
export type TerminalFindAddon = {
  findNext(term: string, options?: ISearchOptions): boolean;
  findPrevious(term: string, options?: ISearchOptions): boolean;
  clearDecorations(): void;
};

// Alpha-blended so the same colors read on both terminal themes.
export const TERMINAL_SEARCH_DECORATIONS = {
  matchBackground: "#64748b4d",
  matchBorder: "#64748b80",
  matchOverviewRuler: "#64748bcc",
  activeMatchBackground: "#fbbf2459",
  activeMatchBorder: "#fbbf24e6",
  activeMatchColorOverviewRuler: "#fbbf24e6",
};

export function terminalSearchOptions(caseSensitive: boolean): ISearchOptions {
  return {
    caseSensitive,
    regex: false,
    decorations: { ...TERMINAL_SEARCH_DECORATIONS },
  };
}

export type TerminalFindResult = "empty" | "found" | "missing";

export function findInTerminal(
  addon: TerminalFindAddon,
  query: string,
  direction: TerminalFindDirection,
  caseSensitive: boolean,
): TerminalFindResult {
  if (!query) {
    addon.clearDecorations();
    return "empty";
  }
  const options = terminalSearchOptions(caseSensitive);
  const found =
    direction === "next"
      ? addon.findNext(query, options)
      : addon.findPrevious(query, options);
  return found ? "found" : "missing";
}
