import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { unlistenQuietly } from "./events";

type MagnifyHandler = (delta: number) => void;

const claims: MagnifyHandler[] = [];
let unlisten: Promise<UnlistenFn | void> | null = null;

// EXTERNAL(WKWebView): WKWebView on macOS does not turn trackpad pinches into DOM events, so
// magnification must be forwarded from AppKit's incremental magnification delta.
export function claimTrackpadMagnify(onMagnify: MagnifyHandler): () => void {
  if (!isTauri()) return () => {};

  claims.push(onMagnify);
  if (claims.length === 1) {
    const subscription: Promise<UnlistenFn | void> = listen<number>(
      "trackpad_magnify",
      (event) => {
        if (unlisten !== subscription) return;
        claims[claims.length - 1]?.(event.payload);
      },
    ).catch(console.error);
    unlisten = subscription;
    void invoke("set_trackpad_zoom_enabled", { enabled: true }).catch(
      console.error,
    );
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims.splice(claims.lastIndexOf(onMagnify), 1);
    if (claims.length) return;
    void unlisten?.then(unlistenQuietly).catch(console.error);
    unlisten = null;
    void invoke("set_trackpad_zoom_enabled", { enabled: false }).catch(
      console.error,
    );
  };
}
