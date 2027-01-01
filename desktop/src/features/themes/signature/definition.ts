import palette from "../../../../../contracts/signature/palette.json";
import type { Theme } from "../theme";

export const SIGNATURE_ID = "signature";
export const SIGNATURE_CHANGE = "vibegrid:signature-change";
const still = { effect: "none", speed: 0, density: 0, opacity: 0 } as const;

type SignatureVariant = Theme["variants"]["light"] & {
  rail: string;
  focus: string;
  link: string;
};
type SignatureTheme = Omit<Theme, "variants"> & {
  variants: Record<"light" | "dark", SignatureVariant>;
};

const colors = (mode: "light" | "dark") => ({
  background: palette[mode].bg,
  text: palette[mode].text,
  accent: palette[mode].accent,
  secondary: palette[mode].foreground,
  syntax: {},
});

export const signature: SignatureTheme = {
  id: SIGNATURE_ID,
  name: "VibeGrid Signature",
  schemaVersion: 1,
  seed: 0,
  revision: 1,
  appearance: "auto",
  colors: { light: colors("light"), dark: colors("dark") },
  variants: {
    light: palette.light,
    dark: palette.dark,
  },
  wallpapers: { home: still, chat: still },
};

export function signatureOverrides(mode: "light" | "dark") {
  const p = signature.variants[mode];
  return {
    "--color-rail": p.rail,
    "--color-ring": p.focus,
    "--color-chrome": p.bg,
    "--link-color": p.link,
    "--color-state-working": p.link,
    "--color-usage-accent": p.link,
  };
}
