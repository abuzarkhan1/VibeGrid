// Layers panel for the Design Canvas editor: tree of the active frame's
// layers with selection, collapse, drag-to-reorder, keyboard tree walking,
// inline rename, visibility toggles and frame hide/lock controls.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  Square,
  Trash2,
  Unlock,
} from "../../../../shared/ui/icons";
import { formatShortcutKeys } from "../../model/canvasShortcuts";
import {
  canDropLayer,
  flattenLayerRows,
  layerDropZone,
  type LayerDropZone,
} from "../../model/canvasLayerDrop";
import {
  isLayerHidden,
  layerHoldsLayers,
  layerLabel,
  type CanvasSelection,
} from "../../model/canvasSelection";
import {
  useFrameAgentActive,
  useFrameLayerActivity,
} from "../../model/canvasActivity";
import type {
  CanvasPageOperation,
  CanvasWork,
  DesignFrame,
} from "../../model/types";
import { CanvasPagesSection } from "./CanvasPagesSection";
import {
  CanvasAgentIndicator,
  CanvasAgentPageIndicator,
} from "./CanvasAgentActivity";

interface CanvasLayersPanelProps {
  workId?: string;
  pageId?: string;
  frame: DesignFrame | null;
  frames: DesignFrame[];
  selection: CanvasSelection;
  readOnly?: boolean;
  renamingLayerId: string | null;
  onStartRename(layerId: string): void;
  onEndRename(): void;
  onRenameLayer(frameId: string, layerId: string, name: string): void;
  onToggleLayerVisibility(frameId: string, layerId: string): void;
  onToggleFrameHidden(frameId: string): void;
  onToggleFrameLocked(frameId: string): void;
  onSelectFrame(frameId: string): void;
  onSelectLayer(frameId: string, layerId: string, additive: boolean): void;
  onMoveLayer(layerId: string, targetId: string, zone: LayerDropZone): void;
  onReorder(direction: -1 | 1): void;
  onDuplicate(): void;
  onDelete(): void;
  /** Incremented by ⌥L / Collapse all to fold every expandable row. */
  collapseSignal?: number;
  /** Layer outlined on the canvas (two-way hover sync with the rows). */
  hoveredLayerId?: string | null;
  onHoverLayer?(layerId: string | null): void;
  /** Double-clicking a row's icon centres the camera on that layer. */
  onFocusLayer?(frameId: string, layerId: string): void;
  /** Frame title rename shared with the canvas frame label. */
  renamingFrameId?: string | null;
  onStartFrameRename?(frameId: string): void;
  onEndFrameRename?(): void;
  onRenameFrame?(frameId: string, title: string): void;
  /** Fills the parent side panel instead of rendering as a standalone column. */
  embedded?: boolean;
  /** Work document used to render the Pages list above the layer tree. */
  work?: CanvasWork;
  /** Current page selected in the Pages list. */
  activePageId?: string;
  onSelectPage?(pageId: string): void;
  onChangePages?(operation: CanvasPageOperation): void | Promise<void>;
}

interface DragState {
  layerId: string;
  targetId: string | null;
  zone: LayerDropZone | null;
}

function FrameAgentIndicator({
  workId,
  pageId,
  frameId,
}: {
  workId: string;
  pageId: string;
  frameId: string;
}) {
  const active = useFrameAgentActive(workId, pageId, frameId);
  return <CanvasAgentIndicator active={active} scope="frame" />;
}

