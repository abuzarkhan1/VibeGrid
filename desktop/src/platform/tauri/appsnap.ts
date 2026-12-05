import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { unlistenQuietly } from "./events";

export const APPSNAP_ERROR_CODES = [
  "permission_denied",
  "no_windows",
  "timeout",
  "protected_window",
  "too_large",
  "capture_failed",
] as const;

export type AppSnapErrorCode = (typeof APPSNAP_ERROR_CODES)[number];
export type AppSnapPermissionPane =
  | "screen-recording"
  | "microphone"
  | "accessibility";
export type AppSnapMicStatus = "granted" | "denied" | "not_determined";
export type AppSnapStatus = {
  screenRecording: boolean;
  microphone: AppSnapMicStatus;
};
export type AppSnapBounds = { x: number; y: number; width: number; height: number };
export type AppSnapWindow = {
  id: number;
  appName: string;
  bundleId: string | null;
  title: string;
  bounds: AppSnapBounds;
  frontmost: boolean;
  iconPng?: string;
};
export type AppSnapMeta = {
  windowId: number;
  appName: string;
  bundleId: string | null;
  title: string;
  width: number;
  height: number;
};
export type AppSnapLevel = { db: number; elapsedMs: number };
export type AppSnapOutcome =
  | { status: "captured"; path: string; meta: AppSnapMeta }
  | { status: "picker"; windows: AppSnapWindow[] }
  | { status: "superseded" }
  | { status: "error"; code: AppSnapErrorCode; message: string };

const ERROR_MESSAGES: Record<AppSnapErrorCode, string> = {
  permission_denied:
    "VibeGrid needs Screen Recording permission to capture an app window.",
  no_windows: "No eligible app windows are open.",
  timeout: "The app window took too long to capture. Try again.",
  protected_window: "That window is protected, so macOS would not capture it.",
  too_large: "That capture is too large to attach.",
  capture_failed: "That app window could not be captured.",
};

export function appsnapErrorMessage(code: AppSnapErrorCode): string {
  return ERROR_MESSAGES[code];
}

export async function appsnapStatus(): Promise<AppSnapStatus> {
  return invoke<AppSnapStatus>("appsnap_status");
}

export async function appsnapRequestScreenRecording(): Promise<boolean> {
  return invoke<boolean>("appsnap_request_screen_recording");
}

export async function appsnapRequestMicrophone(): Promise<AppSnapMicStatus> {
  return invoke<AppSnapMicStatus>("appsnap_request_microphone");
}

export async function appsnapOpenPermissionSettings(
  pane: AppSnapPermissionPane,
): Promise<void> {
  await invoke("appsnap_open_permission_settings", { pane });
}

export async function appsnapListWindows(
  exclusions: string[],
): Promise<AppSnapWindow[]> {
  return invoke<AppSnapWindow[]>("appsnap_list_windows", { exclusions });
}

export async function appsnapCaptureCurrent(
  exclusions: string[],
  trail: boolean,
): Promise<AppSnapOutcome> {
  return invoke<AppSnapOutcome>("appsnap_capture_current", {
    exclusions,
    trail,
  });
}

export async function appsnapCaptureWindow(
  id: number,
  exclusions: string[],
  trail: boolean,
): Promise<AppSnapOutcome> {
  return invoke<AppSnapOutcome>("appsnap_capture_window", {
    id,
    exclusions,
    trail,
  });
}

export async function appsnapSetEnabled(
  enabled: boolean,
  shortcut: string | null,
  exclusions: string[],
): Promise<void> {
  await invoke("appsnap_set_enabled", { enabled, shortcut, exclusions });
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function positiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function parseBounds(value: unknown): AppSnapBounds | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (
    !finite(raw.x) ||
    !finite(raw.y) ||
    !finite(raw.width) ||
    !finite(raw.height)
  )
    return null;
  return { x: raw.x, y: raw.y, width: raw.width, height: raw.height };
}

