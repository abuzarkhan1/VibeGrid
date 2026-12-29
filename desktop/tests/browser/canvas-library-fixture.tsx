import { LiquidGlassWallpaper } from "../../src/app/shell/LiquidGlassWallpaper";
import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { CanvasView } from "../../src/features/canvas/ui/CanvasLibraryView";
import type {
  CanvasFolderSummary,
  CanvasListResult,
  CanvasWork,
  CanvasWorkSummary,
  DesignFrame,
} from "../../src/features/canvas/model/types";
import { simpleTree } from "./canvas-editor-mock";

interface LibraryState {
  works: CanvasWork[];
  folders: CanvasFolderSummary[];
  calls: Array<{ cmd: string; args: Record<string, unknown> }>;
}

function emptyWork(
  id: string,
  title: string,
  folderId?: string,
  projectId?: string,
): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id,
    title,
    ...(folderId ? { folderId } : {}),
    ...(projectId ? { projectId } : {}),
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        frames: [],
        comments: [],
      },
    ],
  };
}

function sampleFrame(id: string): DesignFrame {
  return {
    id,
    title: "Landing",
    x: 0,
    y: 0,
    width: 240,
    height: 180,
    revision: 1,
    layers: simpleTree(),
  };
}

const activeWork = emptyWork("work-active", "Active canvas");
activeWork.pages[0].frames.push(sampleFrame("frame-1"));

const archivedWork = emptyWork("work-archived", "Archived canvas");
archivedWork.archivedAt = 1_700_000_200_000;
archivedWork.pages[0].frames.push(sampleFrame("frame-2"));

const state: LibraryState = {
  works: [activeWork, archivedWork],
  folders: [
    {
      kind: "folder",
      id: "folder-archived",
      title: "Old folder",
      archivedAt: 1_700_000_200_000,
      archived: true,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      revision: 1,
    },
  ],
  calls: [],
};

function summarize(work: CanvasWork): CanvasWorkSummary {
  const frameCount = work.pages.reduce(
    (total, page) => total + page.frames.length,
    0,
  );
  return {
    id: work.id,
    title: work.title,
    ...(work.folderId ? { folderId: work.folderId } : {}),
    ...(work.projectId ? { projectId: work.projectId } : {}),
    ...(work.archivedAt != null ? { archivedAt: work.archivedAt } : {}),
    archived: work.archivedAt != null,
    createdAt: work.createdAt,
    updatedAt: work.updatedAt,
    revision: 1,
    pageCount: work.pages.length,
    frameCount,
    chatThreadIds: [],
  };
}

function workPayload(work: CanvasWork) {
  return { kind: "work", work, readOnly: work.archivedAt != null, revision: 1 };
}

