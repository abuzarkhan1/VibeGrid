const TOKENS: Record<string, string> = {
  bg: "--color-background-base",
  surface: "--color-surface",
  raised: "--color-surface-hi",
  text: "--color-content",
  muted: "--color-content-muted",
  accent: "--color-accent",
  onAccent: "--color-accent-foreground",
  danger: "--color-danger-fg",
  warning: "--color-warn-fg",
  success: "--color-state-done",
};

const hex = (value: number) =>
  Math.round(value).toString(16).padStart(2, "0").toUpperCase();

export function themePalette() {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  const colors: Record<string, string> = {};
  for (const [name, token] of Object.entries(TOKENS)) {
    probe.style.color = "";
    probe.style.color = `var(${token})`;
    if (!context) break;
    context.fillStyle = "#000000";
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    colors[name] = `#${hex(red)}${hex(green)}${hex(blue)}`;
  }
  probe.remove();
  const channel = (at: number) => parseInt((colors.bg ?? "#000000").slice(at, at + 2), 16);
  return {
    version: 1,
    name: document.documentElement.dataset.theme ?? "Desktop theme",
    dark: channel(1) * 0.299 + channel(3) * 0.587 + channel(5) * 0.114 < 128,
    colors,
  };
}
