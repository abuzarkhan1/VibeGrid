import { readHex } from "./color";
import type { Colors, Mode } from "./theme";

export type NamedPalette = {
  name: string;
  match: RegExp;
  appearance: Mode | "auto";
  dark?: Colors;
  light?: Colors;
};
function colors(
  background: string,
  text: string,
  accent: string,
  secondary: string,
  syntax?: string,
): Colors {
  const values = syntax?.split(" ").map((value) => "#" + value);
  return {
    background: "#" + background,
    text: "#" + text,
    accent: "#" + accent,
    secondary: "#" + secondary,
    syntax: values
      ? {
          keyword: values[0],
          callable: values[1],
          type: values[2],
          string: values[3],
          number: values[4],
          comment: values[5],
        }
      : {},
  };
}
export const namedPalettes: NamedPalette[] = [
  {
    name: "Dracula",
    match: /\bdracula\b/i,
    appearance: "dark",
    dark: colors("282a36", "f8f8f2", "bd93f9", "ff79c6", "ff79c6 50fa7b 8be9fd f1fa8c bd93f9 6272a4"),
  },
  {
    name: "Nord",
    match: /\bnord(?:ic)?\b/i,
    appearance: "dark",
    dark: colors("2e3440", "d8dee9", "88c0d0", "81a1c1", "81a1c1 88c0d0 8fbcbb a3be8c b48ead 616e88"),
    light: colors("eceff4", "2e3440", "5e81ac", "88c0d0"),
  },
  {
    name: "Gruvbox",
    match: /\bgruv\s?box\b/i,
    appearance: "dark",
    dark: colors("282828", "ebdbb2", "fe8019", "fabd2f", "fb4934 b8bb26 fabd2f b8bb26 d3869b 928374"),
    light: colors("fbf1c7", "3c3836", "af3a03", "b57614", "9d0006 79740e b57614 79740e 8f3f71 928374"),
  },
  {
    name: "Solarized",
    match: /\bsolari[sz]ed\b/i,
    appearance: "auto",
    dark: colors("002b36", "93a1a1", "268bd2", "2aa198", "859900 268bd2 b58900 2aa198 d33682 586e75"),
    light: colors("fdf6e3", "586e75", "268bd2", "2aa198", "859900 268bd2 b58900 2aa198 d33682 93a1a1"),
  },
  {
    name: "Catppuccin",
    match: /\b(?:catppuccin|cat?puccin|mocha|latte)\b/i,
    appearance: "auto",
    dark: colors("1e1e2e", "cdd6f4", "cba6f7", "f5c2e7", "cba6f7 89b4fa f9e2af a6e3a1 fab387 6c7086"),
    light: colors("eff1f5", "4c4f69", "8839ef", "ea76cb", "8839ef 1e66f5 df8e1d 40a02b fe640b 9ca0b0"),
  },
  {
    name: "Tokyo Night",
    match: /\btokyo[\s-]?night\b/i,
    appearance: "dark",
    dark: colors("1a1b26", "c0caf5", "7aa2f7", "bb9af7", "bb9af7 7aa2f7 2ac3de 9ece6a ff9e64 565f89"),
  },
  {
    name: "Monokai",
    match: /\bmonokai\b/i,
    appearance: "dark",
    dark: colors("272822", "f8f8f2", "a6e22e", "f92672", "f92672 a6e22e 66d9ef e6db74 ae81ff 75715e"),
  },
  {
    name: "One Dark",
    match:
      /\b(?:one|atom)[\s-]?dark\b(?![\s-]+(?:blue|red|green|purple|violet|gr[ae]y|orange|pink|teal|brown|navy|yellow)\b)/i,
    appearance: "dark",
    dark: colors("282c34", "abb2bf", "61afef", "c678dd", "c678dd 61afef e5c07b 98c379 d19a66 5c6370"),
  },
  {
    name: "Rosé Pine",
    match: /\bros[eé][\s-]?pine\b/i,
    appearance: "auto",
    dark: colors("191724", "e0def4", "c4a7e7", "ebbcba", "31748f ebbcba 9ccfd8 f6c177 ebbcba 6e6a86"),
    light: colors("faf4ed", "575279", "907aa9", "d7827e", "286983 d7827e 56949f ea9d34 d7827e 9893a5"),
  },
  {
    name: "Everforest",
    match: /\beverforest\b/i,
    appearance: "auto",
    dark: colors("2d353b", "d3c6aa", "a7c080", "7fbbb3", "e67e80 a7c080 dbbc7f a7c080 d699b6 859289"),
    light: colors("fdf6e3", "5c6a72", "8da101", "3a94c5"),
  },
  {
    name: "GitHub",
    match: /\bgithub\b/i,
    appearance: "auto",
    dark: colors("0d1117", "e6edf3", "2f81f7", "a371f7", "ff7b72 d2a8ff ffa657 a5d6ff 79c0ff 8b949e"),
    light: colors("ffffff", "1f2328", "0969da", "8250df", "cf222e 8250df 953800 0a3069 0550ae 6e7781"),
  },
  {
    name: "Matrix",
    match: /\b(?:matrix|hacker)\b/i,
    appearance: "dark",
    dark: colors("030a05", "b6f5c2", "00ff41", "00b336"),
  },
  {
    name: "Cyberpunk",
    match: /\b(?:cyber\s?punk|synth\s?wave|vapou?r\s?wave)\b/i,
    appearance: "dark",
    dark: colors("1a1033", "f4eaff", "ff2bd6", "00e5ff"),
  },
  {
    name: "Coffee",
    match: /\b(?:coffee|espresso|chai)\b/i,
    appearance: "auto",
    dark: colors("231a15", "eadfd3", "d19a66", "b98b73"),
    light: colors("f6efe6", "3b2a20", "8a5330", "a9745b"),
  },
  {
    name: "Sunset",
    match: /\bsunset\b/i,
    appearance: "auto",
    dark: colors("2a1a2b", "fbe9e1", "ff8a5c", "e27bb1"),
    light: colors("fff3ea", "41232c", "d1502a", "a8437b"),
  },
];
const words: Record<string, string> = {
  black: "#000000",
  kala: "#000000",
  kaala: "#000000",
  charcoal: "#24262a",
  graphite: "#2a2d32",
  slate: "#64748b",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c4ca",
  white: "#ffffff",
  safed: "#ffffff",
  snow: "#fbfcfe",
  ivory: "#fffdf2",
  cream: "#faf3e0",
  beige: "#f2e8d5",
  sand: "#eadbc0",
  paper: "#f8f4ea",
  sepia: "#f1e4c9",
  red: "#e5484d",
  laal: "#e5484d",
  crimson: "#dc143c",
  maroon: "#8c1c35",
  wine: "#7d1f3b",
  rose: "#e0559a",
  pink: "#ec6cb0",
  gulabi: "#ec6cb0",
  sakura: "#f29cb9",
  magenta: "#e13bd0",
  coral: "#ff7f5c",
  peach: "#ffae85",
  orange: "#f07a24",
  narangi: "#f07a24",
  amber: "#f0a020",
  gold: "#d8a133",
  golden: "#d8a133",
  yellow: "#f2cf2e",
  peela: "#f2cf2e",
  lime: "#a4dc26",
  olive: "#8a9a3b",
  green: "#3fbf72",
  hara: "#3fbf72",
  emerald: "#1fbf86",
  forest: "#3d8a55",
  mint: "#5fdcae",
  sage: "#93ab8c",
  teal: "#1ab5a8",
  turquoise: "#30cfc4",
  aqua: "#25cfe0",
  cyan: "#25c8e0",
  ocean: "#158cba",
  sky: "#56b7f0",
  blue: "#3f7cf0",
  neela: "#3f7cf0",
  navy: "#14213f",
  midnight: "#141c33",
  indigo: "#5b5bd6",
  violet: "#8554db",
  purple: "#9458db",
  jamuni: "#9458db",
  lavender: "#ac8ad9",
  lilac: "#bfa2e2",
  plum: "#8e4585",
  brown: "#8a5a3c",
  bhura: "#8a5a3c",
  chocolate: "#5f3a26",
};
const neon: Record<string, string | undefined> = {
  green: "#39ff14",
  pink: "#ff3ec8",
  blue: "#2f7bff",
  yellow: "#f4ff26",
};
const neutral = new Set([
  "black", "kala", "kaala", "charcoal", "graphite", "gray", "grey", "silver",
  "white", "safed", "snow", "ivory", "cream", "beige", "sand", "paper", "sepia",
  "navy", "midnight",
]);
const shades: Record<string, "dark" | "light" | "neon" | "soft"> = {
  dark: "dark",
  deep: "dark",
  light: "light",
  pale: "light",
  pastel: "light",
  baby: "light",
  neon: "neon",
  electric: "neon",
  hot: "neon",
  bright: "neon",
  vivid: "neon",
  muted: "soft",
  dusty: "soft",
  soft: "soft",
};
export type Mention = {
  color: string;
  label: string;
  neutral: boolean;
  shade?: (typeof shades)[string];
  role?: "background" | "accent" | "text";
};
const roleAfter =
  /^\s+(?:colou?red\s+|colou?r\s+|ka\s+|ki\s+)?(?:(background|bg|base|canvas|paper|backdrop)|(accents?|buttons?|highlights?|links?)|(text|ink|font|letters|writing))\b/i;
