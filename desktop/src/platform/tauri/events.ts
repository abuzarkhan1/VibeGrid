import type { UnlistenFn } from "@tauri-apps/api/event";

// EXTERNAL(Tauri): Tauri's UnlistenFn is typed as synchronous void, but at runtime returns a
// Promise that rejects if called before registration completes (e.g., under React StrictMode).
export function unlistenQuietly(unlisten?: UnlistenFn | void): void {
  if (!unlisten) return;
  try {
    void Promise.resolve(unlisten()).catch((error) => {
      console.error(error);
    });
  } catch (error) {
    console.error(error);
  }
}
