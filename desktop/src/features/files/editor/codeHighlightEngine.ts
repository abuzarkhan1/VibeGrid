import type {
  CodeHighlighterPlugin,
  HighlightResult,
  ThemeInput,
} from "@streamdown/code";
import {
  bundledLanguages,
  bundledLanguagesInfo,
  createHighlighter,
  type BundledLanguage,
  type GrammarState,
} from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

// EXTERNAL(@streamdown/code): `@streamdown/code` stores every highlight result in an unbounded
// module-level `Map` and keys only on length plus first/last 100 chars, causing memory growth
// and cross-block collisions.
const DEFAULT_THEMES: [ThemeInput, ThemeInput] = ["light-plus", "dark-plus"];
const MAX_ENTRIES = 100;
const MAX_CACHED_CHARS = 500_000;

type Highlighter = Awaited<ReturnType<typeof createHighlighter>>;
type HighlightCallback = (result: HighlightResult) => void;

export type BoundedCodePlugin = CodeHighlighterPlugin & {
  cachedResults(): number;
};

const engine = createJavaScriptRegexEngine({ forgiving: true });
const aliases: Record<string, string> = Object.fromEntries(
  bundledLanguagesInfo.flatMap((info) =>
    (info.aliases ?? []).map((alias) => [alias, info.id]),
  ),
);
const supported = new Set(Object.keys(bundledLanguages));

function normalizeLanguage(language: string): string {
  const lower = language.trim().toLowerCase();
  return aliases[lower] ?? lower;
}

function themeName(theme: ThemeInput): string {
  return typeof theme === "string" ? theme : (theme.name ?? "custom");
}

export function createBoundedCodePlugin(
  options: {
    themes?: [ThemeInput, ThemeInput];
    maxEntries?: number;
    maxChars?: number;
    onError?: (error: unknown) => void;
  } = {},
): BoundedCodePlugin {
  const themes = options.themes ?? DEFAULT_THEMES;
  const maxEntries = options.maxEntries ?? MAX_ENTRIES;
  const maxChars = options.maxChars ?? MAX_CACHED_CHARS;
  const highlighters = new Map<string, Promise<Highlighter>>();
  const results = new Map<string, HighlightResult>();
  const pending = new Map<string, Set<HighlightCallback>>();
  let cachedChars = 0;
  let checkpoint:
    | {
        config: string;
        source: string;
        tokens: HighlightResult["tokens"];
        state: GrammarState | undefined;
      }
    | undefined;

  const highlighterFor = (pair: [ThemeInput, ThemeInput]) => {
    const key = `${themeName(pair[0])}\u0000${themeName(pair[1])}`;
    let highlighter = highlighters.get(key);
    if (!highlighter) {
      highlighter = createHighlighter({ themes: pair, langs: [], engine });
      highlighters.set(key, highlighter);
      highlighter.catch(() => highlighters.delete(key));
    } else {
      highlighters.delete(key);
      highlighters.set(key, highlighter);
    }
    return highlighter;
  };

  const trimHighlighters = () => {
    if (pending.size) return;
    for (const [key, instance] of highlighters) {
      if (highlighters.size <= 2) break;
      highlighters.delete(key);
      if (checkpoint?.config.endsWith(`\u0000${key}`)) checkpoint = undefined;
      void instance
        .then((highlighter) => highlighter.dispose())
        .catch(() => {});
    }
  };

  const remember = (key: string, result: HighlightResult) => {
    if (results.delete(key)) cachedChars -= key.length;
    if (key.length > maxChars) return;
    results.set(key, result);
    cachedChars += key.length;
    while (results.size > maxEntries || cachedChars > maxChars) {
      const oldest = results.keys().next().value;
      if (oldest === undefined) break;
      results.delete(oldest);
      cachedChars -= oldest.length;
    }
  };

  return {
    name: "shiki",
    type: "code-highlighter",
    supportsLanguage: (language) => supported.has(normalizeLanguage(language)),
    getSupportedLanguages: () => Array.from(supported) as BundledLanguage[],
    getThemes: () => themes,
    cachedResults: () => results.size,
    highlight({ code, language, themes: pair }, callback) {
      const lang = normalizeLanguage(language);
      const names = [themeName(pair[0]), themeName(pair[1])] as const;
      const key = `${lang}\u0000${names[0]}\u0000${names[1]}\u0000${code}`;
      const cached = results.get(key);
      if (cached) {
        results.delete(key);
        results.set(key, cached);
        return cached;
      }
      const waiting = pending.get(key);
      if (waiting) {
        if (callback) waiting.add(callback);
        return null;
      }
      pending.set(key, new Set(callback ? [callback] : []));
      void highlighterFor(pair)
        .then(async (highlighter) => {
          if (
            supported.has(lang) &&
            !highlighter.getLoadedLanguages().includes(lang)
          ) {
            await highlighter.loadLanguage(lang as BundledLanguage);
          }
          const usable = highlighter.getLoadedLanguages().includes(lang)
            ? lang
            : "text";
          const config = `${usable}\u0000${names[0]}\u0000${names[1]}`;
          const previous =
            checkpoint?.config === config && code.startsWith(checkpoint.source)
              ? checkpoint
              : undefined;
          const offset = previous?.source.length ?? 0;
          const boundary = code.lastIndexOf("\n") + 1;
          const settings = {
            lang: usable as BundledLanguage,
            themes: { light: names[0], dark: names[1] },
          };
          let prefix = previous?.tokens ?? [];
          let state = previous?.state;
          if (boundary > offset) {
            const lineEnd =
              code[boundary - 2] === "\r" ? boundary - 2 : boundary - 1;
            const complete = highlighter.codeToTokens(
              code.slice(offset, lineEnd),
              {
                ...settings,
                grammarState: state,
              },
            );
            prefix = [
              ...prefix,
              ...complete.tokens.map((line) =>
                line.map((token) => ({
                  ...token,
                  offset: token.offset + offset,
                })),
              ),
            ];
            state = complete.grammarState;
          }
          const tail = highlighter.codeToTokens(code.slice(boundary), {
            ...settings,
            grammarState: state,
          });
          const result = {
            ...tail,
            tokens: [
              ...prefix,
              ...tail.tokens.map((line) =>
                line.map((token) => ({
                  ...token,
                  offset: token.offset + boundary,
                })),
              ),
            ],
          };
          checkpoint =
            boundary > 0 && boundary <= maxChars
              ? {
                  config,
                  source: code.slice(0, boundary),
                  tokens: prefix,
                  state,
                }
              : undefined;
          remember(key, result);
          const callbacks = pending.get(key);
          pending.delete(key);
          trimHighlighters();
          callbacks?.forEach((notify) => notify(result));
        })
        .catch((error: unknown) => {
          pending.delete(key);
          trimHighlighters();
          options.onError?.(error);
          console.error("[Code highlight] Failed to highlight code:", error);
        });
      return null;
    },
  };
}
