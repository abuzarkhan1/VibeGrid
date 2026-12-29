import { refreshInstance, type Instance } from "./canvasInstances";
import { splitState } from "./canvasFlows";
import type { DesignFrame, DesignLayer } from "./types";
import { parseInlineStyle } from "./canvasGestures";

export const triggers = [
  "Click",
  "Hover",
  "Focus",
  "Enter",
  "Drag",
  "After delay",
  "Scroll end",
  "Swipe left",
  "Swipe right",
] as const;
export type Pose = {
  offset: number;
  x: number;
  y: number;
  rotate: number;
  scale: number;
  opacity: number;
};
export type MotionTrack = {
  layer: string;
  start: number;
  duration: number;
  easing: "ease-in" | "ease-out" | "linear" | "ease-in-out";
  keys: Pose[];
};
export type Wire = {
  tracks?: MotionTrack[];
  from: string;
  layer: string;
  to: string;
  trigger: (typeof triggers)[number];
  motion: "Fade" | "Slide" | "Instant" | "Overlay" | "Drawer" | "Smart";
  when?: string;
  assign?: string;
  stagger?: number;
  delay?: number;
  duration?: number;
  easing?: "ease-out" | "ease-in-out" | "linear";
  condition?: "Valid" | "Invalid" | "Always";
};
export type Binding = {
  source: string;
  kind: "device" | "instance";
  overrides: string[];
};
export type StudioData = {
  autoSync?: boolean;
  instances?: Instance[];
  shortcuts?: Record<string, string>;
  breakpoints?: number[];

  styles?: Partial<typeof palettes>;
  links: Wire[];
  bindings: Record<string, Binding>;
  masters: string[];
  sections: Record<string, string>;
  mapping: Record<string, string>;
  map: boolean;
  flow: boolean;
};
export const emptyStudio: StudioData = {
  links: [],
  bindings: {},
  masters: [],
  sections: {},
  mapping: {},
  map: false,
  flow: false,
};
export function linksFor(frames: DesignFrame[], links: Wire[]) {
  const byId = new Map(frames.map((f) => [f.id, f]));
  const byTitle = new Map<string, DesignFrame | undefined>();
  for (const frame of frames) {
    const { name, state } = splitState(frame.title);
    const key = JSON.stringify([name, state]);
    byTitle.set(key, byTitle.has(key) ? undefined : frame);
  }
  const result = links.filter(
    (l) =>
      byId.has(l.to) &&
      byId.get(l.from)?.layers.nodes.some((n) => n.id === l.layer),
  );
  for (const frame of frames)
    for (const node of frame.layers.nodes) {
      if (
        node.type !== "element" ||
        node.attributes?.["aria-disabled"] === "true" ||
        node.attributes?.disabled !== undefined
      )
        continue;
      const target = node.attributes?.["data-name"]?.split(" → ")[1];
      if (!target) continue;
      const { name, state } = splitState(target);
      const to = byTitle.get(JSON.stringify([name, state]));
      if (
        to &&
        !result.some(
          (l) =>
            l.from === frame.id && l.layer === node.id && l.trigger === "Click",
        )
      )
        result.push({
          from: frame.id,
          layer: node.id,
          to: to.id,
          trigger: "Click",
          motion: "Fade",
        });
    }
  return result;
}

export function styleNode(
  node: DesignLayer,
  changes: Record<string, string>,
): DesignLayer {
  if (node.type !== "element") return node;
  const styles = { ...parseInlineStyle(node.attributes?.style), ...changes };
  return {
    ...node,
    attributes: {
      ...node.attributes,
      style: Object.entries(styles)
        .map(([key, value]) => key + ":" + value)
        .join(";"),
    },
  };
}

