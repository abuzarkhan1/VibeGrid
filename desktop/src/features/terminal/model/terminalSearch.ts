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

// Fallbacks for non-DOM environments; the live decorations resolve the
// theme's terminal search tokens so they follow the active accent and scheme.
export const TERMINAL_SEARCH_DECORATIONS = {
  matchBackground: "#64748b4d",
  matchBorder: "#64748b80",
  matchOverviewRuler: "#64748bcc",
  activeMatchBackground: "#fbbf2459",
  activeMatchBorder: "#fbbf24e6",
  activeMatchColorOverviewRuler: "#fbbf24e6",
};

type DecorationKey = keyof typeof TERMINAL_SEARCH_DECORATIONS;

const DECORATION_TOKENS: Record<DecorationKey, string> = {
  matchBackground: "--color-terminal-search-match",
  matchBorder: "--color-terminal-search-match-border",
  matchOverviewRuler: "--color-terminal-search-match-ruler",
  activeMatchBackground: "--color-terminal-search-active",
  activeMatchBorder: "--color-terminal-search-active-border",
  activeMatchColorOverviewRuler: "--color-terminal-search-active-ruler",
};

/** Canvas and decoration colors need concrete rgba() values, not var(). */
function concreteColor(value: string): string | null {
  const rgb = value.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = rgb[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      const alpha =
        parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
      return `rgba(${Math.round(parts[0])}, ${Math.round(parts[1])}, ${Math.round(parts[2])}, ${alpha})`;
    }
  }
  const srgb = value.match(/^color\(srgb\s+([^)]+)\)$/);
  if (srgb) {
    const parts = srgb[1]
      .split(/[\s/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      const alpha =
        parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
      return `rgba(${Math.round(parts[0] * 255)}, ${Math.round(parts[1] * 255)}, ${Math.round(parts[2] * 255)}, ${alpha})`;
    }
  }
  return null;
}

function resolveToken(variable: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const probe = document.createElement("span");
  probe.style.color = `var(${variable})`;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return concreteColor(computed) ?? fallback;
}

export function terminalSearchDecorations(): Record<DecorationKey, string> {
  const decorations = {} as Record<DecorationKey, string>;
  for (const key of Object.keys(DECORATION_TOKENS) as DecorationKey[]) {
    decorations[key] = resolveToken(
      DECORATION_TOKENS[key],
      TERMINAL_SEARCH_DECORATIONS[key],
    );
  }
  return decorations;
}

export function terminalSearchOptions(caseSensitive: boolean): ISearchOptions {
  return {
    caseSensitive,
    regex: false,
    decorations: terminalSearchDecorations(),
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