const roleBefore =
  /(?:\b(background|bg|base|canvas)|\b(accents?|buttons?|highlights?|links?)|\b(text|ink|font))(?:\s+colou?r)?(?:\s*[:=]\s*|\s+(?:is|should be|as|in|to|ko)\s+|\s+)(?:a\s+)?(?:(?:pure|very|dark|deep|light|pale|pastel|neon|bright|soft)\s+)*$/i;
const described =
  /\b(?:dark|deep|light|pale|pastel|soft)\s+(?:background|bg|base|canvas|accents?|buttons?|highlights?|links?|text|ink|font)\s+$/i;
const negated = /\b(?:no|not|without|avoid|less|never)\s+(?:any\s+|too much\s+)?$/i;
function readRole(before: string, after: string, used: number) {
  const front = before.match(roleBefore);
  const back = after.match(roleAfter);
  const open = front?.index !== undefined && front.index >= used;
  const leading = open ? role(front) : undefined;
  if (leading && !(back && described.test(before)))
    return { role: leading, taken: 0 };
  return { role: role(back), taken: back?.[0].length ?? 0 };
}
const role = (match: RegExpMatchArray | null): Mention["role"] =>
  match
    ? match[1]
      ? "background"
      : match[2]
        ? "accent"
        : "text"
    : undefined;
