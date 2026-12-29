import { extractLayerSubtree } from "./canvasSelection";
import type { DesignFrame, DesignLayer } from "./types";
import type { Binding } from "./canvasStudio";

export type Instance = {
  source: string;
  part: string;
  target: string;
  root: string;
  overrides: string[];
};

export function canLink(
  source: string,
  target: string,
  bindings: Record<string, Binding>,
  instances: Instance[],
) {
  const reached = new Set([target]);
  for (const from of reached) {
    for (const i of instances) if (i.source === from) reached.add(i.target);
    for (const [id, b] of Object.entries(bindings))
      if (b.source === from) reached.add(id);
  }
  return !reached.has(source);
}

export function instanceId(root: string, part: string, id: string) {
  if (id === part) return root;
  let h = 2166136261;
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return root + "-" + (h >>> 0).toString(36);
}

export function refreshInstance(
  target: DesignFrame,
  source: DesignFrame,
  link: Instance,
) {
  if (target.locked) return target;
  const tree = extractLayerSubtree(source.layers, link.part)?.tree;
  const prior = extractLayerSubtree(target.layers, link.root)?.tree;
  if (!tree || !prior) return target;
  const old = new Map(prior.nodes.map((n) => [n.id, n]));
  const key = (id: string) => instanceId(link.root, link.part, id);
  const nodes = tree.nodes.map((n): DesignLayer => {
    const id = key(n.id),
      local = old.get(id);
    const keep = local && link.overrides.includes(id);
    if (n.type === "text")
      return keep && local.type === "text" ? local : { ...n, id };
    return {
      ...n,
      id,
      attributes:
        keep && local.type === "element" ? local.attributes : n.attributes,
      children: n.children?.map(key),
    };
  });
  return {
    ...target,
    layers: {
      roots: target.layers.roots,
      nodes: [...target.layers.nodes.filter((n) => !old.has(n.id)), ...nodes],
    },
  };
}
