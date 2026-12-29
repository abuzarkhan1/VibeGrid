import { prefersReducedMotion } from "../../../shared/lib/motion";
import { applyThemePreference, saveThemePreference, type ThemePreference } from "./appearance";

export function selectTheme(theme: ThemePreference) {
  const commit = () => {
    applyThemePreference(theme);
    saveThemePreference(theme);
  };
  if (prefersReducedMotion() || !document.startViewTransition) {
    commit();
    return;
  }
  const transition = document.startViewTransition(commit);
  void transition.ready.catch(() => {});
}
