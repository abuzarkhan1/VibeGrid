// Performance fixture: a single frame holding 1000 absolutely positioned
// layers, mounted in the real CanvasPane editor with the mock Tauri backend.

import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import type { DesignLayerNode } from "../../src/features/canvas/model/types";
import {
  fixtureWork,
  installCanvasMock,
  type CanvasMockWindow,
} from "./canvas-editor-mock";

export const LAYER_COUNT = 1000;
const COLUMNS = 40;
const CELL_X = 22;
const CELL_Y = 28;

const work = fixtureWork();
const frame = work.pages[0].frames[0];
frame.title = "Large frame";
frame.width = 920;
frame.height = 760;

const nodes: DesignLayerNode[] = [
  {
    type: "element",
    id: "grid",
    tag: "div",
    attributes: {
      style:
        "position: absolute; left: 16px; top: 16px; width: 880px; height: 720px",
    },
    children: [],
  },
];
const grid = nodes[0];
if (grid.type !== "element") throw new Error("grid must be an element");
for (let index = 0; index < LAYER_COUNT; index += 1) {
  const id = `cell-${index}`;
  const column = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  const hue = (index * 37) % 360;
  nodes.push({
    type: "element",
    id,
    tag: "div",
    attributes: {
      style: `position: absolute; left: ${column * CELL_X + 8}px; top: ${row * CELL_Y + 8}px; width: 20px; height: 24px; background-color: hsl(${hue} 60% 55%)`,
    },
    children: [],
  });
  grid.children.push(id);
}
frame.layers = { roots: ["grid"], nodes };
work.pages[0].frames = [frame];

installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

const startedAt = performance.now();
(window as unknown as { __perfStart?: number }).__perfStart = startedAt;

createRoot(host).render(
  <Profiler
    id="canvas"
    onRender={() => {
      const win = window as unknown as CanvasMockWindow;
      win.__canvasCommits = (win.__canvasCommits ?? 0) + 1;
    }}
  >
    <CanvasPane workId={work.id} />
  </Profiler>,
);
