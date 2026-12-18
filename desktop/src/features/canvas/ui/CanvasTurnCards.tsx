// Turn cards for Design Canvas writes: shown under the user turn in chat,
// with the frames the turn changed on the canvas backdrop, Open (beside this
// chat) and Restore (put the frames back as they were before the turn, with a
// confirmation popover), plus an inline before/after visual diff viewer backed
// by `canvas_turn_visual`.

import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "../../../shared/ui/icons";
import { useWorkAgentActive } from "../model/canvasActivity";
import { canvasRestoreTurn, canvasTurnVisual } from "../model/canvasApi";
import { CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { dispatchCanvasPaneRequest } from "../model/canvasEvents";
import {
  applyCanvasWorkSnapshot,
  ensureCanvasWork,
  useCanvasWork,
} from "../model/canvasStore";
import { CanvasFrameStrip } from "./CanvasFrameStrip";
import {
  canvasErrorMessage,
  type CanvasTurnHistoryCard,
  type CanvasTurnVisual,
  type DesignFrame,
} from "../model/types";

/** Restore names the frames it puts back while the list stays readable. */
const MAX_NAMED_FRAMES = 3;

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function TurnCardAgentIndicator({ workId }: { workId: string }) {
  const active = useWorkAgentActive(workId);
  return <CanvasAgentIndicator active={active} scope="work" />;
}

function frameChangeSummary(created: number, updated: number): string | null {
  if (created && updated) {
    return `Created ${created}, updated ${updated} frames`;
  }
  if (created) return created === 1 ? "Created 1 frame" : `Created ${created} frames`;
  if (updated) return updated === 1 ? "Updated 1 frame" : `Updated ${updated} frames`;
  return null;
}

function restoreDetailFor(frames: readonly DesignFrame[]): string {
  if (frames.length === 0 || frames.length > MAX_NAMED_FRAMES) {
    return "Put the frames this turn changed back to how they were before it? Later edits to those frames are replaced too.";
  }
  const names = joinNames(frames.map((frame) => frame.title || "Untitled frame"));
  return frames.length === 1
    ? `${names} goes back to before this turn. Later edits to it are replaced.`
    : `${names} go back to before this turn. Later edits to them are replaced.`;
}

interface TurnCardProps {
  card: CanvasTurnHistoryCard;
  isRestored: boolean;
  restoring: boolean;
  restoreDisabled: boolean;
  onRestore(): void;
  visualOpen: boolean;
  visual: CanvasTurnVisual | undefined;
  visualBusy: boolean;
  visualDisabled: boolean;
  onToggleVisual(): void;
}

function TurnCard({
  card,
  isRestored,
  restoring,
  restoreDisabled,
  onRestore,
  visualOpen,
  visual,
  visualBusy,
  visualDisabled,
  onToggleVisual,
}: TurnCardProps) {
  const workEntry = useCanvasWork(card.workId);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void ensureCanvasWork(card.workId).catch(() => undefined);
  }, [card.workId]);

  useEffect(() => {
    if (!confirmOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && confirmRef.current?.contains(target)) return;
      setConfirmOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmOpen]);

  const work = workEntry?.work;
  const page = work?.pages.find((entry) => entry.id === card.pageId);
  const visualFrames = card.visual?.frames ?? [];
  const changedIds = useMemo(
    () =>
      new Set(
        visualFrames
          .filter((frame) => frame.changed)
          .map((frame) => frame.frameId),
      ),
    [visualFrames],
  );
  const changedFrames = useMemo(
    () => (page?.frames ?? []).filter((frame) => changedIds.has(frame.id)),
    [page, changedIds],
  );
  const firstVisualFrame = visualFrames[0];
  const fallbackFrame =
    page?.frames.find((frame) => frame.id === firstVisualFrame?.frameId) ??
    page?.frames[0];
  const stripFrames: DesignFrame[] =
    changedFrames.length > 0
      ? changedFrames
      : fallbackFrame
        ? [fallbackFrame]
        : [];
  const createdCount = visualFrames.filter(
    (frame) => frame.changed && frame.beforeRevision == null,
  ).length;
  const updatedCount = changedIds.size - createdCount;
  const summary = isRestored
    ? "Restored to the previous version"
    : [frameChangeSummary(createdCount, updatedCount), page?.title]
        .filter(Boolean)
        .join(" · ");
  const visualChanged = card.visual?.changed === true;
  const open = () =>
    dispatchCanvasPaneRequest({
      workId: card.workId,
      pageId: card.pageId,
      threadId: card.threadId,
    });

  return (
    <div
      data-canvas-turn-card={card.id}
      className="group/turn-card flex w-full max-w-[300px] flex-col overflow-clip rounded-lg border border-stroke bg-surface text-[12px]"
    >
      <div className="relative">
        <CanvasFrameStrip
          frames={stripFrames}
          workId={card.workId}
          onOpenFrame={open}
          frameLabel={(frame) => `Open ${frame.title}`}
        />
        {visualChanged ? (
          <span
            data-canvas-turn-visual-badge={card.id}
            title="This turn changed how a frame looks"
            className="absolute right-2 top-2 rounded bg-accent/15 px-1.5 text-[10px] leading-4 text-accent"
          >
            Visual changes
          </span>
        ) : null}
      </div>
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-t border-stroke ps-3 pe-1.5 transition-colors group-hover/turn-card:bg-content/5">
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[12px] font-medium leading-tight text-content">
              {work?.title ?? "Design Canvas"}
            </span>
            <TurnCardAgentIndicator workId={card.workId} />
          </span>
          <span className="truncate text-[11px] leading-tight text-content-muted">
            {summary}
          </span>
        </div>
        {visualChanged ? (
          <button
            type="button"
            data-canvas-turn-visual-toggle={card.id}
            aria-expanded={visualOpen}
            disabled={visualDisabled}
            onClick={onToggleVisual}
            className="shrink-0 rounded-md px-2 py-1 text-[11px] text-content hover:bg-content/10 disabled:text-content-muted"
          >
            {visualBusy ? "Loading…" : visualOpen ? "Hide diff" : "Compare"}
          </button>
        ) : null}
        {card.restorable && !isRestored ? (
          <div ref={confirmRef} className="relative shrink-0">
            <button
              type="button"
              data-canvas-turn-restore={card.id}
              aria-label="Restore previous version"
              title="Restore previous version"
              aria-haspopup="dialog"
              aria-expanded={confirmOpen}
              disabled={restoring || restoreDisabled}
              onClick={() => setConfirmOpen((openPopover) => !openPopover)}
              className="grid h-7 w-7 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-50"
            >
              {restoring ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
            {confirmOpen ? (
              <div
                data-canvas-turn-restore-popover={card.id}
                role="dialog"
                aria-label="Restore previous version?"
                className="absolute bottom-full right-0 z-20 mb-1 w-60 rounded-xl border border-stroke bg-surface p-2.5 shadow-raised"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[12px] font-semibold leading-tight text-content">
                      Restore previous version?
                    </span>
                    <span className="text-[11px] leading-snug text-content-muted">
                      {restoreDetailFor(changedFrames)}
                    </span>
                  </div>
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      data-canvas-turn-restore-cancel
                      onClick={() => setConfirmOpen(false)}
                      className="h-6 rounded-md px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-canvas-turn-restore-confirm
                      disabled={restoring}
                      onClick={() => {
                        setConfirmOpen(false);
                        onRestore();
                      }}
                      className="h-6 rounded-md bg-accent/15 px-2 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-50"
                    >
                      Restore
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          data-canvas-turn-open={card.id}
          onClick={open}
          className="h-6 shrink-0 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10"
        >
          Open
        </button>
      </div>
      {visualOpen && visual ? (
        <div
          data-canvas-turn-visual-panel={card.id}
          className="border-t border-stroke px-2.5 py-2"
        >
          {visual.frames.length === 0 ? (
            <p className="text-[11px] text-content-muted">
              No frame screenshots were stored for this turn.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {visual.frames.map((frame) => (
                <div
                  key={frame.frameId}
                  data-canvas-turn-visual-frame={frame.frameId}
                  data-canvas-turn-visual-changed={frame.changed}
                  className="rounded-md border border-stroke bg-surface p-1.5"
                >
                  <div className="mb-1 flex min-w-0 items-center gap-2 text-[11px]">
                    <span className="min-w-0 flex-1 truncate font-mono text-content-muted">
                      {frame.frameId}
                    </span>
                    <span
                      className={
                        frame.changed
                          ? "shrink-0 rounded bg-accent/15 px-1.5 text-[10px] leading-4 text-accent"
                          : "shrink-0 rounded bg-content/8 px-1.5 text-[10px] leading-4 text-content-muted"
                      }
                    >
                      {frame.changed ? "Changed" : "Unchanged"}
                    </span>
                  </div>
                  {frame.before || frame.after ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      <figure className="m-0 flex min-w-0 flex-col gap-1">
                        <figcaption className="text-[10px] uppercase tracking-wide text-content-muted">
                          Before
                        </figcaption>
                        {frame.before ? (
                          <img
                            data-canvas-turn-visual-before
                            src={frame.before.dataUrl}
                            alt={`Before: frame ${frame.frameId}`}
                            className="max-h-40 w-full rounded border border-stroke object-contain"
                          />
                        ) : (
                          <span className="grid h-20 place-items-center rounded border border-dashed border-stroke text-[10px] text-content-muted">
                            No previous shot
                          </span>
                        )}
                      </figure>
                      <figure className="m-0 flex min-w-0 flex-col gap-1">
                        <figcaption className="text-[10px] uppercase tracking-wide text-content-muted">
                          After
                        </figcaption>
                        {frame.after ? (
                          <img
                            data-canvas-turn-visual-after
                            src={frame.after.dataUrl}
                            alt={`After: frame ${frame.frameId}`}
                            className="max-h-40 w-full rounded border border-stroke object-contain"
                          />
                        ) : (
                          <span className="grid h-20 place-items-center rounded border border-dashed border-stroke text-[10px] text-content-muted">
                            No new shot
                          </span>
                        )}
                      </figure>
                    </div>
                  ) : (
                    <p className="text-[11px] text-content-muted">
                      No screenshots stored for this frame.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function CanvasTurnCards({
  cards,
}: {
  cards: CanvasTurnHistoryCard[];
}) {
  const [restored, setRestored] = useState<Record<number, boolean>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visualOpenId, setVisualOpenId] = useState<number | null>(null);
  const [visuals, setVisuals] = useState<Record<number, CanvasTurnVisual>>({});
  const [visualBusyId, setVisualBusyId] = useState<number | null>(null);
  const [visualError, setVisualError] = useState<string | null>(null);
  if (!cards.length) return null;

  const onRestore = async (card: CanvasTurnHistoryCard) => {
    if (busyId !== null || !card.restorable) return;
    setBusyId(card.id);
    setError(null);
    try {
      const result = await canvasRestoreTurn({ historyId: card.id });
      applyCanvasWorkSnapshot(result.work.id, result.work, {
        revision: result.revision,
      });
      setRestored((prev) => ({ ...prev, [card.id]: true }));
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Could not restore this turn",
      );
    } finally {
      setBusyId(null);
    }
  };

  const toggleVisual = async (card: CanvasTurnHistoryCard) => {
    if (visualOpenId === card.id) {
      setVisualOpenId(null);
      return;
    }
    setVisualError(null);
    if (visuals[card.id]) {
      setVisualOpenId(card.id);
      return;
    }
    if (visualBusyId !== null) return;
    setVisualBusyId(card.id);
    try {
      const visual = await canvasTurnVisual(card.id);
      setVisuals((prev) => ({ ...prev, [card.id]: visual }));
      setVisualOpenId(card.id);
    } catch (err: unknown) {
      setVisualError(
        canvasErrorMessage(err) || "Could not load visual changes",
      );
    } finally {
      setVisualBusyId(null);
    }
  };

  return (
    <div
      data-canvas-turn-cards
      className="mx-4 mb-3 flex flex-col gap-1.5"
    >
      {cards.map((card) => {
        const isRestored = restored[card.id] || card.restoredAt != null;
        return (
          <TurnCard
            key={card.id}
            card={card}
            isRestored={isRestored}
            restoring={busyId === card.id}
            restoreDisabled={busyId !== null && busyId !== card.id}
            onRestore={() => void onRestore(card)}
            visualOpen={visualOpenId === card.id}
            visual={visuals[card.id]}
            visualBusy={visualBusyId === card.id}
            visualDisabled={visualBusyId !== null && visualBusyId !== card.id}
            onToggleVisual={() => void toggleVisual(card)}
          />
        );
      })}
      {error ? (
        <p role="alert" className="text-[12px] text-state-danger">
          {error}
        </p>
      ) : null}
      {visualError ? (
        <p
          role="alert"
          data-canvas-turn-visual-error
          className="text-[12px] text-state-danger"
        >
          {visualError}
        </p>
      ) : null}
    </div>
  );
}
