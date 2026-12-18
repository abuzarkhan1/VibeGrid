// Typed invoke wrappers for the Design Canvas Tauri commands
// (desktop/src-tauri/src/canvas.rs). Keep argument names in the camelCase shape
// Tauri expects for each command's parameters.

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
  CanvasAddFontInput,
  CanvasAssetPayload,
  CanvasAssetResult,
  CanvasBindChatInput,
  CanvasChatSelection,
  CanvasChatSelectionInput,
  CanvasCommentsInput,
  CanvasCopyAssetsInput,
  CanvasCopyAssetsResult,
  CanvasCreateFolderInput,
  CanvasCreateInput,
  CanvasDuplicateInput,
  CanvasDuplicateResult,
  CanvasEditLayersInput,
  CanvasEditLayersResult,
  CanvasEntryPayload,
  CanvasExportToWorkspaceInput,
  CanvasExportToWorkspaceResult,
  CanvasFontCatalogEntry,
  CanvasImportImageInput,
  CanvasLayoutInput,
  CanvasListFilter,
  CanvasListResult,
  CanvasPagesInput,
  CanvasPutFrameInput,
  CanvasPutFrameResult,
  CanvasReadCodeInput,
  CanvasReadCodeResult,
  CanvasRestoreFramesInput,
  CanvasRestoreFramesResult,
  CanvasRestoreTurnInput,
  CanvasRestoreTurnResult,
  CanvasTurnActivityInput,
  CanvasTurnHistoryCard,
  CanvasTurnVisual,
  CanvasUpdateInput,
  CanvasVariable,
  CanvasWorkResult,
} from "./types";

export const CANVAS_ASSET_SCHEME = "vibegridcanvas";

/** Resolves a `vg-asset:<id>` reference to the app's asset scheme URL. */
export function canvasAssetUrl(assetId: string): string {
  return convertFileSrc(assetId, CANVAS_ASSET_SCHEME);
}

export function canvasList(
  filter: CanvasListFilter = {},
): Promise<CanvasListResult> {
  return invoke<CanvasListResult>("canvas_list", { filter });
}

export function canvasGet(id: string): Promise<CanvasEntryPayload> {
  return invoke<CanvasEntryPayload>("canvas_get", { id });
}

export function canvasCreate(
  input: CanvasCreateInput,
): Promise<CanvasEntryPayload> {
  return invoke<CanvasEntryPayload>("canvas_create", { input });
}

export function canvasCreateFolder(
  input: CanvasCreateFolderInput,
): Promise<CanvasEntryPayload> {
  return invoke<CanvasEntryPayload>("canvas_create_folder", { input });
}

export function canvasUpdate(
  input: CanvasUpdateInput,
): Promise<CanvasEntryPayload> {
  return invoke<CanvasEntryPayload>("canvas_update", { input });
}

/** Permanently deletes a work (with assets and frame shots) or an empty folder. */
export function canvasDelete(id: string): Promise<{ id: string; deleted: boolean }> {
  return invoke<{ id: string; deleted: boolean }>("canvas_delete", { id });
}

export function canvasDuplicate(
  input: CanvasDuplicateInput,
): Promise<CanvasDuplicateResult> {
  return invoke<CanvasDuplicateResult>("canvas_duplicate", { input });
}

export function canvasChangePages(
  input: CanvasPagesInput,
): Promise<CanvasWorkResult> {
  return invoke<CanvasWorkResult>("canvas_change_pages", { input });
}

export function canvasBindChat(
  input: CanvasBindChatInput,
): Promise<CanvasWorkResult> {
  return invoke<CanvasWorkResult>("canvas_bind_chat", { input });
}

export function canvasLayout(
  input: CanvasLayoutInput,
): Promise<CanvasWorkResult> {
  return invoke<CanvasWorkResult>("canvas_layout", { input });
}

export function canvasPutFrame(
  input: CanvasPutFrameInput,
): Promise<CanvasPutFrameResult> {
  return invoke<CanvasPutFrameResult>("canvas_put_frame", { input });
}

export function canvasEditLayers(
  input: CanvasEditLayersInput,
): Promise<CanvasEditLayersResult> {
  return invoke<CanvasEditLayersResult>("canvas_edit_layers", { input });
}

export function canvasReadCode(
  input: CanvasReadCodeInput,
): Promise<CanvasReadCodeResult> {
  return invoke<CanvasReadCodeResult>("canvas_read_code", { input });
}

