import { startRenderTask, type RenderPhase } from "../model/canvasRenderProgress";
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

export async function answerCanvasRenderRequest(
  request: CanvasRenderRequest,
  report?: (phase: RenderPhase) => void,
): Promise<CanvasRenderAnswer> {
  const work = await resolveWork(request.workId);
  const frame = findFrame(work, request.pageId, request.frameId);
  const resolveAsset = (assetId: string) => canvasAssetUrl(assetId);
  if (request.measure || request.layerId) report?.("Measuring layout");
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
  report?.("Rendering preview");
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
    report?.("Checking layout");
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

export async function handleCanvasRenderRequest(
  request: CanvasRenderRequest,
  submit: (requestId: string, result: unknown) => Promise<boolean> = canvasSubmitRender,
): Promise<CanvasRenderAnswer | null> {
  const report = startRenderTask(request);
  let answer: CanvasRenderAnswer;
  try {
    answer = await answerCanvasRenderRequest(request, report);
  } catch (error) {
    answer = {
      requestId: request.requestId,
      kind: "error",
      error: error instanceof Error ? error.message : "Render request failed",
    };
  }
  let failed = answer.kind === "error";
  if (answer.kind === "image") report("Sending preview");
  if (answer.kind === "measure") report("Sending measurements");
  try {
    await submit(request.requestId, answer);
  } catch {
    failed = true;
  } finally {
    if (failed) {
      report(request.measure ? "Measurement failed" : "Preview failed");
      setTimeout(() => report(), 3200);
    } else {
      report();
    }
  }
  return answer;
}

export function startCanvasRenderResponder(): () => void {
  return subscribeCanvasRender((request) => {
    void handleCanvasRenderRequest(request);
  });
}

export function CanvasRenderResponder(): null {
  useEffect(() => startCanvasRenderResponder(), []);
  return null;
}
