// Browser fixture for Design Canvas export: seeds an extra frame containing an
// inline SVG layer so PNG exports can be checked for both regular layers and
// SVG content rendered inside the SVG foreignObject pipeline.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import type { DesignFrame } from "../../src/features/canvas/model/types";
import { fixtureWork, installCanvasMock } from "./canvas-editor-mock";

const svgFrame: DesignFrame = {
  id: "frame-svg",
  title: "Icon",
  x: 600,
  y: 40,
  width: 120,
  height: 120,
  revision: 1,
  style: "background-color: #ffffff",
  layers: {
    roots: ["badge"],
    nodes: [
      {
        type: "element",
        id: "badge",
        tag: "svg",
        attributes: { viewBox: "0 0 100 100", width: "100", height: "100" },
        children: ["badge-rect"],
      },
      {
        type: "element",
        id: "badge-rect",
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
};

const shadowFrame: DesignFrame = {
  id: "frame-shadow",
  title: "Shadow",
  x: 800,
  y: 40,
  width: 100,
  height: 80,
  revision: 1,
  style: "background-color: #ffffff",
  layers: {
    roots: ["glow"],
    nodes: [
      {
        type: "element",
        id: "glow",
        tag: "div",
        attributes: {
          style:
            "position: absolute; left: 20px; top: 20px; width: 60px; height: 40px; background-color: #ff0000; box-shadow: 0 4px 8px rgba(0, 0, 0, 0.4)",
        },
        children: [],
      },
    ],
  },
};

const work = fixtureWork();
work.pages[0].frames.push(svgFrame, shadowFrame);
installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(<CanvasPane workId={work.id} />);