export function parseAppSnapWindow(value: unknown): AppSnapWindow | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const bounds = parseBounds(raw.bounds);
  if (
    !positiveInt(raw.id) ||
    typeof raw.appName !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.frontmost !== "boolean" ||
    !bounds
  )
    return null;
  if (
    raw.bundleId !== undefined &&
    raw.bundleId !== null &&
    typeof raw.bundleId !== "string"
  )
    return null;
  if (raw.iconPng !== undefined && typeof raw.iconPng !== "string") return null;
  return {
    id: raw.id,
    appName: raw.appName,
    bundleId: typeof raw.bundleId === "string" ? raw.bundleId : null,
    title: raw.title,
    bounds,
    frontmost: raw.frontmost,
    ...(typeof raw.iconPng === "string" ? { iconPng: raw.iconPng } : {}),
  };
}

export function parseAppSnapWindows(value: unknown): AppSnapWindow[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry) => {
    const window = parseAppSnapWindow(entry);
    return window ? [window] : [];
  });
}

export function parseAppSnapMeta(value: unknown): AppSnapMeta | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (
    !positiveInt(raw.windowId) ||
    typeof raw.appName !== "string" ||
    typeof raw.title !== "string" ||
    !positiveInt(raw.width) ||
    !positiveInt(raw.height)
  )
    return null;
  if (
    raw.bundleId !== undefined &&
    raw.bundleId !== null &&
    typeof raw.bundleId !== "string"
  )
    return null;
  return {
    windowId: raw.windowId,
    appName: raw.appName,
    bundleId: typeof raw.bundleId === "string" ? raw.bundleId : null,
    title: raw.title,
    width: raw.width,
    height: raw.height,
  };
}

export function parseAppSnapLevel(value: unknown): AppSnapLevel | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!finite(raw.db) || !finite(raw.elapsedMs) || raw.elapsedMs < 0)
    return null;
  return { db: raw.db, elapsedMs: raw.elapsedMs };
}

function parseErrorCode(value: unknown): AppSnapErrorCode | null {
  return APPSNAP_ERROR_CODES.includes(value as AppSnapErrorCode)
    ? (value as AppSnapErrorCode)
    : null;
}

export type AppSnapHandlers = {
  onCaptured?: (capture: { path: string; meta: AppSnapMeta }) => void;
  onPicker?: (windows: AppSnapWindow[]) => void;
  onError?: (error: { code: AppSnapErrorCode; message: string }) => void;
  onLevel?: (level: AppSnapLevel) => void;
};

/** Shortcut captures report through these events; direct captures return the outcome. */
export function subscribeAppSnap(handlers: AppSnapHandlers): () => void {
  if (!isTauri()) return () => {};
  let active = true;
  const subscriptions: Promise<UnlistenFn | void>[] = [];
  const subscribe = (name: string, route: (payload: unknown) => void) => {
    subscriptions.push(
      listen<unknown>(name, (event) => {
        if (active) route(event.payload);
      }).catch((error) => {
        console.error(error);
      }),
    );
  };

  subscribe("appsnap:captured", (payload) => {
    const raw = payload as Record<string, unknown> | null;
    const meta = parseAppSnapMeta(raw?.meta);
    if (typeof raw?.path === "string" && meta)
      handlers.onCaptured?.({ path: raw.path, meta });
  });
  subscribe("appsnap:picker", (payload) => {
    const raw = payload as Record<string, unknown> | null;
    const windows = parseAppSnapWindows(raw?.windows);
    if (windows) handlers.onPicker?.(windows);
  });
  subscribe("appsnap:error", (payload) => {
    const raw = payload as Record<string, unknown> | null;
    const code = parseErrorCode(raw?.code);
    if (code && typeof raw?.message === "string")
      handlers.onError?.({ code, message: raw.message });
  });
  subscribe("appsnap:level", (payload) => {
    const level = parseAppSnapLevel(payload);
    if (level) handlers.onLevel?.(level);
  });

  return () => {
    active = false;
    subscriptions
      .splice(0)
      .forEach((subscription) =>
        void subscription.then(unlistenQuietly).catch(console.error),
      );
  };
}
