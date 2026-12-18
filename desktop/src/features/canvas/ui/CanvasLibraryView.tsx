// Design Canvas library: Recent, Files and Archive sections, grid or list,
// search, folder breadcrumbs, work cards with their cover preview and menus
// (Open, Rename, Duplicate, Move to, Project, Archive or Restore), project
// filtering/linking, HTML/JSX import and confirmed permanent deletion.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  Check,
  DashboardSquare,
  FileImport,
  Folder,
  FolderPlus,
  ListBullet,
  LoaderCircle,
  MoreHorizontal,
  Palette,
  Plus,
  Search,
  Trash2,
  X,
} from "../../../shared/ui/icons";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { formatRelativeCompact } from "../../../shared/lib/relativeTime";
import { trackFeatureAction } from "../../telemetry/telemetry";
import {
  canvasCreate,
  canvasCreateFolder,
  canvasDelete,
  canvasDuplicate,
  canvasGet,
  canvasPutFrame,
  canvasUpdate,
} from "../model/canvasApi";
import { useWorkAgentActive } from "../model/canvasActivity";
import { newCanvasId } from "../model/canvasIds";
import {
  applyCanvasWorkSnapshot,
  refreshCanvasLibrary,
  useCanvasLibrary,
} from "../model/canvasStore";
import {
  canvasErrorMessage,
  type CanvasFolderSummary,
  type CanvasWorkSummary,
} from "../model/types";
import { CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { CanvasFramePreview } from "./CanvasFramePreview";
import {
  CanvasImportHtmlDialog,
  type CanvasImportHtmlValues,
} from "./CanvasImportHtmlDialog";
import { CanvasPane } from "./CanvasPane";

interface CanvasViewProps {
  tabbed?: boolean;
  active?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  /** Current project path; used to link canvases to and filter by project. */
  cwd?: string;
  onClose: () => void;
  onToggleSidebar?: () => void;
}

interface FolderCrumb {
  id: string;
  title: string;
}

const PAGE_SIZE = 50;
const VIEW_KEY = "vibegrid:canvas-library-view";
type Section = "recent" | "files" | "archive";
type View = "grid" | "list";
type Resource = CanvasWorkSummary | CanvasFolderSummary;

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

/** Short display name for a project path (`/work/alpha` -> `alpha`). */
function projectDisplayName(projectId: string): string {
  const trimmed = projectId.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? projectId;
}

function folderRowIndent(depth: number): CSSProperties {
  return { paddingLeft: 8 + depth * 12 };
}

function folderDescendants(
  folderId: string,
  folders: readonly CanvasFolderSummary[],
): Set<string> {
  const found = new Set([folderId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of folders)
      if (
        folder.folderId &&
        found.has(folder.folderId) &&
        !found.has(folder.id)
      ) {
        found.add(folder.id);
        grew = true;
      }
  }
  return found;
}

function folderTree(
  folders: readonly CanvasFolderSummary[],
): Array<{ folder: CanvasFolderSummary; depth: number }> {
  const byParent = new Map<string | null, CanvasFolderSummary[]>();
  for (const folder of folders) {
    const key = folder.folderId ?? null;
    const list = byParent.get(key) ?? [];
    list.push(folder);
    byParent.set(key, list);
  }
  const out: Array<{ folder: CanvasFolderSummary; depth: number }> = [];
  const listed = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    for (const folder of byParent.get(parent) ?? []) {
      if (listed.has(folder.id)) continue;
      listed.add(folder.id);
      out.push({ folder, depth });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  // Orphans (parent not in the list) still appear at the root.
  for (const folder of folders)
    if (!listed.has(folder.id)) {
      out.push({ folder, depth: 0 });
      listed.add(folder.id);
    }
  return out;
}

/* ------------------------------------------------------------------ menu */

type MenuEntry =
  | {
      kind: "item";
      id: string;
      label: string;
      icon?: ReactNode;
      disabled?: boolean;
      checked?: boolean;
      style?: CSSProperties;
      onSelect(): void;
    }
  | { kind: "separator"; id: string }
  | {
      kind: "submenu";
      id: string;
      label: string;
      icon?: ReactNode;
      disabled?: boolean;
      children: MenuEntry[];
    };

function LibraryMenu({
  x,
  y,
  label,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  entries: MenuEntry[];
  onClose(): void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLButtonElement>(
      "button[role='menuitem']:not([disabled])",
    );
    first?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target))
        return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const onBlur = () => onCloseRef.current();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const renderEntries = (list: MenuEntry[]) =>
    list.map((entry) => {
      if (entry.kind === "separator")
        return (
          <div key={entry.id} role="separator" className="my-1 h-px bg-stroke" />
        );
      if (entry.kind === "submenu") {
        const open = openSubmenu === entry.id;
        return (
          <div
            key={entry.id}
            className="relative"
            onMouseEnter={() => setOpenSubmenu(entry.id)}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              disabled={entry.disabled}
              data-canvas-menu-item={entry.id}
              onClick={() => setOpenSubmenu(entry.id)}
              className="flex h-8 w-full items-center justify-between gap-3 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none disabled:opacity-40"
            >
              <span className="flex min-w-0 items-center gap-2">
                {entry.icon}
                <span className="min-w-0 truncate">{entry.label}</span>
              </span>
              <span aria-hidden className="shrink-0 text-content-muted">
                ›
              </span>
            </button>
            {open ? (
              <div
                role="menu"
                className="absolute left-full top-0 z-40 min-w-48 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
              >
                {renderEntries(entry.children)}
              </div>
            ) : null}
          </div>
        );
      }
      return (
        <button
          key={entry.id}
          type="button"
          role={entry.checked !== undefined ? "menuitemradio" : "menuitem"}
          aria-checked={entry.checked}
          disabled={entry.disabled}
          data-canvas-menu-item={entry.id}
          style={entry.style}
          onClick={() => {
            onClose();
            entry.onSelect();
          }}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none disabled:opacity-40"
        >
          {entry.icon}
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          {entry.checked ? <Check className="size-3.5 shrink-0" /> : null}
        </button>
      );
    });

  return (
    <div
      ref={menuRef}
      data-canvas-library-menu
      role="menu"
      aria-label={label}
      className="fixed z-50 min-w-48 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
      style={{ left: x, top: y }}
    >
      {renderEntries(entries)}
    </div>
  );
}

/* --------------------------------------------------------------- dialogs */

function LibraryDialog({
  title,
  children,
  busy = false,
  saveLabel = "Save",
  onClose,
  onSave,
}: {
  title: string;
  children: ReactNode;
  busy?: boolean;
  saveLabel?: string;
  onClose(): void;
  onSave(): void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      data-canvas-resource-dialog
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onSave();
          }
        }}
        className="flex w-[380px] max-w-full flex-col gap-3 rounded-xl border border-stroke bg-surface p-4 text-content shadow-raised outline-none"
      >
        <div className="text-[13px] font-semibold text-content">{title}</div>
        {children}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            data-canvas-dialog-cancel
            disabled={busy}
            onClick={onClose}
            className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/10 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            data-canvas-dialog-save
            disabled={busy}
            onClick={onSave}
            className="h-7 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "Saving…" : saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function DialogField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
      <span>{label}</span>
      {children}
    </label>
  );
}

