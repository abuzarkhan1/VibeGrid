import { createTurnEventRouter } from "../../src/app/model/harnessDispatch";
import { canvasMessageStream } from "../../src/features/canvas/model/canvasStream";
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
    __canvasTranscript: string;
    __matchStyles: () => Promise<{ initial: number; score: number }>;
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
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: unknown) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  const invoke = internals.invoke.bind(internals);
  internals.invoke = async (cmd, args) => {
    if (cmd !== "canvas_preview_markup") return invoke(cmd, args);
    const response = await fetch(base + "/preview", {
      method: "POST",
      body: JSON.stringify(args),
    });
    if (!response.ok) throw Error(await response.text());
    return { dropped: [], ...(await response.json()) };
  };
  window.__matchStyles = async () => {
    const { correctMarkup } =
      await import("../../src/features/canvas/model/canvasCorrection");
    const { importMarkup } =
      await import("../../src/features/canvas/model/canvasProject");
    const markup =
      '<div style="width:100px;height:100px;background-color:#ff0000">Plan</div>';
    const { frame } = await importMarkup(markup, "HTML", "Card", [], 200, 200);
    const { initial, score } = await correctMarkup(
      markup.replace("#ff0000", "#0000ff"),
      "HTML",
      frame,
      () => {},
    );
    return { initial, score };
  };
  const stream = canvasMessageStream("model");
  window.__canvasTranscript = "";
  const noop = () => undefined;
  const router = createTurnEventRouter({
    previewChunk: stream,
    sessionId: "model",
    generation: 1,
    getGeneration: () => 1,
    intent: "default",
    proposalDraft: false,
    onSettled: false,
    workCwd: "",
    orchestration: { observe: noop, forSession: noop },
    nudgeOpenEditors: noop,
    trackSessionEdits: noop,
    revealHandoff: noop,
    flushCommit: noop,
    applyRecoveredSession: noop,
    readSession: noop,
    enqueue: (_, event) => {
      if (event.type === "message.delta")
        window.__canvasTranscript += event.text;
    },
  });
  window.addEventListener("fixture-chunk", (e) => {
    const text = (e as CustomEvent<string | null>).detail;
    router.route(
      text === null
        ? { type: "message.completed" }
        : { type: "message.delta", text },
    );
  });
  applyCanvasWorkSnapshot(initial.work.id, initial.work, {
    revision: 1,
    readOnly: false,
  });
  createRoot(root as HTMLElement).render(
    <CanvasPane workId={initial.work.id} />,
  );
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
    } catch {}
  }, 120);
}

void boot();
