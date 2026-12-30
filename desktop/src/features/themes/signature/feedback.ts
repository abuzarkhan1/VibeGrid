import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  loadCueVolume,
  loadSoundsEnabled,
  playCue,
} from "../../settings/model/sounds";
import { loadWorkspaceStyle } from "../../settings/model/workspaceStyle";
import { SIGNATURE_ID } from "./definition";

type Action = "messageSent" | "recordStart" | "recordStop";
const last = new Map<Action, number>();

export function signatureFeedback(action: Action) {
  if (
    typeof document === "undefined" ||
    document.hidden ||
    document.documentElement.dataset.design !== SIGNATURE_ID
  )
    return;
  const style = loadWorkspaceStyle();
  if (!style.signatureAudio && !style.signatureHaptics) return;
  const now = performance.now();
  if (now - (last.get(action) ?? -Infinity) < 350) return;
  last.set(action, now);
  if (
    style.signatureHaptics &&
    isTauri() &&
    document.documentElement.classList.contains("is-mac")
  )
    void invoke("signature_haptic").catch(() => {});
  if (style.signatureAudio && loadSoundsEnabled() && loadCueVolume() > 0) {
    try {
      playCue(action);
    } catch {}
  }
}
