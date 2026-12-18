// Mock Tauri backend for the Design Canvas editor browser fixtures. It keeps
// one work in memory and applies the same edits the Rust store would, so
// tests can assert both the UI and the resulting work state.

import { applyCommentOperationOptimistic } from "../../src/features/canvas/model/canvasComments";
import { applyPageOperationOptimistic } from "../../src/features/canvas/model/canvasPages";
import { DEFAULT_FONT_CATALOG } from "../../src/features/canvas/model/canvasAssets";
import { exportCanvasCode, normalizeCanvasCodeFormat, tokensCss } from "../../src/features/canvas/model/canvasCode";
import {
  applyFramesOptimistic,
  applyLayerEditsOptimistic,
  applyLayoutOptimistic,
  applyPageSettingsOptimistic,
} from "../../src/features/canvas/model/canvasWorkCache";
import type {
  CanvasAddFontInput,
  CanvasAsset,
  CanvasCommentOperation,
  CanvasExportRow,
  CanvasExportToWorkspaceInput,
  CanvasFrameLayout,
  CanvasImportImageInput,
  CanvasPageOperation,
  CanvasPutFrameInput,
  CanvasReadCodeInput,
  CanvasVariable,
  CanvasWork,
  DesignFrame,
  DesignLayerTree,
} from "../../src/features/canvas/model/types";

export interface CanvasMockCall {
  cmd: string;
  args: Record<string, unknown>;
}

export interface CanvasMockWindow {
  __TAURI_INTERNALS__?: unknown;
  __canvasCalls?: CanvasMockCall[];
  __canvasWork?: CanvasWork;
  __canvasCommits?: number;
  __canvasPwned?: boolean;
  /** Replaces the stored work verbatim (no timestamp bump) for live-update fixtures. */
  __canvasSetWork?: (work: CanvasWork) => void;
}

function bump(work: CanvasWork): CanvasWork {
  return { ...work, updatedAt: work.updatedAt + 1 };
}

