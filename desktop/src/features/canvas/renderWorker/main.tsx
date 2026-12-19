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
  }
}

window.addEventListener("beforeunload", () => {
  stopResponder?.();
  stopListener?.();
});

void boot();
