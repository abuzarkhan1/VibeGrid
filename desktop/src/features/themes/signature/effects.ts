import { useSyncExternalStore } from "react";
import { SIGNATURE_CHANGE, SIGNATURE_ID } from "./definition";
import { useWorkspaceStyle } from "../../settings/model/workspaceStyle";

const media =
  "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)";
let query: MediaQueryList | undefined;
function subscribe(listener: () => void) {
  query ??= window.matchMedia?.(media);
  query?.addEventListener?.("change", listener);
  window.addEventListener(SIGNATURE_CHANGE, listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    query?.removeEventListener?.("change", listener);
    window.removeEventListener(SIGNATURE_CHANGE, listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

function snapshot() {
  if (document.documentElement.dataset.design !== SIGNATURE_ID) return "other";
  return document.hidden || query?.matches ? "quiet" : "active";
}

export function useSignatureDesign() {
  return useSyncExternalStore(subscribe, snapshot, () => "other") !== "other";
}

export function useQuietSignature() {
  const { signatureOpaque, motion } = useWorkspaceStyle();
  const state = useSyncExternalStore(subscribe, snapshot, () => "other");
  return (
    state === "quiet" ||
    (state === "active" && (!!signatureOpaque || motion === "reduced"))
  );
}
