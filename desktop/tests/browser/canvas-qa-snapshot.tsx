// Browser fixture for the Design Canvas QA snapshot pipeline: captures a
// snapshot of a small frame off-screen and answers a render request with
// `qa: true` so the render channel's QA payload can be asserted end to end.

import "../../src/styles/index.css";
import { captureCanvasQaFrame } from "../../src/features/canvas/export/canvasQaSnapshot";
import { answerCanvasRenderRequest } from "../../src/features/canvas/export/canvasRenderChannel";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import type { CanvasWork, DesignFrame } from "../../src/features/canvas/model/types";

const frame: DesignFrame = {
  id: "frame-qa",
  title: "QA",
  x: 0,
  y: 0,
  width: 240,
  height: 160,
  revision: 1,
  style: "background-color: #ffffff",
  layers: {
    roots: ["card"],
    nodes: [
      {
        type: "element",
        id: "card",
        tag: "div",
        attributes: {
          style:
            "position: relative; width: 200px; height: 100px; background-color: #ffffff",
        },
        children: ["title", "cta", "clip"],
      },
      {
        type: "element",
        id: "title",
        tag: "h1",
        attributes: { style: "margin: 0; color: #111111; font-size: 16px" },
        children: ["title-text"],
      },
      { type: "text", id: "title-text", text: "Hello QA" },
      {
        type: "element",
        id: "cta",
        tag: "button",
        attributes: {
          style:
            "width: 20px; height: 12px; background-color: #2563eb; color: #ffffff",
        },
        children: ["cta-text"],
      },
      { type: "text", id: "cta-text", text: "Go" },
      {
        type: "element",
        id: "clip",
        tag: "div",
        attributes: { style: "width: 40px; height: 20px; overflow: hidden" },
        children: ["clip-inner"],
      },
      {
        type: "element",
        id: "clip-inner",
        tag: "div",
        attributes: { style: "width: 120px; height: 60px" },
        children: [],
      },
    ],
  },
};

const work: CanvasWork = {
  version: 1,
  kind: "work",
  id: "work-qa",
  title: "QA Work",
  createdAt: 1,
  updatedAt: 1,
  pages: [
    {
      id: "page-1",
      title: "Page 1",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames: [frame],
    },
  ],
};

(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => {
    if (cmd === "canvas_get") {
      return { kind: "work", work, readOnly: false, revision: 1 };
    }
    return null;
  },
  transformCallback: () => 0,
  convertFileSrc: (path: string) => path,
};

applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const win = window as unknown as {
  __qaSnapshot?: unknown;
  __qaAxe?: unknown;
  __renderAnswer?: unknown;
  __renderAnswerNoQa?: unknown;
  __qaError?: string;
};

async function boot() {
  try {
    const snapshot = await captureCanvasQaFrame(frame, { includeAxe: false });
    win.__qaSnapshot = snapshot;
    const withAxe = await captureCanvasQaFrame(frame);
    win.__qaAxe = withAxe.axe;
    win.__renderAnswer = await answerCanvasRenderRequest({
      requestId: "req-qa",
      workId: work.id,
      pageId: "page-1",
      frameId: frame.id,
      maxSide: 400,
      qa: true,
    });
    win.__renderAnswerNoQa = await answerCanvasRenderRequest({
      requestId: "req-plain",
      workId: work.id,
      pageId: "page-1",
      frameId: frame.id,
      maxSide: 400,
    });
  } catch (error) {
    win.__qaError = error instanceof Error ? error.message : String(error);
  }
}

void boot();
