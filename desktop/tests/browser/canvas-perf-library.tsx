// Performance fixture: the Canvas library with 100 works and thumbnails.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { CanvasView } from "../../src/features/canvas/ui/CanvasLibraryView";
import type {
  CanvasListResult,
  CanvasWorkSummary,
} from "../../src/features/canvas/model/types";
import { simpleTree } from "./canvas-editor-mock";

export const WORK_COUNT = 100;

const works: CanvasWorkSummary[] = Array.from(
  { length: WORK_COUNT },
  (_, index) => ({
    id: `work-${index}`,
    title: `Design ${index + 1}`,
    archived: false,
    createdAt: 1_700_000_000_000 + index * 1000,
    updatedAt: 1_700_000_100_000 + index * 1000,
    revision: 1,
    pageCount: 1,
    frameCount: 1,
    chatThreadIds: [],
    coverFrame: {
      id: `frame-${index}`,
      title: "Cover",
      x: 0,
      y: 0,
      width: 240,
      height: 180,
      revision: 1,
      layers: simpleTree(),
    },
  }),
);

const result: CanvasListResult = {
  works,
  folders: [],
  total: WORK_COUNT,
  unavailableIds: [],
};

(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => {
    if (cmd === "canvas_list") return result;
    return null;
  },
  convertFileSrc: (path: string, protocol = "asset") => `${protocol}://${path}`,
  transformCallback: () => 0,
  metadata: { currentWindow: { label: "main" } },
};

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");
(window as unknown as { __perfStart?: number }).__perfStart = performance.now();

createRoot(host).render(<CanvasView onClose={() => undefined} />);
