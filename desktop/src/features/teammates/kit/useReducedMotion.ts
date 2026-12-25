import { useSyncExternalStore } from "react";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotionNow(): boolean {
  if (typeof window === "undefined") return false;
  const media = window.matchMedia?.(REDUCED_QUERY).matches ?? false;
  const attr =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-motion") === "reduced";
  return media || attr;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia?.(REDUCED_QUERY);
  mql?.addEventListener?.("change", onChange);
  let observer: MutationObserver | undefined;
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-motion"],
    });
  }
  window.addEventListener("vibegrid:motion-change", onChange);
  return () => {
    mql?.removeEventListener?.("change", onChange);
    observer?.disconnect();
    window.removeEventListener("vibegrid:motion-change", onChange);
  };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotionNow,
    () => false,
  );
}
