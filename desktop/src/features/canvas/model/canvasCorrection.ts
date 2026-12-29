import type { DesignFrame, DesignLayer } from "./types";
import { componentMarkup, importMarkup } from "./canvasProject";
import { canvasFrameToCanvas } from "../export/canvasExport";
import { canvasAssetUrl } from "./canvasApi";
import { parseInlineStyle } from "./canvasGestures";

export function pixelDifference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  if (a.length !== b.length || !a.length)
    throw Error("Image dimensions differ");
  let n = 0;
  for (let i = 0; i < a.length; i += 4)
    if (
      Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
        Math.abs(a[i + 3] - b[i + 3]),
      ) > 12
    )
      n++;
  return (400 * n) / a.length;
}

function aligned(frame: DesignFrame) {
  const index = new Map(frame.layers.nodes.map((n) => [n.id, n]));
  const result = new Map<string, DesignLayer>();
  function visit(ids: string[], path: string) {
    let i = 0;
    for (const id of ids) {
      const n = index.get(id);
      if (n?.type !== "element") continue;
      const key = path + "/" + i++ + ":" + n.tag;
      result.set(key, n);
      visit(n.children ?? [], key);
    }
  }
  visit(frame.layers.roots, "");
  return result;
}

export function styleCandidate(
  source: DesignFrame,
  target: DesignFrame,
  group: RegExp,
) {
  const from = aligned(source),
    to = aligned(target);
  const changes = new Map<string, DesignLayer>();
  for (const [key, n] of from) {
    const ref = to.get(key);
    if (n.type !== "element" || ref?.type !== "element") continue;
    const style = parseInlineStyle(n.attributes?.style);
    const desired = parseInlineStyle(ref.attributes?.style);
    const merged = Object.fromEntries([
      ...Object.entries(style).filter(([k]) => !group.test(k)),
      ...Object.entries(desired).filter(([k]) => group.test(k)),
    ]);
    changes.set(n.id, {
      ...n,
      attributes: {
        ...n.attributes,
        style: Object.entries(merged)
          .map(([k, v]) => k + ":" + v)
          .join(";"),
      },
    });
  }
  return {
    ...source,
    layers: {
      ...source.layers,
      nodes: source.layers.nodes.map((n) => changes.get(n.id) ?? n),
    },
  };
}

async function raster(frame: DesignFrame) {
  const { canvas } = await canvasFrameToCanvas(frame, {
    maxSide: 1000,
    resolveAsset: canvasAssetUrl,
  });
  return canvas
    .getContext("2d")!
    .getImageData(0, 0, canvas.width, canvas.height).data;
}
export async function correctMarkup(
  text: string,
  kind: string,
  target: DesignFrame,
  progress: (status: string) => void,
) {
  const parse = async (html: string) => {
    const result = await importMarkup(
      html,
      kind,
      target.title,
      [],
      target.width,
      target.height,
    );
    if (result.warnings.length)
      throw Error("Resolve import warnings before matching styles.");
    return result.frame;
  };
  const goal = await raster(target);
  const source = await parse(text);
  const initial = pixelDifference(goal, await raster(source));
  let best = { frame: source, score: initial, html: text };
  const groups = [
    /^(display|position|flex|grid|width|height|min-|max-|padding|margin|gap|align|justify|left|right|top|bottom|box-sizing)/,
    /^(font|text|line-height|letter-spacing|white-space)/,
    /^(color|background|box-shadow|opacity|border)/,
    /.*/,
  ];
  for (const [i, group] of groups.entries()) {
    if (!best.score) break;
    progress("Comparing static render " + (i + 1) + " / " + groups.length);
    const html = componentMarkup(
      styleCandidate(best.frame, target, group),
      kind,
    );
    if (html === best.html) continue;
    const frame = await parse(html);
    const score = pixelDifference(goal, await raster(frame));
    if (score < best.score) best = { frame, html, score };
  }
  return { ...best, initial };
}

export async function verifyRunningPatch(
  measure: () => Promise<number>,
  write: (restore: boolean) => Promise<void>,
  progress: (message: string) => void,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 450)),
) {
  const before = await measure();
  if (before === 0) throw Error("The current preview already matches.");
  await wait();
  if ((await measure()) !== before)
    throw Error("Preview is moving. Pause animations or loading first.");
  await write(false);
  try {
    let previous: number | undefined;
    for (let i = 0; i < 10; i++) {
      progress("Verifying live preview · " + (i + 1) + " / 10");
      await wait();
      const score = await measure();
      if (score === previous && score < before) return { before, score };
      previous = score;
    }
    throw Error("No stable visual improvement.");
  } catch (e) {
    try {
      await write(true);
    } catch {
      throw Error(
        "Could not restore the file safely. Check the source before continuing.",
      );
    }
    throw Error("Original source restored. " + String(e));
  }
}

export async function liveMeasurement(
  frame: DesignFrame,
  capture: () => Promise<import("./canvasLocal").Capture>,
) {
  const { canvas } = await canvasFrameToCanvas(frame, {
    maxSide: 1000,
    resolveAsset: canvasAssetUrl,
  });
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const goal = ctx.getImageData(0, 0, width, height).data;
  let size = "";
  return async () => {
    const snapshot = await capture();
    if (!snapshot.screenshot) throw Error("Live screenshot unavailable.");
    const current = snapshot.width + "×" + snapshot.height;
    if (size && size !== current)
      throw Error("The live viewport changed during comparison.");
    size = current;
    const img = new Image();
    img.src = "data:image/png;base64," + snapshot.screenshot;
    await img.decode();
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return pixelDifference(goal, ctx.getImageData(0, 0, width, height).data);
  };
}
