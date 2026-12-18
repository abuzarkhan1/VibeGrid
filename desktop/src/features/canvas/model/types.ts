// Mirrors the Rust Design Canvas model (desktop/app/src/canvas/model.rs and
// desktop/app/src/canvas/edit.rs). Keep field names in sync with the serde
// camelCase wire format.

export const CANVAS_DOCUMENT_VERSION = 1;

export const CANVAS_LIMITS = {
  framesPerPage: 48,
  pagesPerWork: 32,
  layersPerFrame: 3000,
  svgLayers: 1000,
  depth: 64,
  sourceBytes: 192 * 1024,
  frameStyleBytes: 16 * 1024,
  frameMinSize: 16,
  frameMaxWidth: 4096,
  frameMaxHeight: 16384,
  minZoom: 0.05,
  maxZoom: 8,
  workBytes: 8 * 1024 * 1024,
  assets: 192,
  assetBytes: 2 * 1024 * 1024,
  deltaBytes: 64 * 1024,
  commentThreadsPerPage: 200,
  commentMessagesPerThread: 100,
  turnHistory: 40,
  chatsPerWork: 200,
  titleChars: 120,
} as const;

export type DesignLayer =
  | {
      type: "element";
      id: string;
      tag: string;
      attributes?: Record<string, string>;
      children?: string[];
    }
  | {
      type: "text";
      id: string;
      text: string;
    };

export interface DesignLayerTree {
  roots: string[];
  nodes: DesignLayer[];
}

export interface DesignLayerDuplicate {
  sourceId: string;
  newId: string;
  idMap: Record<string, string>;
}

export interface DesignLayerEditReceipt {
  mutationId: string;
  fingerprint: string;
  createdNodeIds: string[];
  duplicates?: DesignLayerDuplicate[];
  dropped?: string[];
}

export interface DesignFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  revision: number;
  style?: string;
  layers: DesignLayerTree;
  hidden?: boolean;
  locked?: boolean;
  lastLayerEdit?: DesignLayerEditReceipt;
}

export type CanvasCommentAuthor = "user" | "agent";
export type CanvasCommentStatus = "open" | "resolved";

export interface CanvasCommentMessage {
  id: string;
  author: CanvasCommentAuthor;
  text: string;
  createdAt: number;
}

export interface CanvasCommentThread {
  id: string;
  frameId: string;
  layerId?: string;
  x: number;
  y: number;
  status: CanvasCommentStatus;
  createdAt: number;
  updatedAt: number;
  readAt?: number;
  messages: CanvasCommentMessage[];
}

export interface CanvasExportRow {
  format: string;
  /** Size expression: `2x`, `512w`, `512h`, `1080p` (`px` means width). */
  size?: string;
  /** Legacy numeric scale, still read when `size` is absent. */
  scale?: number;
  width?: number;
  height?: number;
  suffix?: string;
  colorSpace?: string;
  quality?: string;
}

export interface DesignViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasPage {
  id: string;
  title: string;
  viewport: DesignViewport;
  frames: DesignFrame[];
  comments: CanvasCommentThread[];
  exportSettings?: Record<string, CanvasExportRow[]>;
  color?: string;
  icon?: string;
}

export interface CanvasAssetFont {
  family: string;
  weight: number;
  style: string;
}

export interface CanvasAsset {
  id: string;
  sha256: string;
  mimeType: string;
  name?: string;
  width?: number;
  height?: number;
  font?: CanvasAssetFont;
  sizeBytes: number;
}

export interface CanvasChatLink {
  threadId: string;
  pageId: string;
  usedAt: number;
}

export interface CanvasWorkCover {
  pageId: string;
  frameId: string;
}

/** A separator line in the page list, anchored above a page (or trailing). */
export interface CanvasPageDivider {
  id: string;
  beforePageId: string | null;
}

export type CanvasVariableKind = "color" | "font" | "space";

/** Work-level design token exported as a CSS custom property (`--name`). */
export interface CanvasVariable {
  id?: string;
  name: string;
  kind: CanvasVariableKind;
  value: string;
}

