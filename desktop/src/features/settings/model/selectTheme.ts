import { revealTheme } from "../../themes/reveal";
import { applyThemePreference, saveThemePreference, type ThemePreference } from "./appearance";

export function selectTheme(theme: ThemePreference) {
  const event = window.event instanceof MouseEvent ? window.event : undefined;
  revealTheme(() => {
    applyThemePreference(theme);
    saveThemePreference(theme);
  }, event);
}
