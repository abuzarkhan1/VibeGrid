const STORAGE_KEY = "vibegrid.resumeAfterQuit";
const CHANGE_EVENT = "vibegrid:resume-after-quit-changed";

let cached: boolean | null = null;

export function loadResumeAfterQuit(): boolean {
  if (cached !== null) return cached;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cached = raw === null ? true : raw === "true";
  } catch {
    cached = true;
  }
  return cached;
}

export function saveResumeAfterQuit(value: boolean): void {
  cached = value;
  try {
    localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeResumeAfterQuit(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