export function reflow(
  frame: DesignFrame,
  width: number,
  height: number,
): DesignFrame {
  const narrow = width < 640;
  const nodes = frame.layers.nodes.map((n) => {
    if (n.type !== "element") return n;
    const css = parseInlineStyle(n.attributes?.style);
    const changes: Record<string, string> = {};
    if (css.display === "grid" && css["grid-template-columns"] && width < 1024)
      changes["grid-template-columns"] = narrow
        ? "minmax(0,1fr)"
        : "repeat(2,minmax(0,1fr))";
    if (
      css.display === "flex" &&
      narrow &&
      !css["flex-direction"]?.startsWith("column")
    ) {
      changes["flex-wrap"] = "wrap";
      if (["main", "section", "article"].includes(n.tag))
        changes["flex-direction"] = "column";
    }
    if (css.width?.endsWith("px") && parseFloat(css.width) > width) {
      changes.width = "100%";
      changes["max-width"] = "100%";
      changes["box-sizing"] = "border-box";
    }
    if (
      css["min-width"]?.endsWith("px") &&
      parseFloat(css["min-width"]) > width
    )
      changes["min-width"] = "0";
    if (
      narrow &&
      css["font-size"]?.endsWith("px") &&
      parseFloat(css["font-size"]) > 32
    )
      changes["font-size"] =
        Math.round(Math.max(28, parseFloat(css["font-size"]) * 0.68)) + "px";
    if (narrow)
      for (const prop of ["gap", "padding", "padding-left", "padding-right"])
        if (/^\d+px$/.test(css[prop] ?? "") && parseFloat(css[prop]) > 24)
          changes[prop] = "20px";
    return Object.keys(changes).length ? styleNode(n, changes) : n;
  });
  return { ...frame, width, height, layers: { ...frame.layers, nodes } };
}
export function syncFrame(
  source: DesignFrame,
  target: DesignFrame,
  binding: Binding,
) {
  const content =
    binding.kind === "device"
      ? reflow(source, target.width, target.height)
      : source;
  const old = new Map(target.layers.nodes.map((n) => [n.id, n]));
  const nodes = content.layers.nodes.map((node) => {
    const override = old.get(node.id);
    if (
      !override ||
      !binding.overrides.includes(node.id) ||
      override.type !== node.type
    )
      return node;
    if (node.type === "element" && override.type === "element")
      return { ...node, attributes: override.attributes };
    return override;
  });
  return {
    ...target,
    style: content.style,
    layers: { roots: content.layers.roots, nodes },
    lastLayerEdit: undefined,
  };
}
export function arrange(
  frames: DesignFrame[],
  axis: "x" | "y",
  how: "start" | "center" | "end" | "space",
) {
  const size = axis === "x" ? "width" : "height";
  const sorted = [...frames].sort((a, b) => a[axis] - b[axis]);
  const low = sorted[0][axis],
    high = Math.max(...sorted.map((f) => f[axis] + f[size]));
  const gap =
    (high - low - sorted.reduce((s, f) => s + f[size], 0)) /
    Math.max(1, frames.length - 1);
  let pos = low;
  return sorted.map((f) => {
    const next =
      how === "space"
        ? pos
        : how === "start"
          ? low
          : how === "center"
            ? (low + high - f[size]) / 2
            : high - f[size];
    pos += f[size] + gap;
    return { ...f, [axis]: Math.round(next) };
  });
}