export interface CanvasWork {
  version: number;
  kind?: "work";
  id: string;
  title: string;
  folderId?: string;
  projectId?: string;
  archivedAt?: number;
  createdAt: number;
  updatedAt: number;
  pages: CanvasPage[];
  dividers?: CanvasPageDivider[];
  chats?: CanvasChatLink[];
  assets?: CanvasAsset[];
  cover?: CanvasWorkCover;
  variables?: CanvasVariable[];
}

export interface CanvasFolder {
  kind: "folder";
  id: string;
  title: string;
  folderId?: string;
  archivedAt?: number;
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Layer edits and deltas (mirrors app/src/canvas/edit.rs)
// ---------------------------------------------------------------------------

export type DesignLayerEdit =
  | { op: "set_text"; layerId: string; text: string }
  | {
      op: "set_styles";
      layerId: string;
      styles: Record<string, string | null>;
    }
  | { op: "set_frame_styles"; styles: Record<string, string | null> }
  | {
      op: "set_attributes";
      layerId: string;
      attributes: Record<string, string | null>;
    }
  | {
      op: "insert_html";
      parentId?: string | null;
      beforeId?: string | null;
      html: string;
      css?: string | null;
    }
  | {
      op: "insert_layers";
      parentId?: string | null;
      beforeId?: string | null;
      layers: DesignLayerTree;
    }
  | {
      op: "move";
      layerId: string;
      parentId?: string | null;
      beforeId?: string | null;
    }
  | { op: "delete"; layerId: string }
  | {
      op: "duplicate";
      layerId: string;
      parentId?: string | null;
      beforeId?: string | null;
    }
  | {
      op: "replace_html";
      layerId: string;
      html: string;
      css?: string | null;
    };

export interface CanvasEditLayersInput {
  workId: string;
  pageId: string;
  frameId: string;
  expectedRevision?: number;
  mutationId: string;
  operations: DesignLayerEdit[];
}

export type CanvasLayerDelta =
  | { op: "set_text"; layerId: string; text: string }
  | { op: "set_attributes"; layerId: string; attributes: Record<string, string> }
  | { op: "set_frame_style"; style?: string | null }
  | {
      op: "insert_layers";
      parentId?: string | null;
      beforeId?: string | null;
      layers: DesignLayerTree;
    }
  | {
      op: "move";
      layerId: string;
      parentId?: string | null;
      beforeId?: string | null;
    }
  | { op: "delete"; layerId: string };

// ---------------------------------------------------------------------------
// RPC payloads
// ---------------------------------------------------------------------------

export interface CanvasListFilter {
  projectId?: string;
  folderId?: string;
  threadId?: string;
  search?: string;
  archived?: boolean;
  ids?: string[];
  limit?: number;
  offset?: number;
}

export interface CanvasWorkSummary {
  id: string;
  title: string;
  folderId?: string;
  projectId?: string;
  archivedAt?: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
  pageCount: number;
  frameCount: number;
  cover?: CanvasWorkCover;
  coverFrame?: DesignFrame;
  chatThreadIds: string[];
}

export interface CanvasFolderSummary {
  kind: "folder";
  id: string;
  title: string;
  folderId?: string;
  archivedAt?: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface CanvasListResult {
  works: CanvasWorkSummary[];
  folders: CanvasFolderSummary[];
  total: number;
  unavailableIds: string[];
}

export interface CanvasEntryPayload {
  kind: "work" | "folder";
  work?: CanvasWork;
  folder?: CanvasFolder;
  readOnly: boolean;
  revision: number;
}

export interface CanvasCreateInput {
  id: string;
  title: string;
  folderId?: string;
  projectId?: string;
  pages?: CanvasPage[];
}

export interface CanvasCreateFolderInput {
  id: string;
  title: string;
  folderId?: string;
}

export interface CanvasUpdateInput {
  id: string;
  title?: string;
  folderId?: string | null;
  projectId?: string | null;
  archived?: boolean;
  cover?: CanvasWorkCover | null;
}

export interface CanvasDuplicateInput {
  id: string;
  newId: string;
  title?: string;
}

export interface CanvasDuplicateResult {
  kind: "work" | "folder";
  work?: CanvasWork;
  folder?: CanvasFolder;
  idMap: Record<string, string>;
  revision: number;
}

export type CanvasPageOperation =
  | { op: "add"; page: CanvasPage }
  | { op: "rename"; pageId: string; title: string }
  | { op: "delete"; pageId: string }
  | { op: "reorder"; pageIds: string[] }
  | { op: "set_icon"; pageId: string; icon?: string | null }
  | { op: "set_color"; pageId: string; color?: string | null }
  | { op: "add_divider"; id: string; beforePageId?: string | null }
  | { op: "delete_divider"; id: string }
  | { op: "move"; id: string; beforePageId?: string | null };

export interface CanvasPagesInput {
  workId: string;
  operations: CanvasPageOperation[];
}

export interface CanvasFrameLayout {
  frameId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  hidden?: boolean;
  locked?: boolean;
  title?: string;
}

export interface CanvasLayoutInput {
  workId: string;
  pageId: string;
  expectedRevision?: number;
  frames?: CanvasFrameLayout[];
  frameOrder?: string[];
  pageColor?: string | null;
  exportSettings?: Record<string, CanvasExportRow[]> | null;
  viewport?: DesignViewport;
}

export interface CanvasPutFrameInput {
  workId: string;
  pageId: string;
  frameId?: string;
  title: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  html: string;
  css?: string;
  expectedRevision?: number;
}

export interface CanvasPutFrameResult {
  work: CanvasWork;
  frame: DesignFrame;
  dropped: string[];
  created: boolean;
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
}

export interface CanvasRestoreFramesInput {
  workId: string;
  pageId: string;
  frames?: DesignFrame[];
  removeFrameIds?: string[];
  expectedRevision?: number;
}

export interface CanvasRestoreFramesResult {
  work: CanvasWork;
  frames: DesignFrame[];
  removedFrameIds: string[];
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
}

export interface CanvasWorkResult {
  work: CanvasWork;
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
  readOnly: boolean;
}

export interface CanvasEditLayersResult {
  work: CanvasWork;
  revision: number;
  workRevision: number;
  updatedAt: number;
  previousUpdatedAt: number;
  createdNodeIds: string[];
  dropped: string[];
  duplicates: DesignLayerDuplicate[];
  delta: CanvasLayerDelta[] | null;
}

export interface CanvasBindChatInput {
  workId: string;
  threadId: string;
  pageId: string;
  usedAt?: number;
}

export type CanvasCommentOperation =
  | {
      op: "create";
      threadId: string;
      frameId: string;
      layerId?: string | null;
      x: number;
      y: number;
      messageId: string;
      author?: CanvasCommentAuthor;
      text: string;
    }
  | {
      op: "reply";
      threadId: string;
      messageId: string;
      author?: CanvasCommentAuthor;
      text: string;
    }
  | { op: "edit"; threadId: string; messageId: string; text: string }
  | { op: "delete"; threadId: string; messageId?: string | null }
  | { op: "resolve"; threadId: string }
  | { op: "reopen"; threadId: string }
  | {
      op: "move";
      threadId: string;
      x: number;
      y: number;
      layerId?: string | null;
    }
  | { op: "mark_read"; threadId?: string | null };

export interface CanvasCommentsInput {
  workId: string;
  pageId: string;
  operation: CanvasCommentOperation;
}

export interface CanvasImportImageInput {
  workId: string;
  id: string;
  name?: string;
  dataBase64: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

export interface CanvasAssetResult {
  work: CanvasWork;
  asset: CanvasAsset;
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
}

export interface CanvasAssetPayload {
  asset: CanvasAsset;
  dataBase64: string;
}

export interface CanvasFontCatalogEntry {
  family: string;
  category: string;
  weights: number[];
  styles: string[];
  bundled: boolean;
}

export interface CanvasAddFontInput {
  workId: string;
  id: string;
  family: string;
  weight: number;
  style: string;
  dataBase64: string;
  name?: string;
}

export interface CanvasCopyAssetsInput {
  sourceWorkId: string;
  targetWorkId: string;
  assetIds: string[];
}

export interface CanvasCopyAssetsResult {
  work: CanvasWork;
  assets: CanvasAsset[];
  idMap: Record<string, string>;
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
}

export interface CanvasTurnHistoryCard {
  id: number;
  threadId: string;
  turnId: string;
  workId: string;
  pageId: string;
  restorable: boolean;
  createdAt: number;
  restoredAt?: number | null;
  /** Present when frame screenshots exist after the turn. */
  visual?: CanvasTurnVisualSummary;
}

export interface CanvasTurnVisualFrame {
  frameId: string;
  beforeRevision?: number;
  afterRevision: number;
  changed: boolean;
}

export interface CanvasTurnVisualSummary {
  changed: boolean;
  frames: CanvasTurnVisualFrame[];
}

export interface CanvasTurnVisualImage {
  revision: number;
  sha256: string;
  width: number;
  height: number;
  dataUrl: string;
}

export interface CanvasTurnVisualFrameDetail {
  frameId: string;
  changed: boolean;
  before?: CanvasTurnVisualImage;
  after?: CanvasTurnVisualImage;
}

export interface CanvasTurnVisual {
  historyId: number;
  workId: string;
  pageId: string;
  changed: boolean;
  frames: CanvasTurnVisualFrameDetail[];
}

export interface CanvasExportToWorkspaceInput {
  workId: string;
  pageId: string;
  frameId: string;
  format?: "react_inline" | "tailwind";
  layerId?: string | null;
  directory: string;
  fileName?: string;
  includeTokens?: boolean;
  checkpoint?: boolean;
  sessionId?: string;
}

export interface CanvasWorkspaceFile {
  path: string;
  relative: string;
  created: boolean;
  changed: boolean;
  bytes: number;
}

export interface CanvasExportCheckpoint {
  requested: boolean;
  created: boolean;
  reason?: string;
}

export interface CanvasExportToWorkspaceResult {
  directory: string;
  format: string;
  files: CanvasWorkspaceFile[];
  tokensCss?: string;
  checkpoint: CanvasExportCheckpoint;
}

export interface CanvasTurnActivityInput {
  threadId?: string;
  workId?: string;
  limit?: number;
}

export interface CanvasRestoreTurnInput {
  threadId?: string;
  turnId?: string;
  historyId?: number;
}

export interface CanvasRestoreTurnResult {
  work: CanvasWork;
  revision: number;
  updatedAt: number;
  previousUpdatedAt: number;
  restoredAt: number;
  historyId: number;
}

export interface CanvasChatSelection {
  threadId: string;
  workId: string;
  pageId: string;
  frameIds: string[];
  layerIds: string[];
  updatedAt: number;
}

export interface CanvasChatSelectionInput {
  threadId: string;
  workId: string;
  pageId: string;
  frameIds?: string[];
  layerIds?: string[];
}

export interface CanvasReadCodeInput {
  workId: string;
  pageId: string;
  frameId: string;
  /** `react_inline` (aliases `react`, `react-inline`) or `tailwind`. */
  format: string;
  layerId?: string | null;
}

export interface CanvasReadCodeResult {
  code: string;
  format: string;
  layerId?: string | null;
  tokensCss?: string;
}

export interface CanvasRenderRequest {
  requestId: string;
  workId: string;
  pageId: string;
  frameId: string;
  layerId?: string;
  maxSide: number;
  scale?: number;
  measure?: boolean;
  qa?: boolean;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface CanvasChangedEvent {
  scope: "work" | "library";
  workId?: string;
  pageId?: string;
  frameId?: string;
  revision?: number;
  previousUpdatedAt?: number;
  updatedAt?: number;
  mutationId?: string;
  delta?: CanvasLayerDelta[] | null;
}

export interface CanvasActivityEvent {
  workId?: string;
  pageId?: string;
  frameIds?: string[];
  layerIds?: string[];
  threadId: string;
  kind?: "read" | "write" | "edit" | "delete";
  expiresAt?: number;
  ended?: boolean;
}

export interface CanvasPaneRequestEvent {
  workId: string;
  pageId?: string;
  threadId?: string;
}

export type CanvasStoreErrorCode =
  | "not_found"
  | "conflict"
  | "invalid"
  | "limit"
  | "archived"
  | "unavailable";

export interface CanvasStoreError {
  code: CanvasStoreErrorCode;
  message: string;
}

export function isCanvasStoreError(error: unknown): error is CanvasStoreError {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
  );
}

export function canvasErrorMessage(error: unknown): string {
  if (isCanvasStoreError(error)) return error.message;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Canvas request failed";
}