export function CanvasLayersPanel({
  workId,
  pageId,
  frame,
  frames,
  selection,
  readOnly = false,
  renamingLayerId,
  onStartRename,
  onEndRename,
  onRenameLayer,
  onToggleLayerVisibility,
  onToggleFrameHidden,
  onToggleFrameLocked,
  onSelectFrame,
  onSelectLayer,
  onMoveLayer,
  onReorder,
  onDuplicate,
  onDelete,
  collapseSignal = 0,
  hoveredLayerId = null,
  onHoverLayer,
  onFocusLayer,
  renamingFrameId = null,
  onStartFrameRename,
  onEndFrameRename,
  onRenameFrame,
  embedded = false,
  work,
  activePageId,
  onSelectPage,
  onChangePages,
}: CanvasLayersPanelProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const dragging = drag !== null;
  const [renameDraft, setRenameDraft] = useState("");
  const [frameRenameDraft, setFrameRenameDraft] = useState("");
  const frameRenameDoneRef = useRef(false);
  const [layersMenu, setLayersMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (collapseSignal <= 0) return;
    setCollapsed(
      new Set(
        frame
          ? flattenLayerRows(frame.layers)
              .filter((row) => row.hasChildren)
              .map((row) => row.id)
          : [],
      ),
    );
    // Only react to explicit collapse requests, not frame switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseSignal]);

  useEffect(() => {
    frameRenameDoneRef.current = false;
    if (!renamingFrameId) return;
    const target = frames.find((item) => item.id === renamingFrameId);
    setFrameRenameDraft(target?.title ?? "");
  }, [renamingFrameId, frames]);

  useEffect(() => {
    if (!layersMenu) return;
    const close = () => setLayersMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [layersMenu]);

  const rows = useMemo(
    () => (frame ? flattenLayerRows(frame.layers, collapsed) : []),
    [frame, collapsed],
  );
  const hiddenIds = useMemo(() => {
    const hidden = new Set<string>();
    if (!frame) return hidden;
    const byId = new Map(frame.layers.nodes.map((node) => [node.id, node]));
    const visit = (id: string, inherited: boolean) => {
      const node = byId.get(id);
      if (!node) return;
      const next = inherited || isLayerHidden(node);
      if (next) hidden.add(id);
      if (node.type === "element" && node.children) {
        for (const child of node.children) visit(child, next);
      }
    };
    for (const id of frame.layers.roots) visit(id, false);
    return hidden;
  }, [frame]);
  const layerActivity = useFrameLayerActivity(
    workId ?? "",
    pageId ?? "",
    frame?.id ?? "",
  );

  // Seed the rename field from the layer being renamed, and commit whatever
  // is in the field when the editor closes the editor state.
  const renameRef = useRef({ value: "", layerId: renamingLayerId });
  renameRef.current = { value: renameDraft, layerId: renamingLayerId };
  const renameDoneRef = useRef(false);

  useEffect(() => {
    renameDoneRef.current = false;
    if (!renamingLayerId || !frame) return;
    const node = frame.layers.nodes.find((entry) => entry.id === renamingLayerId);
    if (!node || node.type !== "element") return;
    setRenameDraft(
      node.attributes?.["data-name"]?.trim() || layerLabel(node),
    );
  }, [renamingLayerId, frame]);

  useEffect(() => {
    if (!dragging || !frame) return;
    const onMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const target = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
      const rowEl = target?.closest?.("[data-canvas-layer-row]") as HTMLElement | null;
      const targetId = rowEl?.dataset.canvasLayerRow ?? null;
      if (!rowEl || !targetId || targetId === current.layerId) {
        setDrag((state) =>
          state && (state.targetId !== null || state.zone !== null)
            ? { ...state, targetId: null, zone: null }
            : state,
        );
        return;
      }
      const rect = rowEl.getBoundingClientRect();
      let zone = layerDropZone(event.clientY, rect.top, rect.height);
      const node = frame.layers.nodes.find((entry) => entry.id === targetId);
      if (zone === "inside" && !layerHoldsLayers(node)) {
        zone = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      }
      if (!canDropLayer(frame.layers, current.layerId, targetId, zone)) {
        setDrag((state) =>
          state && (state.targetId !== null || state.zone !== null)
            ? { ...state, targetId: null, zone: null }
            : state,
        );
        return;
      }
      setDrag((state) =>
        state && (state.targetId !== targetId || state.zone !== zone)
          ? { ...state, targetId, zone }
          : state,
      );
    };
    const onUp = () => {
      const current = dragRef.current;
      setDrag(null);
      if (current?.targetId && current.zone) {
        onMoveLayer(current.layerId, current.targetId, current.zone);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, frame, onMoveLayer]);

  const selectedLayerIds = frame ? selection.layerIds : [];
  const hasLayerSelection = selectedLayerIds.length > 0;
  const treeRef = useRef<HTMLDivElement>(null);

  const subtreeIds = (layerId: string): string[] => {
    if (!frame) return [layerId];
    const byId = new Map(frame.layers.nodes.map((node) => [node.id, node]));
    const ids: string[] = [];
    const stack = [layerId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      ids.push(current);
      const node = byId.get(current);
      if (node?.type === "element" && node.children) {
        for (const child of node.children) stack.push(child);
      }
    }
    return ids;
  };

  const toggleCollapse = (layerId: string, deep = false) => {
    setCollapsed((current) => {
      const next = new Set(current);
      const ids = deep ? subtreeIds(layerId) : [layerId];
      const collapse = !current.has(layerId);
      for (const id of ids) {
        if (collapse) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const collapseAllLayers = () => {
    setCollapsed(
      new Set(
        frame
          ? flattenLayerRows(frame.layers)
              .filter((row) => row.hasChildren)
              .map((row) => row.id)
          : [],
      ),
    );
    setLayersMenu(null);
  };

  const commitFrameRename = () => {
    if (!renamingFrameId || frameRenameDoneRef.current) return;
    frameRenameDoneRef.current = true;
    onRenameFrame?.(renamingFrameId, frameRenameDraft.trim());
    onEndFrameRename?.();
  };

  const cancelFrameRename = () => {
    frameRenameDoneRef.current = true;
    onEndFrameRename?.();
  };

  const commitRename = () => {
    if (!frame || !renamingLayerId || renameDoneRef.current) return;
    renameDoneRef.current = true;
    const value = renameRef.current.value.trim();
    onRenameLayer(frame.id, renamingLayerId, value);
    onEndRename();
  };

  const cancelRename = () => {
    renameDoneRef.current = true;
    onEndRename();
  };

  // Keyboard tree walking moves focus with the selection so repeated arrow
  // presses keep walking from the newly selected row.
  const focusRow = (layerId: string) => {
    const rowsEl = treeRef.current;
    if (!rowsEl) return;
    const target = Array.from(
      rowsEl.querySelectorAll<HTMLElement>("[data-canvas-layer-row]"),
    ).find((element) => element.dataset.canvasLayerRow === layerId);
    target?.focus();
  };

  const handleRowKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
    rowId: string,
    rowIndex: number,
  ) => {
    if (!frame) return;
    if (event.key === "F2" && !readOnly) {
      const row = rows[rowIndex];
      if (row?.node.type === "element") {
        event.preventDefault();
        onStartRename(rowId);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const nextIndex = rowIndex + (event.key === "ArrowDown" ? 1 : -1);
      const next = rows[nextIndex];
      if (next) {
        onSelectLayer(frame.id, next.id, false);
        focusRow(next.id);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const row = rows[rowIndex];
      if (row?.hasChildren && !collapsed.has(rowId)) {
        toggleCollapse(rowId);
      } else if (row?.parentId) {
        onSelectLayer(frame.id, row.parentId, false);
        focusRow(row.parentId);
      }
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const row = rows[rowIndex];
      if (row?.hasChildren) {
        if (collapsed.has(rowId)) toggleCollapse(rowId);
        else {
          const child = rows[rowIndex + 1];
          if (child && child.parentId === rowId) {
            onSelectLayer(frame.id, child.id, false);
            focusRow(child.id);
          }
        }
      }
    }
  };

  const startDrag = (event: React.PointerEvent<HTMLSpanElement>, layerId: string) => {
    if (event.button !== 0 || readOnly) return;
    event.preventDefault();
    event.stopPropagation();
    setDrag({ layerId, targetId: null, zone: null });
  };

  return (
    <aside
      data-canvas-layers-panel
      aria-label="Layers"
      className={
        embedded
          ? "flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
          : "flex w-56 shrink-0 flex-col border-l border-stroke bg-content/[.02]"
      }
    >
      {work && activePageId && onSelectPage && onChangePages ? (
        <CanvasPagesSection
          work={work}
          pageId={activePageId}
          readOnly={readOnly}
          onChange={onChangePages}
          onSelectPage={onSelectPage}
        />
      ) : null}
      <header className="flex shrink-0 items-center gap-1 border-b border-stroke px-2 py-1.5">
        {embedded ? (
          <span className="min-w-0 flex-1 truncate text-[11px] text-content-muted">
            {frame ? frame.title || "Untitled frame" : "No frame selected"}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-content">
            Layers
          </span>
        )}
        {frame ? (
          <>
            <PanelButton
              label="Move layer back"
              testId="layer-back"
              disabled={!hasLayerSelection || readOnly}
              onClick={() => onReorder(-1)}
            >
              <ChevronUp className="size-3.5" strokeWidth={1.75} />
            </PanelButton>
            <PanelButton
              label="Move layer forward"
              testId="layer-forward"
              disabled={!hasLayerSelection || readOnly}
              onClick={() => onReorder(1)}
            >
              <ChevronDown className="size-3.5" strokeWidth={1.75} />
            </PanelButton>
            <PanelButton
              label="Duplicate layer"
              testId="layer-duplicate"
              disabled={!hasLayerSelection || readOnly}
              onClick={onDuplicate}
            >
              <Copy className="size-3.5" strokeWidth={1.75} />
            </PanelButton>
            <PanelButton
              label="Delete layer"
              testId="layer-delete"
              disabled={!hasLayerSelection || readOnly}
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
            </PanelButton>
          </>
        ) : null}
      </header>

      {frame ? (
        <div
          data-canvas-frame-header={frame.id}
          data-canvas-frame-hidden={frame.hidden ? "" : undefined}
          className="flex shrink-0 items-center gap-0.5 border-b border-stroke px-2.5 py-0.5"
        >
          <span
            className="flex min-w-0 flex-1 items-center gap-1 text-[11px] text-content-muted"
          >
            {renamingFrameId === frame.id && onRenameFrame ? (
              <input
                data-canvas-frame-rename-input={frame.id}
                aria-label="Rename frame"
                value={frameRenameDraft}
                autoFocus
                spellCheck={false}
                autoComplete="off"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setFrameRenameDraft(event.target.value)}
                onPointerDown={(event) => event.stopPropagation()}
                onBlur={() => commitFrameRename()}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitFrameRename();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    cancelFrameRename();
                  }
                }}
                className="h-5 min-w-0 flex-1 rounded border border-accent bg-content px-1 text-[11px] text-content outline-none"
              />
            ) : (
              <span
                data-canvas-frame-title={frame.id}
                onDoubleClick={(event) => {
                  if (readOnly || !onStartFrameRename || !onRenameFrame) return;
                  event.stopPropagation();
                  onStartFrameRename(frame.id);
                }}
                title={!readOnly && onRenameFrame ? "Double-click to rename" : undefined}
                className="min-w-0 truncate"
              >
                {frame.title || "Untitled frame"}
              </span>
            )}
            {workId && pageId ? (
              <FrameAgentIndicator
                workId={workId}
                pageId={pageId}
                frameId={frame.id}
              />
            ) : null}
          </span>
          <FrameToggle
            kind="visibility"
            frame={frame}
            disabled={readOnly}
            onToggle={() => onToggleFrameHidden(frame.id)}
          />
          <FrameToggle
            kind="lock"
            frame={frame}
            disabled={readOnly}
            onToggle={() => onToggleFrameLocked(frame.id)}
          />
        </div>
      ) : null}

      <div
        ref={treeRef}
        className="min-h-0 flex-1 overflow-y-auto p-1"
        role="tree"
        aria-label="Frame layers"
        onContextMenu={(event) => {
          const target = event.target as Element | null;
          if (
            target?.closest?.("[data-canvas-layer-row]") ||
            target?.closest?.("[data-canvas-frame-row]")
          ) {
            return;
          }
          event.preventDefault();
          setLayersMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        {!frame ? (
          <div className="flex flex-col gap-0.5">
            {frames.length === 0 ? (
              <p className="px-2 py-3 text-[12px] text-content-muted">No frames yet</p>
            ) : (
              frames.map((item) => (
                <div
                  key={item.id}
                  className="flex h-7 items-center gap-0.5 rounded pr-1 hover:bg-content/10"
                >
                  {renamingFrameId === item.id && onRenameFrame ? (
                    <input
                      data-canvas-frame-rename-input={item.id}
                      aria-label="Rename frame"
                      value={frameRenameDraft}
                      autoFocus
                      spellCheck={false}
                      autoComplete="off"
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => setFrameRenameDraft(event.target.value)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onBlur={() => commitFrameRename()}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitFrameRename();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          cancelFrameRename();
                        }
                      }}
                      className="h-5 min-w-0 flex-1 rounded border border-accent bg-content px-2 text-[12px] text-content outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      data-canvas-frame-row={item.id}
                      data-canvas-frame-hidden={item.hidden ? "" : undefined}
                      aria-pressed={selection.frameIds.includes(item.id)}
                      onClick={() => onSelectFrame(item.id)}
                      onDoubleClick={(event) => {
                        if (readOnly || !onStartFrameRename || !onRenameFrame) return;
                        event.preventDefault();
                        onStartFrameRename(item.id);
                      }}
                      title={
                        !readOnly && onRenameFrame ? "Double-click to rename" : undefined
                      }
                      className={`flex h-7 min-w-0 flex-1 items-center rounded px-2 text-left text-[12px] ${
                        selection.frameIds.includes(item.id)
                          ? "bg-accent/15 text-accent"
                          : "text-content-muted hover:text-content"
                      }`}
                    >
                      <span className="truncate">{item.title || "Untitled frame"}</span>
                      {workId && pageId ? (
                        <FrameAgentIndicator
                          workId={workId}
                          pageId={pageId}
                          frameId={item.id}
                        />
                      ) : null}
                    </button>
                  )}
                  <FrameToggle
                    kind="visibility"
                    frame={item}
                    disabled={readOnly}
                    onToggle={() => onToggleFrameHidden(item.id)}
                  />
                  <FrameToggle
                    kind="lock"
                    frame={item}
                    disabled={readOnly}
                    onToggle={() => onToggleFrameLocked(item.id)}
                  />
                </div>
              ))
            )}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-2 py-3 text-[12px] text-content-muted">This frame has no layers</p>
        ) : (
          rows.map((row, rowIndex) => {
            const selected = selectedLayerIds.includes(row.id);
            const dropTarget = drag?.targetId === row.id ? drag.zone : null;
            const isCollapsed = collapsed.has(row.id);
            const hidden = hiddenIds.has(row.id);
            const hovered = hoveredLayerId === row.id;
            const renaming = renamingLayerId === row.id && row.node.type === "element";
            return (
              <div
                key={row.id}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-selected={selected}
                aria-expanded={row.hasChildren ? !isCollapsed : undefined}
                tabIndex={selected ? 0 : -1}
                data-canvas-layer-row={row.id}
                data-canvas-layer-depth={row.depth}
                data-canvas-layer-selected={selected ? "" : undefined}
                data-canvas-layer-hidden={hidden ? "" : undefined}
                data-canvas-layer-hover={hovered && !selected ? "" : undefined}
                data-canvas-layer-drop={dropTarget ?? undefined}
                onPointerEnter={() => onHoverLayer?.(row.id)}
                onPointerLeave={() => onHoverLayer?.(null)}
                onClick={(event) => {
                  if (renaming) return;
                  event.currentTarget.focus();
                  onSelectLayer(frame.id, row.id, event.shiftKey);
                }}
                onKeyDown={(event) => handleRowKeyDown(event, row.id, rowIndex)}
                className={`flex h-7 cursor-default items-center gap-1 rounded pr-1 text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                  selected
                    ? "bg-accent/15 text-accent"
                    : hovered
                      ? "bg-content/10 text-content"
                      : "text-content hover:bg-content/8"
                } ${dropTarget === "inside" ? "ring-1 ring-inset ring-accent" : ""} ${
                  dropTarget === "before" ? "border-t-2 border-accent" : ""
                } ${dropTarget === "after" ? "border-b-2 border-accent" : ""}`}
                style={{ paddingLeft: 4 + row.depth * 16 }}
              >
                <span
                  data-canvas-layer-grip={row.id}
                  onPointerDown={(event) => startDrag(event, row.id)}
                  className="grid size-4 shrink-0 cursor-grab touch-none place-items-center text-content-muted"
                  aria-hidden
                >
                  <GripVertical className="size-3" strokeWidth={1.75} />
                </span>
                {row.hasChildren ? (
                  <button
                    type="button"
                    aria-label={isCollapsed ? "Expand layer" : "Collapse layer"}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleCollapse(row.id, event.altKey);
                    }}
                    className="grid size-4 shrink-0 place-items-center rounded text-content-muted hover:bg-content/10"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3" strokeWidth={1.75} />
                    ) : (
                      <ChevronDown className="size-3" strokeWidth={1.75} />
                    )}
                  </button>
                ) : (
                  <span className="size-4 shrink-0" />
                )}
                {renaming ? (
                  <input
                    data-canvas-layer-rename-input={row.id}
                    aria-label="Rename layer"
                    value={renameDraft}
                    autoFocus
                    spellCheck={false}
                    autoComplete="off"
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onBlur={() => commitRename()}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelRename();
                      } else if (event.key === "Tab") {
                        event.preventDefault();
                        const nextRow = rows[rowIndex + (event.shiftKey ? -1 : 1)];
                        const nextId =
                          nextRow?.node.type === "element" ? nextRow.id : null;
                        commitRename();
                        if (nextId) onStartRename(nextId);
                      }
                    }}
                    className="h-5 min-w-0 flex-1 rounded border border-accent bg-content px-1 text-[12px] text-content outline-none"
                  />
                ) : (
                  <>
                    <span
                      data-canvas-layer-icon={row.id}
                      aria-hidden
                      onDoubleClick={(event) => {
                        if (!onFocusLayer) return;
                        event.stopPropagation();
                        onFocusLayer(frame.id, row.id);
                      }}
                      className="grid size-4 shrink-0 place-items-center text-content-muted"
                    >
                      {row.node.type === "text" ? (
                        <CaseSensitive className="size-3" strokeWidth={1.75} />
                      ) : (
                        <Square className="size-3" strokeWidth={1.75} />
                      )}
                    </span>
                    <span
                      data-canvas-layer-label={row.id}
                      onDoubleClick={(event) => {
                        if (readOnly || row.node.type !== "element") return;
                        event.stopPropagation();
                        onStartRename(row.id);
                      }}
                      title={
                        row.node.type === "element" && !readOnly
                          ? "Double-click to rename"
                          : undefined
                      }
                      className={`min-w-0 flex-1 truncate ${
                        row.node.type === "text"
                          ? "italic text-content-muted"
                          : hidden
                            ? "text-content-muted"
                            : ""
                      }`}
                    >
                      {layerLabel(row.node)}
                    </span>
                  </>
                )}
                {layerActivity[row.id] ? (
                  <CanvasAgentPageIndicator
                    scope="page"
                    className="w-3 shrink-0"
                  />
                ) : null}
                {row.node.type === "element" ? (
                  <button
                    type="button"
                    data-canvas-layer-visibility={row.id}
                    aria-label={hidden ? "Show layer" : "Hide layer"}
                    aria-pressed={hidden}
                    title={`${hidden ? "Show layer" : "Hide layer"} (${formatShortcutKeys("Mod+Shift+H")})`}
                    disabled={readOnly}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleLayerVisibility(frame.id, row.id);
                    }}
                    className="grid size-5 shrink-0 place-items-center rounded text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-35"
                  >
                    {hidden ? (
                      <EyeOff className="size-3" strokeWidth={1.75} />
                    ) : (
                      <Eye className="size-3" strokeWidth={1.75} />
                    )}
                  </button>
                ) : (
                  <span className="size-5 shrink-0" />
                )}
              </div>
            );
          })
        )}
      </div>
      {layersMenu ? (
        <div
          data-canvas-layers-menu
          role="menu"
          style={{ left: layersMenu.x, top: layersMenu.y }}
          className="fixed z-50 min-w-40 rounded-md border border-stroke bg-surface py-1 shadow-raised"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            data-canvas-layers-collapse-all
            onClick={collapseAllLayers}
            className="flex w-full items-center justify-between gap-4 px-2.5 py-1 text-left text-[12px] text-content hover:bg-content/10"
          >
            <span>Collapse all</span>
            <span className="text-[11px] text-content-muted">
              {formatShortcutKeys("Alt+L")}
            </span>
          </button>
        </div>
      ) : null}
    </aside>
  );
}