const FIELD_CLASS =
  "h-7 w-full rounded-md border border-stroke bg-transparent px-2 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent";

/* ---------------------------------------------------------------- preview */

function CanvasPreview({
  work,
  height,
}: {
  work: CanvasWorkSummary;
  height: number;
}) {
  if (work.coverFrame) {
    return (
      <div
        data-canvas-preview={work.id}
        aria-hidden="true"
        className="flex size-full items-center justify-center overflow-hidden bg-content/[.03]"
      >
        <CanvasFramePreview
          frame={work.coverFrame}
          workId={work.id}
          fitHeight={height}
          className="max-w-full"
        />
      </div>
    );
  }
  return (
    <div
      data-canvas-preview={work.id}
      aria-hidden="true"
      className="flex size-full items-center justify-center bg-content/[.03]"
    >
      <Palette
        className={
          height > 100 ? "size-8 text-content-muted" : "size-5 text-content-muted"
        }
        strokeWidth={1.5}
      />
    </div>
  );
}

function WorkAgentIndicator({ workId }: { workId: string }) {
  const active = useWorkAgentActive(workId);
  return <CanvasAgentIndicator active={active} scope="work" />;
}

function LibrarySkeleton({ view, label }: { view: View; label: string }) {
  const placeholders = ["1", "2", "3", "4", "5", "6"];
  const bar = "animate-pulse rounded bg-content/10";
  return (
    <div role="status" aria-label={label} data-canvas-library-loading="">
      {view === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(256px,1fr))] gap-6">
          {placeholders.map((key) => (
            <div
              key={key}
              className="rounded-lg border border-stroke bg-surface p-1"
            >
              <div className={`aspect-[256/168] w-full rounded-md ${bar}`} />
              <div className="flex flex-col gap-1.5 ps-2 pe-1.5 pt-2 pb-2">
                <div className={`h-3 w-2/3 ${bar}`} />
                <div className={`h-2.5 w-1/3 ${bar}`} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="-mx-2 flex flex-col">
          {placeholders.map((key) => (
            <div key={key} className="flex items-center gap-4 p-2">
              <div className={`aspect-[256/168] w-24 shrink-0 rounded-md ${bar}`} />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className={`h-3 w-1/3 ${bar}`} />
                <div className={`h-2.5 w-1/5 ${bar}`} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ view */

export function CanvasView({
  tabbed = false,
  active = true,
  besideRail = false,
  compactRail = false,
  cwd,
  onClose,
  onToggleSidebar,
}: CanvasViewProps) {
  const library = useCanvasLibrary();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [section, setSection] = useState<Section>("recent");
  const [view, setView] = useState<View>(readView);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [folderTrail, setFolderTrail] = useState<FolderCrumb[]>([]);
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: "work" | "folder"; title: string; folderId: string | null }
    | { kind: "rename"; resource: Resource; title: string }
    | null
  >(null);
  const [contextMenu, setContextMenu] = useState<{
    resource: Resource;
    x: number;
    y: number;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    id: string;
    title: string;
    kind: "work" | "folder";
  } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [archiveUndo, setArchiveUndo] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const archiveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const folderId =
    folderTrail.length > 0 ? folderTrail[folderTrail.length - 1].id : null;
  const archived = section === "archive";
  const searching = debouncedQuery !== "";
  const rootLabel = archived ? "Archive" : "Files";

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* A remembered layout is a convenience only. */
    }
  }, [view]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setOffset(0);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // The filter only targets the open project; drop it when that changes.
    if (projectFilter !== null && projectFilter !== cwd) setProjectFilter(null);
  }, [cwd, projectFilter]);

  useEffect(() => {
    void refreshCanvasLibrary({
      archived,
      ...(section === "files" && !searching && folderId ? { folderId } : {}),
      ...(section === "archive" && folderId ? { folderId } : {}),
      ...(projectFilter ? { projectId: projectFilter } : {}),
      ...(searching ? { search: debouncedQuery } : {}),
      limit: PAGE_SIZE,
      offset,
    });
  }, [
    archived,
    folderId,
    projectFilter,
    searching,
    debouncedQuery,
    offset,
    section,
  ]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable='true']")
      )
        return;
      if (contextMenu) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, contextMenu]);

  useEffect(
    () => () => {
      if (archiveTimer.current !== undefined) clearTimeout(archiveTimer.current);
    },
    [],
  );

  const result = library.result;
  const allFolders = result?.folders ?? [];
  const works = result?.works ?? [];
  const folderById = new Map(allFolders.map((folder) => [folder.id, folder]));
  const trail: CanvasFolderSummary[] = folderTrail.map(
    (crumb) =>
      folderById.get(crumb.id) ??
      ({
        kind: "folder",
        id: crumb.id,
        title: crumb.title,
        archived: archived,
        createdAt: 0,
        updatedAt: 0,
        revision: 0,
      } as CanvasFolderSummary),
  );
  const shownFolders =
    section === "recent" || searching
      ? []
      : allFolders.filter(
          (folder) =>
            (folder.folderId ?? null) === (folderId ?? null) ||
            (archived && folderId === null),
        );
  const shownWorks =
    section === "recent" || searching || (archived && folderId === null)
      ? works
      : works.filter((work) => (work.folderId ?? null) === (folderId ?? null));
  const loadingFirst = library.loading && !result;
  const errorText = actionError ?? library.error ?? null;

  const runAction = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setActionError(null);
    try {
      await action();
    } catch (error: unknown) {
      setActionError(canvasErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const goTo = (next: Section | null, nextFolder: FolderCrumb[] = []) => {
    if (next) setSection(next);
    setFolderTrail(nextFolder);
    setOffset(0);
  };

  const openFolder = (folder: CanvasFolderSummary) => {
    setFolderTrail((trailNow) => [
      ...trailNow,
      { id: folder.id, title: folder.title },
    ]);
    setOffset(0);
  };

  const openWork = (work: CanvasWorkSummary) => {
    setSelectedWorkId(work.id);
  };

  const refresh = useCallback(() => {
    void refreshCanvasLibrary();
  }, []);

  const onCreateCanvas = (title: string, folder: string | null) => {
    void runAction("new-work", async () => {
      const payload = await canvasCreate({
        id: newCanvasId(),
        title: title.trim() || "Untitled canvas",
        ...(folder ? { folderId: folder } : {}),
        ...(projectFilter ? { projectId: projectFilter } : {}),
      });
      if (payload.work) {
        applyCanvasWorkSnapshot(payload.work.id, payload.work, {
          revision: payload.revision,
          readOnly: payload.readOnly,
        });
        setSelectedWorkId(payload.work.id);
      }
      trackFeatureAction("canvas", "canvas_created");
      setDialog(null);
      await refreshCanvasLibrary();
    });
  };

  const onCreateFolder = (title: string, parentId: string | null) => {
    void runAction("new-folder", async () => {
      await canvasCreateFolder({
        id: newCanvasId("folder"),
        title: title.trim() || "New folder",
        ...(parentId ? { folderId: parentId } : {}),
      });
      setDialog(null);
      await refreshCanvasLibrary();
    });
  };

  const onDuplicate = (resource: Resource) => {
    void runAction(`duplicate-${resource.id}`, async () => {
      const kind = "kind" in resource ? "folder" : "work";
      const copy = await canvasDuplicate({
        id: resource.id,
        newId: newCanvasId(kind === "folder" ? "folder" : "canvas"),
      });
      if (copy.work) {
        applyCanvasWorkSnapshot(copy.work.id, copy.work, {
          revision: copy.revision,
        });
      }
      await refreshCanvasLibrary();
    });
  };

  const onRename = (resource: Resource, title: string) => {
    const next = title.trim();
    if (!next) return;
    void runAction(`rename-${resource.id}`, async () => {
      await canvasUpdate({ id: resource.id, title: next });
      setFolderTrail((current) =>
        current.map((crumb) =>
          crumb.id === resource.id ? { ...crumb, title: next } : crumb,
        ),
      );
      setDialog(null);
      await refreshCanvasLibrary();
    });
  };

  const onMove = (resource: Resource, targetFolderId: string | null) => {
    void runAction(`move-${resource.id}`, async () => {
      await canvasUpdate({ id: resource.id, folderId: targetFolderId });
      await refreshCanvasLibrary();
    });
  };

  const onSetProject = (work: CanvasWorkSummary, projectId: string | null) => {
    void runAction(`project-${work.id}`, async () => {
      await canvasUpdate({ id: work.id, projectId });
      await refreshCanvasLibrary();
    });
  };

  const onToggleArchive = (resource: Resource) => {
    const isArchived = resource.archivedAt != null;
    void runAction(`archive-${resource.id}`, async () => {
      await canvasUpdate({ id: resource.id, archived: !isArchived });
      if (!isArchived) {
        const message =
          "kind" in resource
            ? `Archived folder “${resource.title || "Untitled folder"}”`
            : `Archived canvas “${resource.title || "Untitled canvas"}”`;
        setArchiveUndo({ id: resource.id, message });
        if (archiveTimer.current !== undefined)
          clearTimeout(archiveTimer.current);
        archiveTimer.current = setTimeout(() => setArchiveUndo(null), 6000);
      } else {
        setArchiveUndo(null);
      }
      await refreshCanvasLibrary();
    });
  };

  const undoArchive = () => {
    const target = archiveUndo;
    if (!target) return;
    setArchiveUndo(null);
    void runAction(`undo-archive-${target.id}`, async () => {
      await canvasUpdate({ id: target.id, archived: false });
      await refreshCanvasLibrary();
    });
  };

  const onDeleteEntry = () => {
    const target = confirmDelete;
    if (!target) return;
    void runAction(`delete-${target.id}`, async () => {
      await canvasDelete(target.id);
      setConfirmDelete(null);
      await refreshCanvasLibrary();
    });
  };

  const onImportHtml = (values: CanvasImportHtmlValues) => {
    void runAction("import-html", async () => {
      setImportError(null);
      try {
        const selected = selectedWorkId;
        let workId: string;
        let pageId: string;
        if (selected) {
          const payload = await canvasGet(selected);
          if (!payload.work) throw new Error("Could not open the selected canvas");
          workId = payload.work.id;
          pageId = payload.work.pages[0]?.id ?? "page-1";
        } else {
          const created = await canvasCreate({
            id: newCanvasId(),
            title: values.title,
            ...(folderId ? { folderId } : {}),
            ...(projectFilter ? { projectId: projectFilter } : {}),
          });
          if (!created.work) throw new Error("Could not create a canvas");
          applyCanvasWorkSnapshot(created.work.id, created.work, {
            revision: created.revision,
            readOnly: created.readOnly,
          });
          workId = created.work.id;
          pageId = created.work.pages[0]?.id ?? "page-1";
        }
        const importResult = await canvasPutFrame({
          workId,
          pageId,
          title: values.title,
          html: values.html,
          ...(values.css ? { css: values.css } : {}),
        });
        applyCanvasWorkSnapshot(importResult.work.id, importResult.work, {
          revision: importResult.revision,
        });
        setSelectedWorkId(importResult.work.id);
        setImportOpen(false);
        const issues = [...(values.warnings ?? []), ...importResult.dropped];
        setImportNotice(
          issues.length > 0
            ? `Imported frame with ${issues.length} dropped item${
                issues.length === 1 ? "" : "s"
              }: ${issues.slice(0, 3).join("; ")}${
                issues.length > 3 ? "…" : ""
              }`
            : values.format === "jsx"
              ? "Imported JSX into a new frame"
              : "Imported HTML into a new frame",
        );
        trackFeatureAction("canvas", "canvas_imported");
        await refreshCanvasLibrary();
      } catch (error: unknown) {
        setImportError(canvasErrorMessage(error));
      }
    });
  };

  const openContextMenu = (resource: Resource) => (event: MouseEvent) => {
    event.preventDefault();
    setContextMenu({ resource, x: event.clientX, y: event.clientY });
  };

  const resourceMenu = (resource: Resource, x: number, y: number) => {
    const isFolder = "kind" in resource;
    const isArchived = resource.archivedAt != null;
    const blockedByFolder = archived && !resource.archivedAt;
    const blocked = isFolder
      ? folderDescendants(resource.id, allFolders)
      : new Set<string>();
    const destinations = folderTree(
      allFolders.filter(
        (folder) => !folder.archivedAt && !blocked.has(folder.id),
      ),
    );
    const entries: MenuEntry[] = [
      {
        kind: "item",
        id: "open",
        label: "Open",
        onSelect: () => {
          if (isFolder) openFolder(resource as CanvasFolderSummary);
          else openWork(resource as CanvasWorkSummary);
        },
      },
    ];
    if (!isArchived) {
      entries.push({
        kind: "item",
        id: "rename",
        label: "Rename",
        disabled: busy !== null,
        onSelect: () =>
          setDialog({ kind: "rename", resource, title: resource.title }),
      });
    }
    if (!isFolder) {
      entries.push({
        kind: "item",
        id: "duplicate",
        label: "Duplicate",
        disabled: busy !== null,
        onSelect: () => onDuplicate(resource),
      });
    }
    if (!isArchived) {
      entries.push({
        kind: "submenu",
        id: "move",
        label: "Move to",
        disabled: busy !== null,
        children: [
          {
            kind: "item",
            id: "move-files",
            label: "Files",
            icon: <Palette className="size-3.5 shrink-0 opacity-70" />,
            disabled: (resource.folderId ?? null) === null,
            onSelect: () => onMove(resource, null),
          },
          ...(destinations.length > 0
            ? [{ kind: "separator" as const, id: "move-sep" }]
            : []),
          ...destinations.map(({ folder, depth }) => ({
            kind: "item" as const,
            id: `move-${folder.id}`,
            label: folder.title,
            icon: <Folder className="size-3.5 shrink-0 opacity-70" />,
            disabled: (resource.folderId ?? null) === folder.id,
            style: depth > 0 ? folderRowIndent(depth) : undefined,
            onSelect: () => onMove(resource, folder.id),
          })),
        ],
      });
    }
    if (!isArchived && !isFolder) {
      const work = resource as CanvasWorkSummary;
      entries.push({
        kind: "submenu",
        id: "project",
        label: "Project",
        disabled: busy !== null,
        children: [
          {
            kind: "item",
            id: "project-standalone",
            label: "Standalone",
            checked: (work.projectId ?? null) === null,
            onSelect: () => onSetProject(work, null),
          },
          ...(cwd
            ? [
                {
                  kind: "item" as const,
                  id: "project-current",
                  label: projectDisplayName(cwd),
                  checked: work.projectId === cwd,
                  onSelect: () => onSetProject(work, cwd),
                },
              ]
            : []),
          ...(work.projectId && work.projectId !== cwd
            ? [
                {
                  kind: "item" as const,
                  id: "project-linked",
                  label: projectDisplayName(work.projectId),
                  checked: true,
                  onSelect: () => onSetProject(work, work.projectId ?? null),
                },
              ]
            : []),
        ],
      });
    }
    if (isArchived) {
      entries.push({
        kind: "item",
        id: "delete",
        label: "Delete permanently",
        icon: <Trash2 className="size-3.5 shrink-0" />,
        disabled: busy !== null || blockedByFolder,
        onSelect: () =>
          setConfirmDelete({
            id: resource.id,
            title:
              resource.title ||
              (isFolder ? "Untitled folder" : "Untitled canvas"),
            kind: isFolder ? "folder" : "work",
          }),
      });
    }
    entries.push({ kind: "separator", id: "sep-archive" });
    entries.push({
      kind: "item",
      id: isArchived ? "restore" : "archive",
      label: blockedByFolder
        ? "Restore folder first"
        : isArchived
          ? "Restore"
          : "Archive",
      disabled: busy !== null || blockedByFolder,
      onSelect: () => onToggleArchive(resource),
    });
    return (
      <LibraryMenu
        x={x}
        y={y}
        label={`Actions for ${resource.title || "Untitled"}`}
        entries={entries}
        onClose={() => setContextMenu(null)}
      />
    );
  };

  const openResourceMenu = (resource: Resource, event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu({
      resource,
      x: Math.max(8, Math.min(rect.right - 192, window.innerWidth - 200)),
      y: Math.min(rect.bottom + 4, window.innerHeight - 240),
    });
  };

  const updatedAt = (work: CanvasWorkSummary) => (
    <time
      dateTime={new Date(work.updatedAt).toISOString()}
      data-canvas-work-updated=""
      title={new Date(work.updatedAt).toLocaleString()}
      className="tabular-nums"
    >
      {formatRelativeCompact(work.updatedAt, Date.now())}
    </time>
  );

  const subtitle = (work: CanvasWorkSummary) => (
    <>
      {work.pageCount} {work.pageCount === 1 ? "page" : "pages"} ·{" "}
      {updatedAt(work)}
      {work.projectId ? (
        <span data-canvas-work-project={work.projectId}>
          {" "}
          · {projectDisplayName(work.projectId)}
        </span>
      ) : null}
    </>
  );

  const empty =
    result !== undefined && shownWorks.length === 0 && shownFolders.length === 0;
  const emptyTitle = searching
    ? `No results for “${debouncedQuery}”`
    : archived
      ? "No archived canvases"
      : section === "files" && folderId
        ? "This folder is empty"
        : projectFilter
          ? "No canvases linked to this project"
          : "No canvases yet";
  const emptyHint = searching
    ? null
    : archived
      ? null
      : projectFilter
        ? null
        : section === "files" && folderId
          ? "Create a canvas or move one here from its menu."
          : "Create a canvas to start a design.";

  const openCreateWork = () =>
    setDialog({
      kind: "work",
      title: "New canvas",
      folderId: section === "files" && !searching ? folderId : null,
    });
  const openCreateFolder = () =>
    setDialog({
      kind: "folder",
      title: "New folder",
      folderId: section === "files" && !searching ? folderId : null,
    });

  const renderFolderCard = (folder: CanvasFolderSummary) => (
    <div
      key={folder.id}
      data-canvas-folder={folder.id}
      className="group/folder-card h-12 rounded-lg border border-stroke bg-surface p-1"
      onContextMenu={openContextMenu(folder)}
    >
      <div className="flex h-full items-center gap-1 rounded-md pe-2 transition-colors group-hover/folder-card:bg-content/8">
        <button
          type="button"
          className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-md px-2 text-start text-[13px] font-medium outline-none focus-visible:ring-1 focus-visible:ring-accent"
          onClick={() => openFolder(folder)}
        >
          <Folder
            className="size-4 shrink-0 text-content-muted"
            strokeWidth={1.75}
          />
          <span className="truncate">{folder.title || "Untitled folder"}</span>
        </button>
        <button
          type="button"
          aria-label={`Actions for ${folder.title || "Untitled folder"}`}
          title="Actions"
          data-canvas-folder-menu={folder.id}
          onClick={(event) => openResourceMenu(folder, event)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );

  const renderWorkCard = (work: CanvasWorkSummary) => (
    <article
      key={work.id}
      data-canvas-work-card={work.id}
      className="group/work-card relative overflow-hidden rounded-lg border border-stroke bg-surface p-1"
      onContextMenu={openContextMenu(work)}
    >
      <button
        type="button"
        className="block aspect-[256/168] w-full overflow-hidden rounded-md text-start outline-none after:absolute after:inset-0 focus-visible:ring-1 focus-visible:ring-accent"
        onClick={() => openWork(work)}
        aria-label={`Open ${work.title || "Untitled canvas"}`}
      >
        <CanvasPreview work={work} height={168} />
      </button>
      <div className="mt-1 flex items-center gap-2 rounded-md ps-2 pe-1.5 pt-1 pb-1.5 transition-colors group-hover/work-card:bg-content/8">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="min-w-0 truncate text-[13px] font-medium">
              {work.title || "Untitled canvas"}
            </h2>
            <WorkAgentIndicator workId={work.id} />
          </div>
          <p className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-[11px] text-content-muted">
            {subtitle(work)}
          </p>
        </div>
        <button
          type="button"
          aria-label={`Actions for ${work.title || "Untitled canvas"}`}
          title="Actions"
          data-canvas-work-menu={work.id}
          onClick={(event) => openResourceMenu(work, event)}
          className="relative z-10 grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
      </div>
    </article>
  );

  const renderListRow = (resource: Resource) => {
    const isFolder = "kind" in resource;
    const work = isFolder ? null : (resource as CanvasWorkSummary);
    return (
      <li
        key={resource.id}
        {...(isFolder
          ? { "data-canvas-folder": resource.id }
          : { "data-canvas-work-card": resource.id })}
        className="flex items-center gap-4 rounded-md p-2 hover:bg-content/8"
        onContextMenu={openContextMenu(resource)}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-4 rounded-md text-start outline-none focus-visible:ring-1 focus-visible:ring-accent"
          onClick={() =>
            isFolder
              ? openFolder(resource as CanvasFolderSummary)
              : openWork(resource as CanvasWorkSummary)
          }
          aria-label={
            isFolder ? undefined : `Open ${resource.title || "Untitled canvas"}`
          }
        >
          <span className="flex aspect-[256/168] w-24 shrink-0 items-center justify-center overflow-hidden rounded-md bg-content/[.03]">
            {work ? (
              <CanvasPreview work={work} height={63} />
            ) : (
              <Folder
                className="size-4 text-content-muted"
                strokeWidth={1.75}
              />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="min-w-0 truncate text-[13px] font-medium">
                {resource.title ||
                  (isFolder ? "Untitled folder" : "Untitled canvas")}
              </span>
              {work ? <WorkAgentIndicator workId={work.id} /> : null}
            </span>
            {work ? (
              <span className="block truncate text-[11px] text-content-muted">
                {subtitle(work)}
              </span>
            ) : null}
          </span>
        </button>
        <button
          type="button"
          aria-label={`Actions for ${resource.title || "Untitled"}`}
          title="Actions"
          onClick={(event) => openResourceMenu(resource, event)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
      </li>
    );
  };

  const importNoticeBanner = importNotice ? (
    <div
      data-canvas-import-notice
      role="status"
      className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-md border border-stroke bg-content/[.03] px-2.5 py-2 text-[11px] text-content-muted"
    >
      <span className="min-w-0 flex-1">{importNotice}</span>
      <button
        type="button"
        aria-label="Dismiss import notice"
        onClick={() => setImportNotice(null)}
        className="shrink-0 rounded p-0.5 hover:bg-content/10"
      >
        <X className="size-3" strokeWidth={1.75} />
      </button>
    </div>
  ) : null;

  return (
    <div
      role="region"
      aria-label="Canvas"
      data-app-canvas
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {!tabbed ? (
        <div
          data-app-view-header
          className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {besideRail ? null : (
            <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
            <Palette
              className="size-3.5 shrink-0 text-content-muted"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate text-content">Canvas</span>
          </div>
          {IS_MAC ? null : <WindowControls />}
        </div>
      ) : null}

      {selectedWorkId ? (
        <div
          data-canvas-work-view
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {importNoticeBanner}
          <CanvasPane
            workId={selectedWorkId}
            onSelectWork={(next) => setSelectedWorkId(next)}
            onRefreshLibrary={refresh}
            onClose={() => setSelectedWorkId(null)}
            onImport={() => {
              setImportError(null);
              setImportOpen(true);
            }}
            className="min-h-0 flex-1"
          />
        </div>
      ) : (
        <div
          data-canvas-library
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-stroke px-4">
            <Palette className="size-5 shrink-0" strokeWidth={1.75} />
            <h1 className="text-[15px] font-medium">Canvas</h1>
            <div className="ms-auto flex items-center gap-2">
              <button
                type="button"
                aria-label="Import HTML or JSX"
                title="Import HTML or JSX"
                disabled={archived || busy === "import-html"}
                onClick={() => {
                  setImportError(null);
                  setImportOpen(true);
                }}
                className="grid h-7 w-7 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
              >
                <FileImport className="size-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="New canvas"
                disabled={archived || busy === "new-work"}
                onClick={openCreateWork}
                className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground hover:opacity-90 disabled:opacity-40"
              >
                {busy === "new-work" ? (
                  <LoaderCircle
                    className="size-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                ) : (
                  <Plus className="size-3.5" strokeWidth={1.75} />
                )}
                New
              </button>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col overflow-auto p-5 sm:p-8">
            <div className="mx-auto w-full max-w-6xl space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="tablist"
                  aria-label="Canvas library sections"
                  className="flex items-center gap-0.5 rounded-lg border border-stroke bg-content/[.03] p-0.5"
                >
                  {(
                    [
                      ["recent", "Recent"],
                      ["files", "Files"],
                      ["archive", "Archive"],
                    ] as const
                  ).map(([value, label]) => {
                    const selected = section === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        data-canvas-library-section={value}
                        onClick={() => goTo(value)}
                        className={`h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                          selected
                            ? "bg-content/10 text-content shadow-raised"
                            : "text-content-muted hover:text-content"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="ms-auto flex min-w-0 items-center gap-2">
                  <div className="relative flex h-7 w-56 max-w-full items-center">
                    <Search
                      className="pointer-events-none absolute left-2 size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search canvases"
                      aria-label="Search canvases"
                      spellCheck={false}
                      autoComplete="off"
                      className="h-7 w-full rounded-md border border-stroke bg-transparent pl-7 pr-2 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent"
                    />
                  </div>
                  <div
                    role="group"
                    aria-label="Canvas library layout"
                    className="flex shrink-0 items-center gap-0.5 rounded-lg border border-stroke bg-content/[.03] p-0.5"
                  >
                    <button
                      type="button"
                      aria-label="Grid view"
                      aria-pressed={view === "grid"}
                      onClick={() => setView("grid")}
                      className={`grid size-6 place-items-center rounded-md ${
                        view === "grid"
                          ? "bg-content/10 text-content"
                          : "text-content-muted hover:text-content"
                      }`}
                    >
                      <DashboardSquare
                        className="size-3.5"
                        strokeWidth={1.75}
                      />
                    </button>
                    <button
                      type="button"
                      aria-label="List view"
                      aria-pressed={view === "list"}
                      onClick={() => setView("list")}
                      className={`grid size-6 place-items-center rounded-md ${
                        view === "list"
                          ? "bg-content/10 text-content"
                          : "text-content-muted hover:text-content"
                      }`}
                    >
                      <ListBullet className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              </div>

              {cwd ? (
                <div
                  data-canvas-project-filter
                  role="group"
                  aria-label="Filter canvases by project"
                  className="flex flex-wrap items-center gap-1 text-[11px]"
                >
                  <span className="shrink-0 text-content-muted">Project</span>
                  <button
                    type="button"
                    aria-pressed={projectFilter === null}
                    onClick={() => setProjectFilter(null)}
                    className={`h-6 shrink-0 rounded-md px-2 font-medium ${
                      projectFilter === null
                        ? "bg-content/10 text-content"
                        : "text-content-muted hover:bg-content/8 hover:text-content"
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    aria-pressed={projectFilter === cwd}
                    title={cwd}
                    onClick={() => setProjectFilter(cwd)}
                    className={`h-6 min-w-0 truncate rounded-md px-2 font-medium ${
                      projectFilter === cwd
                        ? "bg-content/10 text-content"
                        : "text-content-muted hover:bg-content/8 hover:text-content"
                    }`}
                  >
                    {projectDisplayName(cwd)}
                  </button>
                </div>
              ) : null}

              {section !== "recent" && !searching ? (
                <div className="flex flex-wrap items-center gap-1">
                  <nav aria-label="Folder" className="flex items-center gap-1">
                    {[null, ...trail].map((folder, index) => {
                      const current = index === trail.length;
                      return (
                        <span
                          key={folder?.id ?? "root"}
                          className="flex items-center gap-1"
                        >
                          {index > 0 ? (
                            <span className="text-[11px] text-content-muted">
                              /
                            </span>
                          ) : null}
                          <button
                            type="button"
                            aria-current={current ? "page" : undefined}
                            onClick={() =>
                              goTo(
                                null,
                                index === 0
                                  ? []
                                  : folderTrail.slice(0, index),
                              )
                            }
                            className="h-7 rounded-md px-2 text-[12px] font-medium text-content hover:bg-content/8"
                          >
                            {folder?.title ?? rootLabel}
                          </button>
                        </span>
                      );
                    })}
                  </nav>
                  {folderTrail.length > 0 ? (
                    <button
                      type="button"
                      aria-label={`Actions for ${folderTrail[folderTrail.length - 1].title}`}
                      title="Actions"
                      onClick={(event) => {
                        const folder = trail[trail.length - 1];
                        if (folder) openResourceMenu(folder, event);
                      }}
                      className="grid size-7 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
                    >
                      <MoreHorizontal className="size-4" strokeWidth={1.75} />
                    </button>
                  ) : null}
                  {section === "files" ? (
                    <button
                      type="button"
                      aria-label="New folder"
                      disabled={busy === "new-folder"}
                      onClick={openCreateFolder}
                      className="ms-auto flex h-7 items-center gap-1.5 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/8 disabled:opacity-40"
                    >
                      <FolderPlus className="size-3.5" strokeWidth={1.75} />
                      New folder
                    </button>
                  ) : null}
                </div>
              ) : null}

              {importNoticeBanner}

              {errorText ? (
                <div
                  role="alert"
                  className="flex items-center gap-3 rounded-md border border-state-danger/30 bg-state-danger/10 px-3 py-2 text-[12px] text-state-danger"
                >
                  <span className="min-w-0 flex-1">{errorText}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      void refreshCanvasLibrary();
                    }}
                    className="shrink-0 rounded-md border border-stroke px-2 py-0.5 text-[11px] text-content hover:bg-content/8"
                  >
                    Retry
                  </button>
                </div>
              ) : null}

              {loadingFirst ? (
                <LibrarySkeleton view={view} label="Loading canvases" />
              ) : empty ? (
                <div
                  className="flex flex-col items-center gap-3 py-20 text-center"
                  role="status"
                >
                  <Palette
                    className="size-10 text-content-muted"
                    strokeWidth={1.5}
                  />
                  <h2 className="text-[15px] font-medium">{emptyTitle}</h2>
                  {emptyHint ? (
                    <p className="max-w-md text-[12px] text-content-muted">
                      {emptyHint}
                    </p>
                  ) : null}
                </div>
              ) : view === "grid" ? (
                <>
                  {shownFolders.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(256px,1fr))] gap-6">
                      {shownFolders.map(renderFolderCard)}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(256px,1fr))] gap-6">
                    {shownWorks.map(renderWorkCard)}
                  </div>
                </>
              ) : (
                <ul className="-mx-2 flex flex-col" aria-label="Canvases">
                  {[...shownFolders, ...shownWorks].map(renderListRow)}
                </ul>
              )}

              {result && result.total > PAGE_SIZE ? (
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                    className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/8 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="text-[12px] text-content-muted tabular-nums">
                    {offset + 1}–{Math.min(offset + PAGE_SIZE, result.total)} /{" "}
                    {result.total}
                  </span>
                  <button
                    type="button"
                    disabled={offset + PAGE_SIZE >= result.total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                    className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/8 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {importOpen ? (
        <CanvasImportHtmlDialog
          busy={busy === "import-html"}
          error={importError}
          onSubmit={onImportHtml}
          onClose={() => {
            setImportOpen(false);
            setImportError(null);
          }}
        />
      ) : null}

      {dialog ? (
        <ResourceDialogContent
          dialog={dialog}
          folders={allFolders}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(title, targetFolder) => {
            if (dialog.kind === "rename") onRename(dialog.resource, title);
            else if (dialog.kind === "work")
              onCreateCanvas(title, targetFolder);
            else onCreateFolder(title, targetFolder);
          }}
        />
      ) : null}

      {contextMenu
        ? resourceMenu(contextMenu.resource, contextMenu.x, contextMenu.y)
        : null}

      {confirmDelete ? (
        <div
          data-canvas-delete-backdrop
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setConfirmDelete(null);
          }}
        >
          <div
            data-canvas-delete-dialog
            role="dialog"
            aria-modal="true"
            aria-label="Delete permanently"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setConfirmDelete(null);
              }
            }}
            className="flex w-[360px] max-w-full flex-col gap-3 rounded-xl border border-stroke bg-surface p-4 text-content shadow-raised outline-none"
          >
            <div className="text-[13px] font-semibold text-content">
              Delete {confirmDelete.kind === "folder" ? "folder" : "canvas"}{" "}
              permanently?
            </div>
            <p className="text-[12px] text-content-muted">
              “{confirmDelete.title}” and its frames, comments and assets will be
              removed. This cannot be undone.
            </p>
            {actionError ? (
              <p role="alert" className="text-[11px] text-state-danger">
                {actionError}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-canvas-delete-cancel
                disabled={busy === `delete-${confirmDelete.id}`}
                onClick={() => setConfirmDelete(null)}
                className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/10 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                data-canvas-delete-confirm
                disabled={busy === `delete-${confirmDelete.id}`}
                onClick={onDeleteEntry}
                className="h-7 rounded-md bg-state-danger/15 px-2.5 text-[12px] font-medium text-state-danger hover:bg-state-danger/25 disabled:opacity-40"
              >
                {busy === `delete-${confirmDelete.id}`
                  ? "Deleting…"
                  : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {archiveUndo ? (
        <div
          data-canvas-archive-undo
          role="status"
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-stroke bg-surface px-3 py-2 text-[12px] text-content shadow-raised"
        >
          <span>{archiveUndo.message}</span>
          <button
            type="button"
            data-canvas-archive-undo-action
            onClick={undoArchive}
            className="rounded-md px-2 py-0.5 font-medium text-accent hover:bg-content/8"
          >
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ResourceDialogContent({
  dialog,
  folders,
  busy,
  onClose,
  onSave,
}: {
  dialog:
    | { kind: "work" | "folder"; title: string; folderId: string | null }
    | { kind: "rename"; resource: Resource; title: string };
  folders: readonly CanvasFolderSummary[];
  busy: string | null;
  onClose(): void;
  onSave(title: string, folderId: string | null): void;
}) {
  const [title, setTitle] = useState(
    dialog.kind === "rename" ? dialog.resource.title : "",
  );
  const [folderId, setFolderId] = useState<string | null>(
    dialog.kind === "rename" ? null : dialog.folderId,
  );
  const isRename = dialog.kind === "rename";
  const destinations = folderTree(
    folders.filter((folder) => !folder.archivedAt),
  );
  const dialogTitle = isRename
    ? dialog.resource.title
      ? `Rename ${"kind" in dialog.resource ? "folder" : "canvas"}`
      : "Rename"
    : dialog.title;
  return (
    <LibraryDialog
      title={dialogTitle}
      busy={busy !== null}
      saveLabel={isRename ? "Save" : "Create"}
      onClose={onClose}
      onSave={() => {
        if (!title.trim()) return;
        onSave(title, folderId);
      }}
    >
      <DialogField label="Name">
        <input
          autoFocus
          data-canvas-dialog-name
          value={title}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={dialog.kind === "folder" ? "Folder name" : "Canvas name"}
          className={FIELD_CLASS}
        />
      </DialogField>
      {!isRename ? (
        <DialogField label="Folder">
          <select
            data-canvas-dialog-folder
            value={folderId ?? ""}
            onChange={(event) => setFolderId(event.target.value || null)}
            className={FIELD_CLASS}
          >
            <option value="">Files</option>
            {destinations.map(({ folder, depth }) => (
              <option key={folder.id} value={folder.id}>
                {"\u00A0".repeat(depth * 2)}
                {folder.title || "Untitled folder"}
              </option>
            ))}
          </select>
        </DialogField>
      ) : null}
    </LibraryDialog>
  );
}
