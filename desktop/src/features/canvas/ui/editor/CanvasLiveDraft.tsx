import { useEffect, useRef, useState } from "react";
import { lastDraft } from "../../model/canvasStudioStore";
import { invoke } from "@tauri-apps/api/core";
import {
  draftInput,
  draftOperations,
  streamEvent,
} from "../../model/canvasStream";
import { subscribeCanvasActivity } from "../../model/canvasEvents";
import { CanvasFramePreview } from "../CanvasFramePreview";
import type { DesignFrame, DesignLayerTree } from "../../model/types";

export function CanvasLiveDraft({
  workId,
  pageId,
  paused,
  frames,
}: {
  workId: string;
  pageId: string;
  paused: boolean;
  frames: DesignFrame[];
}) {
  const source = useRef(frames);
  source.current = frames;
  const [draft, set] = useState<{
    title: string;
    frame?: DesignFrame;
    count?: number;
    editing?: boolean;
    activeLayer?: string;
  }>();
  useEffect(() => {
    if (paused) {
      set(undefined);
      return;
    }
    let latest: DesignFrame | undefined,
      savedAt = 0;
    const preview = (value: NonNullable<typeof draft>) => {
      set(value);
      latest = value.frame;
      if (latest && Date.now() - savedAt > 1500) {
        savedAt = Date.now();
        void lastDraft(workId + "/" + pageId, latest).catch(() => {});
      }
    };
    let timer: number | undefined,
      expiry: number | undefined,
      pending = "",
      call = "",
      generation = 0;
    const clear = () => {
      generation++;
      latest = undefined;
      window.clearTimeout(timer);
      timer = undefined;
      window.clearTimeout(expiry);
      set(undefined);
    };
    const update = async () => {
      timer = undefined;
      const snapshot = pending;
      const input = draftInput(snapshot);
      if (!input || input.workId !== workId || input.pageId !== pageId) return;
      const editing = /"operations"\s*:\s*\[/.test(snapshot);
      const base = editing
        ? source.current.find((f) => f.id === input.frameId)
        : undefined;
      const title = input.group || input.title || base?.title || "Designing";
      const seq = ++generation;
      window.clearTimeout(expiry);
      expiry = window.setTimeout(clear, 15000);
      set((prev) => ({ ...prev, title, editing }));
      if (editing) {
        const operations = draftOperations(snapshot);
        if (!operations.length || !base) return;
        try {
          const frame = await invoke<DesignFrame>("canvas_preview_edits", {
            frame: base,
            operations,
          });
          if (generation === seq) {
            const op = operations[operations.length - 1] as {
              layerId?: string;
              parentId?: string;
            } | null;
            preview({
              title,
              frame,
              editing,
              count: operations.length,
              activeLayer:
                frame.lastLayerEdit?.createdNodeIds.slice(-1)[0] ??
                op?.layerId ??
                op?.parentId ??
                frame.layers.roots[0],
            });
          }
        } catch {}
        return;
      }
      if (!input.html) return;
      try {
        const { layers } = await invoke<{ layers: DesignLayerTree }>(
          "canvas_preview_markup",
          { html: input.html, css: input.css },
        );
        if (generation !== seq) return;
        const dimension = (field: string, fallback: number) =>
          Math.min(
            4096,
            Math.max(
              16,
              Number(
                snapshot.match(
                  new RegExp('"' + field + '"\\s*:\\s*(\\d+)'),
                )?.[1],
              ) || fallback,
            ),
          );
        preview({
          title,
          activeLayer: layers.nodes[layers.nodes.length - 1]?.id,
          count: layers.nodes.filter((n) => n.type === "element").length,
          frame: {
            id: "draft",
            title,
            width: dimension("width", 1280),
            height: dimension("height", 800),
            x: 0,
            y: 0,
            revision: seq,
            layers,
          },
        });
      } catch {}
    };
    const receive = (event: Event) => {
      const { id, raw } = (event as CustomEvent<{ id: string; raw: string }>)
        .detail;
      if (id !== call) {
        const input = draftInput(raw);
        if (input?.workId !== workId || input.pageId !== pageId) return;
        clear();
        call = id;
      }
      pending = raw;
      if ((event as CustomEvent).detail.complete) {
        window.clearTimeout(timer);
        void update();
        return;
      }
      if (timer === undefined)
        timer = window.setTimeout(() => void update(), 100);
    };
    const off = subscribeCanvasActivity((e) => {
      if (
        e.ended ||
        (e.workId === workId && e.pageId === pageId && e.kind !== "read")
      )
        clear();
    });
    window.addEventListener(streamEvent, receive);
    return () => {
      generation++;
      if (latest) void lastDraft(workId + "/" + pageId, latest).catch(() => {});
      off();
      window.removeEventListener(streamEvent, receive);
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
    };
  }, [workId, pageId, paused]);
  if (!draft) return null;
  return (
    <aside
      data-canvas-live-draft
      className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-16 z-10 w-[min(26rem,50%)] max-w-[55%] rounded-xl border border-stroke bg-[var(--canvas-chrome-bg)] p-2 shadow-lg backdrop-blur-md"
    >
      <div role="status" className="mb-2 truncate px-1 text-ui-sm">
        <span className="mr-2 inline-block size-2 rounded-full bg-accent motion-safe:animate-pulse" />
        {draft.editing ? "Editing" : "Drawing"} · {draft.title}
        {draft.count !== undefined && (
          <span className="float-right tabular-nums text-content-muted">
            {draft.count} {draft.editing ? "edit" : "element"}
            {draft.count === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {draft.frame ? (
        <CanvasFramePreview
          workId={workId}
          frame={draft.frame}
          activeLayer={draft.activeLayer}
          fitHeight={216}
        />
      ) : (
        <div aria-hidden className="space-y-2 p-2 motion-safe:animate-pulse">
          <div className="h-3 w-2/3 rounded bg-content/20" />
          <div className="h-12 rounded bg-content/10" />
          <div className="h-2 w-4/5 rounded bg-content/15" />
        </div>
      )}
    </aside>
  );
}