export function installCanvasMock(initial: CanvasWork): CanvasWork {
  const win = window as unknown as CanvasMockWindow;
  let work = initial;
  const calls: CanvasMockCall[] = [];
  const assetData = new Map<string, { mimeType: string; dataBase64: string }>();
  const exportedFiles = new Map<string, string>();
  win.__canvasCalls = calls;
  win.__canvasWork = work;

  const sync = (next: CanvasWork) => {
    work = bump(next);
    win.__canvasWork = work;
    return work;
  };
  win.__canvasSetWork = (next: CanvasWork) => {
    work = next;
    win.__canvasWork = work;
  };

  const workResult = () => ({
    work,
    revision: 1,
    updatedAt: work.updatedAt,
    previousUpdatedAt: work.updatedAt - 1,
    readOnly: false,
  });

  const appendAsset = (asset: CanvasAsset) => {
    const next: CanvasWork = {
      ...work,
      assets: [...(work.assets ?? []), asset],
    };
    sync(next);
    return work;
  };

  const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    const input = (args.input ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "canvas_list":
        return { works: [], folders: [], total: 0, unavailableIds: [] };
      case "canvas_get":
        return { kind: "work", work, readOnly: false, revision: 1 };
      case "canvas_layout": {
        const pageId = String(input.pageId);
        let nextWork = work;
        const frames = (input.frames ?? []) as CanvasFrameLayout[];
        if (frames.length > 0) {
          const applied = applyLayoutOptimistic(nextWork, pageId, frames);
          if (applied.applied) nextWork = applied.work;
        }
        if ("exportSettings" in input) {
          const applied = applyPageSettingsOptimistic(nextWork, pageId, {
            exportSettings:
              (input.exportSettings as Record<string, CanvasExportRow[]> | null) ?? null,
          });
          if (applied.applied) nextWork = applied.work;
        }
        if (nextWork !== work) sync(nextWork);
        return workResult();
      }
      case "canvas_edit_layers": {
        const frameId = String(input.frameId);
        const pageId = String(input.pageId);
        const operations = (input.operations ?? []) as never[];
        const applied = applyLayerEditsOptimistic(work, pageId, frameId, operations);
        if (applied.applied) sync(applied.work);
        const frame = work.pages
          .find((page) => page.id === pageId)
          ?.frames.find((item) => item.id === frameId);
        return {
          work,
          revision: frame?.revision ?? 1,
          workRevision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
          createdNodeIds: [],
          dropped: [],
          duplicates: [],
          delta: null,
        };
      }
      case "canvas_put_frame": {
        const put = input as unknown as CanvasPutFrameInput;
        const frame: DesignFrame = {
          id: put.frameId ?? "frame-new",
          title: put.title,
          x: put.x ?? 0,
          y: put.y ?? 0,
          width: put.width ?? 300,
          height: put.height ?? 200,
          revision: 0,
          layers: {
            roots: ["p1"],
            nodes: [
              {
                type: "element",
                id: "p1",
                tag: "div",
                attributes: {},
                children: [],
              },
            ],
          },
        };
        const applied = applyFramesOptimistic(work, String(input.pageId), {
          frames: [frame],
        });
        if (applied.applied) sync(applied.work);
        const stored = work.pages
          .find((page) => page.id === input.pageId)
          ?.frames.find((item) => item.id === frame.id);
        return {
          work,
          frame: stored ?? frame,
          dropped: [],
          created: true,
          revision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
        };
      }
      case "canvas_restore_frames": {
        const frames = (input.frames ?? []) as DesignFrame[];
        const removeFrameIds = (input.removeFrameIds ?? []) as string[];
        const applied = applyFramesOptimistic(work, String(input.pageId), {
          frames,
          removeFrameIds,
        });
        if (applied.applied) sync(applied.work);
        return {
          work,
          frames,
          removedFrameIds: removeFrameIds,
          revision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
        };
      }
      case "canvas_update": {
        const next: CanvasWork = {
          ...work,
          ...(typeof input.title === "string" ? { title: input.title } : {}),
        };
        work = bump(next);
        win.__canvasWork = work;
        return { kind: "work", work, readOnly: false, revision: 1 };
      }
      case "canvas_delete":
        return { id: String(args.id ?? work.id), deleted: true };
      case "canvas_change_pages": {
        let nextWork = work;
        for (const operation of (input.operations ?? []) as CanvasPageOperation[]) {
          nextWork = applyPageOperationOptimistic(nextWork, operation);
        }
        if (nextWork !== work) sync(nextWork);
        return workResult();
      }
      case "canvas_change_comments": {
        const pageId = String(input.pageId);
        const operation = input.operation as CanvasCommentOperation;
        const applied = applyCommentOperationOptimistic(work, pageId, operation);
        if (applied.applied) sync(applied.work);
        return workResult();
      }
      case "canvas_read_code": {
        const codeInput = input as unknown as CanvasReadCodeInput;
        const page = work.pages.find((item) => item.id === codeInput.pageId);
        const frame = page?.frames.find((item) => item.id === codeInput.frameId);
        if (!frame) {
          throw { code: "not_found", message: "Frame not found" };
        }
        const format =
          normalizeCanvasCodeFormat(codeInput.format) ?? "react_inline";
        const variables = work.variables ?? [];
        const code = exportCanvasCode(
          frame,
          format,
          codeInput.layerId ?? null,
          variables,
        );
        const css = tokensCss(variables);
        return {
          code,
          format,
          ...(codeInput.layerId ? { layerId: codeInput.layerId } : {}),
          ...(css ? { tokensCss: css } : {}),
        };
      }
      case "canvas_set_variables": {
        const variables = (input.variables ?? []) as CanvasVariable[];
        sync({ ...work, variables });
        return { kind: "work", work, readOnly: false, revision: 1 };
      }
      case "canvas_set_qa_strict":
        return Boolean(args.enabled);
      case "canvas_export_to_workspace": {
        const payload = input as unknown as CanvasExportToWorkspaceInput;
        const page = work.pages.find((item) => item.id === payload.pageId);
        const frame = page?.frames.find((item) => item.id === payload.frameId);
        if (!frame) {
          throw { code: "not_found", message: "Frame not found" };
        }
        if (!payload.directory || !payload.directory.startsWith("/")) {
          throw {
            code: "invalid",
            message: "Export directory must be an absolute path",
          };
        }
        const format =
          normalizeCanvasCodeFormat(payload.format) ?? "react_inline";
        const variables = work.variables ?? [];
        const code = exportCanvasCode(
          frame,
          format,
          payload.layerId ?? null,
          variables,
        );
        const rawStem =
          payload.fileName?.trim() || frame.title || "Component";
        const stem = rawStem
          .replace(/\.(tsx|jsx|ts)$/i, "")
          .replace(/[^A-Za-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 80) || "Component";
        const directory = payload.directory.replace(/\/+$/, "");
        const files: Array<{
          path: string;
          relative: string;
          created: boolean;
          changed: boolean;
          bytes: number;
        }> = [];
        const write = (relative: string, content: string) => {
          const path = `${directory}/${relative}`;
          const previous = exportedFiles.get(path);
          const created = previous === undefined;
          const changed = created || previous !== content;
          exportedFiles.set(path, content);
          files.push({
            path,
            relative,
            created,
            changed,
            bytes: content.length,
          });
        };
        write(`${stem}.tsx`, code);
        const css = tokensCss(variables);
        if (css && payload.includeTokens !== false) {
          write("design-tokens.css", css);
        }
        const requested = payload.checkpoint === true;
        const checkpoint = requested
          ? payload.sessionId
            ? { requested: true, created: true }
            : {
                requested: true,
                created: false,
                reason: "No chat session is linked to this canvas",
              }
          : { requested: false, created: false };
        return {
          directory,
          format,
          files,
          ...(css ? { tokensCss: css } : {}),
          checkpoint,
        };
      }
      case "canvas_font_catalog":
        return DEFAULT_FONT_CATALOG.map((entry) => ({
          ...entry,
          weights: [...entry.weights],
          styles: [...entry.styles],
        }));
      case "canvas_import_image": {
        const payload = input as unknown as CanvasImportImageInput;
        const mimeType = payload.mimeType ?? "image/png";
        const asset: CanvasAsset = {
          id: payload.id,
          sha256: `sha-${payload.id}`,
          mimeType,
          ...(payload.name ? { name: payload.name } : {}),
          ...(payload.width ? { width: payload.width } : {}),
          ...(payload.height ? { height: payload.height } : {}),
          sizeBytes: Math.max(
            1,
            Math.floor(((payload.dataBase64?.length ?? 0) * 3) / 4),
          ),
        };
        assetData.set(asset.id, {
          mimeType,
          dataBase64: payload.dataBase64 ?? "",
        });
        appendAsset(asset);
        return {
          work,
          asset,
          revision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
        };
      }
      case "canvas_add_font": {
        const payload = input as unknown as CanvasAddFontInput;
        const asset: CanvasAsset = {
          id: payload.id,
          sha256: `sha-${payload.id}`,
          mimeType: "font/woff2",
          ...(payload.name ? { name: payload.name } : {}),
          font: {
            family: payload.family,
            weight: payload.weight,
            style: payload.style,
          },
          sizeBytes: Math.max(
            1,
            Math.floor(((payload.dataBase64?.length ?? 0) * 3) / 4),
          ),
        };
        assetData.set(asset.id, {
          mimeType: "font/woff2",
          dataBase64: payload.dataBase64 ?? "",
        });
        appendAsset(asset);
        return {
          work,
          asset,
          revision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
        };
      }
      case "canvas_get_asset": {
        const assetId = String(args.assetId ?? "");
        const asset = (work.assets ?? []).find((entry) => entry.id === assetId);
        if (!asset) return null;
        const data = assetData.get(assetId);
        return { asset, dataBase64: data?.dataBase64 ?? "" };
      }
      case "canvas_copy_assets": {
        const sourceWorkId = String(input.sourceWorkId ?? "");
        const targetWorkId = String(input.targetWorkId ?? "");
        if (sourceWorkId !== work.id || targetWorkId !== work.id) {
          return {
            work,
            assets: [],
            idMap: {},
            revision: 1,
            updatedAt: work.updatedAt,
            previousUpdatedAt: work.updatedAt - 1,
          };
        }
        const assetIds = (input.assetIds ?? []) as string[];
        const copied: CanvasAsset[] = [];
        const idMap: Record<string, string> = {};
        for (const assetId of assetIds) {
          const source = (work.assets ?? []).find((entry) => entry.id === assetId);
          if (!source) continue;
          const copyId = `${assetId}-copy-${copied.length + 1}`;
          idMap[assetId] = copyId;
          const copy: CanvasAsset = { ...source, id: copyId };
          copied.push(copy);
          const data = assetData.get(assetId);
          if (data) assetData.set(copyId, data);
        }
        if (copied.length > 0) {
          sync({ ...work, assets: [...(work.assets ?? []), ...copied] });
        }
        return {
          work,
          assets: copied,
          idMap,
          revision: 1,
          updatedAt: work.updatedAt,
          previousUpdatedAt: work.updatedAt - 1,
        };
      }
      case "canvas_submit_render":
        return true;
      default:
        return null;
    }
  };

  win.__TAURI_INTERNALS__ = {
    invoke,
    convertFileSrc: (path: string, protocol = "asset") => {
      if (protocol === "vibegridcanvas") {
        const data = assetData.get(path);
        if (data) return `data:${data.mimeType};base64,${data.dataBase64}`;
      }
      return `${protocol}://${path}`;
    },
    transformCallback: () => 0,
  };
  return work;
}

