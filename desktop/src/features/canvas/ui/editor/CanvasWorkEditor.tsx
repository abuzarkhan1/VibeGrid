import { useCanvasSync } from "./useCanvasSync";
import { chord } from "./CanvasWorkbench";
import { CanvasInlineAI } from "./CanvasInlineAI";
import { CanvasProposal } from "./CanvasProposal";
import { CanvasLiveDraft } from "./CanvasLiveDraft";
import { CanvasStudio } from "./CanvasStudio";
import { CanvasPrototype } from "./CanvasPrototype";
import { CanvasMap, CanvasWires } from "./CanvasMap";
import { linkedEdits, linksFor, type StudioData, type Wire } from "../../model/canvasStudio";
import {
  useStudio,
  pageLinks,
  checkpoint,
  loadHistory,
  saveHistory,
  fingerprint,
} from "../../model/canvasStudioStore";
import {
  getCanvasActivitySnapshot,
  canvasActivityKey,
} from "../../model/canvasActivity";
import { CanvasFlowReview } from "./CanvasFlowReview";
import { cloneFramesForClipboard } from "../../model/canvasClipboard";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  canvasAddFont,
  canvasAssetUrl,
  canvasChangeComments,
  canvasChangePages,
  canvasEditLayers,
  canvasFontCatalog,
  canvasImportImage,
  canvasLayout,
  canvasPutFrame,
  canvasReadCode,
  canvasRestoreFrames,
  canvasSetChatSelection,
  canvasSetVariables,
} from "../../model/canvasApi";
import { rememberCanvasSelection } from "../../model/canvasTurnContext";
import {
  DEFAULT_FONT_CATALOG,
  MAX_ASSET_NAME_CHARS,
  buildImageLayerTree,
  bytesToBase64,
  canAddAssets,
  ensureDocumentFontFaces,
  guessFontMetaFromFileName,
  imageDataUrl,
  isWoff2Bytes,
  loadImageDimensions,
  mergeFontCatalog,
  mimeFromFileName,
  readBlobAsBase64,
  validateFontFile,
  validateImageFile,
  workFontFaceCss,
} from "../../model/canvasAssets";
import { exportCanvasCode, type CanvasCodeFormat } from "../../model/canvasCode";
import {
  applyCommentOperationOptimistic,
  buildCreateCommentOperation,
  buildDeleteCommentOperation,
  buildEditCommentOperation,
  buildMarkReadOperation,
  buildMoveCommentOperation,
  buildReplyCommentOperation,
  buildResolveCommentOperation,
  commentThreadCounts,
  threadIsUnread,
} from "../../model/canvasComments";
import {
  buildCreateLayerAction,
  buildFrameStyleEditAction,
  buildLayerAttributeAction,
  buildLayoutAction,
  buildMoveLayerAction,
  buildRichTextEditAction,
  buildStyleEditsAction,
  canPasteCanvasStyles,
  canvasCommandState,
  runCanvasCommand,
  type CanvasClipboardPort,
  type CanvasCommandContext,
  type CanvasCommandExecuteInput,
  type CanvasCommandId,
} from "../../model/canvasCommands";
import {
  PDF_QUALITY_SETTINGS,
  combinedPdfOrder,
  combinedPdfQuality,
  exportFileName,
  exportKeyForFrame,
  exportKeyForLayer,
  normalizeExportFormat,
  normalizePdfQuality,
  resolveExportDimensions,
  rowExportSize,
  rowExportSuffix,
  rowsForFrame,
  rowsForLayer,
  setExportRowsForKey,
} from "../../model/canvasExportSettings";
import {
  createCanvasHistory,
  nextRedoLabel,
  nextUndoLabel,
  pushCanvasHistory,
  mergeCanvasHistories,
  type CanvasHistoryEntry,
  redoCanvasHistory,
  undoCanvasHistory,
  type CanvasHistory,
  type CanvasHistoryAction,
} from "../../model/canvasHistory";
import { newCanvasId } from "../../model/canvasIds";
import { reorderLayerEdits, type LayerDropZone } from "../../model/canvasLayerDrop";
import {
  applyPageOperationOptimistic,
  invertPageOperations,
} from "../../model/canvasPages";
import {
  extractLayerSubtrees,
  flattenRichText,
  richTextRangeState,
  type RichTextFormat,
  type RichTextRun,
} from "../../model/canvasRichText";
import {
  emptySelection,
  findFrame,
  findLayer,
  hitFrameAt,
  isInlineSvgLayer,
  isLayerHidden,
  isSelectionLayer,
  layerHoldsLayers,
  layerLabel,
  layerLocation,
  pruneSelection,
  resolveSelectionLayerId,
  sameSelection,
  selectFrame,
  selectLayer,
  type CanvasSelection,
} from "../../model/canvasSelection";
import { screenToWorld } from "../../model/canvasCamera";
import {
  CANVAS_SHORTCUTS,
  canvasShortcutGroups,
  formatShortcutKeys,
  isEditableShortcutTarget,
  matchCanvasShortcut,
  type CanvasTool,
} from "../../model/canvasShortcuts";
import { X } from "../../../../shared/ui/icons";
import { useDialogFocusScope } from "../../../../shared/hooks/useDialogFocusScope";
import {
  applyFramesOptimistic,
  applyLayerEditsOptimistic,
  applyLayoutOptimistic,
  applyPageSettingsOptimistic,
} from "../../model/canvasWorkCache";
import { runCanvasWrite } from "../../model/canvasStore";
import {
  CANVAS_LIMITS,
  canvasErrorMessage,
  type CanvasAsset,
  type CanvasCommentOperation,
  type CanvasCommentThread,
  type CanvasExportRow,
  type CanvasFontCatalogEntry,
  type CanvasFrameLayout,
  type CanvasPage,
  type CanvasPageOperation,
  type CanvasVariable,
  type CanvasWork,
  type DesignFrame,
  type DesignLayer,
  type DesignLayerEdit,
  type DesignLayerTree,
} from "../../model/types";
import {
  parseInlineStyle,
  rotationFromStyle,
  rotationStyleChanges,
  type GestureRect,
} from "../../model/canvasGestures";
import { setComposerDraft } from "../../../sessions/model/draftCache";
import {
  copyFrameExportPng,
  downloadCombinedPdf,
  downloadFrameExport,
} from "../../export/canvasExportActions";
import { detectAvifExportSupport, supportsDisplayP3 } from "../../export/canvasExport";
import { CanvasInspector, type CanvasInspectorRichText } from "../../inspector/CanvasInspector";
import type { CanvasRenderer } from "./canvasRenderer";
import { CanvasGestureLayer } from "./canvasGestureLayer";
import { CanvasContextMenu, type CanvasContextMenuEntry } from "./CanvasContextMenu";
import {
  CanvasCommentPins,
  CanvasCommentsPanel,
  commentAgentPromptFor,
  type CommentDraft,
} from "./CanvasComments";
import { CanvasExportDialog } from "./CanvasExportDialog";
import { CanvasWorkspaceExportSection } from "./CanvasWorkspaceExportSection";
import { CanvasAgentReveals } from "./CanvasAgentActivity";
import { CanvasChatPanel } from "./CanvasChatPanel";
import { CanvasDotGrid } from "./CanvasDotGrid";
import {
  placementForPresetFrame,
  type CanvasFramePreset,
} from "./canvasFramePresets";
import { CanvasLayersPanel } from "./CanvasLayersPanel";
import { CanvasSidePanel, type CanvasSideTab } from "./CanvasSidePanel";
import { CanvasToolbar } from "./CanvasToolbar";
import { CanvasViewport } from "./CanvasViewport";
import { useCanvasAgentReveal } from "./useCanvasAgentReveal";
import type { OverlayLayerRect, OverlaySpacingHandle } from "./CanvasOverlay";
import {
  boxRelativeToFrame,
  clampPointToFrame,
  type PinBox,
  type PinPoint,
} from "./canvasPinPlacement";
import { dismissCanvasToast, pushCanvasToast, useCanvasToasts } from "./canvasToasts";
import { useCanvasCamera } from "./useCanvasCamera";
import { useCanvasGestures, type CanvasGestureCallbacks } from "./useCanvasGestures";
import { useCanvasTextEditing } from "./useCanvasTextEditing";

let memoryClipboardText = "";
let memoryClipboardHtml = "";

const GRID_VISIBLE_KEY = "vibegrid:canvas-grid-visible";

