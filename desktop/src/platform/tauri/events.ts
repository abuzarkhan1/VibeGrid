import type { UnlistenFn } from "@tauri-apps/api/event";

/**
 * UnlistenFn is typed `() => void`, but the real implementation is async: a
 * listener torn between the invoke response and Tauri's registration eval
 * rejects its unlisten promise. Left unhandled, that rejection surfaces as an
 * unhandledrejection on every dev boot (StrictMode unmounts in the same tick
 * as mount), so release listeners through this guard. Failures are reported
 * on the console, not raised: a genuine unlisten failure stays visible in the
 * devtools without ever becoming an unhandled rejection.
 */
export function unlistenQuietly(unlisten?: UnlistenFn | void): void {
  if (!unlisten) return;
  try {
    // Promise.resolve adopts the real promise and tolerates void-returning
    // test doubles.
    void Promise.resolve(unlisten()).catch((error) => {
      console.error(error);
    });
  } catch (error) {
    console.error(error);
  }
}
