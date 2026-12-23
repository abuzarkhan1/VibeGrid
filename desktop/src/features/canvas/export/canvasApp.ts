import { isTauri, invoke } from "@tauri-apps/api/core";
import { createCanvasRenderer } from "../ui/editor/canvasRenderer";
import { downloadBlob } from "./canvasExport";
import { frameExportResolvers } from "./canvasExportActions";
import type { Wire, StudioData } from "../model/canvasStudio";
import type { DesignFrame } from "../model/types";
import runtime from "./canvasAppRuntime.js?raw";

export function reachableScreens(
  frames: DesignFrame[],
  links: Wire[],
  start: string,
  bindings: StudioData["bindings"] = {},
) {
  const ids = new Set([start]);
  const visible = new Set(frames.filter((f) => !f.hidden).map((f) => f.id));
  for (const id of ids) {
    for (const l of links)
      if (l.from === id && visible.has(l.to)) ids.add(l.to);
    for (const [target, binding] of Object.entries(bindings))
      if (
        binding.kind === "device" &&
        binding.source === id &&
        visible.has(target)
      )
        ids.add(target);
  }
  return frames.filter((f) => ids.has(f.id) && visible.has(f.id));
}

export async function buildCanvasApp(
  workId: string,
  frames: DesignFrame[],
  links: Wire[],
  start: string,
  review = false,
  bindings: StudioData["bindings"] = {},
) {
  const selected = reachableScreens(frames, links, start, bindings);
  const ids = new Set(selected.map((f) => f.id));
  if (!ids.has(start)) throw new Error("Choose a visible start screen.");
  const screens = [];
  const assets = new Map<string, string>();
  const { resolveAssetDataUrl } = frameExportResolvers(workId);
  for (const frame of selected) {
    const host = document.createElement("div");
    const missing = new Set<string>();
    const renderer = createCanvasRenderer(host, {
      interactive: true,
      resolveAsset: (id) => {
        if (!assets.has(id)) missing.add(id);
        return assets.get(id) ?? null;
      },
    });
    try {
      renderer.render(frame);
      for (const id of missing) {
        const url = await resolveAssetDataUrl(id);
        if (!url) throw new Error("Missing image in " + frame.title);
        assets.set(id, url);
      }
      if (missing.size) renderer.render(frame);
      const { id, title, width, height } = frame;
      const binding = bindings[id];
      const source =
        binding?.kind === "device" && ids.has(binding.source)
          ? binding.source
          : undefined;
      screens.push({
        id,
        title,
        width,
        height,
        source,
        revision: frame.revision,
        html: renderer.shadow.innerHTML,
      });
    } finally {
      renderer.dispose();
    }
  }
  const project = JSON.stringify({
    screens,
    review,
    links: links.filter((l) => ids.has(l.from) && ids.has(l.to)),
    start,
  }).replace(/</g, "\\u003c");
  const nonce = crypto.randomUUID().replace(/-/g, "");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'">
 <title>Canvas</title><style>body{margin:0;background:#171719;font-family:system-ui}main{position:absolute;inset:0;overflow:hidden}section{position:absolute;background:white;transform-origin:top left}section[inert]{opacity:.48}button{position:fixed;bottom:12px;left:12px;border:1px solid #8885;border-radius:20px;padding:8px 14px;background:#222;color:white;cursor:pointer}button:disabled{display:none}</style></head>
 <body><main></main><button id="back">← Back</button>
 <script type="application/json" id="project">${project}</script><script nonce="${nonce}">${runtime}</script></body></html>`;
}
export async function saveCanvasApp(html: string, title: string) {
  const name =
    (title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80) || "canvas") + ".html";
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({
      defaultPath: name,
      filters: [{ name: "Offline web app", extensions: ["html"] }],
    });
    if (!path) return;
    await invoke("write_text_file", {
      path,
      content: html,
      expectedContent: null,
    });
  } else downloadBlob(new Blob([html], { type: "text/html" }), name);
}
