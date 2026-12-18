// Editable Design Canvas fixture with two pages and a divider, used by the
// page management browser tests.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import type { CanvasWork } from "../../src/features/canvas/model/types";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import { fixtureWork, installCanvasMock } from "./canvas-editor-mock";

const base = fixtureWork();
const work: CanvasWork = {
  ...base,
  pages: [
    base.pages[0],
    {
      id: "page-2",
      title: "Empty page",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames: [],
    },
  ],
  dividers: [{ id: "divider-1", beforePageId: "page-2" }],
};

installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");
createRoot(host).render(<CanvasPane workId={work.id} />);
