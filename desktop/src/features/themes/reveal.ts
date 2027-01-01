import { prefersReducedMotion } from "../../shared/lib/motion";

export function revealTheme(commit: () => void, event?: { clientX: number; clientY: number }) {
  if (prefersReducedMotion() || !document.startViewTransition) {
    commit();
    return;
  }
  const root = document.documentElement;
  const pointer = event && (event.clientX || event.clientY) ? event : null;
  if (pointer) {
    const x = pointer.clientX;
    const y = pointer.clientY;
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.style.setProperty("--reveal-x", `${x}px`);
    root.style.setProperty("--reveal-y", `${y}px`);
    root.style.setProperty("--reveal-reach", `${Math.ceil(reach)}px`);
    root.dataset.themeReveal = "";
  }
  const transition = document.startViewTransition(commit);
  void transition.ready.catch(() => {});
  void transition.finished
    .catch(() => {})
    .finally(() => {
      if (!pointer) return;
      delete root.dataset.themeReveal;
      for (const name of ["x", "y", "reach"]) root.style.removeProperty(`--reveal-${name}`);
    });
}