const compounds = new Set(["sky", "navy", "ocean", "midnight", "forest", "mint"]);
const known = (table: object, word: string) =>
  Object.prototype.hasOwnProperty.call(table, word);
export function readMentions(prompt: string) {
  const tokens = [
    ...prompt.matchAll(/#(?:[a-f0-9]{8}|[a-f0-9]{6}|[a-f0-9]{3,4})\b|[a-z]+/gi),
  ].map((match) => ({
    word: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const beside = (index: number) =>
    !!tokens[index] &&
    !!tokens[index + 1] &&
    /^[\s-]+$/.test(
      prompt.slice(tokens[index].end, tokens[index + 1].start),
    );
  const found: Mention[] = [];
  let rest = prompt;
  let used = 0;
  for (let i = 0; i < tokens.length; i++) {
    const { word } = tokens[i];
    const literal = word.startsWith("#") ? readHex(word) : null;
    if (!literal && !known(words, word)) continue;
    const before = i > 0 && beside(i - 1) ? tokens[i - 1].word : "";
    const shade = known(shades, before) ? shades[before] : undefined;
    const start = shade ? tokens[i - 1].start : tokens[i].start;
    if (compounds.has(word) && beside(i) && known(words, tokens[i + 1].word))
      i++;
    const end = tokens[i].end;
    const vivid = !literal && shade === "neon" ? neon[word] : undefined;
    rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
    if (negated.test(prompt.slice(0, start))) continue;
    const place = readRole(prompt.slice(0, start), prompt.slice(end), used);
    if (place.taken) used = end + place.taken;
    const surface = found.length > 0 && /\bon\s+(?:an?\s+)?$/i.test(prompt.slice(0, start));
    const ink = neutral.has(word) && /^\s+on\s/i.test(prompt.slice(end));
    found.push({
      color: literal ?? vivid ?? words[word],
      label: literal ? "" : word,
      neutral: neutral.has(word),
      shade: vivid ? undefined : shade,
      role: place.role ?? (surface ? "background" : ink ? "text" : undefined),
    });
  }
  return { found, rest };
}
