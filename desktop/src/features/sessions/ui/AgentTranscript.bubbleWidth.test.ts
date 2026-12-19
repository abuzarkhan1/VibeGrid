// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { compile } from "tailwindcss";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentTranscript } from "./AgentTranscript";

const REM = 16;
const THEME_ROOT = resolve(process.cwd(), "node_modules/tailwindcss");

let utilities: (candidates: string[]) => string;

const ready = compile(
  '@import "tailwindcss/theme.css" layer(theme);\n@tailwind utilities;',
  {
    loadStylesheet: async (id, base) => ({
      path: id,
      base,
      content: readFileSync(
        resolve(THEME_ROOT, id.replace(/^tailwindcss\//, "")),
        "utf8",
      ),
    }),
  },
).then((compiler) => {
  utilities = compiler.build.bind(compiler);
});

type Rule = { selectors: string[]; body: string };

function declarations(body: string): Map<string, string> {
  const parsed = new Map<string, string>();
  for (const declaration of body.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator === -1) continue;
    parsed.set(
      declaration.slice(0, separator).trim(),
      declaration.slice(separator + 1).trim(),
    );
  }
  return parsed;
}

// EXTERNAL(Tailwind CSS): Tailwind CSS escapes punctuation in compiled arbitrary-value
// selectors (e.g. min\(100\%\,36rem\)), so escapes must be stripped and only unescaped commas
// split selector lists.
function rules(css: string): Rule[] {
  return [
    ...css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ].map(([, selectorList, body]) => ({
    selectors: selectorList
      .split(/(?<!\\),/)
      .map((selector) =>
        selector
          .trim()
          .replace(/\\(.)/g, "$1")
          .replace(/^\./, ""),
      ),
    body,
  }));
}

function splitArguments(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of value) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current.trim());
  return parts;
}

function resolveLength(
  value: string,
  containing: number,
  theme: Map<string, string>,
): number {
  const trimmed = value.trim();
  const variable = trimmed.match(/^var\(--([\w-]+)\)$/);
  if (variable) {
    const resolved = theme.get(variable[1]);
    if (resolved === undefined) throw new Error(`Unresolved ${trimmed}`);
    return resolveLength(resolved, containing, theme);
  }
  const shortest = trimmed.match(/^min\((.+)\)$/);
  if (shortest) {
    return Math.min(
      ...splitArguments(shortest[1]).map((term) =>
        resolveLength(term, containing, theme),
      ),
    );
  }
  if (trimmed.endsWith("%")) {
    return (Number.parseFloat(trimmed) / 100) * containing;
  }
  if (trimmed.endsWith("rem")) return Number.parseFloat(trimmed) * REM;
  if (trimmed.endsWith("px")) return Number.parseFloat(trimmed);
  throw new Error(`Unsupported length: ${trimmed}`);
}

function maxWidth(element: Element, containing: number): number {
  const compiled = utilities([...element.classList]);
  const theme = new Map<string, string>();
  let declared: string | null = null;
  for (const rule of rules(compiled)) {
    const body = declarations(rule.body);
    for (const [property, value] of body) {
      if (property.startsWith("--")) theme.set(property.slice(2), value);
    }
    if (!rule.selectors.some((name) => element.classList.contains(name))) {
      continue;
    }
    const cap = body.get("max-width");
    if (cap) declared = cap;
  }
  return declared === null
    ? Number.POSITIVE_INFINITY
    : resolveLength(declared, containing, theme);
}

let container: HTMLDivElement;
let root: Root;

function renderPrompt() {
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks: [
          {
            id: "prompt",
            role: "user",
            text: "A long pasted prompt that needs the full bubble width",
          },
        ],
      }),
    ),
  );
}

function bubbleCap(containerWidth: number): number {
  const bubble = container.querySelector(".user-message-bubble")!;
  return maxWidth(bubble, containerWidth);
}

beforeEach(async () => {
  await ready;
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

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("stops at the pane in a narrow session pane", () => {
  renderPrompt();
  expect(bubbleCap(22 * REM)).toBe(22 * REM);
});

it("stops at 36rem in a pane wider than that", () => {
  renderPrompt();
  expect(bubbleCap(80 * REM)).toBe(36 * REM);
});

it("keeps the 36rem cap when the pane is exactly that wide", () => {
  renderPrompt();
  expect(bubbleCap(36 * REM)).toBe(36 * REM);
});
