// Shared mount for the Design Canvas editor browser fixtures: installs the
// mock Tauri backend, seeds the work cache and renders CanvasPane inside a
// React Profiler so tests can count commits during gestures.

import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import { fixtureWork, installCanvasMock, type CanvasMockWindow } from "./canvas-editor-mock";

const work = fixtureWork();
installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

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
