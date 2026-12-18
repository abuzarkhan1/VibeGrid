// E2E harness page: renders the real CanvasPane/editor against the state
// served by the loopback bridge fixture (`app/examples/canvas_bridge_fixture.rs`).
// When the fixture's work revision moves, the page swaps the mock backend's
// work and dispatches the same `vibegrid:canvas-changed` event the Rust host
// emits, so the editor refetches through its real work-cache path.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { dispatchCanvasChanged } from "../../src/features/canvas/model/canvasEvents";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import type { CanvasWork } from "../../src/features/canvas/model/types";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import {
  installCanvasMock,
  type CanvasMockWindow,
} from "../browser/canvas-editor-mock";

interface FixtureState {
  work: CanvasWork;
  workRevision: number;
  activity: unknown[];
  ended: boolean;
}

interface E2EState {
  revision: number;
  ended: boolean;
}

declare global {
  interface Window {
    __CANVAS_E2E_FIXTURE?: string;
    __canvasE2E?: E2EState;
  }
}

const base = window.__CANVAS_E2E_FIXTURE;
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

async function fetchState(): Promise<FixtureState> {
  if (!base) throw new Error("missing __CANVAS_E2E_FIXTURE");
  const response = await fetch(`${base}/state`, { cache: "no-store" });
  if (!response.ok) throw new Error(`fixture state ${response.status}`);
  return (await response.json()) as FixtureState;
}

async function boot(): Promise<void> {
  const initial = await fetchState();
  installCanvasMock(initial.work);
  applyCanvasWorkSnapshot(initial.work.id, initial.work, {
    revision: 1,
    readOnly: false,
  });
  createRoot(root as HTMLElement).render(<CanvasPane workId={initial.work.id} />);
  let revision = initial.workRevision;
  let ended = initial.ended;
  window.__canvasE2E = { revision, ended };

  window.setInterval(async () => {
    try {
      const state = await fetchState();
      if (state.workRevision === revision && state.ended === ended) return;
      if (state.workRevision !== revision) {
        const win = window as unknown as CanvasMockWindow;
        win.__canvasSetWork?.(state.work);
        dispatchCanvasChanged({
          scope: "work",
          workId: state.work.id,
          updatedAt: state.work.updatedAt,
        });
      }
      revision = state.workRevision;
      ended = state.ended;
      window.__canvasE2E = { revision, ended };
    } catch {
      // The fixture host shuts down when the e2e finishes.
    }
  }, 120);
}

void boot();