export function simpleTree(): DesignLayerTree {
  return {
    roots: ["card"],
    nodes: [
      {
        type: "element",
        id: "card",
        tag: "div",
        attributes: {
          style:
            "position: absolute; left: 20px; top: 20px; width: 160px; height: 80px; background-color: #102030; color: #f0f0f0; padding: 8px; z-index: 1",
        },
        children: ["title", "body"],
      },
      {
        type: "element",
        id: "title",
        tag: "h1",
        attributes: { style: "margin: 0; font-size: 16px" },
        children: ["title-text"],
      },
      { type: "text", id: "title-text", text: "Fixture title" },
      {
        type: "element",
        id: "body",
        tag: "p",
        attributes: { style: "margin: 0; font-size: 12px" },
        children: ["body-text"],
      },
      { type: "text", id: "body-text", text: "Body copy" },
    ],
  };
}

export function fixtureWork(): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-fixture",
    title: "Fixture Work",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        comments: [],
        frames: [
          {
            id: "frame-1",
            title: "Landing",
            x: 40,
            y: 40,
            width: 240,
            height: 180,
            revision: 1,
            layers: simpleTree(),
          },
          {
            id: "frame-2",
            title: "Second",
            x: 360,
            y: 40,
            width: 180,
            height: 140,
            revision: 1,
            layers: {
              roots: ["box"],
              nodes: [
                {
                  type: "element",
                  id: "box",
                  tag: "div",
                  attributes: {
                    style:
                      "position: absolute; left: 16px; top: 16px; width: 120px; height: 60px; background-color: #203040",
                  },
                  children: [],
                },
              ],
            },
          },
        ],
      },
    ],
  };
}
