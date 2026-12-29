export const homeGradients = [
  { id: "blue", name: "Blue hour", left: "#81edff", center: "#93adff", right: "#d2baff" },
  { id: "aurora", name: "Aurora", left: "#75caff", center: "#57f5cb", right: "#c4ffa0" },
  { id: "dusk", name: "Afterglow", left: "#ffce85", center: "#ff9088", right: "#e7a4ff" },
  { id: "iris", name: "Iris", left: "#b7bdff", center: "#bd94ff", right: "#ffafe2" },
  { id: "lagoon", name: "Lagoon", left: "#83ffe0", center: "#65dfff", right: "#83baff" },
  { id: "graphite", name: "Graphite", left: "#a6b2c4", center: "#d8e0ec", right: "#f5f7fc" },
] as const;

export type HomeGradient = (typeof homeGradients)[number]["id"];

export function gradientBackground(id: HomeGradient) {
  return `var(--sky-${id})`;
}