function readGridVisible(): boolean {
  try {
    return localStorage.getItem(GRID_VISIBLE_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeGridVisible(visible: boolean): void {
  try {
    localStorage.setItem(GRID_VISIBLE_KEY, String(visible));
  } catch {
  }
}

function menuKeys(action: string): string | undefined {
  const keys = CANVAS_SHORTCUTS.find((entry) => entry.action === action)?.keys;
  return keys ? formatShortcutKeys(keys) : undefined;
}

interface CanvasWorkEditorProps {
  work: CanvasWork;
  page: CanvasPage;
  readOnly?: boolean;
  onError?: (message: string) => void;
  className?: string;
  askAgentSessionId?: string | null;
  onAskAgentPrompt?: (prompt: string) => void;
  registerExport?: (handler: (() => void) | null) => void;
  onSelectPage?: (pageId: string) => void;
  onSetCover?: (frameId: string | null) => void;
  onOpenLibrary?: () => void;
}

interface CanvasContextMenuState {
  x: number;
  y: number;
  target: "layer" | "frame" | "canvas";
  frameId?: string;
  layerId?: string | null;
  layersAt?: string[];
  world?: { x: number; y: number };
}

function sameRects(a: OverlayLayerRect[], b: OverlayLayerRect[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.frameId !== right.frameId ||
      left.layerId !== right.layerId ||
      left.kind !== right.kind ||
      Math.abs(left.rect.x - right.rect.x) > 0.25 ||
      Math.abs(left.rect.y - right.rect.y) > 0.25 ||
      Math.abs(left.rect.width - right.rect.width) > 0.25 ||
      Math.abs(left.rect.height - right.rect.height) > 0.25 ||
      Math.abs((left.rotation ?? 0) - (right.rotation ?? 0)) > 0.25
    ) {
      return false;
    }
  }
  return true;
}

function sameLayerBoxes(
  a: ReadonlyMap<string, PinBox | null>,
  b: ReadonlyMap<string, PinBox | null>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of b) {
    if (!a.has(key)) return false;
    const previous = a.get(key);
    if (value === null || previous === null || previous === undefined) {
      if (previous !== value) return false;
      continue;
    }
    if (
      Math.abs(previous.x - value.x) > 0.25 ||
      Math.abs(previous.y - value.y) > 0.25 ||
      Math.abs(previous.width - value.width) > 0.25 ||
      Math.abs(previous.height - value.height) > 0.25
    ) {
      return false;
    }
  }
  return true;
}

function withOptimisticAsset(work: CanvasWork, asset: CanvasAsset): CanvasWork {
  if ((work.assets ?? []).some((entry) => entry.id === asset.id)) return work;
  return { ...work, assets: [...(work.assets ?? []), asset] };
}

function layerHasTextDescendant(tree: DesignLayerTree, layer: DesignLayer): boolean {
  if (!isSelectionLayer(tree, layer.id)) return false;
  if (layer.type === "text") return true;
  if (layer.type !== "element" || isInlineSvgLayer(layer)) return false;
  return (layer.children ?? []).some((childId) => {
    const child = findLayer(tree, childId);
    return child ? layerHasTextDescendant(tree, child) : false;
  });
}

function layerIsFlex(layer: DesignLayer | undefined): boolean {
  if (!layer || layer.type !== "element") return false;
  return (parseInlineStyle(layer.attributes?.style).display ?? "").includes("flex");
}

function createdRootsInOrder(
  tree: DesignLayerTree,
  createdIds: readonly string[],
): string[] {
  const created = new Set(createdIds);
  if (created.size === 0) return [];
  const roots: string[] = [];
  const visit = (id: string) => {
    const node = findLayer(tree, id);
    if (!node) return;
    if (created.has(id)) {
      roots.push(id);
      return;
    }
    if (node.type === "element") {
      for (const child of node.children ?? []) visit(child);
    }
  };
  for (const root of tree.roots) visit(root);
  return roots;
}

function CanvasShortcutsDialog({
  groups,
  onClose,
}: {
  groups: ReturnType<typeof canvasShortcutGroups>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const results = groups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((item) =>
        [group.group, item.label, item.keys, formatShortcutKeys(item.keys)]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    }))
    .filter((group) => group.shortcuts.length);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useDialogFocusScope<HTMLDivElement>({
    trap: true,
    initialFocus: searchRef,
  });
  return (
    <div
      data-canvas-shortcuts-backdrop
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="absolute inset-0 z-40 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
    >
      <div
        ref={panelRef}
        data-canvas-shortcuts-dialog
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        tabIndex={-1}
        className="@container/shortcuts flex max-h-[82%] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] text-content shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-stroke px-4 py-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-1.5 rounded-full bg-[var(--canvas-accent)]"
            />
            <h2 className="text-[13px] font-semibold text-content">
              Keyboard shortcuts
            </h2>
          </div>
          <button
            type="button"
            data-canvas-shortcuts-close
            aria-label="Close shortcuts"
            onClick={onClose}
            className="grid size-6 place-items-center rounded-lg text-content-muted transition-colors hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </header>
        <input
          type="search"
          ref={searchRef}
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          className="mx-4 mt-3 rounded-lg border border-stroke bg-content/5 px-3 py-2 text-ui"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {!results.length && (
          <p role="status" className="px-4 pt-3 text-ui text-content-muted">
            No matching shortcuts
          </p>
        )}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 @min-[460px]/shortcuts:grid-cols-2 @min-[700px]/shortcuts:grid-cols-3">
          {results.map((group) => (
            <div key={group.group} className="min-w-0 space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-content-muted">
                <span
                  aria-hidden
                  className="size-1 rounded-full bg-content/35"
                />
                <span>{group.group}</span>
              </div>
              <ul className="space-y-1">
                {group.shortcuts.map((entry) => (
                  <li
                    key={entry.action}
                    className="flex items-center justify-between gap-2 text-[11px] text-content/90"
                  >
                    <span className="min-w-0 truncate">{entry.label}</span>
                    <kbd className="shrink-0 rounded-md border border-stroke bg-content/5 px-1.5 py-0.5 font-mono text-[10px] text-content-muted">
                      {formatShortcutKeys(entry.keys)}
                    </kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const PAGE_OPERATION_LABELS: Record<CanvasPageOperation["op"], string> = {
  add: "Add page",
  rename: "Rename page",
  delete: "Delete page",
  reorder: "Reorder pages",
  set_icon: "Change page icon",
  set_color: "Change page color",
  add_divider: "Add divider",
  delete_divider: "Delete divider",
  move: "Move page",
};

function pickStudio(
  source: Partial<StudioData>,
  keys: readonly (keyof StudioData)[],
): Partial<StudioData> {
  return Object.fromEntries(keys.map((key) => [key, source[key]]));
}

function studioBefore(data: StudioData, changes: Partial<StudioData>) {
  return pickStudio(
    { ...data, instances: data.instances ?? [], autoSync: data.autoSync ?? false },
    Object.keys(changes) as (keyof StudioData)[],
  );
}

export function CanvasWorkEditor({
  work,
  page,
  readOnly = false,
  onError,
  className,
  askAgentSessionId = null,
  onAskAgentPrompt,
  registerExport,
  onSelectPage,
  onSetCover,
  onOpenLibrary,
}: CanvasWorkEditorProps) {
  const studioKey = work.id + "/" + page.id;
  const [inlineFocus, focusInline] = useState(0);
  const [studio, setStudio] = useState(false);
  const [playing, setPlaying] = useState<string>();
  const [paused, setPaused] = useState(false);
  const { data, patch } = useStudio(studioKey);
  const studioRef = useRef({ data, patch });
  studioRef.current = { data, patch };
  const visibleFrames = useMemo(
    () => page.frames.filter((f) => !f.hidden),
    [page.frames],
  );
  const wires = useMemo(
    () => linksFor(visibleFrames, data.links),
    [visibleFrames, data.links],
  );
  const [otherWires, setOtherWires] = useState<Wire[]>([]);
  const allScreens = useMemo(() => [
    ...visibleFrames,
    ...work.pages.filter(p => p.id !== page.id).flatMap(p => p.frames.filter(f => !f.hidden)),
  ], [page.id, work.pages, visibleFrames]);
  const useAllPages = Boolean(playing || studio) && work.pages.length > 1;
  useEffect(() => {
    if (!useAllPages) return;
    let active = true;
    const others = work.pages.filter(p => p.id !== page.id);
    void Promise.all(others.map(p => pageLinks(work.id + "/" + p.id).catch(() => [])))
      .then(groups => { if (active) setOtherWires(groups.flat()); });
    return () => { active = false; };
  }, [useAllPages, work.pages, work.id, page.id]);
  const allWires = useMemo(
    () => useAllPages ? linksFor(allScreens, [...data.links, ...otherWires]) : wires,
    [allScreens, wires, data.links, otherWires, useAllPages],
  );
  const connect = (wire: Wire) =>
    patchStudio({
      flow: true,
      links: [
        ...data.links.filter(
          (l) =>
            l.from !== wire.from ||
            l.layer !== wire.layer ||
            l.trigger !== wire.trigger ||
            l.when !== wire.when ||
            (l.condition ?? "Always") !== (wire.condition ?? "Always"),
        ),
        wire,
      ],
    });
  useEffect(() => {
    let alive = true;
    if (isTauri())
      void invoke<boolean>("canvas_pause_writes", { workId: work.id })
        .then((v) => {
          if (alive) setPaused(v);
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [work.id]);
  const pause = async (next: boolean) => {
    setPaused(
      await invoke<boolean>("canvas_pause_writes", {
        workId: work.id,
        paused: next,
      }),
    );
  };
  const workRef = useRef(work);
  workRef.current = work;
  const pageRef = useRef(page);
  pageRef.current = page;
  const framesRef = useRef(page.frames);
  framesRef.current = page.frames;
  const askAgentSessionIdRef = useRef(askAgentSessionId);
  askAgentSessionIdRef.current = askAgentSessionId;
  const askAgentPromptRef = useRef(onAskAgentPrompt);
  askAgentPromptRef.current = onAskAgentPrompt;

  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const gestureLayerDomRef = useRef<HTMLDivElement>(null);
  const gestureLayerInstanceRef = useRef<CanvasGestureLayer | null>(null);
  const renderersRef = useRef(new Map<string, CanvasRenderer>());
  const frameElsRef = useRef(new Map<string, HTMLDivElement>());
  const agentRevealsRef = useRef<HTMLDivElement>(null);
  const spaceHeldRef = useRef(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);
  const insertImageRef = useRef<
    ((file: File, dropWorld?: { x: number; y: number }) => void) | null
  >(null);

  const [selection, setSelectionState] = useState<CanvasSelection>(emptySelection);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const setSelection = useCallback((next: CanvasSelection) => {
    if (sameSelection(selectionRef.current, next)) return;
    selectionRef.current = next;
    setSelectionState(next);
  }, []);

  useEffect(() => {
    const sessionId = askAgentSessionIdRef.current;
    if (!sessionId) return;
    const timer = window.setTimeout(() => {
      const input = {
        threadId: sessionId,
        workId: workRef.current.id,
        pageId: pageRef.current.id,
        frameIds: selection.frameIds,
        layerIds: selection.layerIds,
      };
      rememberCanvasSelection({
        ...input,
        frameIds: [...selection.frameIds],
        layerIds: [...selection.layerIds],
        updatedAt: Date.now(),
      });
      void canvasSetChatSelection(input).catch(() => undefined);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [askAgentSessionId, selection, work.id, page.id]);

  const [tool, setToolState] = useState<CanvasTool>("select");
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const [commentsHidden, setCommentsHidden] = useState(false);
  const commentsHiddenRef = useRef(false);
  commentsHiddenRef.current = commentsHidden;
  const [layersCollapseTick, setLayersCollapseTick] = useState(0);
  const [renamingFrame, setRenamingFrame] = useState<{
    frameId: string;
    source: "canvas" | "layers";
  } | null>(null);
  const setTool = useCallback((next: CanvasTool) => {
    toolRef.current = next;
    setToolState(next);
    if (next === "comment" && commentsHiddenRef.current) {
      commentsHiddenRef.current = false;
      setCommentsHidden(false);
      pushCanvasToast("Comments shown", "info");
    }
  }, []);

  const historyRef = useRef<CanvasHistory>(createCanvasHistory());
  const [historyVersion, setHistoryVersion] = useState(0);
  const bumpHistory = useCallback(() => setHistoryVersion((value) => value + 1), []);
  const pageHistoryRef = useRef<CanvasHistory>(createCanvasHistory());
  const recordHistory = useCallback(
    (entry: CanvasHistoryEntry, scope: "page" | "work" = "page") => {
      const [target, other] =
        scope === "work"
          ? [pageHistoryRef, historyRef]
          : [historyRef, pageHistoryRef];
      target.current = pushCanvasHistory(target.current, entry);
      if (other.current.future.length)
        other.current = { ...other.current, future: [] };
      bumpHistory();
    },
    [bumpHistory],
  );
  const patchStudio = (changes: Partial<StudioData>) => {
    const { data, patch } = studioRef.current;
    const linked = pickStudio(
      changes,
      (["links", "bindings", "instances", "masters"] as const).filter(
        (key) => key in changes,
      ),
    );
    const before = studioBefore(data, linked);
    patch(changes);
    if (JSON.stringify(before) === JSON.stringify(linked)) return;
    const pageId = pageRef.current.id;
    const label = linked.links ? "Edit prototype links" : "Edit component links";
    const redo = { kind: "studio", pageId, changes: linked } as const;
    const last = historyRef.current.past[historyRef.current.past.length - 1];
    if (
      linked.links?.length === data.links.length &&
      last?.label === label &&
      last.redo.kind === "studio" &&
      last.redo.changes.links?.length === data.links.length &&
      !historyRef.current.future.length &&
      Date.now() - (last.at ?? 0) < 600
    ) {
      historyRef.current = {
        past: [
          ...historyRef.current.past.slice(0, -1),
          { ...last, redo, at: Date.now() },
        ],
        future: [],
      };
      bumpHistory();
      return;
    }
    recordHistory({
      label,
      undo: { kind: "studio", pageId, changes: before },
      redo,
      selectionBefore: selectionRef.current,
      selectionAfter: selectionRef.current,
    });
  };

  const historyPage = useRef("");
  useEffect(() => {
    const clean = createCanvasHistory();
    historyRef.current = clean;
    historyPage.current = studioKey;
    let alive = true;
    void loadHistory(studioKey)
      .then((saved) => {
        if (
          !alive ||
          !saved ||
          historyRef.current !== clean ||
          saved.stamp !== fingerprint(pageRef.current.frames)
        )
          return;
        historyRef.current = saved.history;
        bumpHistory();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [studioKey, bumpHistory]);
  useEffect(() => {
    const history = historyRef.current;
    if (
      historyPage.current !== studioKey ||
      (!history.past.length && !history.future.length)
    )
      return;
    void saveHistory(studioKey, fingerprint(framesRef.current), history).catch(
      () => pushCanvasToast("History could not be saved locally", "error"),
    );
  }, [historyVersion, studioKey]);
  const lastFrames = useRef(page.frames);
  const versionKey = useRef(studioKey);
  useEffect(() => {
    const old = lastFrames.current;
    lastFrames.current = page.frames;
    if (versionKey.current !== studioKey) {
      versionKey.current = studioKey;
      return;
    }
    const agents =
      getCanvasActivitySnapshot().frames[canvasActivityKey(work.id, page.id)];
    if (!agents) return;
    for (const f of page.frames) {
      const prior = old.find((item) => item.id === f.id);
      if (prior && prior.revision !== f.revision && agents[f.id])
        void checkpoint(studioKey, prior, "Before update").catch(() =>
          pushCanvasToast("Could not save automatic checkpoint", "error"),
        );
    }
  }, [studioKey, work.id, page.id, page.frames]);
  const [paneWidth, setPaneWidth] = useState(1000);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      if (root.clientWidth > 0) setPaneWidth(root.clientWidth);
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const singlePanel = paneWidth < 920;
  const compact = paneWidth < 640;
  const [activePanel, setActivePanel] = useState<"side" | "inspector" | null>(null);
  const [requestedTab, requestTab] = useState<CanvasSideTab | null>("layers");
  const [inspectorRequested, setInspectorRequested] = useState(true);
  const sideTab = singlePanel && (activePanel === "inspector" || (compact && !activePanel))
    ? null : requestedTab;
  const inspectorOpen = inspectorRequested && (!singlePanel || activePanel === "inspector");
  const setSideTab = useCallback((next: CanvasSideTab | null) => {
    setActivePanel("side");
    requestTab(next);
  }, []);
  const layersOpen = sideTab === "layers";
  const commentsOpen = sideTab === "comments";
  const [gridVisible, setGridVisible] = useState<boolean>(readGridVisible);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const shortcutsOpenRef = useRef(shortcutsOpen);
  shortcutsOpenRef.current = shortcutsOpen;
  const [uiHidden, setUiHidden] = useState(false);
  const uiHiddenRef = useRef(false);
  uiHiddenRef.current = uiHidden;
  const opacityDigitRef = useRef<{ digit: number; at: number } | null>(null);
  const commandHooksRef = useRef<Partial<CanvasCommandContext>>({});
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const [commentDraft, setCommentDraft] = useState<CommentDraft | null>(null);
  const [commentLayerBoxes, setCommentLayerBoxes] = useState<Map<string, PinBox | null>>(
    () => new Map(),
  );
  const commentLayerBoxesRef = useRef<Map<string, PinBox | null>>(new Map());
  const [exportDialog, setExportDialog] = useState<{
    frameId: string;
    layerId: string | null;
  } | null>(null);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [fontCatalog, setFontCatalog] = useState<CanvasFontCatalogEntry[]>(() => [
    ...DEFAULT_FONT_CATALOG,
  ]);
  const [renderTick, setRenderTick] = useState(0);
  const [overlayRects, setOverlayRects] = useState<OverlayLayerRect[]>([]);
  const overlayRectsRef = useRef<OverlayLayerRect[]>([]);
  const [spacingHandles, setSpacingHandles] = useState<OverlaySpacingHandle[]>([]);
  const spacingKeyRef = useRef("");
  const [altHeld, setAltHeld] = useState(false);
  const [menu, setMenu] = useState<CanvasContextMenuState | null>(null);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [hoveredLayerId, setHoveredLayerId] = useState<string | null>(null);
  const toasts = useCanvasToasts();

  const cameraController = useCanvasCamera({
    workId: work.id,
    pageId: page.id,
    initialViewport: page.viewport,
    viewportRef,
    worldRef,
  });
  const cameraRef = cameraController.cameraRef;

  const registerRenderer = useCallback(
    (frameId: string, renderer: CanvasRenderer | null) => {
      if (renderer) renderersRef.current.set(frameId, renderer);
      else renderersRef.current.delete(frameId);
    },
    [],
  );

  const registerElement = useCallback(
    (frameId: string, element: HTMLDivElement | null) => {
      if (element) frameElsRef.current.set(frameId, element);
      else frameElsRef.current.delete(frameId);
    },
    [],
  );

  const onFrameRendered = useCallback(() => {
    if (
      selectionRef.current.layerIds.length === 0 &&
      pageRef.current.comments.length === 0
    ) {
      return;
    }
    setRenderTick((value) => value + 1);
  }, []);

  const reportError = useCallback(
    (error: unknown) => {
      const message = canvasErrorMessage(error);
      pushCanvasToast(message, "error");
      onError?.(message);
    },
    [onError],
  );

  useEffect(() => {
    const root = gestureLayerDomRef.current;
    if (!root) return;
    const layer = new CanvasGestureLayer(root);
    gestureLayerInstanceRef.current = layer;
    return () => {
      layer.dispose();
      if (gestureLayerInstanceRef.current === layer) {
        gestureLayerInstanceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setPlaying(undefined);
    setStudio(false);
    bumpHistory();
    setSelection(emptySelection());
    setTool("select");
    overlayRectsRef.current = [];
    setOverlayRects([]);
    spacingKeyRef.current = "";
    setSpacingHandles([]);
    setHoveredLayerId(null);
    setAltHeld(false);
    setMenu(null);
    setRenamingLayerId(null);
    setCommentDraft(null);
    setActiveThreadId(null);
    requestTab((tab) => tab === "comments" ? null : tab);
    setExportDialog(null);
    setExportBusy(null);
  }, [work.id, page.id, bumpHistory, setSelection, setTool]);

  useEffect(() => {
    const pruned = pruneSelection(selectionRef.current, page);
    if (!sameSelection(pruned, selectionRef.current)) setSelection(pruned);
  }, [page, setSelection]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Alt") setAltHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Alt") setAltHeld(false);
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (activeThreadId && !page.comments.some((thread) => thread.id === activeThreadId)) {
      setActiveThreadId(null);
    }
  }, [page.comments, activeThreadId]);

  useEffect(() => {
    if (commentDraft && !page.frames.some((frame) => frame.id === commentDraft.frameId)) {
      setCommentDraft(null);
    }
  }, [page.frames, commentDraft]);

  useEffect(() => {
    let cancelled = false;
    void canvasFontCatalog()
      .then((entries) => {
        if (cancelled) return;
        if (Array.isArray(entries) && entries.length > 0) setFontCatalog(entries);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      ensureDocumentFontFaces(workFontFaceCss(work, (assetId) => canvasAssetUrl(assetId)));
    } catch {
    }
  }, [work.assets]);

  useEffect(() => {
    const activeFrameId = selection.activeFrameId;
    const hasSelection = selection.layerIds.length > 0;
    const viewport = viewportRef.current;
    const hoverFrame =
      !hasSelection && hoveredLayerId
        ? page.frames.find((entry) =>
            entry.layers.nodes.some((node) => node.id === hoveredLayerId),
          )
        : undefined;
    const frame = activeFrameId
      ? findFrame(page, activeFrameId)
      : hoverFrame ?? null;
    if (!frame || (!hasSelection && !hoveredLayerId)) {
      if (overlayRectsRef.current.length > 0) {
        overlayRectsRef.current = [];
        setOverlayRects([]);
      }
      if (spacingKeyRef.current !== "") {
        spacingKeyRef.current = "";
        setSpacingHandles([]);
      }
      return;
    }
    if (!viewport) return;
    const viewportRect = viewport.getBoundingClientRect();
    const camera = cameraRef.current;

    const measureLayer = (
      targetFrame: DesignFrame,
      targetRenderer: CanvasRenderer,
      layerId: string,
    ): OverlayLayerRect | null => {
      const node = targetFrame.layers.nodes.find((entry) => entry.id === layerId);
      const element = targetRenderer.elementForLayer(layerId);
      if (!node || !element) return null;
      const elRect = element.getBoundingClientRect();
      if (elRect.width <= 0 && elRect.height <= 0) return null;
      const rotation =
        node.type === "element" ? rotationFromStyle(node.attributes?.style) : 0;
      const layoutWidth = (element as HTMLElement).offsetWidth ?? 0;
      const layoutHeight = (element as HTMLElement).offsetHeight ?? 0;
      let rect = {
        x: (elRect.left - viewportRect.left - camera.x) / camera.zoom,
        y: (elRect.top - viewportRect.top - camera.y) / camera.zoom,
        width: elRect.width / camera.zoom,
        height: elRect.height / camera.zoom,
      };
      // EXTERNAL(Browser DOM): In the browser DOM, `getBoundingClientRect()` returns the
      // axis-aligned bounding box for CSS-rotated elements rather than their unrotated layout
      // dimensions, so selection overlays must compute from `offsetWidth`/`offsetHeight`
      // centered on the rect.
      if (rotation !== 0 && layoutWidth > 0 && layoutHeight > 0) {
        const centerX = (elRect.left + elRect.right) / 2;
        const centerY = (elRect.top + elRect.bottom) / 2;
        rect = {
          x: (centerX - viewportRect.left - camera.x) / camera.zoom - layoutWidth / 2,
          y: (centerY - viewportRect.top - camera.y) / camera.zoom - layoutHeight / 2,
          width: layoutWidth,
          height: layoutHeight,
        };
      }
      return {
        frameId: targetFrame.id,
        layerId,
        kind: node.type === "text" ? "text" : "element",
        rect,
        ...(rotation !== 0 ? { rotation } : {}),
      };
    };

    const frameForLayer = (layerId: string): DesignFrame | undefined => {
      if (frame.layers.nodes.some((node) => node.id === layerId)) return frame;
      return page.frames.find((entry) =>
        entry.layers.nodes.some((node) => node.id === layerId),
      );
    };

    const measuredIds: string[] = [...selection.layerIds];
    const parentOfSingle = (() => {
      if (selection.layerIds.length !== 1) return null;
      return layerLocation(frame.layers, selection.layerIds[0]!)?.parentId ?? null;
    })();
    if (hoveredLayerId && !measuredIds.includes(hoveredLayerId)) {
      measuredIds.push(hoveredLayerId);
    }
    if (parentOfSingle && !measuredIds.includes(parentOfSingle)) {
      measuredIds.push(parentOfSingle);
    }
    const rects: OverlayLayerRect[] = [];
    for (const layerId of measuredIds) {
      const targetFrame = frameForLayer(layerId);
      if (!targetFrame) continue;
      const renderer = renderersRef.current.get(targetFrame.id);
      if (!renderer) continue;
      const measured = measureLayer(targetFrame, renderer, layerId);
      if (measured) rects.push(measured);
    }
    if (!sameRects(overlayRectsRef.current, rects)) {
      overlayRectsRef.current = rects;
      setOverlayRects(rects);
    }

    let nextSpacing: OverlaySpacingHandle[] = [];
    const singleId = selection.layerIds.length === 1 ? selection.layerIds[0] : null;
    const singleRect = singleId
      ? rects.find((entry) => entry.layerId === singleId)?.rect
      : undefined;
    if (singleId && singleRect) {
      const singleRenderer = renderersRef.current.get(frame.id);
      const element = singleRenderer?.elementForLayer(singleId) as HTMLElement | null;
      if (element) {
        const style = getComputedStyle(element);
        if (style.display.includes("flex")) {
          const px = (value: string) => Number.parseFloat(value) || 0;
          const top = px(style.paddingTop);
          const right = px(style.paddingRight);
          const bottom = px(style.paddingBottom);
          const left = px(style.paddingLeft);
          const cx = singleRect.x + singleRect.width / 2;
          const cy = singleRect.y + singleRect.height / 2;
          nextSpacing = [
            { handle: "padding-top", x: cx, y: singleRect.y + top / 2, axis: "y" },
            {
              handle: "padding-bottom",
              x: cx,
              y: singleRect.y + singleRect.height - bottom / 2,
              axis: "y",
            },
            { handle: "padding-left", x: singleRect.x + left / 2, y: cy, axis: "x" },
            {
              handle: "padding-right",
              x: singleRect.x + singleRect.width - right / 2,
              y: cy,
              axis: "x",
            },
          ];
          const row = style.flexDirection.startsWith("row");
          const children = Array.from(element.children)
            .filter(
              (child): child is HTMLElement =>
                child instanceof HTMLElement &&
                child.hasAttribute("data-vc-layer") &&
                !["absolute", "fixed"].includes(getComputedStyle(child).position) &&
                child.getClientRects().length > 0,
            )
            .map((child) => {
              const box = child.getBoundingClientRect();
              return {
                x: (box.left - viewportRect.left - camera.x) / camera.zoom,
                y: (box.top - viewportRect.top - camera.y) / camera.zoom,
                width: box.width / camera.zoom,
                height: box.height / camera.zoom,
              };
            })
            .sort((a, b) => (row ? a.x - b.x : a.y - b.y));
          for (let index = 1; index < children.length; index += 1) {
            const before = children[index - 1];
            const after = children[index];
            nextSpacing.push(
              row
                ? {
                    handle: "gap",
                    x: (before.x + before.width + after.x) / 2,
                    y: cy,
                    axis: "x",
                  }
                : {
                    handle: "gap",
                    x: cx,
                    y: (before.y + before.height + after.y) / 2,
                    axis: "y",
                  },
            );
          }
        }
      }
    }
    const spacingKey = nextSpacing
      .map((entry) => `${entry.handle}:${entry.x}:${entry.y}`)
      .join("|");
    if (spacingKey !== spacingKeyRef.current) {
      spacingKeyRef.current = spacingKey;
      setSpacingHandles(nextSpacing);
    }
  }, [selection, hoveredLayerId, renderTick, page, cameraRef, cameraController.camera.zoom]);

  useEffect(() => {
    const threads = page.comments;
    if (threads.length === 0) {
      if (commentLayerBoxesRef.current.size > 0) {
        commentLayerBoxesRef.current = new Map();
        setCommentLayerBoxes(commentLayerBoxesRef.current);
      }
      return;
    }
    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const next = new Map<string, PinBox | null>();
    for (const frame of page.frames) {
      if (frame.hidden) continue;
      const anchored = threads.filter((thread) => thread.frameId === frame.id && thread.layerId);
      if (anchored.length === 0) continue;
      const renderer = renderersRef.current.get(frame.id);
      const frameEl = frameElsRef.current.get(frame.id);
      if (!renderer || !frameEl) continue;
      const frameRect = frameEl.getBoundingClientRect();
      for (const thread of anchored) {
        const layerId = thread.layerId;
        if (!layerId || next.has(layerId)) continue;
        const element = renderer.elementForLayer(layerId);
        if (!element) {
          next.set(layerId, null);
          continue;
        }
        const box = boxRelativeToFrame(element.getBoundingClientRect(), frameRect);
        next.set(layerId, {
          x: box.x / zoom,
          y: box.y / zoom,
          width: box.width / zoom,
          height: box.height / zoom,
        });
      }
    }
    if (sameLayerBoxes(commentLayerBoxesRef.current, next)) return;
    commentLayerBoxesRef.current = next;
    setCommentLayerBoxes(next);
  }, [page.comments, page.frames, renderTick, cameraRef, cameraController.camera.zoom]);

  const applyAction = useCallback(async (action: CanvasHistoryAction) => {
    const workId = workRef.current.id;
    const pageId = pageRef.current.id;
    const applyOne = async (item: CanvasHistoryAction): Promise<void> => {
      if (item.kind === "batch") {
        for (const child of item.actions) await applyOne(child);
        return;
      }
      if (item.kind === "studio") {
        if (item.pageId === pageRef.current.id)
          studioRef.current.patch(item.changes);
        return;
      }
      if (item.kind === "pages") {
        const { operations } = item;
        await runCanvasWrite(
          workId,
          () => canvasChangePages({ workId, operations }),
          (result) => ({ revision: result.revision }),
          {
            optimistic: (current) =>
              operations.reduce(applyPageOperationOptimistic, current),
          },
        );
        return;
      }
      if (item.kind === "layer_edits") {
        const { frameId, operations } = item;
        await runCanvasWrite(
          workId,
          () =>
            canvasEditLayers({
              workId,
              pageId,
              frameId,
              mutationId: newCanvasId("mut"),
              operations,
            }),
          (result) => ({ revision: result.workRevision }),
          {
            optimistic: (current) => {
              const applied = applyLayerEditsOptimistic(
                current,
                pageId,
                frameId,
                operations,
              );
              return applied.applied ? applied.work : null;
            },
          },
        );
        return;
      }
      if (item.kind === "layout") {
        const frames = item.frames;
        await runCanvasWrite(
          workId,
          () => canvasLayout({ workId, pageId, frames }),
          (result) => ({ revision: result.revision }),
          {
            optimistic: (current) => {
              const applied = applyLayoutOptimistic(current, pageId, frames);
              return applied.applied ? applied.work : null;
            },
          },
        );
        return;
      }
      const { frames, removeFrameIds } = item;
      await runCanvasWrite(
        workId,
        () => canvasRestoreFrames({ workId, pageId, frames, removeFrameIds }),
        (result) => ({ revision: result.revision }),
        {
          optimistic: (current) => {
            const applied = applyFramesOptimistic(current, pageId, {
              frames,
              removeFrameIds,
            });
            return applied.applied ? applied.work : null;
          },
        },
      );
    };
    await applyOne(action);
  }, []);

  const changePages = useCallback(
    async (operation: CanvasPageOperation) => {
      const operations = [operation];
      const inverse = invertPageOperations(workRef.current, operations);
      if (operation.op === "delete" || operation.op === "delete_divider")
        viewportRef.current?.focus({ preventScroll: true });
      try {
        await applyAction({ kind: "pages", operations });
        if (
          !inverse.length ||
          JSON.stringify(inverse) === JSON.stringify(operations)
        )
          return;
        recordHistory(
          {
            label: PAGE_OPERATION_LABELS[operation.op],
            undo: { kind: "pages", operations: inverse },
            redo: { kind: "pages", operations },
            selectionBefore: emptySelection(),
            selectionAfter: emptySelection(),
          },
          "work",
        );
      } catch (error) {
        reportError(error);
      }
    },
    [applyAction, recordHistory, reportError],
  );

  const execute = useCallback(
    async ({
      label,
      redo,
      undo,
      selectionAfter,
      studio,
    }: CanvasCommandExecuteInput & { studio?: Partial<StudioData> }) => {
      if (readOnly) return;
      const before = selectionRef.current;
      const current = pageRef.current;
      if (data.autoSync && (Object.keys(data.bindings).length || data.instances?.length)) {
        let sources: DesignFrame[] = [];
        if (redo.kind === "layer_edits") {
          const { frameId, operations } = redo;
          if (Object.values(data.bindings).some((b) => b.source === frameId)||data.instances?.some(i=>i.source===frameId)) {
            const result = applyLayerEditsOptimistic(
              workRef.current,
              current.id,
              frameId,
              operations,
            );
            if (result.applied)
              sources =
                result.work.pages
                  .find((p) => p.id === current.id)
                  ?.frames.filter((f) => f.id === frameId) ?? [];
          }
        } else if (redo.kind === "frames" && !redo.removeFrameIds?.length) {
          sources = (redo.frames ?? []).filter((f) =>
            current.frames.some(
              (old) => old.id === f.id && old.layers !== f.layers,
            ),
          );
        }
        if (sources.length) {
          const linked = linkedEdits(
            current.frames,
            sources,
            data.bindings,
            data.instances,
          ).slice(sources.length);
          if (linked.length) {
            const updates = [
              ...(redo.kind === "frames" ? (redo.frames ?? []) : sources),
              ...linked,
            ];
            const prior = current.frames.filter((f) =>
              updates.some((n) => n.id === f.id),
            );
            if (prior.length === updates.length) {
              redo = {
                kind: "frames",
                frames: updates.map((f) => ({
                  ...f,
                  lastLayerEdit: undefined,
                })),
              };
              undo = { kind: "frames", frames: prior };
            }
          }
        }
      }
      if (studio) {
        const pageId = current.id;
        const prior = studioBefore(studioRef.current.data, studio);
        redo = {
          kind: "batch",
          actions: [redo, { kind: "studio", pageId, changes: studio }],
        };
        undo = {
          kind: "batch",
          actions: [undo, { kind: "studio", pageId, changes: prior }],
        };
      }
      await applyAction(redo);
      recordHistory({
        label,
        undo,
        redo,
        selectionBefore: before,
        selectionAfter,
      });
      setSelection(selectionAfter);
    },
    [
      applyAction,
      recordHistory,
      readOnly,
      setSelection,
      data.autoSync,
      data.instances,
      data.bindings,
    ],
  );

  const applyPageEntry = useCallback(
    async (action: Extract<CanvasHistoryAction, { kind: "pages" }>) => {
      const operations = invertPageOperations(
        workRef.current,
        action.operations,
      );
      await applyAction(action);
      return { kind: "pages", operations } as const;
    },
    [applyAction],
  );

  const undo = useCallback(async () => {
    const own = undoCanvasHistory(historyRef.current);
    const pages = undoCanvasHistory(pageHistoryRef.current);
    if (
      pages?.entry.undo.kind === "pages" &&
      (pages.entry.at ?? 0) > (own?.entry.at ?? -1)
    ) {
      const redo = await applyPageEntry(pages.entry.undo);
      const [entry, ...future] = pages.history.future;
      pageHistoryRef.current = {
        past: pages.history.past,
        future: [{ ...entry, redo }, ...future],
      };
      bumpHistory();
      return;
    }
    if (!own) return;
    await applyAction(own.entry.undo);
    historyRef.current = own.history;
    bumpHistory();
    setSelection(own.entry.selectionBefore);
  }, [applyAction, applyPageEntry, bumpHistory, setSelection]);

  const redo = useCallback(async () => {
    const own = redoCanvasHistory(historyRef.current);
    const pages = redoCanvasHistory(pageHistoryRef.current);
    if (
      pages?.entry.redo.kind === "pages" &&
      (pages.entry.at ?? 0) < (own?.entry.at ?? Infinity)
    ) {
      const undo = await applyPageEntry(pages.entry.redo);
      pageHistoryRef.current = {
        past: [...pages.history.past.slice(0, -1), { ...pages.entry, undo }],
        future: pages.history.future,
      };
      bumpHistory();
      return;
    }
    if (!own) return;
    await applyAction(own.entry.redo);
    historyRef.current = own.history;
    bumpHistory();
    setSelection(own.entry.selectionAfter);
  }, [applyAction, applyPageEntry, bumpHistory, setSelection]);

  const writeClipboardText = useCallback(async (text: string) => {
    memoryClipboardText = text;
    if (isTauri()) {
      try {
        await invoke("copy_text_to_clipboard", { text });
        return;
      } catch {
      }
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
    }
  }, []);

  const writeClipboardHtml = useCallback(async (html: string, text: string) => {
    memoryClipboardText = text;
    memoryClipboardHtml = html;
    if (!isTauri()) {
      try {
        if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": new Blob([html], { type: "text/html" }),
              "text/plain": new Blob([text], { type: "text/plain" }),
            }),
          ]);
          return;
        }
      } catch {
      }
    }
    await writeClipboardText(text);
  }, [writeClipboardText]);

  const clipboardPort = useMemo<CanvasClipboardPort>(
    () => ({
      async readText() {
        try {
          const text = await navigator.clipboard.readText();
          if (text) return text;
        } catch {
        }
        return memoryClipboardText;
      },
      writeText: writeClipboardText,
      async readHtml() {
        try {
          if (navigator.clipboard?.read) {
            const items = await navigator.clipboard.read();
            for (const item of items) {
              if (!item.types.includes("text/html")) continue;
              const html = await (await item.getType("text/html")).text();
              if (html) return html;
            }
          }
        } catch {
        }
        return memoryClipboardHtml;
      },
      writeHtml: writeClipboardHtml,
      async readImage() {
        try {
          if (navigator.clipboard?.read) {
            const items = await navigator.clipboard.read();
            for (const item of items) {
              const type = item.types.find((entry) => entry.startsWith("image/"));
              if (!type) continue;
              const blob = await item.getType(type);
              const extension = type.split("/")[1] || "png";
              return new File([blob], `pasted-image.${extension}`, { type });
            }
          }
        } catch {
        }
        return null;
      },
    }),
    [writeClipboardHtml, writeClipboardText],
  );

  const zoomIn = useCallback(() => cameraController.zoomBy(1.2), [cameraController]);
  const zoomOut = useCallback(() => cameraController.zoomBy(1 / 1.2), [cameraController]);
  const zoomFit = useCallback(
    () => cameraController.fit(framesRef.current),
    [cameraController],
  );
  const zoom100 = useCallback(() => cameraController.zoom100(), [cameraController]);

  const runCommand = useCallback(
    async (action: CanvasCommandId, arg?: number, opacity?: number) => {
      const ctx: CanvasCommandContext = {
        work: workRef.current,
        page: pageRef.current,
        selection: selectionRef.current,
        tool: toolRef.current,
        history: mergeCanvasHistories(historyRef.current, pageHistoryRef.current),
        clipboard: clipboardPort,
        layerRects: overlayRectsRef.current,
        createId: () => newCanvasId("layer"),
        execute,
        undo,
        redo,
        setSelection,
        setTool,
        zoomIn,
        zoomOut,
        zoomFit,
        zoom100,
        notify: (message) => pushCanvasToast(message, "info"),
        onError: reportError,
        ...commandHooksRef.current,
      };
      await runCanvasCommand(action, ctx, arg, opacity);
    },
    [
      clipboardPort,
      execute,
      redo,
      reportError,
      setSelection,
      setTool,
      undo,
      zoom100,
      zoomFit,
      zoomIn,
      zoomOut,
    ],
  );

  const commitText = useCallback(
    (frameId: string, blockId: string, runs: RichTextRun[], base: RichTextFormat) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const action = buildRichTextEditAction(frame, blockId, runs, base, () =>
        newCanvasId("layer"),
      );
      if (!action) return;
      void execute({
        label: "Edit text",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: action.selectionAfter,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const textEditing = useCanvasTextEditing({
    viewportRef,
    cameraRef,
    onCommit: commitText,
  });

  useCanvasAgentReveal({
    root: viewportRef,
    workId: work.id,
    pageId: page.id,
    frames: page.frames,
    cameraRef,
    fit: (list) => cameraController.fit(list),
    busy: () =>
      textEditing.editing !== null || commentDraft !== null || menu !== null,
  });

  const onFrameLayout = useCallback(
    (
      patches: CanvasFrameLayout[],
      selectionAfter: CanvasSelection,
      label: string,
    ) => {
      const action = buildLayoutAction(pageRef.current.frames, patches);
      if (!action) return;
      void execute({ label, redo: action.redo, undo: action.undo, selectionAfter }).catch(
        reportError,
      );
    },
    [execute, reportError],
  );

  const toggleGridVisible = useCallback(() => {
    setGridVisible((current) => {
      const next = !current;
      writeGridVisible(next);
      return next;
    });
  }, []);

  const createFrame = useCallback(
    async (rect: GestureRect, customTitle?: string): Promise<DesignFrame | null> => {
      if (readOnly) return null;
      const workId = workRef.current.id;
      const pageId = pageRef.current.id;
      const frameId = newCanvasId("frame");
      const title =
        customTitle?.trim() || `Frame ${pageRef.current.frames.length + 1}`;
      const width = Math.min(
        CANVAS_LIMITS.frameMaxWidth,
        Math.max(CANVAS_LIMITS.frameMinSize, Math.round(rect.width)),
      );
      const height = Math.min(
        CANVAS_LIMITS.frameMaxHeight,
        Math.max(CANVAS_LIMITS.frameMinSize, Math.round(rect.height)),
      );
      const x = Math.round(rect.x);
      const y = Math.round(rect.y);
      const placeholder: DesignFrame = {
        id: frameId,
        title,
        x,
        y,
        width,
        height,
        revision: 1,
        layers: { roots: [], nodes: [] },
      };
      const before = selectionRef.current;
      try {
        const result = await runCanvasWrite(
          workId,
          () =>
            canvasPutFrame({
              workId,
              pageId,
              frameId,
              title,
              x,
              y,
              width,
              height,
              html: "<div></div>",
            }),
          (response) => ({ revision: response.revision }),
          {
            optimistic: (current) => {
              const applied = applyFramesOptimistic(current, pageId, {
                frames: [placeholder],
              });
              return applied.applied ? applied.work : null;
            },
          },
        );
        const created = result.frame;
        const selectionAfter: CanvasSelection = {
          frameIds: [created.id],
          layerIds: [],
          activeFrameId: created.id,
        };
        recordHistory({
          label: "Add frame",
          redo: { kind: "frames", frames: [created] },
          undo: { kind: "frames", removeFrameIds: [created.id] },
          selectionBefore: before,
          selectionAfter,
        });
        setSelection(selectionAfter);
        return created;
      } catch (error) {
        reportError(error);
        return null;
      }
    },
    [readOnly, recordHistory, reportError, setSelection],
  );

  const presetFramePendingRef = useRef(false);
  const createPresetFrame = useCallback(
    (preset: Pick<CanvasFramePreset, "label" | "width" | "height">) => {
      if (readOnly || presetFramePendingRef.current) return;
      presetFramePendingRef.current = true;
      const pageId = pageRef.current.id;
      const existing = framesRef.current;
      const rect = placementForPresetFrame(
        existing,
        cameraRef.current,
        cameraController.viewportSize(),
        preset,
      );
      const matchingCount = existing.filter((frame) =>
        frame.title.startsWith(preset.label),
      ).length;
      const title =
        matchingCount > 0 ? `${preset.label} ${matchingCount + 1}` : preset.label;
      setTool("select");
      void createFrame(rect, title)
        .then((created) => {
          if (!created || pageRef.current.id !== pageId) return;
          cameraController.fit([created]);
        })
        .finally(() => {
          presetFramePendingRef.current = false;
        });
    },
    [cameraController, cameraRef, createFrame, readOnly, setTool],
  );

  const createLayer = useCallback(
    (kind: "rect" | "text", rect: GestureRect) => {
      if (readOnly) return;
      const pageNow = pageRef.current;
      const current = selectionRef.current;
      let frame = findFrame(pageNow, current.activeFrameId);
      if (!frame) {
        frame =
          hitFrameAt(pageNow.frames, {
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
          }) ?? pageNow.frames[0];
      }
      if (!frame) {
        pushCanvasToast("Add a frame before drawing layers", "info");
        return;
      }
      const rootId = newCanvasId("layer");
      const textId = newCanvasId("text");
      const x = Math.round(rect.x - frame.x);
      const y = Math.round(rect.y - frame.y);
      let tree: DesignLayerTree;
      if (kind === "rect") {
        const width = Math.max(4, Math.round(rect.width));
        const height = Math.max(4, Math.round(rect.height));
        tree = {
          roots: [rootId],
          nodes: [
            {
              type: "element",
              id: rootId,
              tag: "div",
              attributes: {
                style: `position: absolute; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px; background-color: rgba(99, 102, 241, 0.35); border: 1px solid rgba(99, 102, 241, 0.8); border-radius: 4px`,
              },
              children: [],
            },
          ],
        };
      } else {
        tree = {
          roots: [rootId],
          nodes: [
            {
              type: "element",
              id: rootId,
              tag: "div",
              attributes: {
                style: `position: absolute; left: ${x}px; top: ${y}px; color: #111827; font-family: system-ui, sans-serif; font-size: 16px; line-height: 1.4; white-space: nowrap`,
              },
              children: [textId],
            },
            { type: "text", id: textId, text: "Text" },
          ],
        };
      }
      const action = buildCreateLayerAction(frame, tree);
      const selectionAfter: CanvasSelection = {
        frameIds: [],
        layerIds: [rootId],
        activeFrameId: frame.id,
      };
      void execute({
        label: kind === "rect" ? "Add rectangle" : "Add text",
        redo: action.redo,
        undo: action.undo,
        selectionAfter,
      }).catch(reportError);
    },
    [execute, readOnly, reportError],
  );

  const onLayerMove = useCallback(
    (frameId: string, layerId: string, targetId: string, zone: LayerDropZone) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const action = buildMoveLayerAction(frame, layerId, targetId, zone);
      if (!action) return;
      void execute({
        label: "Move layer",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: { frameIds: [], layerIds: [layerId], activeFrameId: frameId },
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onLayerResize = useCallback(
    (frameId: string, layerId: string, width: number, height: number) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const action = buildStyleEditsAction(
        frame,
        new Map([[layerId, { width: `${width}px`, height: `${height}px` }]]),
      );
      if (!action) return;
      void execute({
        label: "Resize layer",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onLayerRotate = useCallback(
    (frameId: string, layerId: string, rotation: number) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") return;
      const changes = rotationStyleChanges(layer.attributes?.style, rotation);
      if (Object.keys(changes).length === 0) return;
      const action = buildStyleEditsAction(frame, new Map([[layerId, changes]]));
      if (!action) return;
      void execute({
        label: "Rotate layer",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onLayerSpacing = useCallback(
    (frameId: string, layerId: string, property: string, value: number) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") return;
      const style = parseInlineStyle(layer.attributes?.style);
      const changes: Record<string, string | null> = {};
      const pxValue = `${Math.round(value)}px`;
      if (property.startsWith("padding-") && style.padding !== undefined) {
        const parts = style.padding.trim().split(/\s+/).filter(Boolean);
        const expanded =
          parts.length === 1
            ? [parts[0], parts[0], parts[0], parts[0]]
            : parts.length === 2
              ? [parts[0], parts[1], parts[0], parts[1]]
              : parts.length === 3
                ? [parts[0], parts[1], parts[2], parts[1]]
                : [parts[0], parts[1], parts[2], parts[3]];
        const sides = ["top", "right", "bottom", "left"] as const;
        changes.padding = null;
        sides.forEach((side, index) => {
          if (style[`padding-${side}`] !== undefined) return;
          if (expanded[index]) changes[`padding-${side}`] = expanded[index];
        });
        changes[property] = pxValue;
      } else if (
        (property === "row-gap" || property === "column-gap") &&
        style.gap !== undefined
      ) {
        const parts = style.gap.trim().split(/\s+/).filter(Boolean);
        const rowGap = parts[0] ?? "";
        const columnGap = parts[1] ?? parts[0] ?? "";
        changes.gap = null;
        if (style["row-gap"] === undefined) changes["row-gap"] = rowGap;
        if (style["column-gap"] === undefined) changes["column-gap"] = columnGap;
        changes[property] = pxValue;
      } else {
        changes[property] = pxValue;
      }
      const action = buildStyleEditsAction(frame, new Map([[layerId, changes]]));
      if (!action) return;
      void execute({
        label: property.endsWith("gap") ? "Edit gap" : "Edit padding",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onHandleDoubleClick = useCallback(
    (
      frameId: string,
      layerId: string,
      axes: readonly ("width" | "height")[],
      fill: boolean,
    ) => {
      if (readOnly) return;
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") return;
      const changes: Record<string, string | null> = {};
      for (const axis of axes) changes[axis] = fill ? "100%" : "fit-content";
      if (Object.keys(changes).length === 0) return;
      const action = buildStyleEditsAction(frame, new Map([[layerId, changes]]));
      if (!action) return;
      void execute({
        label: fill ? "Fill parent" : "Fit content",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, readOnly, reportError],
  );

  const reorderLayers = useCallback(
    (direction: -1 | 1) => {
      const pageNow = pageRef.current;
      const current = selectionRef.current;
      const frame = findFrame(pageNow, current.activeFrameId);
      if (!frame || current.layerIds.length === 0) return;
      const operations = reorderLayerEdits(frame.layers, current.layerIds, direction);
      if (operations.length === 0) return;
      const undoOperations = operations.map((operation) => {
        if (operation.op !== "move") return operation;
        const location = layerLocation(frame.layers, operation.layerId);
        return {
          op: "move" as const,
          layerId: operation.layerId,
          parentId: location?.parentId ?? null,
          beforeId: location?.beforeId ?? null,
        };
      });
      void execute({
        label: direction < 0 ? "Move layer back" : "Move layer forward",
        redo: { kind: "layer_edits", frameId: frame.id, operations },
        undo: { kind: "layer_edits", frameId: frame.id, operations: undoOperations },
        selectionAfter: current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onRenameLayer = useCallback(
    (frameId: string, layerId: string, name: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") return;
      const existing = layer.attributes?.["data-name"]?.trim() ?? "";
      const next = name.trim();
      if (next === existing) return;
      if (!existing && next === layerLabel(layer)) return;
      const action = buildLayerAttributeAction(frame, layerId, {
        "data-name": next ? next : null,
      });
      if (!action) return;
      void execute({
        label: "Rename layer",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onToggleLayerVisibility = useCallback(
    (frameId: string, layerId: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") return;
      const hidden = isLayerHidden(layer);
      const action = buildLayerAttributeAction(frame, layerId, {
        hidden: hidden ? null : "",
      });
      if (!action) return;
      void execute({
        label: hidden ? "Show layer" : "Hide layer",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onToggleFrameHidden = useCallback(
    (frameId: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const hidden = frame.hidden === true;
      const action = buildLayoutAction(pageRef.current.frames, [
        { frameId, hidden: !hidden },
      ]);
      if (!action) return;
      void execute({
        label: hidden ? "Show frame" : "Hide frame",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onToggleFrameLocked = useCallback(
    (frameId: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const locked = frame.locked === true;
      const action = buildLayoutAction(pageRef.current.frames, [
        { frameId, locked: !locked },
      ]);
      if (!action) return;
      void execute({
        label: locked ? "Unlock frame" : "Lock frame",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const insertHtml = useCallback(
    async (html: string, placement: "default" | "on-top" | "replace") => {
      if (readOnly) return;
      const pageNow = pageRef.current;
      const current = selectionRef.current;
      const frame =
        findFrame(pageNow, current.activeFrameId) ??
        (current.frameIds[0] ? findFrame(pageNow, current.frameIds[0]) : undefined) ??
        pageNow.frames[0];
      if (!frame) {
        pushCanvasToast("Add a frame before pasting HTML", "info");
        return;
      }
      const selectedIds =
        current.activeFrameId === frame.id
          ? current.layerIds.filter((id) => Boolean(findLayer(frame.layers, id)))
          : [];
      let parentId: string | null = null;
      let beforeId: string | null = null;
      const replaceIds: string[] = [];
      if (placement === "replace" && selectedIds.length > 0) {
        const location = layerLocation(frame.layers, selectedIds[0]!);
        if (location) {
          parentId = location.parentId;
          beforeId = selectedIds[0]!;
          replaceIds.push(...selectedIds);
        }
      } else if (placement === "on-top" && selectedIds.length > 0) {
        parentId = layerLocation(frame.layers, selectedIds[0]!)?.parentId ?? null;
      } else if (placement === "default" && selectedIds.length > 0) {
        const selected = findLayer(frame.layers, selectedIds[0]!);
        parentId =
          selected?.type === "element" && layerHoldsLayers(selected)
            ? selected.id
            : (layerLocation(frame.layers, selectedIds[0]!)?.parentId ?? null);
      }
      const originals = replaceIds.flatMap((layerId) => {
        const location = layerLocation(frame.layers, layerId);
        if (!location) return [];
        return [
          {
            location,
            tree: extractLayerSubtrees(frame.layers, [layerId]),
          },
        ];
      });
      const operations: DesignLayerEdit[] = [
        { op: "insert_html", parentId, beforeId, html },
        ...replaceIds.map((layerId): DesignLayerEdit => ({ op: "delete", layerId })),
      ];
      const workId = workRef.current.id;
      const pageId = pageNow.id;
      try {
        const result = await runCanvasWrite(
          workId,
          () =>
            canvasEditLayers({
              workId,
              pageId,
              frameId: frame.id,
              mutationId: newCanvasId("mut"),
              operations,
            }),
          (response) => ({ revision: response.workRevision }),
        );
        const updatedPage = result.work.pages.find((entry) => entry.id === pageId) ?? pageNow;
        const updatedFrame = findFrame(updatedPage, frame.id) ?? frame;
        const createdRoots = createdRootsInOrder(
          updatedFrame.layers,
          result.createdNodeIds,
        );
        if (createdRoots.length === 0) return;
        const insertedTree = extractLayerSubtrees(updatedFrame.layers, createdRoots);
        const redoOps: DesignLayerEdit[] = [
          {
            op: "insert_layers",
            parentId,
            beforeId,
            layers: insertedTree,
          },
          ...replaceIds.map((layerId): DesignLayerEdit => ({ op: "delete", layerId })),
        ];
        const undoOps: DesignLayerEdit[] = [
          ...createdRoots.map((layerId): DesignLayerEdit => ({ op: "delete", layerId })),
          ...[...originals].reverse().flatMap((entry) => [
            {
              op: "insert_layers" as const,
              parentId: entry.location.parentId,
              beforeId: entry.location.beforeId,
              layers: entry.tree,
            },
          ]),
        ];
        const selectionAfter: CanvasSelection = {
          frameIds: [],
          layerIds: createdRoots,
          activeFrameId: frame.id,
        };
        recordHistory({
          label:
            placement === "on-top"
              ? "Paste HTML on top"
              : placement === "replace"
                ? "Paste HTML to replace"
                : "Paste HTML",
          undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
          redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
          selectionBefore: current,
          selectionAfter,
        });
        setSelection(selectionAfter);
      } catch (error) {
        reportError(error);
      }
    },
    [readOnly, recordHistory, reportError, setSelection],
  );

  const startLayerRename = useCallback((layerId: string) => {
    setSideTab("layers");
    setRenamingLayerId(layerId);
  }, []);

  const endLayerRename = useCallback(() => {
    setRenamingLayerId(null);
    try {
      viewportRef.current?.focus({ preventScroll: true });
    } catch {
    }
  }, []);

  const onRenameFrame = useCallback(
    (frameId: string, title: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const next = title.trim();
      if (!next || next === frame.title) return;
      const action = buildLayoutAction(pageRef.current.frames, [
        { frameId, title: next },
      ]);
      if (!action) return;
      void execute({
        label: "Rename frame",
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const endFrameRename = useCallback(() => {
    setRenamingFrame(null);
    try {
      viewportRef.current?.focus({ preventScroll: true });
    } catch {
    }
  }, []);

  const focusLayer = useCallback(
    (frameId: string, layerId: string) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const measured = overlayRectsRef.current.find(
        (entry) => entry.frameId === frameId && entry.layerId === layerId,
      );
      const rect = measured?.rect ?? {
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      };
      cameraController.fit([
        {
          x: rect.x,
          y: rect.y,
          width: Math.max(1, rect.width),
          height: Math.max(1, rect.height),
          hidden: false,
        },
      ]);
    },
    [cameraController],
  );

  const showHiddenComments = useCallback(() => {
    if (!commentsHiddenRef.current) return;
    commentsHiddenRef.current = false;
    setCommentsHidden(false);
    pushCanvasToast("Comments shown", "info");
  }, []);

  const placeComment = useCallback(
    (frameId: string, world: PinPoint, layerId: string | null) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      showHiddenComments();
      const local = clampPointToFrame(frame, {
        x: world.x - frame.x,
        y: world.y - frame.y,
      });
      const anchored =
        layerId && findLayer(frame.layers, layerId) ? layerId : null;
      setCommentDraft({
        frameId,
        x: Math.round(local.x * 100) / 100,
        y: Math.round(local.y * 100) / 100,
        layerId: anchored,
      });
      setActiveThreadId(null);
      setSideTab("comments");
    },
    [showHiddenComments],
  );

  const runCommentOperation = useCallback(
    async (operation: CanvasCommentOperation, targetPageId?: string): Promise<boolean> => {
      if (readOnly) return false;
      const workId = workRef.current.id;
      const pageId = targetPageId ?? pageRef.current.id;
      try {
        await runCanvasWrite(
          workId,
          () => canvasChangeComments({ workId, pageId, operation }),
          (result) => ({ revision: result.revision }),
          {
            optimistic: (current) => {
              const applied = applyCommentOperationOptimistic(
                current,
                pageId,
                operation,
              );
              return applied.applied ? applied.work : null;
            },
          },
        );
        return true;
      } catch (error) {
        reportError(error);
        return false;
      }
    },
    [readOnly, reportError],
  );

  const onCreateComment = useCallback(
    (draft: CommentDraft, text: string) => {
      const threadId = newCanvasId("thread");
      const operation = buildCreateCommentOperation({
        threadId,
        messageId: newCanvasId("msg"),
        frameId: draft.frameId,
        layerId: draft.layerId,
        x: draft.x,
        y: draft.y,
        text,
      });
      setCommentDraft(null);
      setActiveThreadId(threadId);
      setSideTab("comments");
      void runCommentOperation(operation);
    },
    [runCommentOperation],
  );

  const onReplyComment = useCallback(
    (threadId: string, text: string) => {
      void runCommentOperation(
        buildReplyCommentOperation({
          threadId,
          messageId: newCanvasId("msg"),
          text,
        }),
      );
    },
    [runCommentOperation],
  );

  const onEditComment = useCallback(
    (threadId: string, messageId: string, text: string) => {
      void runCommentOperation(
        buildEditCommentOperation({ threadId, messageId, text }),
      );
    },
    [runCommentOperation],
  );

  const onDeleteComment = useCallback(
    (threadId: string, messageId?: string) => {
      if (!messageId && activeThreadIdRef.current === threadId) {
        setActiveThreadId(null);
      }
      void runCommentOperation(
        buildDeleteCommentOperation(threadId, messageId ?? null),
      );
    },
    [runCommentOperation],
  );

  const onResolveComment = useCallback(
    (threadId: string, resolved: boolean) => {
      void runCommentOperation(buildResolveCommentOperation(threadId, resolved)).then(
        (saved) => {
          if (!saved || !resolved) return;
          pushCanvasToast("Comment resolved", "info", {
            durationMs: 8000,
            action: {
              label: "Undo",
              onClick: () => {
                void runCommentOperation(
                  buildResolveCommentOperation(threadId, false),
                );
              },
            },
          });
        },
      );
    },
    [runCommentOperation],
  );

  const onSelectCommentThread = useCallback(
    (threadId: string | null) => {
      setActiveThreadId(threadId);
      if (!threadId) return;
      setSideTab("comments");
      showHiddenComments();
      const thread = pageRef.current.comments.find((entry) => entry.id === threadId);
      if (thread && threadIsUnread(thread)) {
        void runCommentOperation(buildMarkReadOperation(threadId));
      }
    },
    [runCommentOperation, showHiddenComments],
  );

  const onOpenPageThread = useCallback(
    (targetPageId: string, threadId: string) => {
      if (targetPageId !== pageRef.current.id) {
        onSelectPage?.(targetPageId);
      }
      setActiveThreadId(threadId);
      setSideTab("comments");
      showHiddenComments();
      const targetPage = workRef.current.pages.find(
        (entry) => entry.id === targetPageId,
      );
      const thread = targetPage?.comments.find((entry) => entry.id === threadId);
      if (thread && threadIsUnread(thread)) {
        void runCommentOperation(buildMarkReadOperation(threadId), targetPageId);
      }
    },
    [onSelectPage, runCommentOperation, showHiddenComments],
  );

  const onMoveComment = useCallback(
    (threadId: string, point: PinPoint) => {
      void runCommentOperation(
        buildMoveCommentOperation({
          threadId,
          x: Math.round(point.x),
          y: Math.round(point.y),
          layerId: null,
        }),
      );
    },
    [runCommentOperation],
  );

  const onAskAgent = useCallback(
    (thread: CanvasCommentThread) => {
      const frame = findFrame(pageRef.current, thread.frameId) ?? null;
      const prompt = commentAgentPromptFor(thread, workRef.current.title, frame);
      if (askAgentPromptRef.current) {
        askAgentPromptRef.current(prompt);
        return;
      }
      const sessionId = askAgentSessionIdRef.current;
      if (sessionId) {
        setComposerDraft(sessionId, prompt);
        pushCanvasToast("Comment added to the composer draft", "info");
        return;
      }
      void writeClipboardText(prompt).then(() =>
        pushCanvasToast("Comment prompt copied — paste it into the chat", "info"),
      );
    },
    [writeClipboardText],
  );

  const onSendChat = useCallback(
    (text: string) => {
      const prompt = text.trim();
      if (!prompt) return;
      if (askAgentPromptRef.current) {
        askAgentPromptRef.current(prompt);
        return;
      }
      const sessionId = askAgentSessionIdRef.current;
      if (sessionId) {
        setComposerDraft(sessionId, prompt);
        pushCanvasToast("Message added to the composer draft", "info");
        return;
      }
      void writeClipboardText(prompt).then(() =>
        pushCanvasToast("Message copied — paste it into the chat", "info"),
      );
    },
    [writeClipboardText],
  );

  const onApplyStyles = useCallback(
    (changesByLayer: Map<string, Record<string, string | null>>, label: string) => {
      const frame = findFrame(pageRef.current, selectionRef.current.activeFrameId);
      if (!frame) return;
      const action = buildStyleEditsAction(frame, changesByLayer);
      if (!action) return;
      void execute({
        label,
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const onApplyFrameStyles = useCallback(
    (changes: Record<string, string | null>, label: string) => {
      const frame = findFrame(pageRef.current, selectionRef.current.activeFrameId);
      if (!frame) return;
      const action = buildFrameStyleEditAction(frame, changes);
      if (!action) return;
      void execute({
        label,
        redo: action.redo,
        undo: action.undo,
        selectionAfter: selectionRef.current,
      }).catch(reportError);
    },
    [execute, reportError],
  );

  const inspectorRichText = useMemo<CanvasInspectorRichText>(() => {
    const editing = textEditing.editing;
    return {
      active: Boolean(editing),
      range:
        editing && editing.selectionEnd > editing.selectionStart
          ? richTextRangeState(
              editing.runs,
              editing.selectionStart,
              editing.selectionEnd,
            )
          : null,
      apply: (styles) => textEditing.applyStyle(styles),
      toggle: (format) => textEditing.toggleFormat(format),
    };
  }, [textEditing.editing, textEditing.applyStyle, textEditing.toggleFormat]);

  const onAddFont = useCallback(() => {
    fontInputRef.current?.click();
  }, []);

  const exportTarget = useMemo(() => {
    const active = findFrame(page, selection.activeFrameId);
    if (active && selection.layerIds.length === 1) {
      return { frame: active, layerId: selection.layerIds[0] };
    }
    if (active) return { frame: active, layerId: null };
    if (selection.frameIds.length === 1) {
      const frame = findFrame(page, selection.frameIds[0]);
      if (frame) return { frame, layerId: null };
    }
    return null;
  }, [page, selection]);

  const openExportDialog = useCallback(() => {
    if (exportTarget) {
      setExportDialog({ frameId: exportTarget.frame.id, layerId: exportTarget.layerId });
      return;
    }
    const first = pageRef.current.frames[0];
    if (first) setExportDialog({ frameId: first.id, layerId: null });
  }, [exportTarget]);

  useEffect(() => {
    registerExport?.(openExportDialog);
    return () => registerExport?.(null);
  }, [registerExport, openExportDialog]);

  const saveExportSettings = useCallback(
    async (next: Record<string, CanvasExportRow[]>) => {
      const workId = workRef.current.id;
      const pageId = pageRef.current.id;
      try {
        await runCanvasWrite(
          workId,
          () => canvasLayout({ workId, pageId, exportSettings: next }),
          (result) => ({ revision: result.revision }),
          {
            optimistic: (current) => {
              const applied = applyPageSettingsOptimistic(current, pageId, {
                exportSettings: next,
              });
              return applied.applied ? applied.work : null;
            },
          },
        );
      } catch (error) {
        reportError(error);
      }
    },
    [reportError],
  );

  const onChangeExportRows = useCallback(
    (rows: CanvasExportRow[]) => {
      if (!exportDialog) return;
      const key = exportDialog.layerId
        ? exportKeyForLayer(exportDialog.frameId, exportDialog.layerId)
        : exportKeyForFrame(exportDialog.frameId);
      const next = setExportRowsForKey(pageRef.current.exportSettings, key, rows);
      void saveExportSettings(next);
    },
    [exportDialog, saveExportSettings],
  );

  const onRunExport = useCallback(
    async (row: CanvasExportRow, index: number) => {
      if (!exportDialog || exportBusy) return;
      const frame = findFrame(pageRef.current, exportDialog.frameId);
      if (!frame) return;
      setExportBusy(`row:${index}`);
      try {
        const format = normalizeExportFormat(row.format) ?? "png";
        const size = rowExportSize(row);
        const dims = resolveExportDimensions(row, frame);
        const scale =
          format === "pdf"
            ? PDF_QUALITY_SETTINGS[normalizePdfQuality(row.quality)].scale
            : dims.scale;
        await downloadFrameExport({
          workId: workRef.current.id,
          frame,
          row,
          scale,
          size: format === "pdf" ? undefined : size,
          layerId: exportDialog.layerId,
        });
        const filename = exportFileName(
          frame.title || "Frame",
          rowExportSuffix(row),
          format,
        );
        pushCanvasToast(`Exported ${filename}`, "info");
      } catch (error) {
        reportError(error);
      } finally {
        setExportBusy(null);
      }
    },
    [exportBusy, exportDialog, reportError],
  );

  const combinedPdfNodes = useMemo(() => {
    const frames =
      selection.frameIds.length > 1
        ? page.frames.filter((frame) => selection.frameIds.includes(frame.id))
        : page.frames;
    return combinedPdfOrder(
      frames.map((frame) => ({
        frame,
        box: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      })),
    );
  }, [page.frames, selection.frameIds]);

  const onRunCombinedPdf = useCallback(async () => {
    if (exportBusy) return;
    const currentPage = pageRef.current;
    const frames =
      selection.frameIds.length > 1
        ? currentPage.frames.filter((frame) => selection.frameIds.includes(frame.id))
        : currentPage.frames;
    const ordered = combinedPdfOrder(
      frames.map((frame) => ({
        frame,
        box: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      })),
    ).map((node) => node.frame);
    if (ordered.length === 0) return;
    const quality = combinedPdfQuality(
      ordered.map((frame) => currentPage.exportSettings?.[exportKeyForFrame(frame.id)]),
    );
    setExportBusy("combined-pdf");
    try {
      const result = await downloadCombinedPdf({
        workId: workRef.current.id,
        frames: ordered,
        quality,
      });
      pushCanvasToast(`Exported ${result.filename}`, "info");
    } catch (error) {
      reportError(error);
    } finally {
      setExportBusy(null);
    }
  }, [exportBusy, reportError, selection.frameIds]);

  const onCopyPng = useCallback(async () => {
    if (!exportTarget || exportBusy) return;
    setExportBusy("copy-png");
    try {
      await copyFrameExportPng({
        workId: workRef.current.id,
        frame: exportTarget.frame,
        row: { format: "png" },
        scale: 1,
        layerId: exportTarget.layerId,
      });
      pushCanvasToast("Copied PNG to clipboard", "info");
    } catch (error) {
      reportError(error);
    } finally {
      setExportBusy(null);
    }
  }, [exportBusy, exportTarget, reportError]);

  const onCopyCode = useCallback(
    async (format: CanvasCodeFormat) => {
      if (!exportTarget) return;
      const workId = workRef.current.id;
      const pageId = pageRef.current.id;
      try {
        let code: string;
        try {
          const result = await canvasReadCode({
            workId,
            pageId,
            frameId: exportTarget.frame.id,
            format,
            layerId: exportTarget.layerId,
          });
          code = result.code;
        } catch {
          code = exportCanvasCode(
            exportTarget.frame,
            format,
            exportTarget.layerId,
            workRef.current.variables ?? [],
          );
        }
        await writeClipboardText(code);
        pushCanvasToast(
          format === "tailwind"
            ? "Copied React + Tailwind code"
            : "Copied React code",
          "info",
        );
      } catch (error) {
        reportError(error);
      }
    },
    [exportTarget, reportError, writeClipboardText],
  );

  const onSetVariables = useCallback(
    async (variables: CanvasVariable[]) => {
      if (readOnly) return;
      const workId = workRef.current.id;
      try {
        await runCanvasWrite(
          workId,
          async () => {
            const payload = await canvasSetVariables({ workId, variables });
            if (!payload.work) {
              throw new Error("Canvas work was not returned");
            }
            return { ...payload, work: payload.work };
          },
          (result) => ({
            revision: result.revision,
            readOnly: result.readOnly,
          }),
          {
            optimistic: (current) => ({ ...current, variables }),
          },
        );
      } catch (error) {
        reportError(error);
      }
    },
    [readOnly, reportError],
  );

  const importImageAsset = useCallback(
    async (file: File) => {
      if (readOnly) return null;
      const validation = validateImageFile(file);
      if (!validation.ok || !validation.mimeType) {
        pushCanvasToast(validation.error ?? "Unsupported image", "error");
        return null;
      }
      if (!canAddAssets(workRef.current, 1)) {
        pushCanvasToast(
          `At most ${CANVAS_LIMITS.assets} assets are allowed per canvas`,
          "error",
        );
        return null;
      }
      try {
        const mimeType = validation.mimeType;
        const dataBase64 = await readBlobAsBase64(file);
        const dims = await loadImageDimensions(imageDataUrl(mimeType, dataBase64));
        const id = newCanvasId("asset");
        const name = (file.name || "Image").slice(0, MAX_ASSET_NAME_CHARS);
        const workId = workRef.current.id;
        const asset: CanvasAsset = {
          id,
          sha256: "",
          mimeType,
          name,
          width: dims.width,
          height: dims.height,
          sizeBytes: file.size,
        };
        await runCanvasWrite(
          workId,
          () =>
            canvasImportImage({
              workId,
              id,
              name,
              dataBase64,
              mimeType,
              width: dims.width,
              height: dims.height,
            }),
          (result) => ({ revision: result.revision }),
          {
            optimistic: (current) => withOptimisticAsset(current, asset),
          },
        );
        return { id, name, dims };
      } catch (error) {
        reportError(error);
        return null;
      }
    },
    [readOnly, reportError],
  );

  const importFillImage = useCallback(
    async (file: File) => {
      const before = selectionRef.current;
      const imported = await importImageAsset(file);
      if (!imported) return null;
      if (!sameSelection(before, selectionRef.current)) {
        pushCanvasToast("Selection changed before the image was ready", "info");
        return null;
      }
      return `vg-asset:${imported.id}`;
    },
    [importImageAsset],
  );

  const insertImageFile = useCallback(
    async (file: File, dropWorld?: { x: number; y: number }) => {
      const imported = await importImageAsset(file);
      if (!imported) return;
      const { id, name, dims } = imported;
      try {
        const pageNow = pageRef.current;
        const targetFrame =
          (dropWorld ? hitFrameAt(pageNow.frames, dropWorld) : null) ??
          findFrame(pageNow, selectionRef.current.activeFrameId) ??
          pageNow.frames[0];
        if (!targetFrame) {
          pushCanvasToast("Add a frame before inserting images", "info");
          return;
        }
        const fitScale = Math.min(
          1,
          (targetFrame.width * 0.8) / dims.width,
          (targetFrame.height * 0.8) / dims.height,
        );
        const width = Math.max(1, Math.round(dims.width * fitScale));
        const height = Math.max(1, Math.round(dims.height * fitScale));
        let x = Math.round((targetFrame.width - width) / 2);
        let y = Math.round((targetFrame.height - height) / 2);
        if (dropWorld) {
          const localX = dropWorld.x - targetFrame.x;
          const localY = dropWorld.y - targetFrame.y;
          x = Math.round(
            Math.min(
              Math.max(0, targetFrame.width - width),
              Math.max(0, localX - width / 2),
            ),
          );
          y = Math.round(
            Math.min(
              Math.max(0, targetFrame.height - height),
              Math.max(0, localY - height / 2),
            ),
          );
        }
        const { tree, rootIds } = buildImageLayerTree({
          assetId: id,
          name,
          x,
          y,
          width,
          height,
          fit: "contain",
          createId: () => newCanvasId("layer"),
        });
        const action = buildCreateLayerAction(targetFrame, tree);
        await execute({
          label: "Insert image",
          redo: action.redo,
          undo: action.undo,
          selectionAfter: {
            frameIds: [],
            layerIds: rootIds,
            activeFrameId: targetFrame.id,
          },
        });
      } catch (error) {
        reportError(error);
      }
    },
    [execute, importImageAsset, reportError],
  );
  insertImageRef.current = insertImageFile;

  const insertFontFile = useCallback(
    async (file: File) => {
      if (readOnly) return;
      const validation = validateFontFile(file);
      if (!validation.ok) {
        pushCanvasToast(validation.error ?? "Invalid font file", "error");
        return;
      }
      if (!canAddAssets(workRef.current, 1)) {
        pushCanvasToast(
          `At most ${CANVAS_LIMITS.assets} assets are allowed per canvas`,
          "error",
        );
        return;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!isWoff2Bytes(bytes)) {
          pushCanvasToast("Fonts must be WOFF2 files", "error");
          return;
        }
        const meta = guessFontMetaFromFileName(file.name);
        const id = newCanvasId("asset");
        const name = file.name.slice(0, MAX_ASSET_NAME_CHARS);
        const workId = workRef.current.id;
        const dataBase64 = bytesToBase64(bytes);
        const asset: CanvasAsset = {
          id,
          sha256: "",
          mimeType: "font/woff2",
          name,
          font: meta,
          sizeBytes: bytes.length,
        };
        const result = await runCanvasWrite(
          workId,
          () =>
            canvasAddFont({
              workId,
              id,
              family: meta.family,
              weight: meta.weight,
              style: meta.style,
              dataBase64,
              name,
            }),
          (response) => ({ revision: response.revision }),
          {
            optimistic: (current) => withOptimisticAsset(current, asset),
          },
        );
        pushCanvasToast(
          `Added font ${result.asset?.font?.family ?? meta.family}`,
          "info",
        );
      } catch (error) {
        reportError(error);
      }
    },
    [readOnly, reportError],
  );

  const onImageInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void insertImageFile(file);
    },
    [insertImageFile],
  );

  const onFontInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void insertFontFile(file);
    },
    [insertFontFile],
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as Element | null;
      if (
        target?.closest?.(
          "input, textarea, select, [contenteditable='true'], [data-canvas-text-editor]",
        )
      ) {
        return;
      }
      const files = Array.from(event.clipboardData?.files ?? []);
      const image = files.find(
        (file) => file.type.startsWith("image/") || mimeFromFileName(file.name),
      );
      if (!image) return;
      event.preventDefault();
      insertImageRef.current?.(image);
    };
    const onDragOver = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      if (types && Array.from(types).includes("Files")) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files ?? []);
      const image = files.find(
        (file) => file.type.startsWith("image/") || mimeFromFileName(file.name),
      );
      if (!image) return;
      event.preventDefault();
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const world = screenToWorld(cameraRef.current, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
      insertImageRef.current?.(image, world);
    };
    root.addEventListener("paste", onPaste);
    root.addEventListener("dragover", onDragOver);
    root.addEventListener("drop", onDrop);
    return () => {
      root.removeEventListener("paste", onPaste);
      root.removeEventListener("dragover", onDragOver);
      root.removeEventListener("drop", onDrop);
    };
  }, [cameraRef]);

  commandHooksRef.current = {
    zoomSelection: () => {
      const current = selectionRef.current;
      const frame = findFrame(pageRef.current, current.activeFrameId);
      const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
      if (frame && current.layerIds.length > 0) {
        const ids = new Set(current.layerIds);
        for (const entry of overlayRectsRef.current) {
          if (entry.frameId === frame.id && ids.has(entry.layerId)) {
            rects.push(entry.rect);
          }
        }
      }
      if (rects.length === 0) {
        for (const item of pageRef.current.frames) {
          if (item.hidden || !current.frameIds.includes(item.id)) continue;
          rects.push({ x: item.x, y: item.y, width: item.width, height: item.height });
        }
      }
      if (rects.length === 0) return;
      cameraController.fit(rects.map((rect) => ({ ...rect, hidden: false })), 4);
    },
    startRename: (layerId) => startLayerRename(layerId),
    startFrameRename: (frameId) => setRenamingFrame({ frameId, source: "canvas" }),
    startTextEdit: (frameId, layerId) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const info = flattenRichText(frame.layers, layerId);
      if (!info) return;
      const renderer = renderersRef.current.get(frameId);
      const element = renderer?.elementForLayer(info.blockId);
      if (!element) return;
      textEditing.start(frameId, layerId, info.blockId, info.base, info.runs, element);
    },
    goToPage: (direction) => {
      const pages = workRef.current.pages;
      if (pages.length < 2) return;
      const index = pages.findIndex((entry) => entry.id === pageRef.current.id);
      if (index < 0) return;
      const next = pages[(index + direction + pages.length) % pages.length];
      if (next) onSelectPage?.(next.id);
    },
    focusFrame: (frameId) => {
      const frame = findFrame(pageRef.current, frameId);
      if (frame) cameraController.fit([frame]);
    },
    setSideTab: (tab) => setSideTab(tab),
    collapseLayers: () => setLayersCollapseTick((value) => value + 1),
    toggleUi: () => {
      const next = !uiHiddenRef.current;
      uiHiddenRef.current = next;
      setUiHidden(next);
      if (next)
        pushCanvasToast(
          `Press . or ${formatShortcutKeys("Mod+\\")} to show the UI`,
          "info",
        );
    },
    toggleComments: () => {
      const next = !commentsHiddenRef.current;
      commentsHiddenRef.current = next;
      setCommentsHidden(next);
      pushCanvasToast(next ? "Comments hidden" : "Comments shown", "info");
    },
    openExport: openExportDialog,
    copyPng: onCopyPng,
    copyCode: (format) => onCopyCode(format === "tailwind" ? "tailwind" : "react_inline"),
    insertHtml,
    insertImage: (file) => insertImageFile(file),
    setCover: (frameId) => onSetCover?.(frameId),
    openLibrary: () => onOpenLibrary?.(),
  };

  const gestureCallbacks: CanvasGestureCallbacks = {
    getSelection: () => selectionRef.current,
    select: setSelection,
    getTool: () => toolRef.current,
    setTool,
    isSpaceHeld: () => spaceHeldRef.current,
    camera: () => cameraRef.current,
    cameraController: () => cameraController,
    frames: () => framesRef.current,
    rendererFor: (frameId) => renderersRef.current.get(frameId) ?? null,
    frameElement: (frameId) => frameElsRef.current.get(frameId) ?? null,
    gestureLayer: () => gestureLayerInstanceRef.current,
    onFrameLayout,
    onFrameCreate: (rect) => {
      void createFrame(rect);
    },
    onLayerCreate: createLayer,
    onLayerMove,
    onLayerResize,
    onLayerRotate,
    onLayerSpacing,
    onHandleDoubleClick,
    onStartTextEdit: (frameId, layerId, element) => {
      const frame = findFrame(pageRef.current, frameId);
      if (!frame) return;
      const info = flattenRichText(frame.layers, layerId);
      if (!info) return;
      const renderer = renderersRef.current.get(frameId);
      const blockElement = renderer?.elementForLayer(info.blockId) ?? element;
      textEditing.start(
        frameId,
        layerId,
        info.blockId,
        info.base,
        info.runs,
        blockElement,
      );
    },
    onCommentPlace: (frameId, world, layerId) => {
      placeComment(frameId, world, layerId);
    },
    onCommentMiss: () => {
      pushCanvasToast("Comments attach to a frame. Click inside one.", "info");
    },
    isReadOnly: () => readOnly,
    onHoverLayer: setHoveredLayerId,
  };
  const handlers = useCanvasGestures({ viewportRef, callbacks: gestureCallbacks });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const active = document.activeElement;
      const inside = active !== null && (active === root || root.contains(active));
      if (!inside) return;
      if (shortcutsOpenRef.current || event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      const viewport = viewportRef.current;
      const panContext =
        target === viewport ||
        active === viewport ||
        active === root ||
        active === document.body;
      if (event.key === " " && panContext && !isEditableShortcutTarget(target)) {
        spaceHeldRef.current = true;
        if (viewport) viewport.dataset.canvasSpaceHeld = "";
        event.preventDefault();
        return;
      }
      if (isEditableShortcutTarget(target)) return;
      const key = chord(event);
      const custom = Object.entries(data.shortcuts ?? {}).find(([, binding]) => binding === key);
      const match = custom
        ? { action: custom[0] as CanvasCommandId, step: undefined, opacity: undefined }
        : matchCanvasShortcut(event, { singleLayer: selectionRef.current.layerIds.length === 1 });
      if (!match || (!custom && data.shortcuts?.[match.action])) {
        opacityDigitRef.current = null;
        return;
      }
      event.preventDefault();
      if (match.action === "studio") return setStudio(true);
      if (match.action === "play") return setPlaying(selectionRef.current.activeFrameId??pageRef.current.frames.find(f=>!f.hidden)?.id);
      if (match.action === "review-states") return setReviewOpen(true);
      if (match.action === "shortcut-help") return setShortcutsOpen(true);
      if (match.action === "toggle-grid") return toggleGridVisible();
      if (match.action === "opacity" && match.opacity !== undefined) {
        const digit = match.opacity === 1 ? 0 : Math.round(match.opacity * 10);
        const now = Date.now();
        const pending = opacityDigitRef.current;
        let percent = digit === 0 ? 100 : digit * 10;
        if (pending && now - pending.at <= 600) {
          const combined = pending.digit * 10 + digit;
          if (combined > 0) percent = combined;
        }
        opacityDigitRef.current = { digit, at: now };
        void runCommand("opacity", digit, percent / 100);
        return;
      }
      opacityDigitRef.current = null;
      void runCommand(match.action, match.step, match.opacity);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") {
        spaceHeldRef.current = false;
        const viewport = viewportRef.current;
        if (viewport) delete viewport.dataset.canvasSpaceHeld;
      }
    };
    const onBlur = () => {
      spaceHeldRef.current = false;
      const viewport = viewportRef.current;
      if (viewport) delete viewport.dataset.canvasSpaceHeld;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [runCommand, toggleGridVisible, data.shortcuts]);

  const commandState = useMemo(
    () =>
      canvasCommandState({
        selection,
        history: mergeCanvasHistories(historyRef.current, pageHistoryRef.current),
        page,
      }),
    [selection, historyVersion, page],
  );
  const activeFrame = findFrame(page, selection.activeFrameId) ?? null;
  const history = mergeCanvasHistories(historyRef.current, pageHistoryRef.current);
  const undoLabel = nextUndoLabel(history);
  const redoLabel = nextRedoLabel(history);
  const mergedFontCatalog = useMemo(
    () => mergeFontCatalog(fontCatalog, work),
    [fontCatalog, work],
  );
  const commentCounts = useMemo(
    () => commentThreadCounts(page.comments),
    [page.comments],
  );
  const p3Supported = useMemo(() => supportsDisplayP3(), []);
  const [avifSupported, setAvifSupported] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void detectAvifExportSupport().then((supported) => {
      if (!cancelled) setAvifSupported(supported);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const exportDialogFrame = exportDialog
    ? (findFrame(page, exportDialog.frameId) ?? null)
    : null;
  const exportRows =
    exportDialog && exportDialogFrame
      ? exportDialog.layerId
        ? rowsForLayer(page.exportSettings, exportDialogFrame.id, exportDialog.layerId)
        : rowsForFrame(page.exportSettings, exportDialogFrame.id)
      : [];
  const exportLayerName =
    exportDialog?.layerId && exportDialogFrame
      ? (() => {
          const layer = findLayer(exportDialogFrame.layers, exportDialog.layerId);
          return layer ? layerLabel(layer) : null;
        })()
      : null;

  const closeMenu = useCallback(() => {
    setMenu(null);
    try {
      viewportRef.current?.focus({ preventScroll: true });
    } catch {
    }
  }, []);

  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const viewport = viewportRef.current;
      const root = rootRef.current;
      if (!viewport || !root) return;
      const viewportRect = viewport.getBoundingClientRect();
      const world = screenToWorld(cameraRef.current, {
        x: event.clientX - viewportRect.left,
        y: event.clientY - viewportRect.top,
      });
      const frame = hitFrameAt(pageRef.current.frames, world);
      let target: "layer" | "frame" | "canvas" = "canvas";
      let layerId: string | null = null;
      let layersAt: string[] = [];
      if (frame) {
        if (!frame.locked) {
          const renderer = renderersRef.current.get(frame.id);
          let hit: Element | null = null;
          try {
            hit =
              renderer?.shadow
                .elementFromPoint(event.clientX, event.clientY)
                ?.closest?.("[data-vc-layer]") ?? null;
          } catch {
            hit = null;
          }
          const rawHitId = hit?.getAttribute("data-vc-layer") ?? null;
          layerId = rawHitId
            ? resolveSelectionLayerId(frame.layers, rawHitId)
            : null;
          if (renderer) {
            const seen = new Set<string>();
            const addChain = (start: Element | null) => {
              let node: Element | null = start;
              while (node) {
                const rawId = node.getAttribute?.("data-vc-layer");
                const id = rawId
                  ? resolveSelectionLayerId(frame.layers, rawId)
                  : null;
                if (id && !seen.has(id)) {
                  seen.add(id);
                  layersAt.push(id);
                }
                node = node.parentElement;
              }
            };
            addChain(hit);
            try {
              for (const element of renderer.shadow.elementsFromPoint(
                event.clientX,
                event.clientY,
              )) {
                if (element.closest("[data-vc-layer]")) {
                  addChain(element.closest("[data-vc-layer]"));
                }
              }
            } catch {
            }
          }
        }
        const current = selectionRef.current;
        if (layerId) {
          target = "layer";
          if (
            current.activeFrameId !== frame.id ||
            !current.layerIds.includes(layerId)
          ) {
            setSelection(selectLayer(current, frame.id, layerId, false));
          }
        } else {
          target = "frame";
          if (!current.frameIds.includes(frame.id)) {
            setSelection(selectFrame(current, frame.id, false));
          }
        }
      }
      const rootRect = root.getBoundingClientRect();
      setMenu({
        x: Math.max(4, Math.min(event.clientX - rootRect.left, rootRect.width - 200)),
        y: Math.max(4, Math.min(event.clientY - rootRect.top, rootRect.height - 220)),
        target,
        frameId: frame?.id,
        layerId,
        ...(layersAt.length > 0 ? { layersAt } : {}),
        world: { x: world.x, y: world.y },
      });
    },
    [cameraRef, setSelection],
  );

  const contextEntries = useMemo<CanvasContextMenuEntry[]>(() => {
    if (!menu) return [];
    const run = (id: CanvasCommandId) => {
      closeMenu();
      void runCommand(id);
    };
    const addCommentEntry = (layerId: string | null): CanvasContextMenuEntry => ({
      id: "comment",
      label: "Add comment",
      onSelect: () => {
        const target = menu;
        closeMenu();
        if (target.frameId && target.world) {
          placeComment(target.frameId, target.world, layerId);
        }
      },
    });
    const separator = { separator: true as const, id: "separator" };
    const menuFrame = menu.frameId ? findFrame(page, menu.frameId) : undefined;
    const menuLayer =
      menuFrame && menu.layerId
        ? findLayer(menuFrame.layers, menu.layerId)
        : undefined;
    const menuLayerIsElement = menuLayer?.type === "element";
    const menuLayerHidden = menuLayer ? isLayerHidden(menuLayer) : false;
    const writable = !readOnly;
    const selectedLayerIds =
      menuFrame && selection.activeFrameId === menuFrame.id
        ? selection.layerIds.filter((id) => Boolean(findLayer(menuFrame.layers, id)))
        : [];
    const selectedLayers = menuFrame
      ? selectedLayerIds
          .map((id) => findLayer(menuFrame.layers, id))
          .filter((layer): layer is DesignLayer => Boolean(layer))
      : [];
    const flexed = selectedLayers.some((layer) => layerIsFlex(layer));
    const textTargets = menuFrame
      ? selectedLayers.length > 0
        ? selectedLayers.some((layer) =>
            layer.type === "text"
              ? true
              : layerHasTextDescendant(menuFrame.layers, layer),
          )
        : menuFrame.layers.nodes.some(
            (node) =>
              node.type === "element" &&
              layerHasTextDescendant(menuFrame.layers, node),
          )
      : false;
    const textEntries = (): CanvasContextMenuEntry[] => [
      { id: "text-bold", label: "Bold", keys: menuKeys("text-bold"), onSelect: () => run("text-bold") },
      { id: "text-italic", label: "Italic", keys: menuKeys("text-italic"), onSelect: () => run("text-italic") },
      {
        id: "text-underline",
        label: "Underline",
        keys: menuKeys("text-underline"),
        onSelect: () => run("text-underline"),
      },
      {
        id: "text-strikethrough",
        label: "Strikethrough",
        keys: menuKeys("text-strikethrough"),
        onSelect: () => run("text-strikethrough"),
      },
      separator,
      {
        id: "text-align-left",
        label: "Align left",
        keys: menuKeys("text-align-left"),
        onSelect: () => run("text-align-left"),
      },
      {
        id: "text-align-center",
        label: "Align centre",
        keys: menuKeys("text-align-center"),
        onSelect: () => run("text-align-center"),
      },
      {
        id: "text-align-right",
        label: "Align right",
        keys: menuKeys("text-align-right"),
        onSelect: () => run("text-align-right"),
      },
      {
        id: "text-align-justify",
        label: "Justify",
        keys: menuKeys("text-align-justify"),
        onSelect: () => run("text-align-justify"),
      },
    ];
    const copyAsEntries = (): CanvasContextMenuEntry[] => {
      const entries: CanvasContextMenuEntry[] = [
        {
          id: "copy-png",
          label: "PNG",
          keys: menuKeys("copy-png"),
          onSelect: () => run("copy-png"),
        },
      ];
      if (selectedLayerIds.length === 1 || menu.target === "frame") {
        entries.push(
          separator,
          {
            id: "copy-code-tailwind",
            label: "Tailwind",
            keys: menuKeys("copy-code-tailwind"),
            onSelect: () => run("copy-code-tailwind"),
          },
          {
            id: "copy-code-css",
            label: "React CSS",
            keys: menuKeys("copy-code-css"),
            onSelect: () => run("copy-code-css"),
          },
        );
      }
      return entries;
    };
    const pasteEntry = (): CanvasContextMenuEntry[] =>
      writable
        ? [
            {
              id: "paste",
              label: "Paste",
              submenu: [
                {
                  id: "paste",
                  label: "Paste",
                  keys: menuKeys("paste"),
                  onSelect: () => run("paste"),
                },
                {
                  id: "paste-on-top",
                  label: "Paste on top",
                  keys: menuKeys("paste-on-top"),
                  onSelect: () => run("paste-on-top"),
                },
                {
                  id: "paste-replace",
                  label: "Paste to replace",
                  keys: menuKeys("paste-replace"),
                  onSelect: () => run("paste-replace"),
                },
              ],
            },
          ]
        : [];
    if (menu.target === "layer") {
      const pickable = (menu.layersAt ?? []).filter((id) =>
        Boolean(menuFrame && findLayer(menuFrame.layers, id)),
      );
      const entries: CanvasContextMenuEntry[] = [];
      if (pickable.length > 1 && menuFrame) {
        entries.push({
          id: "select-layer",
          label: "Select layer…",
          submenu: pickable.map((id) => {
            const layer = findLayer(menuFrame.layers, id);
            return {
              id: `select-layer:${id}`,
              label: layer ? layerLabel(layer) : id,
              onSelect: () => {
                closeMenu();
                setSelection(selectLayer(selectionRef.current, menuFrame.id, id, false));
              },
            };
          }),
        });
      }
      if (writable && !menuFrame?.locked && menu.layerId && !paused) {
        entries.unshift({
          id: "ai-edit",
          label: "Edit with AI",
          onSelect: () => {
            closeMenu();
            setToolState("select");
            focusInline(n => n + 1);
          },
        });
      }
      if (writable && selectedLayerIds.length === 1) {
        entries.push({
          id: "rename",
          label: "Rename",
          keys: menuKeys("rename"),
          disabled: !menuLayerIsElement,
          onSelect: () => {
            const layerId = menu.layerId;
            closeMenu();
            if (layerId) startLayerRename(layerId);
          },
        });
      }
      if (entries.length > 0) entries.push(separator);
      entries.push({
        id: "copy",
        label: "Copy",
        keys: menuKeys("copy"),
        onSelect: () => run("copy"),
      });
      entries.push(...pasteEntry());
      if (writable) {
        entries.push({
          id: "duplicate",
          label: "Duplicate",
          keys: menuKeys("duplicate"),
          onSelect: () => run("duplicate"),
        });
      }
      if (selectedLayerIds.length > 0) {
        entries.push({
          id: "copy-as",
          label: "Copy as",
          submenu: copyAsEntries(),
        });
      }
      entries.push({
        id: "styles",
        label: "Styles",
        submenu: [
          {
            id: "copy-styles",
            label: "Copy styles",
            keys: menuKeys("copy-styles"),
            onSelect: () => run("copy-styles"),
          },
          ...(writable && canPasteCanvasStyles()
            ? [
                {
                  id: "paste-styles",
                  label: "Paste styles",
                  keys: menuKeys("paste-styles"),
                  onSelect: () => run("paste-styles"),
                },
              ]
            : []),
        ],
      });
      entries.push({
        id: "select",
        label: "Select",
        submenu: [
          ...(selectedLayerIds.length > 0
            ? [
                {
                  id: "select-parent",
                  label: "Select parent",
                  keys: menuKeys("select-parent"),
                  onSelect: () => run("select-parent"),
                },
              ]
            : []),
          {
            id: "select-children",
            label: "Select children",
            onSelect: () => run("select-children"),
          },
        ],
      });
      if (writable && selectedLayerIds.length > 0) {
        entries.push(
          separator,
          {
            id: "arrange",
            label: "Arrange",
            submenu: [
              {
                id: "front",
                label: "Bring to front",
                keys: menuKeys("front"),
                onSelect: () => run("front"),
              },
              {
                id: "forward",
                label: "Bring forward",
                keys: menuKeys("forward"),
                onSelect: () => run("forward"),
              },
              {
                id: "backward",
                label: "Send backward",
                keys: menuKeys("backward"),
                onSelect: () => run("backward"),
              },
              {
                id: "back",
                label: "Send to back",
                keys: menuKeys("back"),
                onSelect: () => run("back"),
              },
            ],
          },
        );
      }
      if (writable && textTargets) {
        entries.push(
          separator,
          { id: "adjust-text", label: "Adjust text", submenu: textEntries() },
        );
      }
      if (writable && selectedLayerIds.length > 0) {
        entries.push(
          separator,
          {
            id: "wrap-flex",
            label: "Wrap in frame",
            keys: menuKeys("wrap-flex"),
            onSelect: () => run("wrap-flex"),
          },
          {
            id: "ungroup",
            label: "Ungroup",
            keys: menuKeys("ungroup"),
            onSelect: () => run("ungroup"),
          },
          flexed
            ? {
                id: "remove-flex",
                label: "Remove flex",
                keys: menuKeys("remove-flex"),
                onSelect: () => run("remove-flex"),
              }
            : {
                id: "add-flex",
                label: "Add flex",
                keys: menuKeys("add-flex"),
                onSelect: () => run("add-flex"),
              },
          separator,
          {
            id: "toggle-visibility",
            label: menuLayerHidden ? "Show" : "Hide",
            keys: menuKeys("hide"),
            disabled: !menuLayerIsElement,
            onSelect: () => {
              const frameId = menu.frameId;
              const layerId = menu.layerId;
              closeMenu();
              if (frameId && layerId) onToggleLayerVisibility(frameId, layerId);
            },
          },
        );
      }
      entries.push(separator, {
        id: "export",
        label: "Export",
        keys: menuKeys("export"),
        onSelect: () => run("export"),
      });
      entries.push(separator, addCommentEntry(menu.layerId ?? null));
      entries.push(separator, {
        id: "deselect",
        label: "Deselect",
        keys: menuKeys("deselect"),
        onSelect: () => run("deselect"),
      });
      if (writable) {
        entries.push(separator, {
          id: "delete",
          label: "Delete",
          keys: menuKeys("delete"),
          onSelect: () => run("delete"),
        });
      }
      return entries;
    }
    if (menu.target === "frame") {
      const isCover =
        work.cover?.pageId === page.id && work.cover?.frameId === menu.frameId;
      const entries: CanvasContextMenuEntry[] = [];
      if (writable) {
        entries.push({
          id: "rename",
          label: "Rename",
          keys: menuKeys("rename"),
          onSelect: () => {
            const frameId = menu.frameId;
            closeMenu();
            if (frameId) setRenamingFrame({ frameId, source: "canvas" });
          },
        });
      }
      entries.push({
        id: "copy",
        label: "Copy",
        keys: menuKeys("copy"),
        onSelect: () => run("copy"),
      });
      entries.push(...pasteEntry());
      if (writable) {
        entries.push({
          id: "duplicate",
          label: "Duplicate",
          keys: menuKeys("duplicate"),
          onSelect: () => run("duplicate"),
        });
      }
      entries.push({
        id: "copy-as",
        label: "Copy as",
        submenu: copyAsEntries(),
      });
      if (writable && textTargets) {
        entries.push(
          separator,
          { id: "adjust-text", label: "Adjust text", submenu: textEntries() },
        );
      }
      entries.push(separator, {
        id: "export",
        label: "Export",
        keys: menuKeys("export"),
        onSelect: () => run("export"),
      });
      if (writable && onSetCover && menu.frameId) {
        entries.push({
          id: "cover",
          label: isCover ? "Remove cover" : "Use as cover",
          onSelect: () => {
            const frameId = menu.frameId;
            closeMenu();
            if (frameId) onSetCover(isCover ? null : frameId);
          },
        });
      }
      entries.push(separator, {
        id: "toggle-frame-visibility",
        label: menuFrame?.hidden ? "Show frame" : "Hide frame",
        onSelect: () => {
          const frameId = menu.frameId;
          closeMenu();
          if (frameId) onToggleFrameHidden(frameId);
        },
      });
      if (writable) {
        entries.push({
          id: "toggle-frame-lock",
          label: menuFrame?.locked ? "Unlock frame" : "Lock frame",
          keys: menuKeys("lock"),
          onSelect: () => {
            const frameId = menu.frameId;
            closeMenu();
            if (frameId) onToggleFrameLocked(frameId);
          },
        });
      }
      entries.push(separator, addCommentEntry(null));
      entries.push(separator, {
        id: "deselect",
        label: "Deselect",
        keys: menuKeys("deselect"),
        onSelect: () => run("deselect"),
      });
      if (writable) {
        entries.push(separator, {
          id: "delete",
          label: "Delete",
          keys: menuKeys("delete"),
          onSelect: () => run("delete"),
        });
      }
      return entries;
    }
    const emptyEntries: CanvasContextMenuEntry[] = [];
    if (writable) {
      emptyEntries.push({
        id: "paste",
        label: "Paste",
        keys: menuKeys("paste"),
        onSelect: () => run("paste"),
      });
    }
    if (page.frames.length > 0) {
      if (emptyEntries.length > 0) emptyEntries.push(separator);
      emptyEntries.push({
        id: "next-frame",
        label: "Go to frame",
        submenu: [
          {
            id: "next-frame",
            label: "Next frame",
            keys: menuKeys("next-frame"),
            onSelect: () => run("next-frame"),
          },
          {
            id: "prev-frame",
            label: "Previous frame",
            keys: menuKeys("prev-frame"),
            onSelect: () => run("prev-frame"),
          },
        ],
      });
    }
    if (emptyEntries.length > 0) emptyEntries.push(separator);
    emptyEntries.push({
      id: "toggle-ui",
      label: uiHidden ? "Show UI" : "Hide UI",
      keys: menuKeys("toggle-ui"),
      onSelect: () => run("toggle-ui"),
    });
    return emptyEntries;
  }, [
    menu,
    page,
    selection,
    work.cover,
    uiHidden,
    readOnly,
    onSetCover,
    closeMenu,
    runCommand,
    placeComment,
    startLayerRename,
    onToggleLayerVisibility,
    onToggleFrameHidden,
    onToggleFrameLocked,
    setSelection,
  ]);

  const commentPins =
    page.comments.length > 0 && !commentsHidden ? (
      <CanvasCommentPins
        frames={page.frames}
        threads={page.comments}
        layerBoxes={commentLayerBoxes}
        zoom={cameraController.camera.zoom}
        activeThreadId={activeThreadId}
        onSelect={onSelectCommentThread}
        onMove={onMoveComment}
      />
    ) : undefined;

  const showStudioFrame = (frame: DesignFrame, id?: string) => {
    setStudio(false);
    setSelection(
      id
        ? selectLayer(emptySelection(), frame.id, id)
        : selectFrame(emptySelection(), frame.id),
    );
    cameraController.fit([frame]);
  };
  const studioChange = async (
    label: string,
    next: DesignFrame[],
    studio?: Partial<StudioData>,
    background = false,
  ) => {
    if (readOnly || !next.length) return;
    const prior = page.frames.filter((f) => next.some((n) => n.id === f.id));
    const added = next
      .filter((n) => !prior.some((f) => f.id === n.id))
      .map((f) => f.id);
    if (page.frames.length + added.length > CANVAS_LIMITS.framesPerPage)
      throw new Error("This page is full.");
    if (next.some((f) => f.title.length > CANVAS_LIMITS.titleChars))
      throw new Error("Shorten the screen name first.");
    if (prior.some((f) => f.locked) && label !== "Toggle frame lock")
      throw new Error("Unlock the screen first.");
    await execute({
      label,
      studio,
      redo: {
        kind: "frames",
        frames: next.map((f) => ({ ...f, lastLayerEdit: undefined })),
      },
      undo: { kind: "frames", frames: prior, removeFrameIds: added },
      selectionAfter: background ? selectionRef.current : {
        frameIds: next.map((f) => f.id),
        layerIds: [],
        activeFrameId: next[0].id,
      },
    });
    if (!background) cameraController.fit(next);
  };
  const sourceSync = useCanvasSync({ scope: studioKey, frames: page.frames, disabled: readOnly || paused, apply: (label, frames) => studioChange(label, frames, undefined, true) });
  const studioCommand = (action: CanvasCommandId) => {
    setStudio(false);
    if (action === "studio") return setStudio(true);
    if (action === "play")
      return setPlaying(selection.activeFrameId ?? visibleFrames[0]?.id);
    if (action === "review-states") return setReviewOpen(true);
    if (action === "shortcut-help") return setShortcutsOpen(true);
    if (action === "toggle-grid") return toggleGridVisible();
    void runCommand(action);
  };
  const start = visibleFrames.find((f) => f.id === playing);
  const showState = (frame: DesignFrame) => {
    setReviewOpen(false);
    setSelection({
      frameIds: [frame.id],
      layerIds: [],
      activeFrameId: frame.id,
    });
    cameraController.fit([frame]);
  };
  const addStates = async (previews: DesignFrame[]) => {
    if (page.frames.length + previews.length > CANVAS_LIMITS.framesPerPage) {
      throw new Error(
        "Not enough space on this page. Add individual states or move frames to another page.",
      );
    }
    if (
      previews.some(
        (f) =>
          f.layers.nodes.length > CANVAS_LIMITS.layersPerFrame ||
          f.title.length > CANVAS_LIMITS.titleChars,
      )
    ) {
      throw new Error(
        "Shorten the screen title or reduce its layer count before adding this state.",
      );
    }
    const frames = cloneFramesForClipboard(previews, () =>
      newCanvasId("frame"),
    );
    const startX =
      Math.max(...page.frames.map((item) => item.x + item.width)) + 96;
    const columns = Math.ceil(Math.sqrt(frames.length));
    frames.forEach((frame, i) => {
      frame.x = startX + (i % columns) * (frame.width + 96);
      frame.y = previews[0].y + Math.floor(i / columns) * (frame.height + 96);
      frame.locked = false;
    });
    const frameIds = frames.map((frame) => frame.id);
    await execute({
      label: frames.length === 1 ? "Add state" : "Add states",
      redo: { kind: "frames", frames },
      undo: { kind: "frames", removeFrameIds: frameIds },
      selectionAfter: { frameIds, layerIds: [], activeFrameId: frames[0].id },
    });
    setReviewOpen(false);
    cameraController.fit(frames);
  };

  const shortcutGroups = useMemo(() => canvasShortcutGroups().map(group => ({
    ...group,
    shortcuts: group.shortcuts.map(entry => ({
      ...entry, keys: data.shortcuts?.[entry.action] ?? entry.keys,
    })),
  })), [data.shortcuts]);

  useEffect(() => {
    if (!shortcutsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setShortcutsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [shortcutsOpen]);

  return (
    <div
      ref={rootRef}
      data-canvas-editor
      data-canvas-page-fill={page.color ? "" : undefined}
      data-canvas-compact={compact ? "" : undefined}
      data-canvas-work-id={work.id}
      data-canvas-page-id={page.id}
      className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden text-content ${className ?? ""}`}
      style={{ backgroundColor: page.color ?? "var(--canvas-stage, var(--canvas-backdrop))" }}
      data-canvas-ui-hidden={uiHidden ? "" : undefined}
    >
      <CanvasDotGrid
        visible={gridVisible}
        editorRef={rootRef}
        viewportRef={viewportRef}
        subscribeFrame={cameraController.subscribeFrame}
        initialCamera={cameraController.camera}
        layoutKey={`${uiHidden ? "hidden" : "shown"}:${sideTab ?? "none"}:${inspectorOpen ? "inspector" : "none"}:${activePanel ?? "none"}:${compact ? "compact" : "full"}`}
      />
      {!uiHidden && sideTab ? (
        <CanvasSidePanel
          maxWidth={
            compact ? paneWidth - 20 : paneWidth - (inspectorOpen ? 616 : 350)
          }
          tab={sideTab}
          onTab={(next) => setSideTab(next)}
          onClose={() => setSideTab(null)}
          unreadComments={commentCounts.unread}
        >
          {sideTab === "layers" ? (
            <CanvasLayersPanel
              embedded
              workId={work.id}
              pageId={page.id}
              work={work}
              activePageId={page.id}
              onSelectPage={(next) => onSelectPage?.(next)}
              onChangePages={changePages}
              frame={activeFrame}
              frames={page.frames}
              selection={selection}
              onSelectFrame={(frameId) =>
                setSelection({
                  frameIds: [frameId],
                  layerIds: [],
                  activeFrameId: frameId,
                })
              }
              onSelectLayer={(frameId, layerId, additive) =>
                setSelection(
                  selectLayer(selectionRef.current, frameId, layerId, additive),
                )
              }
              onMoveLayer={(layerId, targetId, zone) => {
                if (activeFrame)
                  onLayerMove(activeFrame.id, layerId, targetId, zone);
              }}
              onReorder={reorderLayers}
              onDuplicate={() => void runCommand("duplicate")}
              onDelete={() => void runCommand("delete")}
              collapseSignal={layersCollapseTick}
              hoveredLayerId={hoveredLayerId}
              onHoverLayer={setHoveredLayerId}
              onFocusLayer={focusLayer}
              renamingFrameId={
                renamingFrame?.source === "layers"
                  ? renamingFrame.frameId
                  : null
              }
              onStartFrameRename={
                readOnly
                  ? undefined
                  : (frameId) => setRenamingFrame({ frameId, source: "layers" })
              }
              onEndFrameRename={endFrameRename}
              onRenameFrame={readOnly ? undefined : onRenameFrame}
              readOnly={readOnly}
              renamingLayerId={renamingLayerId}
              onStartRename={startLayerRename}
              onEndRename={endLayerRename}
              onRenameLayer={onRenameLayer}
              onToggleLayerVisibility={onToggleLayerVisibility}
              onToggleFrameHidden={onToggleFrameHidden}
              onToggleFrameLocked={onToggleFrameLocked}
            />
          ) : sideTab === "comments" ? (
            <CanvasCommentsPanel
              embedded
              workTitle={work.title}
              frames={page.frames}
              threads={page.comments}
              pages={work.pages}
              pageId={page.id}
              activeThreadId={activeThreadId}
              draft={commentDraft}
              readOnly={readOnly}
              onClose={() => setSideTab(null)}
              onSelectThread={onSelectCommentThread}
              onOpenPageThread={onOpenPageThread}
              onCreate={onCreateComment}
              onCancelDraft={() => setCommentDraft(null)}
              onReply={onReplyComment}
              onEditMessage={onEditComment}
              onDeleteMessage={onDeleteComment}
              onResolve={onResolveComment}
              onAskAgent={onAskAgent}
            />
          ) : (
            <CanvasChatPanel
              work={work}
              page={page}
              selection={selection}
              readOnly={readOnly}
              onSend={onSendChat}
            />
          )}
        </CanvasSidePanel>
      ) : null}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="@container/stage relative flex min-h-0 min-w-0 flex-1">
          {!uiHidden && data.map && (
            <CanvasMap
              frames={visibleFrames}
              open={showStudioFrame}
              sections={data.sections}
            />
          )}
          {paused && (
            <button
              className="absolute top-16 left-3 z-30 rounded-xl bg-background-base p-2 text-ui"
              onClick={() => void pause(false).catch(reportError)}
            >
              Resume writes
            </button>
          )}
          <CanvasViewport
            subscribeCamera={cameraController.subscribeFrame}
            wires={
              data.flow && (
                <CanvasWires
                  frames={visibleFrames}
                  links={wires}
                  active={selection.activeFrameId}
                  layer={selection.layerIds[0]}
                  rect={overlayRects[0]?.rect}
                  camera={cameraController.camera}
                  connect={readOnly ? undefined : connect}
                />
              )
            }
            workId={work.id}
            page={page}
            frames={page.frames}
            selection={selection}
            camera={cameraController.camera}
            overlayRects={overlayRects}
            spacingHandles={spacingHandles}
            altHeld={altHeld}
            hoveredLayerId={hoveredLayerId}
            coverFrameId={
              work.cover?.pageId === page.id ? work.cover.frameId : null
            }
            renamingFrameId={
              renamingFrame?.source === "canvas" ? renamingFrame.frameId : null
            }
            onSelectFrame={(frameId) =>
              setSelection(selectFrame(emptySelection(), frameId))
            }
            onStartFrameRename={
              readOnly
                ? undefined
                : (frameId) => setRenamingFrame({ frameId, source: "canvas" })
            }
            onEndFrameRename={endFrameRename}
            onRenameFrame={readOnly ? undefined : onRenameFrame}
            tool={tool}
            showEmptyHint={!readOnly && !uiHidden}
            readOnly={readOnly}
            viewportRef={viewportRef}
            worldRef={worldRef}
            gestureLayerRef={gestureLayerDomRef}
            handlers={handlers}
            onContextMenu={onContextMenu}
            registerRenderer={registerRenderer}
            registerElement={registerElement}
            onFrameRendered={onFrameRendered}
            editing={textEditing.editing}
            onTextChange={textEditing.update}
            onTextSelect={textEditing.setSelection}
            onTextToggleFormat={textEditing.toggleFormat}
            onTextCommit={textEditing.commit}
            onTextCancel={textEditing.cancel}
            onCreatePresetFrame={readOnly ? undefined : createPresetFrame}
            onOpenChat={readOnly ? undefined : () => setSideTab("chat")}
            pins={commentPins}
            agentRevealsRef={agentRevealsRef}
          />
          {tool === "select" && !uiHidden && !readOnly && !paused && !studio && !menu &&
            !textEditing.editing && activeFrame && !activeFrame.locked && selection.layerIds.length > 0 && (
              <CanvasInlineAI
                key={JSON.stringify([page.id, activeFrame.id, selection.layerIds])}
                frame={activeFrame}
                workId={work.id}
                pageId={page.id}
                ids={selection.layerIds}
                focus={inlineFocus}
                focusHandled={focusInline}
                renderers={renderersRef}
                viewport={viewportRef}
                ask={onSendChat}
                changeSelection={layerIds => {
                  setSelection({ frameIds: [], activeFrameId: activeFrame.id, layerIds });
                  focusInline(n => n + 1);
                }}
              />
            )}
          {!readOnly && (
            <CanvasProposal
              key={"review" + studioKey}
              workId={work.id}
              pageId={page.id}
              retry={onSendChat}
            />
          )}
          <CanvasLiveDraft
            frames={page.frames}
            key={studioKey}
            workId={work.id}
            pageId={page.id}
            paused={paused}
          />
          <CanvasAgentReveals
            workId={work.id}
            pageId={page.id}
            frames={page.frames}
            container={agentRevealsRef}
            renderersRef={renderersRef}
            frameElsRef={frameElsRef}
          />
          {!uiHidden ? (
            <CanvasToolbar
              tool={tool}
              onTool={setTool}
              canUndo={commandState.canUndo}
              canRedo={commandState.canRedo}
              undoLabel={undoLabel}
              redoLabel={redoLabel}
              onUndo={() => void runCommand("undo")}
              onRedo={() => void runCommand("redo")}
              zoom={cameraController.camera.zoom}
              onZoomChange={(zoom) => cameraController.zoomTo(zoom)}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onZoomFit={zoomFit}
              onZoom100={() => cameraController.zoom100()}
              onZoomSelection={
                selection.frameIds.length || selection.layerIds.length
                  ? () => void runCommand("zoom-selection")
                  : undefined
              }
              subscribeFrame={cameraController.subscribeFrame}
              layersOpen={layersOpen}
              onToggleLayers={() => setSideTab(layersOpen ? null : "layers")}
              inspectorOpen={inspectorOpen}
              onToggleInspector={() => {
                setActivePanel("inspector");
                setInspectorRequested(!inspectorOpen);
              }}
              commentsOpen={commentsOpen}
              onToggleComments={() =>
                setSideTab(commentsOpen ? null : "comments")
              }
              commentsHidden={commentsHidden}
              onToggleCommentsHidden={() => void runCommand("toggle-comments")}
              gridVisible={gridVisible}
              onToggleGrid={toggleGridVisible}
              onToggleUi={() => void runCommand("toggle-ui")}
              onStudio={()=>setStudio(true)}
              onReview={() => setReviewOpen(true)}
              shortcutsOpen={shortcutsOpen}
              onToggleShortcuts={() => setShortcutsOpen((open) => !open)}
              onCreatePresetFrame={readOnly ? undefined : createPresetFrame}
              unreadComments={commentCounts.unread}
              onInsertImage={
                readOnly ? undefined : () => imageInputRef.current?.click()
              }
              onOpenExport={exportTarget ? openExportDialog : undefined}
              disabled={readOnly}
            />
          ) : (
            <button
              type="button"
              data-canvas-show-ui-hint
              onClick={() => setUiHidden(false)}
              className="absolute right-3.5 top-3.5 z-20 flex h-7 items-center gap-1.5 rounded-full border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] px-2.5 text-[11px] font-medium text-content-muted shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md transition-colors hover:text-content"
            >
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-[var(--canvas-accent)]"
              />
              <span>Show UI</span>
              <kbd className="font-mono text-[10px] opacity-70">.</kbd>
            </button>
          )}
        </div>
      </div>
      {!uiHidden && inspectorOpen ? (
        <div
          data-canvas-inspector-column
          className="relative z-10 flex min-h-0 shrink-0 py-2.5 pr-2.5"
        >
          <CanvasInspector
            work={work}
            frame={activeFrame}
            selection={selection}
            readOnly={readOnly}
            layerRects={overlayRects}
            fontCatalog={mergedFontCatalog}
            richText={inspectorRichText}
            onApplyStyles={onApplyStyles}
            onApplyFrameStyles={onApplyFrameStyles}
            onAddFont={readOnly ? undefined : onAddFont}
            onImportImage={readOnly ? undefined : importFillImage}
            onOpenExport={openExportDialog}
            onCopyPng={() => void onCopyPng()}
            onCopyCode={(format) => void onCopyCode(format)}
            canExport={Boolean(exportTarget)}
            onSetVariables={(variables) => void onSetVariables(variables)}
            page={page}
            onSetPageColor={(color) =>
              void changePages({ op: "set_color", pageId: page.id, color })
            }
            onSetPageIcon={(icon) =>
              void changePages({ op: "set_icon", pageId: page.id, icon })
            }
          />
        </div>
      ) : null}

      {menu ? (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          entries={contextEntries}
          onClose={closeMenu}
        />
      ) : null}

      {exportDialog && exportDialogFrame ? (
        <CanvasExportDialog
          frame={exportDialogFrame}
          layerId={exportDialog.layerId}
          layerName={exportLayerName}
          rows={exportRows}
          busy={exportBusy}
          p3Supported={p3Supported}
          avifSupported={avifSupported}
          combinedPdfAvailable={combinedPdfNodes.length > 1}
          onChangeRows={onChangeExportRows}
          onExport={(row, index) => void onRunExport(row, index)}
          onExportCombinedPdf={() => void onRunCombinedPdf()}
          onCopyPng={() => void onCopyPng()}
          onClose={() => setExportDialog(null)}
          workspaceSection={
            <CanvasWorkspaceExportSection
              workId={work.id}
              pageId={page.id}
              frame={exportDialogFrame}
              layerId={exportDialog.layerId}
              sessionId={askAgentSessionId}
              hasVariables={(work.variables ?? []).length > 0}
            />
          }
        />
      ) : null}

      <input
        ref={imageInputRef}
        data-canvas-image-input
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={onImageInputChange}
      />
      <input
        ref={fontInputRef}
        data-canvas-font-input
        type="file"
        accept=".woff2,font/woff2"
        className="hidden"
        onChange={onFontInputChange}
      />

      {studio && (
        <CanvasStudio
          sync={sourceSync}
          key={studioKey}
          work={work}
          page={page}
          selection={selection}
          data={data}
          patch={patchStudio}
          readOnly={readOnly}
          close={() => setStudio(false)}
          play={(f) => {
            setStudio(false);
            setPlaying(f.id);
          }}
          show={showStudioFrame}
          change={studioChange}
          links={allWires}
          connect={connect}
          command={studioCommand}
          ask={onSendChat}
          comment={(frameId, text) =>
            runCommentOperation({
              op: "create",
              frameId,
              threadId: newCanvasId("thread"),
              messageId: newCanvasId("message"),
              x: 16,
              y: 16,
              text: "Review · " + text,
              author: "user",
            })
          }
          copy={writeClipboardText}
          exportCode={(frameId, layerId) =>
            setExportDialog({ frameId, layerId })
          }
          pause={pause}
          paused={paused}
        />
      )}
      {start && (
        <CanvasPrototype
          frames={allScreens}
          start={start}
          links={allWires}
          close={() => setPlaying(undefined)}
        />
      )}
      {reviewOpen && (
        <CanvasFlowReview
          wires={wires}
          workId={work.id}
          key={page.id}
          frames={page.frames}
          activeId={selection.activeFrameId}
          layerId={selection.layerIds[0]}
          onClose={() => setReviewOpen(false)}
          onShow={showState}
          onAdd={readOnly ? undefined : addStates}
        />
      )}

      {shortcutsOpen ? (
        <CanvasShortcutsDialog
          groups={shortcutGroups}
          onClose={() => setShortcutsOpen(false)}
        />
      ) : null}

      {toasts.length > 0 ? (
        <div
          data-canvas-toasts
          className="pointer-events-none absolute bottom-[68px] left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role={toast.tone === "error" ? "alert" : "status"}
              data-canvas-toast={toast.tone}
              className={`pointer-events-auto flex items-center gap-2 rounded-xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] px-3 py-1.5 text-[12px] shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md ${
                toast.tone === "error" ? "text-state-danger" : "text-content"
              }`}
            >
              <span
                aria-hidden
                className={`size-1.5 shrink-0 rounded-full ${
                  toast.tone === "error"
                    ? "bg-state-danger"
                    : "bg-[var(--canvas-accent)]"
                }`}
              />
              <span>{toast.message}</span>
              {toast.action ? (
                <button
                  type="button"
                  data-canvas-toast-action
                  onClick={() => {
                    const action = toast.action;
                    dismissCanvasToast(toast.id);
                    action?.onClick();
                  }}
                  className="shrink-0 rounded px-1 text-[12px] font-medium text-accent hover:bg-accent/10"
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
