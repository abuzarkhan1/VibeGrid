// Frontend answer path for the Rust render/measure channel
// (`vibegrid:canvas-render` → `canvas_submit_render`). Agent tools such as
// `canvas_screenshot` and `canvas_read_styles` publish a request; this module
// renders the frame off-screen from the cached work and submits the answer.

import { useEffect } from "react";
import {
  canvasAssetUrl,
  canvasGet,
  canvasGetAsset,
  canvasSubmitRender,
} from "../model/canvasApi";
import { subscribeCanvasRender } from "../model/canvasEvents";
import { applyCanvasWorkSnapshot, getCanvasWorkEntry } from "../model/canvasStore";
import type {
  CanvasRenderRequest,
  CanvasWork,
  DesignFrame,
} from "../model/types";
import {
  blobToBase64,
  cropForLayerBox,
  measureCanvasFrameLayers,
  rasterizeCanvasFrame,
  type CanvasMeasuredLayer,
} from "./canvasExport";
import {
  captureCanvasQaFrame,
  type CanvasQaFrame,
} from "./canvasQaSnapshot";

export interface CanvasRenderMeasureAnswer {
  requestId: string;
  kind: "measure";
  frame: { width: number; height: number };
  layers: CanvasMeasuredLayer[];
}

export interface CanvasRenderImageAnswer {
  requestId: string;
  kind: "image";
  mimeType: "image/png";
  dataBase64: string;
  width: number;
  height: number;
  /** Present when the request asked for a design QA snapshot (`qa: true`). */
  qa?: CanvasQaFrame;
}

export interface CanvasRenderErrorAnswer {
  requestId: string;
  kind: "error";
  error: string;
}

export type CanvasRenderAnswer =
  | CanvasRenderMeasureAnswer
  | CanvasRenderImageAnswer
  | CanvasRenderErrorAnswer;

async function resolveWork(workId: string): Promise<CanvasWork> {
  const cached = getCanvasWorkEntry(workId)?.work;
  if (cached) return cached;
  const payload = await canvasGet(workId);
  if (!payload.work) throw new Error("This item is not a canvas work");
  applyCanvasWorkSnapshot(workId, payload.work, {
    revision: payload.revision,
    readOnly: payload.readOnly,
  });
  return payload.work;
}

function findFrame(work: CanvasWork, pageId: string, frameId: string): DesignFrame {
  const page = work.pages.find((item) => item.id === pageId);
  if (!page) throw new Error(`Page ${pageId} not found`);
  const frame = page.frames.find((item) => item.id === frameId);
  if (!frame) throw new Error(`Frame ${frameId} not found`);
  return frame;
}

async function resolveAssetDataUrl(
  workId: string,
  assetId: string,
): Promise<string | null> {
  try {
    const payload = await canvasGetAsset(workId, assetId);
    return `data:${payload.asset.mimeType};base64,${payload.dataBase64}`;
  } catch {
    return null;
  }
}

/**
 * Produces the answer payload for one render/measure request. Throws with a
 * descriptive message when the work, page, frame or layer is missing.
 */
export async function answerCanvasRenderRequest(
  request: CanvasRenderRequest,
): Promise<CanvasRenderAnswer> {
  const work = await resolveWork(request.workId);
  const frame = findFrame(work, request.pageId, request.frameId);
  const resolveAsset = (assetId: string) => canvasAssetUrl(assetId);
  if (request.measure) {
    const layerIds = request.layerId ? [request.layerId] : undefined;
    if (request.layerId && !frame.layers.nodes.some((node) => node.id === request.layerId)) {
      throw new Error(`Layer ${request.layerId} not found`);
    }
    const layers = await measureCanvasFrameLayers(frame, {
      layerIds,
      includeStyles: true,
      resolveAsset,
    });
    return {
      requestId: request.requestId,
      kind: "measure",
      frame: { width: frame.width, height: frame.height },
      layers,
    };
  }
  let crop = null;
  if (request.layerId) {
    if (!frame.layers.nodes.some((node) => node.id === request.layerId)) {
      throw new Error(`Layer ${request.layerId} not found`);
    }
    const measured = await measureCanvasFrameLayers(frame, {
      layerIds: [request.layerId],
      includeStyles: false,
      resolveAsset,
    });
    const first = measured[0];
    if (!first) throw new Error(`Layer ${request.layerId} could not be measured`);
    crop = cropForLayerBox(first.box);
  }
  const scale = request.scale && request.scale > 0 ? request.scale : 1;
  const result = await rasterizeCanvasFrame(frame, {
    format: "png",
    scale,
    maxSide: request.maxSide > 0 ? request.maxSide : undefined,
    crop,
    resolveAsset,
    resolveAssetDataUrl: (assetId) => resolveAssetDataUrl(request.workId, assetId),
  });
  const dataBase64 = await blobToBase64(result.blob);
  let qa: CanvasQaFrame | undefined;
  if (request.qa) {
    try {
      qa = await captureCanvasQaFrame(frame, { resolveAsset });
    } catch {
      qa = undefined;
    }
  }
  return {
    requestId: request.requestId,
    kind: "image",
    mimeType: "image/png",
    dataBase64,
    width: result.width,
    height: result.height,
    ...(qa ? { qa } : {}),
  };
}

/** Answers one request and submits the result (or an error answer). */
export async function handleCanvasRenderRequest(
  request: CanvasRenderRequest,
  submit: (requestId: string, result: unknown) => Promise<boolean> = canvasSubmitRender,
): Promise<CanvasRenderAnswer | null> {
  let answer: CanvasRenderAnswer;
  try {
    answer = await answerCanvasRenderRequest(request);
  } catch (error) {
    answer = {
      requestId: request.requestId,
      kind: "error",
      error: error instanceof Error ? error.message : "Render request failed",
    };
  }
  try {
    await submit(request.requestId, answer);
  } catch {
    // The Rust side may have timed out or been cancelled; nothing to do.
  }
  return answer;
}

/**
 * Subscribes the current window to render requests. Returns an unsubscribe
 * function; safe to call outside Tauri (requests simply never arrive).
 */
export function startCanvasRenderResponder(): () => void {
  return subscribeCanvasRender((request) => {
    void handleCanvasRenderRequest(request);
  });
}

/** Mounted once at the app root next to the event bridge. */
export function CanvasRenderResponder(): null {
  useEffect(() => startCanvasRenderResponder(), []);
  return null;
}