export function snapFrame(
  frame: DesignFrame,
  others: readonly DesignFrame[],
  zoom: number,
) {
  const result = {
    x: frame.x,
    y: frame.y,
    gaps: [] as number[],
    guides: [] as { axis: "x" | "y"; value: number }[],
  };
  for (const axis of ["x", "y"] as const) {
    const size = axis === "x" ? "width" : "height";
    let distance = 5 / zoom,
      guide: number | undefined;
    const cross = axis === "x" ? "y" : "x";
    const dimension = axis === "x" ? "height" : "width";
    let left = -Infinity,
      right = Infinity;
    for (const f of others) {
      if (f.hidden || f.id === frame.id) continue;
      if (
        f[cross] < frame[cross] + frame[dimension] &&
        frame[cross] < f[cross] + f[dimension]
      ) {
        if (f[axis] + f[size] <= frame[axis])
          left = Math.max(left, f[axis] + f[size]);
        if (f[axis] >= frame[axis] + frame[size])
          right = Math.min(right, f[axis]);
      }
      for (const a of [0, 0.5, 1])
        for (const b of [0, 0.5, 1]) {
          const edge = f[axis] + f[size] * b;
          const diff = edge - frame[axis] - frame[size] * a;
          if (Math.abs(diff) < distance) {
            distance = Math.abs(diff);
            guide = edge;
            result[axis] = frame[axis] + diff;
          }
        }
    }
    const gap = (right - left - frame[size]) / 2;
    const balanced = left + gap;
    if (
      Number.isFinite(gap) &&
      gap > 0 &&
      Math.abs(balanced - frame[axis]) <= distance
    ) {
      result[axis] = balanced;
      result.gaps.push(gap);
      result.guides.push({ axis, value: balanced + frame[size] / 2 });
    } else if (guide !== undefined) result.guides.push({ axis, value: guide });
  }
  return result;
}

export const palettes = {
  Light: {
    Surface: "#ffffff",
    Text: "#202124",
    Accent: "#305cce",
    Font: "system-ui",
    Spacing: "12px",
    Radius: "10px",
    Shadow: "0 3px 12px rgba(0,0,0,.09)",
  },
  Dark: {
    Surface: "#17181b",
    Text: "#f2f3f5",
    Accent: "#325fcd",
    Font: "system-ui",
    Spacing: "12px",
    Radius: "10px",
    Shadow: "0 3px 12px rgba(0,0,0,.24)",
  },
};
type Palette = typeof palettes.Light;
export function themed(frame: DesignFrame, style: Palette) {
  const surface = {
    ...parseInlineStyle(frame.style),
    "background-color": style.Surface,
    color: style.Text,
    "font-family": style.Font,
  };
  delete (surface as Record<string, string>).background;
  const nodes = frame.layers.nodes.map((n) => {
    if (n.type !== "element") return n;
    const css = parseInlineStyle(n.attributes?.style);
    const button = n.tag === "button" || n.attributes?.role === "button";
    const changes: Record<string, string> = {};
    if (css.background && !css.background.includes("url("))
      changes.background = button ? style.Accent : style.Surface;
    if (button || css["background-color"])
      changes["background-color"] = button ? style.Accent : style.Surface;
    if (button || css.color) changes.color = button ? "#ffffff" : style.Text;
    if (css["font-family"]) changes["font-family"] = style.Font;
    if (css.gap) changes.gap = style.Spacing;
    if (css["border-radius"] || button) changes["border-radius"] = style.Radius;
    if (css["box-shadow"]) changes["box-shadow"] = style.Shadow;
    return Object.keys(changes).length ? styleNode(n, changes) : n;
  });
  return {
    ...frame,
    style: Object.entries(surface)
      .map(([p, v]) => p + ":" + v)
      .join(";"),
    layers: { ...frame.layers, nodes },
  };
}

export function linkedEdits(
  frames: DesignFrame[],
  sources: DesignFrame[],
  bindings: StudioData["bindings"],
  instances: Instance[] = [],
) {
  const updated = new Map(sources.map((f) => [f.id, f]));
  const byId = new Map(frames.map((f) => [f.id, f]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  function visit(id: string) {
    const frame = byId.get(id);
    if (
      !frame ||
      frame.locked ||
      done.has(id) ||
      visiting.has(id) ||
      updated.has(id)
    )
      return;
    visiting.add(id);
    let next = frame;
    const binding = bindings[id];
    if (binding) {
      visit(binding.source);
      const source = updated.get(binding.source);
      if (source) next = syncFrame(source, frame, binding);
    }
    for (const link of instances) {
      if (link.target !== id) continue;
      visit(link.source);
      const source = updated.get(link.source);
      if (source) next = refreshInstance(next, source, link);
    }
    if (next !== frame) updated.set(id, next);
    visiting.delete(id);
    done.add(id);
  }
  for (const frame of frames) visit(frame.id);
  return [...updated.values()];
}
