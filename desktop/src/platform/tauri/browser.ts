import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadUiScale } from "../../features/settings/model/uiScale";
import type { BrowserShortcutEvent } from "../../features/workspace/model/browserShortcut";

export type PaneRect = { x: number; y: number; width: number; height: number };

// EXTERNAL(Tauri): Tauri positions child webviews in unscaled window points, whereas
// getBoundingClientRect() in the zoomed main webview returns CSS pixels scaled by UI zoom.
function toWindowRect(rect: PaneRect): PaneRect {
  const scale = loadUiScale();
  if (scale === 1) return rect;
  return {
    x: Math.round(rect.x * scale),
    y: Math.round(rect.y * scale),
    width: Math.max(1, Math.round(rect.width * scale)),
    height: Math.max(1, Math.round(rect.height * scale)),
  };
}

export type BrowserPaneStateEvent = {
  pane: string;
  url?: string | null;
  title?: string | null;
  loading?: boolean | null;
};

const PANE_STATE_EVENT = "vibegrid://browser-pane-state";

export function openBrowserPaneSurface(
  paneId: string,
  sessionId: string | null,
  url: string,
  rect: PaneRect,
): Promise<void> {
  return invoke<void>("browser_open_pane", {
    paneId,
    sessionId,
    url,
    rect: toWindowRect(rect),
  });
}

export type BrowserPopupPhase =
  | "opened"
  | "navigated"
  | "returned"
  | "closed"
  | "timedOut";

export type BrowserPopupEvent = {
  popup: string;
  pane: string;
  url?: string | null;
  title?: string | null;
  phase: BrowserPopupPhase;
};

const POPUP_EVENT = "vibegrid://browser-popup";

export function subscribeBrowserPopup(
  handler: (event: BrowserPopupEvent) => void,
): () => void {
  return subscribe(POPUP_EVENT, handler);
}

export function closeBrowserPopup(popupId: string): Promise<void> {
  return invoke<void>("browser_close_popup", { popupId });
}

export type BrowserDownloadPhase =
  | "requested"
  | "started"
  | "completed"
  | "failed"
  | "dismissed";

export type BrowserDownloadEvent = {
  requestId: string;
  pane: string;
  url: string;
  sourceUrl: string;
  filename: string;
  destination?: string | null;
  phase: BrowserDownloadPhase;
  error?: string | null;
};

const DOWNLOAD_EVENT = "vibegrid://browser-download";

export function subscribeBrowserDownload(
  handler: (event: BrowserDownloadEvent) => void,
): () => void {
  return subscribe(DOWNLOAD_EVENT, handler);
}

export function approveBrowserDownload(
  requestId: string,
  paneId: string,
): Promise<void> {
  return invoke<void>("browser_approve_download", { requestId, paneId });
}

export function cancelBrowserDownload(
  requestId: string,
  paneId: string,
): Promise<void> {
  return invoke<void>("browser_cancel_download", { requestId, paneId });
}

export function closeBrowserPaneSurface(paneId: string): Promise<void> {
  return invoke<void>("browser_close_pane", { paneId });
}

export function snapshotBrowserPaneUrl(paneId: string): Promise<string> {
  return invoke<string>("browser_snapshot_url", { paneId });
}

export function closeBrowserSession(sessionId: string): Promise<string[]> {
  return invoke<string[]>("browser_close_session", { sessionId });
}

export function registerBrowserSession(
  sessionId: string,
  provider: string,
  cwd: string,
): Promise<void> {
  return invoke<void>("browser_register_session", { sessionId, provider, cwd });
}

export type BrowserMcpServer = {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
};

export function browserMcpServer(sessionId: string): Promise<BrowserMcpServer> {
  return invoke<BrowserMcpServer>("browser_mcp_server", { sessionId });
}

export function setBrowserBounds(paneId: string, rect: PaneRect): Promise<void> {
  return invoke<void>("browser_set_bounds", {
    paneId,
    rect: toWindowRect(rect),
  });
}

export function setBrowserVisible(paneId: string, visible: boolean): Promise<void> {
  return invoke<void>("browser_set_visible", { paneId, visible });
}

export function navigateBrowserPane(paneId: string, url: string): Promise<string> {
  return invoke<string>("browser_navigate", { paneId, url });
}

export function reloadBrowserPane(paneId: string): Promise<void> {
  return invoke<void>("browser_reload", { paneId });
}

export function backBrowserPane(paneId: string): Promise<void> {
  return invoke<void>("browser_back", { paneId });
}

export function forwardBrowserPane(paneId: string): Promise<void> {
  return invoke<void>("browser_forward", { paneId });
}

export function openBrowserPaneExternal(paneId: string): Promise<string> {
  return invoke<string>("browser_open_external", { paneId });
}

export function setBrowserAgentAccess(
  sessionId: string,
  enabled: boolean,
): Promise<void> {
  return invoke<void>("browser_set_access", { sessionId, enabled });
}

export function takeOverBrowser(sessionId: string): Promise<void> {
  return invoke<void>("browser_take_over", { sessionId });
}

export function handBackBrowser(sessionId: string): Promise<void> {
  return invoke<void>("browser_hand_back", { sessionId });
}

export type BrowserSessionAccess = { access: boolean; takenOver: boolean };

export function browserSessionState(
  sessionId: string,
): Promise<BrowserSessionAccess> {
  return invoke<BrowserSessionAccess>("browser_session_state", { sessionId });
}

export type BrowserPageTool = {
  name: string;
  title: string;
  description: string;
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  signature?: string;
};

export type BrowserPageToolsState = {
  pane: string;
  origin: string;
  enabled: boolean;
  tools: BrowserPageTool[];
  dropped: number;
  truncated: boolean;
  untrusted: true;
  lastError?: string | null;
};

export function browserPageTools(
  paneId: string,
): Promise<BrowserPageToolsState> {
  return invoke<BrowserPageToolsState>("browser_page_tools", { paneId });
}

export function setBrowserPageTools(
  paneId: string,
  enabled: boolean,
): Promise<BrowserPageToolsState> {
  return invoke<BrowserPageToolsState>("browser_set_page_tools", {
    paneId,
    enabled,
  });
}

const WEBMCP_EVENT = "vibegrid://browser-webmcp";

export function subscribeBrowserWebMcp(
  handler: (event: BrowserPageToolsState) => void,
): () => void {
  return subscribe(WEBMCP_EVENT, handler);
}

export function subscribeBrowserPaneState(
  handler: (event: BrowserPaneStateEvent) => void,
): () => void {
  return subscribe(PANE_STATE_EVENT, handler);
}

export type BrowserToolActivityEvent = {
  pane: string;
  tool: string;
  active: boolean;
};

const TOOL_ACTIVITY_EVENT = "vibegrid://browser-tool-activity";

export function subscribeBrowserToolActivity(
  handler: (event: BrowserToolActivityEvent) => void,
): () => void {
  return subscribe(TOOL_ACTIVITY_EVENT, handler);
}

const SHORTCUT_EVENT = "vibegrid://browser-shortcut";

export function subscribeBrowserShortcut(
  handler: (event: BrowserShortcutEvent) => void,
): () => void {
  return subscribe(SHORTCUT_EVENT, handler);
}

function subscribe<T>(
  name: string,
  handler: (event: T) => void,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<T>(name, (event) => {
    handler(event.payload);
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}
