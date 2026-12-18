import { createRoot } from "react-dom/client";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import type { CanvasWork } from "../../src/features/canvas/model/types";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";

const WORK_ID = "work-fixture";

const work: CanvasWork = {
  version: 1,
  kind: "work",
  id: WORK_ID,
  title: "Fixture Work",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  pages: [
    {
      id: "page-1",
      title: "Page 1",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames: [
        {
          id: "frame-1",
          title: "Landing",
          x: 0,
          y: 0,
          width: 320,
          height: 200,
          revision: 1,
          layers: {
            roots: ["l1"],
            nodes: [
              {
                type: "element",
                id: "l1",
                tag: "div",
                attributes: {
                  style:
                    "padding: 12px; background-color: #102030; color: #f0f0f0",
                },
                children: ["l2"],
              },
              {
                type: "element",
                id: "l2",
                tag: "h1",
                attributes: {},
                children: ["l3"],
              },
              { type: "text", id: "l3", text: "Fixture frame" },
            ],
          },
        },
        {
          id: "frame-2",
          title: "Second",
          x: 400,
          y: 0,
          width: 320,
          height: 200,
          revision: 1,
          layers: { roots: [], nodes: [] },
        },
      ],
    },
    {
      id: "page-2",
      title: "Empty page",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames: [],
    },
  ],
};

applyCanvasWorkSnapshot(WORK_ID, work, { revision: 3, readOnly: true });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");
createRoot(host).render(<CanvasPane workId={WORK_ID} />);
