import { LiquidGlassWallpaper } from "../../src/app/shell/LiquidGlassWallpaper";
import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import {
  fixtureWork,
  installCanvasMock,
  type CanvasMockWindow,
} from "./canvas-editor-mock";

const saved = sessionStorage.getItem("canvas-test-reopen");
sessionStorage.removeItem("canvas-test-reopen");
const work: ReturnType<typeof fixtureWork> = saved
  ? JSON.parse(saved)
  : fixtureWork();
installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(
  <>
    <LiquidGlassWallpaper />
    <Profiler
      id="canvas"
      onRender={() => {
        const win = window as unknown as CanvasMockWindow;
        win.__canvasCommits = (win.__canvasCommits ?? 0) + 1;
      }}
    >
      <CanvasPane workId={work.id} />
    </Profiler>
  </>,
);