const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
  state.calls.push({ cmd, args });
  const input = (args.input ?? {}) as Record<string, any>;
  switch (cmd) {
    case "canvas_list": {
      const filter = (args.filter ?? {}) as {
        archived?: boolean;
        folderId?: string;
        projectId?: string;
        search?: string;
      };
      const archived = Boolean(filter.archived);
      const search = (filter.search ?? "").toLowerCase();
      const works = state.works
        .filter((work) => (work.archivedAt != null) === archived)
        .filter((work) => !filter.folderId || work.folderId === filter.folderId)
        .filter(
          (work) => !filter.projectId || work.projectId === filter.projectId,
        )
        .filter((work) => !search || work.title.toLowerCase().includes(search))
        .map(summarize);
      const folders = state.folders
        .filter((folder) => folder.archived === archived)
        .filter(
          (folder) => !filter.folderId || folder.folderId === filter.folderId,
        )
        .filter(
          (folder) => !search || folder.title.toLowerCase().includes(search),
        );
      const result: CanvasListResult = {
        works,
        folders,
        total: works.length + folders.length,
        unavailableIds: [],
      };
      return result;
    }
    case "canvas_get": {
      const id = String(args.id ?? "");
      const work = state.works.find((entry) => entry.id === id);
      if (work) return workPayload(work);
      const folder = state.folders.find((entry) => entry.id === id);
      if (folder)
        return { kind: "folder", folder, readOnly: false, revision: 1 };
      throw new Error("Canvas not found");
    }
    case "canvas_create": {
      const work = emptyWork(
        String(input.id),
        String(input.title ?? "Untitled canvas"),
        input.folderId,
        input.projectId,
      );
      state.works.push(work);
      return workPayload(work);
    }
    case "canvas_create_folder": {
      const folder: CanvasFolderSummary = {
        kind: "folder",
        id: String(input.id),
        title: String(input.title ?? "New folder"),
        ...(input.folderId ? { folderId: String(input.folderId) } : {}),
        archived: false,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000,
        revision: 1,
      };
      state.folders.push(folder);
      return { kind: "folder", folder, readOnly: false, revision: 1 };
    }
    case "canvas_update": {
      const id = String(input.id ?? "");
      const work = state.works.find((entry) => entry.id === id);
      if (work) {
        if (typeof input.title === "string") work.title = input.title;
        if (typeof input.archived === "boolean") {
          work.archivedAt = input.archived ? 1_700_000_300_000 : undefined;
        }
        if ("projectId" in input) {
          work.projectId =
            input.projectId === null ? undefined : String(input.projectId);
        }
        if ("folderId" in input) {
          work.folderId =
            input.folderId === null ? undefined : String(input.folderId);
        }
        return workPayload(work);
      }
      const folder = state.folders.find((entry) => entry.id === id);
      if (folder) {
        if (typeof input.title === "string") folder.title = input.title;
        if (typeof input.archived === "boolean") {
          folder.archived = input.archived;
          folder.archivedAt = input.archived ? 1_700_000_300_000 : undefined;
        }
        return { kind: "folder", folder, readOnly: false, revision: 1 };
      }
      throw new Error("Canvas not found");
    }
    case "canvas_duplicate": {
      const source = state.works.find((entry) => entry.id === String(args.id));
      if (!source) throw new Error("Canvas not found");
      const copy = emptyWork(
        String(input.newId),
        `${source.title} copy`,
        source.folderId,
        source.projectId,
      );
      copy.pages = source.pages.map((page) => ({
        ...page,
        frames: page.frames.map((frame) => ({ ...frame })),
      }));
      state.works.push(copy);
      return workPayload(copy);
    }
    case "canvas_delete": {
      const id = String(args.id ?? "");
      const workIndex = state.works.findIndex((entry) => entry.id === id);
      if (workIndex >= 0) {
        state.works.splice(workIndex, 1);
        return { id, deleted: true };
      }
      const folderIndex = state.folders.findIndex((entry) => entry.id === id);
      if (folderIndex >= 0) {
        state.folders.splice(folderIndex, 1);
        return { id, deleted: true };
      }
      throw new Error("Canvas not found");
    }
    case "canvas_put_frame": {
      const work = state.works.find(
        (entry) => entry.id === String(input.workId),
      );
      if (!work) throw new Error("Canvas not found");
      const frame: DesignFrame = {
        id: "frame-imported",
        title: String(input.title ?? "Imported"),
        x: 0,
        y: 0,
        width: 1440,
        height: 900,
        revision: 1,
        layers: simpleTree(),
      };
      const page =
        work.pages.find((entry) => entry.id === String(input.pageId)) ??
        work.pages[0];
      page.frames.push(frame);
      work.updatedAt += 1;
      return {
        work,
        frame,
        dropped: ["script dropped (not allowed)"],
        created: true,
        revision: 1,
        updatedAt: work.updatedAt,
        previousUpdatedAt: work.updatedAt - 1,
      };
    }
    case "canvas_font_catalog":
      return [];
    case "canvas_set_chat_selection":
      return null;
    case "canvas_submit_render":
      return true;
    default:
      return null;
  }
};

(window as unknown as { __canvasCalls: typeof state.calls }).__canvasCalls =
  state.calls;
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke,
  convertFileSrc: (path: string, protocol = "asset") => `${protocol}://${path}`,
  transformCallback: () => 0,
  metadata: { currentWindow: { label: "main" } },
};

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(
  <>
    <LiquidGlassWallpaper />
    <CanvasView cwd="/work/alpha" onClose={() => undefined} />
  </>,
);
