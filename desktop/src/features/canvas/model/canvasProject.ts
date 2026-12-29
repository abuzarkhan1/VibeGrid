import { invoke } from "@tauri-apps/api/core";
import { convertJsxToHtml } from "./canvasJsxImport";
import { exportCanvasCode } from "./canvasCode";
import type { DesignFrame, DesignLayerTree } from "./types";
import { createCanvasRenderer } from "../ui/editor/canvasRenderer";
import { newCanvasId } from "./canvasIds";

export function framework(path: string, text: string) {
  if (/\.vue$/i.test(path)) return "Vue";
  if (/\.svelte$/i.test(path)) return "Svelte";
  if (/\.html?$/i.test(path)) return "HTML";
  if (/\.[jt]sx$/i.test(path))
    return /from\s*['"]next[/'"]|\/(app|pages)\//.test(text + " " + path)
      ? "Next.js"
      : "React";
  throw Error("Select a JSX, TSX, HTML, Vue or Svelte file.");
}
export function rangeFor(source: string, kind: string): [number, number] {
  const match =
    kind === "Vue"
      ? /<template\b[^>]*>([\s\S]*)<\/template>/i.exec(source)
      : kind === "HTML"
        ? /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(source)
        : null;
  if (match) {
    const start = match.index + match[0].indexOf(">") + 1;
    return [start, start + match[1].length];
  }
  const jsx = /\breturn\s*\(\s*(<[\s\S]+>)\s*\)\s*;?\s*}\s*$/.exec(source);
  if (
    jsx &&
    /^(React|Next.js)$/.test(kind) &&
    !/[;}]\s*(?:return|export|function|const|let|var)\b|\breturn\s*\(/.test(
      jsx[1],
    )
  ) {
    const start = jsx.index + jsx[0].indexOf("<");
    return [start, start + jsx[1].length];
  }
  return [0, 0];
}
export function projectPatch(
  source: string,
  start: number,
  end: number,
  markup: string,
) {
  const before = source.slice(start, end);
  if (
    start < 0 ||
    end > source.length ||
    start >= end ||
    !/^\s*</.test(before) ||
    !/>\s*$/.test(before) ||
    !markup.trim()
  )
    throw Error("Select the complete markup region to replace.");
  if (/vg-asset:/.test(markup))
    throw Error("Resolve local Canvas images before applying.");
  const replacement = markup
    .trim()
    .replace(/\r?\n/g, source.includes("\r\n") ? "\r\n" : "\n");
  return {
    before,
    replacement,
    next: source.slice(0, start) + replacement + source.slice(end),
  };
}
export function componentMarkup(frame: DesignFrame, kind: string) {
  if (kind === "React" || kind === "Next.js") {
    const code = exportCanvasCode(frame);
    return code
      .slice(code.indexOf("  return (") + 10, code.lastIndexOf("  );"))
      .trim();
  }
  const renderer = createCanvasRenderer(document.createElement("div"), {
    interactive: true,
    resolveAsset: (id) => "vg-asset:" + id,
  });
  try {
    renderer.render(frame);
    const root = renderer.shadow.querySelector("[data-vc-frame]")!;
    for (const el of root.querySelectorAll("[data-vc-layer]"))
      el.removeAttribute("data-vc-layer");
    const html = root.innerHTML;
    if ((kind === "Vue" || kind === "Svelte") && /[{}]/.test(html))
      throw Error("Escape template expressions before exporting.");
    return html;
  } finally {
    renderer.dispose();
  }
}

export async function importMarkup(
  text: string,
  kind: string,
  title: string,
  frames: DesignFrame[],
  width = 1280,
  height = 800,
) {
  const jsx = kind === "React" || kind === "Next.js";
  const { html, warnings } = jsx
    ? convertJsxToHtml(text)
    : { html: text, warnings: [] };
  const { layers, dropped } = await invoke<{
    layers: DesignLayerTree;
    dropped: string[];
  }>("canvas_preview_markup", { html });
  if (!layers.roots.length)
    throw Error("No supported layers. Capture the running page instead.");
  const frame: DesignFrame = {
    id: newCanvasId("frame"),
    title: title.slice(0, 110),
    revision: 0,
    width,
    height,
    x: Math.max(0, ...frames.map((f) => f.x + f.width)) + 96,
    y: 0,
    layers,
  };
  return { frame, warnings: [...warnings, ...dropped] };
}

export function stylePatch(
  source: string,
  start: number,
  end: number,
  frame: DesignFrame,
  kind: string,
  layerId?: string,
) {
  const layer = frame.layers.nodes.find(
    (n) => n.id === (layerId || frame.layers.roots[0]),
  );
  if (layer?.type !== "element" || !layer.attributes?.style)
    throw Error("Choose a layer with inline styles.");
  const before = source.slice(start, end);
  const jsx = kind === "React" || kind === "Next.js";
  const literal = jsx
    ? /^style\s*=\s*\{\s*\{[^{}]*\}\s*\}$/
    : /^style\s*=\s*(?:"[^"]*"|'[^']*')$/;
  if (!literal.test(before) || !/^\s$/.test(source[start - 1] ?? ""))
    throw Error(
      "Select only the complete static style attribute, including style=.",
    );
  linkedStyle(before, kind);
  const style = layer.attributes.style;
  if (/vg-asset:|[{}<>]/i.test(style))
    throw Error("Resolve assets and template expressions first.");
  const isolated = {
    ...frame,
    layers: {
      roots: [layer.id],
      nodes: [{ ...layer, tag: "div", attributes: { style }, children: [] }],
    },
  };
  const html = componentMarkup(isolated, kind);
  const replacement = html.match(
    /^<div\s+(style=(?:\{\{[\s\S]*?\}\}|"[^"]*"))\s*>/,
  )?.[1];
  if (!replacement) throw Error("Cannot export these styles.");
  return {
    before,
    replacement,
    next: source.slice(0, start) + replacement + source.slice(end),
  };
}

export function linkedStyle(attribute: string, kind: string) {
  const jsx = kind === "React" || kind === "Next.js";
  if (!jsx) {
    const literal = /^style\s*=\s*(?:"([^"{}<>]*)"|'([^'{}<>]*)')$/.exec(
      attribute,
    );
    if (!literal) throw Error("Select a literal CSS style attribute.");
    const value = literal[1] ?? literal[2];
    return value.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  }
  const body = /^style\s*=\s*\{\s*\{([^{}]*)\}\s*\}$/.exec(attribute)?.[1];
  if (body === undefined) throw Error("Select a literal JSX style object.");
  const pair =
    /\s*(?:[a-zA-Z_][\w]*|"[\w-]+"|'[\w-]+')\s*:\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?)\s*(?:,|$)/y;
  let cursor = 0;
  while (body.slice(cursor).trim()) {
    pair.lastIndex = cursor;
    if (!pair.test(body))
      throw Error("Dynamic style values need manual review.");
    cursor = pair.lastIndex;
  }
  const { html, warnings } = convertJsxToHtml("<div " + attribute + "></div>");
  const css = html.match(/style="([^"]*)"/)?.[1];
  if (!css || warnings.length)
    throw Error("Unsupported style values need manual review.");
  return css.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}