function FrameToggle({
  kind,
  frame,
  disabled,
  onToggle,
}: {
  kind: "visibility" | "lock";
  frame: DesignFrame;
  disabled?: boolean;
  onToggle(): void;
}) {
  const hidden = frame.hidden === true;
  const locked = frame.locked === true;
  const active = kind === "visibility" ? hidden : locked;
  const label =
    kind === "visibility"
      ? hidden
        ? "Show frame"
        : "Hide frame"
      : locked
        ? "Unlock frame"
        : "Lock frame";
  return (
    <button
      type="button"
      data-canvas-frame-visibility={kind === "visibility" ? frame.id : undefined}
      data-canvas-frame-lock={kind === "lock" ? frame.id : undefined}
      aria-label={label}
      aria-pressed={active}
      title={`${label} (${formatShortcutKeys(
        kind === "visibility" ? "Mod+Shift+H" : "Mod+Shift+L",
      )})`}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={`grid size-5 shrink-0 place-items-center rounded hover:bg-content/10 disabled:opacity-35 ${
        active ? "text-content" : "text-content-muted hover:text-content"
      }`}
    >
      {kind === "visibility" ? (
        hidden ? (
          <EyeOff className="size-3" strokeWidth={1.75} />
        ) : (
          <Eye className="size-3" strokeWidth={1.75} />
        )
      ) : locked ? (
        <Lock className="size-3" strokeWidth={1.75} />
      ) : (
        <Unlock className="size-3" strokeWidth={1.75} />
      )}
    </button>
  );
}

function PanelButton({
  label,
  testId,
  disabled,
  onClick,
  children,
}: {
  label: string;
  testId: string;
  disabled?: boolean;
  onClick(): void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-canvas-layer-action={testId}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-6 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-35"
    >
      {children}
    </button>
  );
}
