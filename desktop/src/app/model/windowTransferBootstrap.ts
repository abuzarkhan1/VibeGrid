import { invoke } from "@tauri-apps/api/core";
import type { WindowTransferPayload } from "./windowTransfer";

let transferPromise: Promise<WindowTransferPayload | null> | null = null;

export function loadWindowTransfer(): Promise<WindowTransferPayload | null> {
  if (!transferPromise) {
    transferPromise = invoke<string | null>("take_window_transfer")
      .then((raw) =>
        raw ? (JSON.parse(raw) as WindowTransferPayload) : null,
      )
      .catch(() => null);
  }
  return transferPromise;
}
