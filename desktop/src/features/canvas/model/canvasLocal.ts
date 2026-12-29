import { invoke } from "@tauri-apps/api/core";
import {
  openBrowserPaneSurface,
  closeBrowserPaneSurface,
} from "../../../platform/tauri/browser";
import { canvasBindChat, canvasCreate, canvasPutFrame } from "./canvasApi";
import { newCanvasId } from "./canvasIds";
import { runCanvasWrite } from "./canvasStore";
import type { CanvasWork } from "./types";

export type Capture = {
  title: string;
  html: string;
  width: number;
  height: number;
  omitted: number;
  screenshot?: string;
};
export function localApp(value: string) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error("Use a local development URL without credentials.");
  return url;
}
export function captureLocal(pane: string, url: string, screenshot = true) {
  return invoke<Capture>("canvas_capture_local", {
    pane,
    origin: localApp(url).origin,
    screenshot,
  });
}
export async function captureMention(
  value: string,
  threadId: string,
  work?: CanvasWork | null,
) {
  const url = localApp(value);
  const pane = newCanvasId("canvas-preview");
  let snapshot: Capture | undefined;
  try {
    await openBrowserPaneSurface(pane, null, url.href, {
      x: 24,
      y: 64,
      width: Math.min(innerWidth - 48, 1280),
      height: Math.min(innerHeight - 88, 900),
    });
    for (let n = 0; n < 12; n++) {
      await new Promise((r) => setTimeout(r, n ? 350 : 850));
      try {
        snapshot = await captureLocal(pane, url.href, false);
        break;
      } catch (err) {
        if (n === 11 || String(err).includes("192 KB")) throw err;
      }
    }
  } finally {
    await closeBrowserPaneSurface(pane).catch(() => {});
  }
  if (!snapshot) throw Error("Local preview unavailable");
  const { title, html, width, height } = snapshot;
  const target =
    work ??
    (await canvasCreate({ id: newCanvasId(), title: title || "Local app" }))
      .work;
  if (!target) throw Error("Could not create canvas");
  const workId = target.id;
  const pageId =
    target.chats?.find((c) => c.threadId === threadId)?.pageId ??
    target.pages[0].id;
  if (!work)
    await runCanvasWrite(workId, () =>
      canvasBindChat({ workId, threadId, pageId }),
    );
  const result = await runCanvasWrite(workId, () =>
    canvasPutFrame({
      workId,
      pageId,
      title: (title || url.pathname).slice(0, 88) + " · Original",
      html,
      width,
      height,
    }),
  );
  return {
    work: result.work,
    frame: result.frame,
    pageId,
    omitted: snapshot.omitted + result.dropped.length,
  };
}
