import type { BuiltinSkill } from "../skills/model/skills";
import type { Theme } from "./theme";

export const THEME_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "theme",
  invocation: "theme",
  description: "Make or adjust a theme from a description, palette name or image",
  scope: "builtin",
  source: "vibegrid",
};
export function themePrompt(value: string) {
  return /^\/theme(?:\s|$)/i.test(value.trimStart())
    ? value.trimStart().slice(6).trim()
    : null;
}
export type StudioRequest = {
  theme?: Theme;
  imported?: boolean;
};
export const studioEvent = "vibegrid:theme-studio";
export function openStudio(request: StudioRequest = {}) {
  window.dispatchEvent(new CustomEvent(studioEvent, { detail: request }));
}