export function canvasRestoreFrames(
  input: CanvasRestoreFramesInput,
): Promise<CanvasRestoreFramesResult> {
  return invoke<CanvasRestoreFramesResult>("canvas_restore_frames", { input });
}

export function canvasChangeComments(
  input: CanvasCommentsInput,
): Promise<CanvasWorkResult> {
  return invoke<CanvasWorkResult>("canvas_change_comments", { input });
}

export function canvasImportImage(
  input: CanvasImportImageInput,
): Promise<CanvasAssetResult> {
  return invoke<CanvasAssetResult>("canvas_import_image", { input });
}

export function canvasFontCatalog(): Promise<CanvasFontCatalogEntry[]> {
  return invoke<CanvasFontCatalogEntry[]>("canvas_font_catalog");
}

export function canvasAddFont(
  input: CanvasAddFontInput,
): Promise<CanvasAssetResult> {
  return invoke<CanvasAssetResult>("canvas_add_font", { input });
}

export function canvasGetAsset(
  workId: string,
  assetId: string,
): Promise<CanvasAssetPayload> {
  return invoke<CanvasAssetPayload>("canvas_get_asset", { workId, assetId });
}

export function canvasCopyAssets(
  input: CanvasCopyAssetsInput,
): Promise<CanvasCopyAssetsResult> {
  return invoke<CanvasCopyAssetsResult>("canvas_copy_assets", { input });
}

export function canvasTurnActivity(
  input: CanvasTurnActivityInput = {},
): Promise<CanvasTurnHistoryCard[]> {
  return invoke<CanvasTurnHistoryCard[]>("canvas_turn_activity", { input });
}

export function canvasRestoreTurn(
  input: CanvasRestoreTurnInput,
): Promise<CanvasRestoreTurnResult> {
  return invoke<CanvasRestoreTurnResult>("canvas_restore_turn", { input });
}

/** Before/after frame screenshots for one turn card (visual diff viewer). */
export function canvasTurnVisual(historyId: number): Promise<CanvasTurnVisual> {
  return invoke<CanvasTurnVisual>("canvas_turn_visual", { historyId });
}

/** Replaces a work's design tokens; literals matching them export as var(). */
export function canvasSetVariables(input: {
  workId: string;
  variables: CanvasVariable[];
}): Promise<CanvasEntryPayload> {
  return invoke<CanvasEntryPayload>("canvas_set_variables", { input });
}

/** Writes exported code (and optional tokens CSS) into a project folder. */
export function canvasExportToWorkspace(
  input: CanvasExportToWorkspaceInput,
): Promise<CanvasExportToWorkspaceResult> {
  return invoke<CanvasExportToWorkspaceResult>(
    "canvas_export_to_workspace",
    { input },
  );
}

/** Mirrors the "Strict design QA" setting into the canvas tool backend. */
export function canvasSetQaStrict(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("canvas_set_qa_strict", { enabled });
}

export function canvasSubmitRender(
  requestId: string,
  result: unknown,
): Promise<boolean> {
  return invoke<boolean>("canvas_submit_render", { requestId, result });
}

/** Called by the hidden render worker once it listens for render requests. */
export function canvasRenderWorkerReady(): Promise<boolean> {
  return invoke<boolean>("canvas_render_worker_ready");
}

export function canvasSetChatSelection(
  input: CanvasChatSelectionInput,
): Promise<CanvasChatSelection | null> {
  return invoke<CanvasChatSelection | null>("canvas_set_chat_selection", {
    input,
  });
}

export function canvasBridgeStart(input: {
  sessionId: string;
  threadId: string;
  turnId: string;
}): Promise<{ sessionId: string; threadId: string; turnId: string }> {
  return invoke("canvas_bridge_start", { input });
}

export function canvasBridgeStop(sessionId: string): Promise<boolean> {
  return invoke<boolean>("canvas_bridge_stop", { sessionId });
}

/**
 * Register this session's canvas MCP server in the project's `opencode.json`.
 * OpenCode v2's shared background service never inherits the per-session
 * capability environment, so the host writes the entry before the reload.
 */
export function canvasRegisterSession(
  sessionId: string,
  provider: string,
  cwd: string,
): Promise<void> {
  return invoke<void>("canvas_register_session", { sessionId, provider, cwd });
}

export function canvasMcpServer(sessionId: string): Promise<{
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}> {
  return invoke("canvas_mcp_server", { sessionId });
}
