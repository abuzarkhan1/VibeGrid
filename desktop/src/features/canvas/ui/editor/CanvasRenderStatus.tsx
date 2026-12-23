import { useSteps } from "../../model/canvasStudioStore";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { LoaderCircle } from "../../../../shared/ui/icons";
import { prefersReducedMotion } from "../../../../shared/lib/motion";
import {
  canvasActivityKey,
  getCanvasActivitySnapshot,
  subscribeCanvasActivityStore,
} from "../../model/canvasActivity";
import { useRenderTasks } from "../../model/canvasRenderProgress";
import type { DesignFrame } from "../../model/types";

export type Drawing = {
  frameId: string;
  animation: Animation;
  duration: number;
  steps: number;
};

function DrawingProgress({ drawing }: { drawing: Drawing }) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!bar.current || prefersReducedMotion()) return;
    const progress = bar.current.animate(
      [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
      { duration: drawing.duration, fill: "both" },
    );
    progress.currentTime = drawing.animation.currentTime ?? 0;
    return () => progress.cancel();
  }, [drawing]);
  return (
    <div
      aria-hidden
      className="mt-1.5 h-0.5 overflow-hidden rounded-full bg-content/10"
    >
      <div ref={bar} className="h-full origin-left bg-[var(--canvas-accent)]" />
    </div>
  );
}

export function CanvasRenderStatus({
  workId,
  pageId,
  frames,
  drawing,
}: {
  workId: string;
  pageId: string;
  frames: readonly DesignFrame[];
  drawing: Drawing | null;
}) {
  const steps = useSteps(workId, pageId);
  const tasks = useRenderTasks();
  const activity = useSyncExternalStore(
    subscribeCanvasActivityStore,
    getCanvasActivitySnapshot,
  );
  const layers = activity.layers[canvasActivityKey(workId, pageId)] ?? {};
  const rows: {
    id: string;
    label: string;
    frameId: string;
    drawing?: Drawing;
  }[] = [];
  for (const step of steps)
    if (step.phase === "Building" || step.phase === "Preparing")
      rows.push({
        id: step.id,
        frameId: step.frameId ?? "",
        label: step.phase + " · " + step.title,
      });
  // A committed revision may arrive before the work cache and its renderer.
  for (const [frameId, entries] of Object.entries(layers)) {
    const frame = frames.find((f) => f.id === frameId);
    if (
      Object.values(entries).some(
        (e) =>
          e.frameRevision !== undefined &&
          e.frameRevision > (frame?.revision ?? -1),
      )
    ) {
      rows.push({ id: "load-" + frameId, frameId, label: "Loading layers" });
    }
  }
  if (drawing)
    rows.push({
      id: "drawing",
      frameId: drawing.frameId,
      label:
        drawing.steps > 1
          ? "Drawing " + drawing.steps + " regions"
          : "Drawing screen",
      drawing,
    });
  for (const task of tasks) {
    if (task.workId === workId && task.pageId === pageId)
      rows.push({
        id: task.requestId,
        frameId: task.frameId,
        label: task.phase,
      });
  }
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none absolute inset-x-3 top-14 z-20 flex justify-center"
    >
      {rows.length > 0 && (
        <div
          data-canvas-render-status
          className="max-w-full space-y-1.5 rounded-xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] px-3 py-2 text-[12px] font-medium text-content shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
        >
          {rows.slice(-4).map((row) => {
            const title = frames.find((f) => f.id === row.frameId)?.title;
            return (
              <div key={row.id}>
                <div className="flex items-center gap-2">
                  {row.label.endsWith("failed") ? (
                    <span aria-hidden className="text-red-500">
                      !
                    </span>
                  ) : (
                    <LoaderCircle
                      aria-hidden
                      className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                      style={{
                        color: "var(--canvas-accent)",
                        animationPlayState: prefersReducedMotion()
                          ? "paused"
                          : undefined,
                      }}
                    />
                  )}
                  <span className="max-w-48 truncate">{row.label}</span>
                  {title && (
                    <span className="max-w-44 truncate text-content-muted">
                      {title}
                    </span>
                  )}
                </div>
                {row.drawing && <DrawingProgress drawing={row.drawing} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
