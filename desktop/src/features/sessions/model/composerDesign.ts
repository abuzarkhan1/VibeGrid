import {
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  COMPOSER_FROST_DEFAULT,
  loadComposerFrost,
  saveComposerFrost,
  subscribeComposerFrost,
} from "../../settings/model/appearance";
import { contrast, isHex } from "../../themes/theme";

export const options = {
  toolbar: ["Bottom", "Top"],
  workspace: ["Below", "Above", "Hidden"],
  face: ["App", "Mono", "Serif"],
  weight: ["Regular", "Medium", "Bold"],
  surface: ["Theme", "Solid", "Tint"],
  outline: ["Theme", "None", "Accent"],
  shadow: ["Theme", "Flat", "Lifted"],
  action: ["Round", "Square", "Label"],
  model: ["Default", "Menu", "Beside"],
  attachments: ["Above", "Below"],
  enhance: ["Left", "Right", "Hidden"],
  mic: ["Left", "Right", "Hidden"],
  attach: ["Left", "Right", "Hidden"],
  align: ["Left", "Center", "Right"],
} as const;

export const limits = {
  width: [65, 100],
  radius: [0, 32],
  inset: [5, 28],
  size: [11, 22],
  leading: [17, 36],
  height: [80, 360],
  gap: [0, 12],
  button: [24, 38],
  thumbnail: [28, 84],
  icon: [12, 20],
  tint: [1, 18],
} as const;
const switches = {
  context: true,
  accessLabel: true,
  formatting: false,
  count: false,
  markdown: true,
};
export type ComposerDesign = {
  [K in keyof typeof options]: (typeof options)[K][number];
} & Record<keyof typeof limits, number> &
  typeof switches & {
    winter: boolean;
    placeholder: string;
    accent: string;
  };
export const defaults: ComposerDesign = {
  ...switches,
  toolbar: "Bottom",
  workspace: "Below",
  face: "App",
  weight: "Regular",
  surface: "Theme",
  outline: "Theme",
  shadow: "Theme",
  action: "Round",
  model: "Default",
  attachments: "Above",
  attach: "Left",
  enhance: "Right",
  mic: "Right",
  align: "Left",
  winter: COMPOSER_FROST_DEFAULT,
  width: 100,
  radius: -1,
  inset: -1,
  size: -1,
  leading: -1,
  height: 160,
  gap: -1,
  button: 30,
  thumbnail: 36,
  icon: 14,
  tint: 9,
  placeholder: "",
  accent: "",
};
const key = "vibegrid.composerDesign.v1";
export function parseDesign(raw: string | null): ComposerDesign {
  if (!raw) return defaults;
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object") return defaults;
    const result = { ...defaults };
    const legacy = input.v !== 2;
    for (const [k, choices] of Object.entries(options)) {
      if ((choices as readonly string[]).includes(input[k]))
        Object.assign(result, { [k]: input[k] });
    }
    for (const [k, [min, max]] of Object.entries(limits)) {
      const n = input[k];
      const auto = (defaults as Record<string, unknown>)[k] === -1;
      if (auto && (n === -1 || (legacy && n === 0))) {
        Object.assign(result, { [k]: -1 });
        continue;
      }
      if (Number.isInteger(n) && n >= min && n <= max)
        Object.assign(result, { [k]: n });
    }
    for (const k of Object.keys(switches)) {
      if (typeof input[k] === "boolean")
        Object.assign(result, { [k]: input[k] });
    }
    if (isHex(input.accent)) result.accent = input.accent;
    if (typeof input.placeholder === "string")
      result.placeholder = input.placeholder.slice(0, 120);
    return result;
  } catch {
    return defaults;
  }
}

function read() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const event = "vibegrid:composer-design";
function subscribe(notify: () => void) {
  const storage = (e: StorageEvent) => {
    if (!e.key || e.key === key) notify();
  };
  window.addEventListener(event, notify);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(event, notify);
    window.removeEventListener("storage", storage);
  };
}
let previous: string | null = null;
let cached = defaults;
function snapshot() {
  const raw = read();
  if (raw !== previous) {
    previous = raw;
    cached = parseDesign(raw);
  }
  return cached;
}
export function useComposerDesign() {
  const saved = useSyncExternalStore(subscribe, snapshot, () => defaults);
  const winter = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );
  const current = useMemo(() => ({ ...saved, winter }), [saved, winter]);
  const [preview, setPreview] = useState<ComposerDesign | null>(null);
  function apply() {
    if (!preview) return;
    const { winter: nextWinter, ...layout } = preview;
    if (preview === defaults) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ ...layout, v: 2 }));
    saveComposerFrost(nextWinter);
    window.dispatchEvent(new Event(event));
    setPreview(null);
  }
  return { design: preview ?? current, preview, setPreview, apply };
}

export function designStyle(d: ComposerDesign): CSSProperties {
  const leading = d.leading >= 0 ? d.leading : 22;
  const size = d.size >= 0 ? d.size : 0;
  return {
    width: d.width === 100 ? undefined : d.width + "%",
    marginInline: d.width === 100 ? undefined : "auto",
    "--composer-radius": d.radius >= 0 ? d.radius + "px" : undefined,
    "--cd-inset": d.inset >= 0 ? d.inset + "px" : undefined,
    "--cd-height": d.height + "px",
    "--cd-size": d.size >= 0 ? Math.max(12, d.size) + "px" : undefined,
    "--cd-leading":
      d.leading >= 0 || d.size >= 0
        ? Math.max(leading, size + 5, 18) + "px"
        : undefined,
    "--cd-face":
      d.face === "Mono"
        ? "var(--font-mono)"
        : d.face === "Serif"
          ? "Georgia, serif"
          : undefined,
    "--cd-weight":
      d.weight === "Bold" ? 700 : d.weight === "Medium" ? 500 : undefined,
    "--cd-gap": d.gap >= 0 ? d.gap + "px" : undefined,
    "--cd-icon": d.icon + "px",
    "--cd-tint": d.tint + "%",
    "--cd-thumbnail": d.thumbnail + "px",
    "--cd-button": d.button + "px",
    "--cd-accent": d.accent || undefined,
    "--cd-ink": d.accent
      ? contrast(d.accent, "#ffffff") >= 4.5
        ? "#fff"
        : "#000"
      : undefined,
  } as CSSProperties;
}
