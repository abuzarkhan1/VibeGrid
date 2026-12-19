import type { DiagramPlugin, MermaidConfig, MermaidInstance } from "@streamdown/mermaid";

// EXTERNAL(@streamdown/mermaid): `@streamdown/mermaid` statically imports `mermaid` (~730 KB),
// pulling the entire diagram engine into the initial bundle even when no Mermaid blocks exist.
const BASE: MermaidConfig = {
  startOnLoad: false,
  theme: "default",
  securityLevel: "strict",
  fontFamily: "monospace",
  suppressErrorRendering: true,
};

export function createLazyMermaidPlugin(
  options: { config?: MermaidConfig } = {},
): DiagramPlugin {
  let config: MermaidConfig = { ...BASE, ...options.config };
  let initialized = false;
  let engine: Promise<typeof import("mermaid").default> | null = null;

  const load = () => (engine ??= import("mermaid").then((mod) => mod.default));

  const instance: MermaidInstance = {
    initialize(next: MermaidConfig) {
      config = { ...BASE, ...options.config, ...next };
      initialized = false;
    },
    async render(id: string, source: string) {
      const mermaid = await load();
      if (!initialized) {
        mermaid.initialize(config);
        initialized = true;
      }
      return mermaid.render(id, source);
    },
  };

  return {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid(next?: MermaidConfig) {
      if (next) instance.initialize(next);
      return instance;
    },
  };
}
