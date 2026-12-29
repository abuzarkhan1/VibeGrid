import { instanceId } from "./canvasInstances";
import { parseInlineStyle } from "./canvasGestures";
import type { DesignFrame, DesignLayer } from "./types";
import { newCanvasId } from "./canvasIds";
import { extractLayerSubtree } from "./canvasSelection";
import type { Wire } from "./canvasStudio";

const categories: Record<string, string> = {
  color: "Colors",
  "background-color": "Colors",
  background: "Colors",
  "font-family": "Fonts",
  "font-size": "Type sizes",
  "font-weight": "Weights",
  "line-height": "Leading",
  gap: "Spacing",
  padding: "Spacing",
  "border-radius": "Radius",
  "box-shadow": "Shadows",
  transition: "Motion",
  animation: "Motion",
};
export function designSystem(frames: DesignFrame[]) {
  const values = new Map<string, Map<string, number>>();
  function record(kind: string, value: string) {
    if (!value || value.length > 100 || /url\(|[<>]/i.test(value)) return;
    const list = values.get(kind) ?? new Map<string, number>();
    list.set(value, (list.get(value) ?? 0) + 1);
    values.set(kind, list);
  }
  function styles(css?: string) {
    if (!css) return;
    for (const [prop, v] of Object.entries(parseInlineStyle(css)))
      if (Object.hasOwnProperty.call(categories, prop))
        record(categories[prop], v);
  }
  for (const frame of frames) {
    if (frame.hidden) continue;
    styles(frame.style);
    for (const node of frame.layers.nodes)
      if (node.type === "element") {
        styles(node.attributes?.style);
        const name = node.attributes?.["data-name"]?.split(" → ")[0];
        if (node.tag === "svg" || /icon/i.test(name ?? ""))
          record("Icons", name || node.tag);
        else if (
          name ||
          ["button", "header", "nav", "input", "aside"].includes(node.tag)
        )
          record("Components", name || node.tag);
      }
  }
  return Object.fromEntries(
    [...values].map(([key, list]) => [
      key,
      [...list].sort((a, b) => b[1] - a[1]).slice(0, 10),
    ]),
  ) as Record<string, [string, number][]>;
}

export function journey(frames: DesignFrame[], links: Wire[], start: string) {
  const reachable = new Set([start]);
  for (const from of reachable)
    for (const l of links) if (l.from === from) reachable.add(l.to);
  const exits = new Set(links.map((l) => l.from));
  return frames
    .filter((f) => !f.hidden)
    .map((f) => ({
      id: f.id,
      title: f.title,
      status: !reachable.has(f.id)
        ? "Unreachable"
        : !exits.has(f.id)
          ? "End"
          : "Connected",
    }));
}

export function mergePart(
  target: DesignFrame,
  source: DesignFrame,
  part: string,
  parent?: string,
  instanceRoot?: string,
) {
  const subtree = extractLayerSubtree(source.layers, part);
  if (!subtree) throw Error("Choose a layer to insert");
  const ids = new Map(
    subtree.tree.nodes.map((n) => [
      n.id,
      instanceRoot
        ? instanceId(instanceRoot, part, n.id)
        : newCanvasId("layer"),
    ]),
  );
  const root = ids.get(part)!;
  const additions = subtree.tree.nodes.map((n): DesignLayer =>
    n.type === "text"
      ? { ...n, id: ids.get(n.id)! }
      : {
          ...n,
          id: ids.get(n.id)!,
          children: n.children?.map((id) => ids.get(id)!),
        },
  );
  const nodes = target.layers.nodes.map((n) =>
    n.id === parent && n.type === "element"
      ? { ...n, children: [...(n.children ?? []), root] }
      : n,
  );
  return {
    ...target,
    layers: {
      roots: parent ? target.layers.roots : [...target.layers.roots, root],
      nodes: [...nodes, ...additions],
    },
  };
}
export function versionChanges(prev: DesignFrame, next: DesignFrame) {
  const old = new Map(prev.layers.nodes.map((n) => [n.id, n]));
  const changes: { id: string; change: string }[] = [];
  for (const n of next.layers.nodes) {
    const prior = old.get(n.id);
    old.delete(n.id);
    if (!prior) changes.push({ id: n.id, change: "Added" });
    else if (JSON.stringify(prior) !== JSON.stringify(n))
      changes.push({
        id: n.id,
        change:
          n.type === "text"
            ? "Text changed"
            : prior.type === "element" &&
                JSON.stringify(prior.children) !== JSON.stringify(n.children)
              ? "Structure changed"
              : "Properties changed",
      });
  }
  for (const id of old.keys()) changes.push({ id, change: "Removed" });
  return changes;
}
