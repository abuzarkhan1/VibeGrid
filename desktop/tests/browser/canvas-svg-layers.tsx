import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import type { CanvasWork } from "../../src/features/canvas/model/types";
import { installCanvasMock } from "./canvas-editor-mock";

const work: CanvasWork = {
  version: 1,
  kind: "work",
  id: "work-svg-layers",
  title: "SVG layers",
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
          id: "frame-svg",
          title: "Icon card",
          x: 40,
          y: 40,
          width: 240,
          height: 160,
          revision: 1,
          layers: {
            roots: ["card"],
            nodes: [
              {
                type: "element",
                id: "card",
                tag: "div",
                attributes: {
                  style:
                    "position: absolute; left: 20px; top: 20px; width: 200px; height: 120px; background-color: #102030",
                },
                children: ["label", "icon"],
              },
              {
                type: "element",
                id: "label",
                tag: "p",
                attributes: {
                  style:
                    "position: absolute; left: 96px; top: 20px; margin: 0; color: #f8fafc; font-size: 16px",
                },
                children: ["label-text"],
              },
              { type: "text", id: "label-text", text: "Go" },
              {
                type: "element",
                id: "icon",
                tag: "svg",
                attributes: {
                  viewBox: "0 0 100 100",
                  width: "64",
                  height: "64",
                  "aria-label": "Star",
                },
                children: ["icon-shape"],
              },
              {
                type: "element",
                id: "icon-shape",
                tag: "rect",
                attributes: {
                  x: "0",
                  y: "0",
                  width: "100",
                  height: "100",
                  fill: "#e11d48",
                },
                children: [],
              },
            ],
          },
        },
      ],
    },
  ],
};

installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(<CanvasPane workId={work.id} />);
