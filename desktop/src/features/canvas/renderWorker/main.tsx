// Hidden render worker entry. The Rust render channel opens this page in a
// hidden webview when no app window answers a render/measure request; it
// listens for `vibegrid:canvas-render`, renders off-screen through the shared
// render channel and submits the answer. It draws no UI.

import {
  canvasRenderWorkerReady,
} from "../model/canvasApi";
import { startCanvasRenderListener } from "../model/canvasEvents";
import { startCanvasRenderResponder } from "../export/canvasRenderChannel";

let stopListener: (() => void) | null = null;
let stopResponder: (() => void) | null = null;

async function boot(): Promise<void> {
  stopResponder = startCanvasRenderResponder();
  stopListener = await startCanvasRenderListener();
  try {
    await canvasRenderWorkerReady();
  } catch {
    // The host may have cancelled the request already; nothing to do.
  }
}

window.addEventListener("beforeunload", () => {
  stopResponder?.();
  stopListener?.();
});

void boot();
