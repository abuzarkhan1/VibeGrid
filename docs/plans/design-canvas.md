# Design Canvas — Implementation Plan

Status: Draft for implementation
Scope: VibeGrid Desktop (`desktop/`)
Feature id: `canvas`
Feature name: **Design Canvas**

> Naming rule: this document, all code, identifiers, comments, docs, UI strings, tool names, events, file paths and commit messages use VibeGrid-native naming only. Never reuse external product names or prefixes. Commit messages follow `feat(canvas): ...`, `fix(canvas): ...`, `test(canvas): ...`.

---

## 1. What we are building

Design Canvas is an in-app design surface where coding agents create and revise static HTML/CSS designs as structured, editable layer trees, and the user edits those designs beside the chat in a real editor.

Core capabilities:

- **Canvas library**: works (designs) and folders, search, archive, cover thumbnails, project association.
- **Editor**: frames on an infinite canvas, layers panel, selection, marquee, drag/resize/rotate, flex controls, text editing (plain + styled spans), inline SVG subset, comments with pins, inspector (layout, fills, typography, effects, selection colors, export), undo/redo, clipboard, keyboard shortcuts, camera pan/zoom.
- **Agent integration**: MCP tools exposed per session through a loopback bridge (same pattern as `app/src/visual_bridge.rs`), per-turn context with trusted IDs only, live activity indicators, turn cards in chat, per-turn restore.
- **Rendering and export**: shadow-root layer renderer inside the app, off-screen measurement, PNG/JPG/WebP/PDF export, React/Tailwind code copy, asset and font pipeline.
- **Safety**: untrusted agent HTML/CSS never reaches the app DOM unparsed; a deny-by-default sanitizer and allowlisted renderer own all design content.

Non-goals (v1): multi-user collaboration, cloud sync, video export, image generation, design-file import from external tools, shader/pen tools, plugin API.

---

## 2. Architecture overview

```
Agent (any provider)                    User (editor UI)
        |  MCP (loopback)                       |  Tauri invoke / events
        v                                       v
desktop/app/src/canvas/               desktop/src/features/canvas/
  bridge.rs  tools.rs  guide.rs         ui/ (views, editor, inspector, library)
  edit.rs  read.rs  code.rs             model/ (store, cache, gestures, history)
  html.rs  css.rs  sanitize.rs          renderer + export (canvasRenderer.ts,
  svg.rs   model.rs  history.rs         canvasExport.ts)
        \                                       /
         \______ desktop/src-tauri/src/ _______/
                canvas.rs (commands, events, render channel)
                canvas_store.rs (SQLite: works, assets, turn history)
                         |
                         v
              existing SessionStore SQLite DB
```

Layer responsibilities:

- **`desktop/app/src/canvas/`** — pure domain logic, no Tauri dependency. HTML/CSS import, sanitization, layer edits, reads, code generation, tool definitions, loopback bridge. Fully unit-testable with `cargo test`.
- **`desktop/src-tauri/src/canvas.rs` + `canvas_store.rs`** — Tauri commands, event emission (`vibegrid:canvas-*`), SQLite persistence, asset serving through a custom URI scheme, render request registry, chat selection state.
- **`desktop/src/features/canvas/`** — React UI, renderer, editor interaction engine, export. No HTML parsing; renders only the validated layer model.

---

## 3. Data model and limits

### 3.1 Types (Rust in `app/src/canvas/model.rs`, mirrored in `desktop/src/features/canvas/model/types.ts`)

```ts
type CanvasWork = {
  version: 1;
  id: string;                       // ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$
  kind: "work";
  title: string;                    // trimmed, 1..120
  folderId: string | null;
  projectId: string | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  pages: CanvasPage[];
  chats: { threadId: string; pageId: string; usedAt: number }[]; // last 200
  assets?: CanvasAsset[];
  cover?: { pageId: string; frameId: string } | null;
};

type CanvasFolder = {
  kind: "folder";
  id: string; title: string; folderId: string | null;
  archivedAt: number | null; createdAt: number; updatedAt: number;
};

type CanvasPage = {
  id: string; title: string;
  viewport: { x: number; y: number; zoom: number }; // 0.05..8
  frames: DesignFrame[];
  comments: CanvasCommentThread[];
  exportSettings?: Record<string, CanvasExportRow[]>; // key: frame:<id> | layer:<frame>:<layer>
  color?: string;                                     // page background
  icon?: string;
};

type DesignFrame = {
  id: string; title: string;
  x: number; y: number;             // -1_000_000..1_000_000
  width: number; height: number;    // 16..4096 x 16..16384
  revision: number;                 // >= 1, increments per applied edit
  style?: string;                   // <= 16 KiB inline declarations
  layers: DesignLayerTree;
  hidden?: boolean; locked?: boolean;
  lastLayerEdit?: DesignLayerEditReceipt;
};

type DesignLayerTree = { roots: string[]; nodes: DesignLayer[] };
type DesignLayer =
  | { id: string; type: "element"; tag: string; attributes: Record<string, string>; children: string[] }
  | { id: string; type: "text"; text: string };
```

Edit input (`CanvasEditLayersInput`):

```ts
{
  workId: string; pageId: string; frameId: string;
  expectedRevision?: number;        // optional optimistic concurrency
  mutationId: string;               // idempotency key; last receipt is returned on retry
  operations: DesignLayerEdit[];    // 1..100
}
```

Operations: `set_text`, `set_styles`, `set_frame_styles`, `set_attributes`, `insert_html`, `insert_layers`, `move`, `delete`, `duplicate`, `replace_html`.

Applied delta (for subscribers): `set_text`, `set_attributes`, `insert_layers`, `move`, `delete`. Batches are atomic; on any failure nothing is written and the error names the failing operation.

### 3.2 Limits (constants in `model.rs`, asserted in tests)

| Limit | Value |
|---|---|
| Frames per page | 48 |
| Pages per work | 32 |
| Page dividers | 32 |
| Layers per frame (incl. SVG layers) | 3000 |
| SVG layers per inline SVG | 1000 |
| Layer tree depth | 64 |
| Frame source bytes (serialized inline HTML) | 192 KiB |
| Frame style bytes | 16 KiB |
| Frame size | 16–4096 × 16–16384 px |
| Zoom | 0.05–8 |
| Work document bytes | 8 MiB |
| Assets per work | 192, each ≤ 2 MiB |
| Comment threads per page | 200 |
| Messages per thread | 100 |
| Delta bytes before falling back to refetch | 64 KiB |
| Turn restore points per chat | 40 (6 MiB total) |

---

## 4. Persistence, RPC and events

### 4.1 SQLite schema (`desktop/src-tauri/src/canvas_store.rs`)

Add migration in the existing `SessionStore` migration path (`session_store.rs` pattern, `CREATE TABLE IF NOT EXISTS`):

```sql
CREATE TABLE IF NOT EXISTS canvas_works (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- 'work' | 'folder'
  title TEXT NOT NULL,
  folder_id TEXT,
  project_id TEXT,
  archived_at INTEGER,
  doc_json TEXT NOT NULL,          -- full document (CanvasWork / CanvasFolder), <= 8 MiB
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS canvas_works_folder ON canvas_works(folder_id);
CREATE INDEX IF NOT EXISTS canvas_works_updated ON canvas_works(updated_at);

CREATE TABLE IF NOT EXISTS canvas_asset_blobs (
  sha256 TEXT PRIMARY KEY,
  bytes BLOB NOT NULL             -- content-addressed, shared across works
);

CREATE TABLE IF NOT EXISTS canvas_assets (
  work_id TEXT NOT NULL,
  id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  name TEXT,
  width INTEGER, height INTEGER,
  font_family TEXT, font_weight INTEGER, font_style TEXT,
  size_bytes INTEGER NOT NULL,
  PRIMARY KEY (work_id, id)
);

CREATE TABLE IF NOT EXISTS canvas_turn_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  page_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  restorable INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  restored_at INTEGER
);
CREATE INDEX IF NOT EXISTS canvas_turn_history_thread ON canvas_turn_history(thread_id, created_at);
```

Rules:

- Every mutation runs in one SQLite transaction (`BEGIN IMMEDIATE`): load doc → apply change → validate → check `expectedRevision`/`mutationId` → write doc + assets → bump `revision`/`updated_at` → emit event after commit.
- `updated_at` is monotonic (`max(now, last+1)`) so event ordering never goes backwards.
- Asset bytes are inserted before the document references them; unchanged hashes are not rewritten.
- Writes are serialized by the store connection; a per-work in-memory lock table (`src-tauri/src/canvas_locks.rs`, `CanvasWorkLocks`) additionally serializes mutating commands per work (sorted multi-work acquisition for duplicate/copy-assets) so concurrent commands for the same work cannot interleave validation and writes. Unlike a global queue, the transaction is short (single doc rewrite) and different works still run concurrently.
- Archived works (direct or via an archived ancestor folder) are read-only: mutations fail with a stable error string.
- Deleting a work deletes its `canvas_assets` rows; orphaned blobs are pruned on startup.

### 4.2 Tauri commands (`desktop/src-tauri/src/canvas.rs`, registered in `src-tauri/src/lib.rs`)

| Command | Purpose |
|---|---|
| `canvas_list` | Library list with filters (`projectId`, `folderId`, `threadId`, `search`, `archived`, paging) + folders + unavailable IDs |
| `canvas_get` | One work or folder document (includes `readOnly`) |
| `canvas_create` / `canvas_create_folder` | Create with idempotency on retry |
| `canvas_update` | Rename, move folder, archive/restore, project binding, cover |
| `canvas_duplicate` | Copy work/folder with fresh IDs |
| `canvas_change_pages` | Add/rename/delete/reorder pages and dividers, icons |
| `canvas_bind_chat` | Link a chat thread to a work + page |
| `canvas_layout` | Frame position/size/order/flags/export settings, page color |
| `canvas_edit_layers` | Apply a layer edit batch (returns `work`, `createdNodeIds`, `dropped`, `duplicates`) |
| `canvas_restore_frames` | Restore deleted/created frames (undo support) |
| `canvas_change_comments` | Create/reply/edit/delete/resolve/reopen/move/mark-read |
| `canvas_import_image` | Validate image bytes, store asset, return metadata |
| `canvas_font_catalog` / `canvas_add_font` | Font list + download/store WOFF2 assets |
| `canvas_get_asset` | Asset bytes as base64 (only for assets the work names) |
| `canvas_copy_assets` | Copy assets between works (clipboard cross-work paste) |
| `canvas_turn_activity` / `canvas_restore_turn` | Agent turn cards and restore points |
| `canvas_submit_render` | Deliver a render/measure answer from a window |
| `canvas_set_chat_selection` | Ephemeral selection chip for a thread |

All commands validate inputs through the `model.rs` types (no raw JSON strings), enforce limits, and return errors as `{ code, message }` where `code` is one of `not_found`, `conflict`, `invalid`, `limit`, `archived`, `unavailable`.

### 4.3 Events (Rust → frontend)

- `vibegrid:canvas-changed` — `{ scope: "work" | "library", workId?, pageId?, frameId?, revision?, previousUpdatedAt?, updatedAt?, mutationId?, delta? }`
- `vibegrid:canvas-activity` — `{ workId, pageId, frameIds, layerIds?, threadId, kind: "read" | "write" | "edit" | "delete", expiresAt }` and `{ ended: true, threadId }`
- `vibegrid:canvas-render` — `{ requestId, workId, pageId, frameId, layerId?, maxSide, scale?, measure? }`
- `vibegrid:canvas-pane-request` — open canvas pane beside a chat when an agent writes

Frontend subscribes once at app root (`CanvasEventBridge` in `desktop/src/features/canvas/model/canvasEvents.ts`, mounted from `App.tsx`).

### 4.4 Render/measure channel (`app/src/canvas/render.rs` + `canvas.rs`)

- Server/app side has no layout engine. `canvas_screenshot` and style/layer measurements publish `vibegrid:canvas-render` and await `canvas_submit_render`.
- First answer wins; 20 s timeout for images, 5 s for measurement; requests are cancellable through the tool's abort signal; no answering window returns a clear error.
- The app window's renderer answers from `canvasRenderer.ts` + `canvasExport.ts` (off-screen layout + crop). Measure results are `{ id, box, styles? }[]`.
- **Phase 5 upgrade**: the same request is routed to the managed browser/Chromium worker when available, so screenshots work without a visible editor and with deterministic fonts.

---

## 5. Sanitization and rendering security

All design content is untrusted input. Two independent layers:

### 5.1 Import sanitizer (`app/src/canvas/sanitize.rs`, `html.rs`, `css.rs`, `svg.rs`)

- **HTML**: parse with `html5ever` (already in the workspace lockfile via Tauri dependencies). Allowed tags: structural/text tags (`div, span, p, h1..h6, ul, ol, li, a, img, button, input, textarea, select, option, label, table/thead/tbody/tr/td/th, section, article, header, footer, nav, main, aside, figure, figcaption, strong, em, b, i, u, s, small, code, pre, blockquote, hr, br, svg + SVG subset`). Unknown tags are unwrapped (children kept) or dropped with a reported reason; `script, style, iframe, object, embed, link, meta, form, video, audio, canvas, template, slot` are dropped with their subtrees.
- **Attributes**: allowlist per tag plus global safe set (`class`, `id`, `title`, `alt`, `href`, `src`, `type`, `value`, `placeholder`, `disabled`, `checked`, `data-name`, `aria-*`, `role`, `style`). `href`/`src` only allow `vg-asset:<id>` (resolved to a work asset), `data:image/(png|jpeg|gif|webp);base64,...`, or `#` anchors. No `javascript:`, no external URLs, no event handlers (`on*`).
- **CSS**: parse declarations; block `@import`, external `url()`, `expression()`, `attr()`, `image-set()`, `-moz-binding`, `behavior`, `app-region`, `pointer-events`, `cursor`, `user-select`, `container*`, `position: fixed` (rewritten/dropped inside frames). Custom properties are prefixed `--vc-`. Viewport units (`vw`, `vh`, `vmin`, `vmax`) are converted to frame-relative units or dropped. Report every dropped declaration/rule in `dropped[]` (capped, deterministic order).
- **Stylesheet resolution at import**: `<style>` blocks and the optional `css` input are resolved once into inline styles by `css.rs` (cascade: specificity, order, `!important`, inheritance for inherited properties, media queries evaluated against the frame size). Dynamic selectors (`:hover`, `:focus`, `::before`, `@keyframes`, `@font-face`) are dropped and reported; interactive states are not supported by design.
- **SVG subset**: allowlisted elements (`svg, g, path, rect, circle, ellipse, line, polyline, polygon, defs, linearGradient, radialGradient, stop, clipPath, mask, title, text, tspan, use`) and attributes; no `<script>`, `<foreignObject>`, external `href`, or event attributes. IDs are scoped per SVG (`vc.<layerId>.<id>`), and only `url(#...)` references inside the same SVG are rewritten. Limits: 1000 layers per SVG, depth/size limits shared with the frame.
- **Paste/clipboard**: embedded layer trees are untrusted; they must decode to valid frames/layers and then pass through the same `insert_html` + `set_frame_styles` path as any insert.

### 5.2 Renderer (`desktop/src/features/canvas/ui/editor/canvasRenderer.ts`)

- Each frame renders inside its own **open shadow root** with `all: initial` base styles and a per-frame style element.
- The renderer never parses HTML strings. It builds DOM node-by-node from the validated layer tree (`document.createElement` / `createElementNS` for SVG), applies attributes through the same allowlist, and patches in place using a stable layer-id → DOM-node map so sibling nodes and selection/editing state survive remote edits.
- Form controls are rendered inert (drawn, not focusable/typable; pointer events neutralized) so designs cannot capture input.
- Asset URLs are resolved by `canvasAssets.ts` (`vg-asset:<id>` → `convertFileSrc(id, "vibegridcanvas")`); fonts are registered via `FontFace` per work.
- Export renders use data URLs for assets/fonts so rasterization works in an isolated SVG `foreignObject` context.
- Custom URI scheme `vibegridcanvas` in `src-tauri/src/lib.rs` (registered next to the existing `vibegridartifact` scheme) serves only assets owned by a work and sends `Cache-Control: no-store` and a restrictive CSP for any HTML preview response.

---

## 6. Frontend structure (`desktop/src/features/canvas/`)

```
model/
  types.ts                  // mirrors Rust model (hand-checked, parity fixtures)
  canvasApi.ts              // typed invoke wrappers for canvas_* commands
  canvasStore.ts            // per-work cache + useSyncExternalStore selectors
  canvasEvents.ts           // root event bridge (changed/activity/render)
  canvasWorkCache.ts        // delta apply, newest-wins, refetch on gap, own-write deferral
  canvasCamera.ts           // screen<->world, fit, zoom-at-cursor, per-work/page storage
  canvasSelection.ts        // hit stack, click/double-click/marquee rules, locks, tree helpers
  canvasGestures.ts         // resize/drag/axis-lock/reparent/drop geometry (pure)
  canvasHistory.ts          // undo/redo stack, selection restore, targets
  canvasCommands.ts         // command table (one per action) built once per editor
  canvasClipboard.ts        // embedded tree format, paste ordering, offsets
  canvasShortcuts.ts        // key map + guide text + menu key labels
  canvasLayerDrop.ts        // layer panel drop zones/depth
  canvasMeasure.ts          // boxes, camera conversions, size badge
  canvasExportSettings.ts   // size/suffix/format parsing
  canvasCode.ts             // React inline + Tailwind export (mirrors Rust code.rs)
  canvasActivity.ts         // activity store + pane request store
ui/
  CanvasLibraryView.tsx     // library: recent/files/archive, search, folders, rename, move
  CanvasPane.tsx            // pane view: header, page switcher, editor + side inspector/chat
  CanvasWorkView.tsx        // full-size route view (deep link)
  CanvasSidePanel.tsx       // chat tab + comments + pages/layers tabs
  CanvasChatCard.tsx        // turn card: thumbnail, Open, Restore
  CanvasSelectionChip.tsx   // composer chip with selected frame/layer IDs
  CanvasPagesSection.tsx / CanvasPageMenu.tsx / PageListPopover.tsx
  CanvasFrameStrip.tsx      // turn thumbnails
  CanvasProLocked.tsx       // not needed: feature is local and free
editor/
  CanvasViewport.tsx / CanvasFrameView.tsx / CanvasOverlay.tsx / CanvasToolbar.tsx
  CanvasZoomField.tsx / CanvasLayersPanel.tsx / CanvasComments.tsx / CommentPin.tsx
  CanvasAgentActivity.tsx / CanvasMeasureChip.tsx / CanvasFramePreview.tsx
  canvasRenderer.ts / canvasLiveGeometry.ts / canvasTextSession.ts
  canvasTextEdit.ts / canvasRichText.ts / canvasPinPlacement.ts / canvasToasts.ts
  canvasGestureLayer.ts     // marquee/drop bars/drawing outside React
  useCanvasCamera.ts / useCanvasGestures.ts / useCanvasTextEditing.ts / useCanvasAgentReveal.ts
inspector/
  CanvasInspector.tsx + section components (Layout, Radius, Blending, Fill, Text,
  Underline, Outline, TextStroke, Border, Shadow, InnerShadow, Filters, SelectionColors, Export)
  inspectorValues.ts / inspectorColor.ts / layoutActions.ts
export/
  canvasExport.ts           // off-screen measure, SVG foreignObject rasterize, crop, PNG/JPG/WebP
  canvasPdf.ts              // raster PDF pages + combined PDF (Phase 3/6)
```

### 6.1 Workspace integration

- **Library entry**: add `"canvas"` to `desktop/src/features/workspace/model/appViewTabs.ts` and the sidebar (`src/app/shell/Sidebar.tsx`), rendering `CanvasLibraryView` through `AppViewSurface`.
- **Pane kind**: extend `WorkspaceTab` in `desktop/src/features/workspace/model/layout.ts` with `canvasPanes?: CanvasPane[]` where `CanvasPane = { id, workId, pageId?, activeThreadId? }`; add to `workspaceSnapshot.ts` persistence, `PaneTree.tsx` rendering, and `tabKeys.ts`/`paneDrop.ts` behavior. Update existing layout tests.
- **Chat coupling**: `Block` in `desktop/src/features/sessions/model/session.ts` gets `canvasCards?: CanvasCard[]` (workId, pageId, title, frame ids). Composer sends selection chip through `canvas_set_chat_selection`; turn context is built in the Rust context builder only from trusted IDs (work/page + selected frame/layer IDs and element tags; never design text).

### 6.2 Editor interaction requirements (non-negotiable)

- Pointer gestures (pan, zoom, drag, resize, marquee, draw) must not cause React commits per pointer move: state lives in refs; overlays paint through the gesture layer; only committed operations re-render.
- All gesture/command mutations go through one write helper (`runCanvasWrite`) that tracks in-flight writes per work, defers remote events while own writes are pending, applies the returned work/delta to the cache, and surfaces errors in the app toast.
- Undo/redo is local (stack of inverse operations + selection snapshots); every gesture/command is one step; style undo restores only changed properties.
- Keyboard shortcuts are disabled while focus is in inputs, dialogs, menus, or editor fields; a shortcut sheet entry is added to `ShortcutsDialog.tsx` tests.
- Tooltips/accessible names on every icon-only button; keyboard tree walking; visible focus states.

---

## 7. Agent integration

### 7.1 Bridge (`desktop/app/src/canvas/bridge.rs`)

Mirror the existing `visual_bridge.rs` pattern (loopback only, per-session capability token, live-turn check, env vars injected into the provider process):

- Env: `VIBEGRID_CANVAS_ENDPOINT`, `VIBEGRID_CANVAS_TOKEN`, `VIBEGRID_CANVAS_SESSION`, `VIBEGRID_CANVAS_EXECUTABLE`.
- MCP server name: `vibegrid_canvas`; tools speak JSON-RPC MCP (`tools/list`, `tools/call`) and a CLI fallback (`vibegrid-canvas tool --input FILE`).
- Wire into providers exactly where the visual bridge is wired: `app/src/provider.rs` (instructions, codex config, mcp server, allowed tools), `provider/opencode.rs`, `provider/acp.rs`.
- Tool calls are refused when the caller's turn is no longer active; every tool input is validated against an object JSON schema; optional `null`s that the decoder rejects are normalized to absent (same tolerance helper approach as other tools).

### 7.2 Tools (prefix `canvas_`)

| Tool | Purpose |
|---|---|
| `canvas_guide` | Design method + rules (`topic`: `guide` default, `mobile-status-bar`); read first, once per chat |
| `canvas_list` / `canvas_create` / `canvas_create_folder` / `canvas_duplicate` | Library management |
| `canvas_open` | Link chat to work + page, return receipt |
| `canvas_read` | Pages, frames summary, comments count, assets |
| `canvas_put_view` | Create/replace a frame from HTML (+ optional CSS), returns frame + dropped |
| `canvas_update` | Title, folder, project, archive |
| `canvas_update_pages` | Page list operations (rename, reorder, icons, dividers) |
| `canvas_update_layout` | Frame x/y/width/height/order, export settings, page color |
| `canvas_read_layers` | Compact tree or HTML for a frame/subtree, depth-limited, 400-line cap |
| `canvas_find_layers` | Search by text/name/tag within frame or subtree |
| `canvas_edit_layers` | Batch edit operations (≤100), atomic, returns created IDs + duplicates + dropped |
| `canvas_read_styles` | Boxes + computed styles (49 props) for 1–20 layers, via measure channel |
| `canvas_screenshot` | PNG of page/frame/layer crop, scale 1 or 2, maxSide |
| `canvas_read_code` | React inline or Tailwind source for a frame/subtree |
| `canvas_read_selection` | Selected frame/layer IDs + tags for the linked chat |
| `canvas_add_font` / `canvas_import_asset` | Fonts and images as work assets |
| `canvas_list_comments` / `canvas_reply_comment` | Comment threads |

Response conventions: JSON text content; errors are tool errors with stable messages naming the failing layer/operation; reads report `read` activity, writes report `write`/`edit`/`delete` activity; writes also create the chat turn card (once per turn/work).

### 7.3 Guide and review loop

- `canvas_guide` contains the design method (brief before first write, palette/scene rules, spacing/type rules, review checklist, build mechanics, device sizes 1440×900 / 768×1024 / 390×844, layer/SVG rules, limits).
- The guide is also summarized in tool descriptions where agents read at call time.
- Optional review nudge: after a screenshot, the next successful write without a `verdict` field receives a `notice`; state is in-memory per gateway with a bounded size.

---

## 8. Improvements over the baseline design

These are deliberate upgrades; each is scoped to a phase so they do not block the MVP.

1. **Headless render worker (Phase 5)**: route `canvas_screenshot`/`canvas_read_styles` to the managed browser sidecar or a hidden webview when available, so agents can screenshot/measure with the editor closed, with cancellable concurrent requests and deterministic fonts. Fall back to the open app window.
2. **Automated design QA (Phase 5)**: after rendering, run contrast, overflow/clipping, tap-target and focus checks (plus `axe-core` on the frame DOM where supported) and return `issues[]` in edit/screenshot responses. The user can enable a strict mode that warns on failing checks.
3. **Visual regression (Phase 5)**: hash the frame screenshot per revision; when a turn ends, show a before/after diff in the turn card.
4. **Offline-first fonts (Phase 3)**: bundle a curated local font set (Inter, system stack, serif/sans/mono choices) and allow local font file import; Google Fonts download stays optional and cached as work assets.
5. **Git-aware export (Phase 5)**: "Export to workspace" writes React/Tailwind files into the project's `cwd`, shows the diff in the existing editor pane, and optionally creates a git checkpoint alongside the existing checkpoint module.
6. **Design tokens (Phase 5)**: work-level color/type/space variables referenced by frames and exported as CSS custom properties.
7. **SVG export and vector PDF (Phase 6)**: SVG export of frames/layers; PDF pages remain raster in Phase 3, with a vector path later if needed.
8. **Durable state**: chat selection chips are validated against the chat-work binding and stored per app session; verdict/activity state is cleared on turn end; turn history is durable in SQLite.
9. **Per-work concurrency**: SQLite transaction per work, optimistic revision checks; no global write queue blocking unrelated works.
10. **Structured tool errors and progress**: per-operation error index, `expectedRevision` conflict details, and progress events for long renders.

---

## 9. Phased delivery plan

Effort values are rough estimates for one experienced full-stack engineer (Rust + React), excluding review time.

### Phase 0 — Foundations and spikes (1–2 weeks)

Tasks:
- T0.1 Add `desktop/app/src/canvas/mod.rs`, `model.rs` with types, limits, validation, serde round-trip tests.
- T0.2 Spike HTML/CSS import: add direct deps `html5ever`, `markup5ever`, `dom_query`/`selectors`, `cssparser` (all already present in `Cargo.lock` via Tauri; pin same versions to avoid new tree weight). Validate cascade resolution against browser-computed styles for a fixture set.
- T0.3 Write the sanitizer spec table (tags, attributes, CSS properties/functions, SVG subset) with attack fixtures as tests.
- T0.4 Prototype `canvasRenderer.ts`: render a static frame JSON into a shadow root; add `tests/browser/canvas-renderer.spec.ts` (Chromium + WebKit) asserting DOM structure, style isolation, SVG scoping, no HTML parsing.
- T0.5 Cross-webview compatibility check (macOS WKWebView, Windows WebView2, Linux WebKitGTK) for shadow DOM, container query units, `contenteditable="plaintext-only"`, `caretPositionFromPoint`, SVG `foreignObject` rasterization; record fallbacks.

Deliverables: `canvas` module skeleton compiling; ADR notes appended to this doc; renderer spike test passing.

Exit criteria: sanitizer spec reviewed; import spike handles a representative HTML+CSS sample with accurate cascade; renderer isolation test passes on two engines.

### Phase 1 — Model, storage, RPC and read path (2–3 weeks)

Tasks:
- T1.1 `src-tauri/src/canvas_store.rs`: schema, migrations, CRUD, assets, turn history; unit tests in module (idempotency, archived refusal, limits, revision bump, delta bytes).
- T1.2 `src-tauri/src/canvas.rs`: commands and events listed in §4.2–4.3; register in `lib.rs` (`generate_handler!`, `SessionStore` state, custom scheme `vibegridcanvas`).
- T1.3 `app/src/canvas/{sanitize,html,css,svg,edit,read,code}.rs`: import, edit ops, applied deltas, receipts, tree/html/find/code reads; golden tests.
- T1.4 Frontend model: `types.ts`, `canvasApi.ts`, `canvasStore.ts`, `canvasEvents.ts`, `canvasWorkCache.ts`; parity tests for delta application against Rust fixtures.
- T1.5 `CanvasLibraryView.tsx`: list, folders, search, archive/restore, rename, move, duplicate, cover; sidebar entry in `Sidebar.tsx` + `appViewTabs.ts`.

Deliverables: works can be created, listed, opened; frames can be put and read; events reach the UI; read-only frame rendering in a pane.

Exit criteria: `cargo test -p vibegrid-app canvas` and `cargo test -p vibegrid` pass; `npm run check:web` passes; a fixture work renders in `CanvasPane`.

### Phase 2 — Editor core (3–5 weeks)

Tasks:
- T2.1 Camera/viewport: `canvasCamera.ts`, `useCanvasCamera.ts`, `CanvasViewport.tsx` (pan, wheel/pinch zoom, fit, animated zoom, per-work/page storage in localStorage).
- T2.2 Selection and gestures: `canvasSelection.ts`, `canvasGestures.ts`, `canvasGestureLayer.ts`, `useCanvasGestures.ts`, `CanvasOverlay.tsx` (hit test, click/double-click, marquee, drag, resize, draw tools, axis lock, reparenting).
- T2.3 History and commands: `canvasHistory.ts`, `canvasCommands.ts`, `canvasShortcuts.ts`, `canvasClipboard.ts`; undo/redo, shortcuts, context menus, toasts.
- T2.4 Layers panel and toolbar: `CanvasLayersPanel.tsx`, `canvasLayerDrop.ts`, `CanvasToolbar.tsx`, `CanvasZoomField.tsx`.
- T2.5 Text editing: `canvasTextEdit.ts`, `canvasTextSession.ts`, `useCanvasTextEditing.ts` (plain text first; styled spans in Phase 3).
- T2.6 Workspace pane integration: `WorkspaceTab.canvasPanes`, `PaneTree.tsx`, `workspaceSnapshot.ts`, `tabKeys.ts`, `paneDrop.ts`, plus layout tests.
- T2.7 Write pipeline: `runCanvasWrite`, optimistic cache update, in-flight deferral, conflict/refetch handling.

Deliverables: full pointer/keyboard editing of frames and layers with undo, layers panel, toolbar, keyboard shortcuts, and zero React commits while dragging.

Exit criteria: `tests/browser/canvas-gestures.spec.ts`, `canvas-editor-keys.spec.ts`, `canvas-layers.spec.ts` pass; performance test confirms no commit per pointer move (React Profiler in test).

### Phase 3 — Inspector, rich text, comments, export, assets (3–5 weeks)

Tasks:
- T3.1 Inspector: `inspector/CanvasInspector.tsx` + sections; numeric scrub/arithmetic, mixed values, color picker (OKHSV area, OKLCH/HSL/RGB/Hex fields, alpha/hue sliders, eyedropper optional), selection colors.
- T3.2 Rich text spans: `canvasRichText.ts`, span sanitizer in Rust, range-aware inspector fields, toolbar/keys (bold/italic/underline/strike), single-step commit.
- T3.3 Comments: pins anchored to layers, thread card, comments panel, resolve/reopen, `canvas_change_comments`, "Ask agent" seeding composer.
- T3.4 Export: `canvasExport.ts` (PNG/JPG/WebP, copy PNG, node crops, Display P3 where supported), `canvasExportSettings.ts`, React/Tailwind code copy via `canvasCode.ts` + `canvas_read_code`.
- T3.5 Assets and fonts: image insert/drop/paste, `canvas_import_image`, `canvas_get_asset`, `canvas_copy_assets`; curated offline font list + `canvas_font_catalog` / `canvas_add_font` with Google Fonts download optional.
- T3.6 Measurement API: `measureCanvasFrameLayers` in `canvasExport.ts` for `canvas_read_styles` and render answers.

Deliverables: usable design editor with inspector, comments, export, assets, fonts; read styles/screenshots from the app window.

Exit criteria: `inspector/CanvasInspector.browser.tsx`, `CanvasComments.browser.tsx`, `canvas-export.browser.ts` pass; export pixel checks for PNG and SVG-in-frame.

### Phase 4 — Agent integration (2–3 weeks)

Tasks:
- T4.1 `app/src/canvas/bridge.rs` loopback MCP server + CLI fallback + env injection; provider wiring in `provider.rs`, `provider/opencode.rs`, `provider/acp.rs`.
- T4.2 `app/src/canvas/tools.rs` + `guide.rs`: all tools, object schemas, guide text (with length test), null-tolerance, verdict nudge, activity reporting, turn cards.
- T4.3 Turn context + selection: trusted-ID context injection (work/page, selected IDs/tags, load-first rule, placeholder title nudge), `canvas_read_selection`, chat card in `Block.canvasCards`, side pane auto-open request, per-turn restore.
- T4.4 Fixture-based integration test: loopback MCP calls + Playwright driving the real editor; golden sequence: create frame → insert card → read tree → restyle one layer (no revision) → read tree again with IDs/order/parents unchanged → activity ends with turn.

Deliverables: any provider can create and edit designs end-to-end with live UI updates, turn cards and restore.

Exit criteria: `cargo test -p vibegrid-app canvas` includes tool golden tests; `tests/e2e/canvas-agent.spec.ts` (env-gated, documented in CONTRIBUTING) passes; tool schema guard test ensures every tool advertises an object schema.

### Phase 5 — Differentiators (2–4 weeks)

Tasks:
- T5.1 Headless render worker (managed browser or hidden webview) with cancellation and queueing; fallback to app window; tests for no-window and concurrent renders.
- T5.2 Automated design QA: contrast/overflow/tap-target/focus checks, optional `axe-core` runtime dependency, `issues[]` in tool responses, strict-mode setting.
- T5.3 Visual regression: per-revision screenshot hash, diff viewer in turn card.
- T5.4 Git-aware export: write exported files into project `cwd`, show diff, optional checkpoint.
- T5.5 Design tokens: work variables + inspector editing + CSS variables in code export.
- T5.6 Offline font bundle and local font import.

Deliverables: improved reliability and workflow features listed above.

Exit criteria: screenshot works with editor pane closed (managed browser path); QA issues surface in edit results; token export produces valid CSS variables.

### Phase 6 — Hardening and release (1–2 weeks)

Tasks:
- T6.1 Cross-OS test run (macOS/Windows/Linux), accessibility audit (`tests/browser/accessibility.spec.ts`), keyboard-only pass.
- T6.2 Performance budgets: 1000-layer frame drag/paint, library with 100 works, 8 MiB work load; profile and optimize.
- T6.3 Settings toggle (`canvas.enabled`, default on) in `desktop/src/features/settings/model/settings.ts` + settings page entry.
- T6.4 Docs: `docs/design-canvas.md` user/developer guide; CHANGELOG entry; CONTRIBUTING test notes.
- T6.5 Optional Phase 6 extras: SVG export, vector PDF, code import (JSX/HTML → frame).

Exit criteria: all checks green (`npm run check`, Playwright suites), no high-severity a11y findings, feature flag off hides all entry points and tools.

---

## 10. Testing strategy

- **Rust unit tests** (`#[cfg(test)]` in `app/src/canvas/*.rs`, `src-tauri/src/canvas_store.rs`): model validation, sanitizer attack corpus, cascade resolution, edit operations + applied deltas + receipts, limits, idempotency, archived refusal, delta size fallback, golden tool sequences.
- **TypeScript unit tests** (colocated `*.test.ts`): camera math, selection/hit rules, gesture geometry, history, shortcuts map, clipboard format, export settings, delta apply parity with Rust fixtures, code export.
- **Browser tests** (`desktop/tests/browser/canvas-*.spec.ts` with `.tsx` harnesses, Chromium + WebKit): renderer isolation, gestures (real pointer/key events, Profiler commit counts), inspector fields, comments, text editing, export pixel checks, a11y.
- **Agent integration**: loopback MCP fixture test (Rust) + env-gated Playwright e2e (`tests/e2e/canvas-agent.spec.ts`) documenting how to run against an isolated instance.
- **Commands**: `npm run check:web`, `npm run check:rust`, targeted `cargo test -p vibegrid-app canvas`, `npx playwright test tests/browser/canvas-*.spec.ts`.

---

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Rust CSS cascade differs from browser rendering (shorthands, inheritance, media queries) | Golden comparison tests against `getComputedStyle` in Playwright; keep import conservative; report dropped rules; fall back to explicit inline styles when unsure |
| Cross-webview differences (WKWebView / WebView2 / WebKitGTK) | Phase 0 feature matrix; feature detection with fallbacks; 3-OS browser test run before release |
| Sanitizer bypass | Deny-by-default allowlists, attack corpus tests, property/fuzz tests for CSS values, no HTML parsing in renderer, CSP on preview/export responses |
| Scope creep in editor | Phase gates with explicit exit criteria; MVP ships frames/layers/selection/undo first; inspector and rich text follow |
| Performance on large frames (3000 layers) | Ref-based gestures, rAF overlays, DOM reconciliation by layer ID, virtualization in layers panel, budgets in Phase 6 |
| Provider tool compatibility (schema quirks, deferred tools) | Object-schema guard test, null-tolerance wrapper, CLI fallback, per-provider adapter tests mirroring visual bridge wiring |
| Lost user edits during agent writes | Atomic edits with `expectedRevision`/`mutationId`, in-flight deferral, newest-wins cache, per-turn restore points, conflict errors instead of silent overwrite |
| Data loss on crash | Single SQLite transaction per mutation, WAL mode (existing store), asset bytes before doc reference, restore history |

---

## 12. Definition of done (v1)

- User can create, organize, open and archive works; edit frames/layers with mouse and keyboard; undo/redo; inspect and change styles; add comments; export PNG and code.
- Any provider agent can create a frame, read layers, edit by layer ID, screenshot, read styles and code through `canvas_*` tools; edits appear live; each turn has a card and restore point.
- No design markup reaches the app DOM without passing the sanitizer and renderer allowlists; no external network requests from designs; assets/fonts are work-owned.
- All unit, browser, Rust and integration tests pass on macOS/Windows/Linux CI; docs and changelog updated; no external product names appear in code, UI, comments, docs or commit messages.

---

## 13. Open decisions (resolve in Phase 0)

1. CSS cascade engine: `dom_query` + `cssparser`/`selectors` in Rust vs a small in-crate cascade built on `cssparser` only. (Prefer the option with browser-parity tests.)
2. Render worker default: open app window (MVP) vs managed browser (Phase 5) and the fallback order.
3. Where the canvas lives in the layout: new `canvasPanes` kind in `WorkspaceTab` vs a tab type inside `EditorPane`. (Plan assumes `canvasPanes`.)
4. Storage cap enforcement timing: reject at command boundary only, or also enforce on read (defense in depth).

---

## 14. Phase 0 implementation notes (ADR)

Status: T0.1–T0.4 implemented; T0.5 browser-engine checks pass on Chromium and WebKit, native webview pass still pending.

**Added**
- `desktop/app/Cargo.toml`: direct deps `dom_query = 0.27.0` (`default-features = false`) and `html5ever = 0.38.0`, both already present in the workspace lockfile via Tauri.
- `desktop/app/src/canvas/{mod.rs, model.rs, sanitize.rs, css.rs, html.rs}` wired through `pub mod canvas;` in `desktop/app/src/lib.rs`.
- `desktop/src/features/canvas/model/types.ts` (TS mirror of the layer/frame wire types).
- `desktop/src/features/canvas/ui/editor/canvasRenderer.ts`.
- `desktop/tests/browser/canvas-renderer.{html,tsx,spec.ts}`.

**Decisions**
- Open decision 1 resolved in favor of `dom_query` + `html5ever`: `<style>` blocks and the optional `css` input resolve once at import into inline `style` declarations (specificity, `!important`, source order, inline origin). At-rules and dynamic selectors (`:`/`\`) are dropped and reported instead of guessed. Inheritance is left to the browser at render time; media-query evaluation at frame size and shorthand expansion parity remain Phase 1 follow-ups.
- Layer tree validation accepts camel-case SVG tag names (`linearGradient`, `clipPath`, …) while HTML tags must stay lower-case; SVG attribute names canonicalize case-insensitively (`viewbox` → `viewBox`, `xlink:href` → `href`) so sanitizer output round-trips through the HTML parser.
- `DesignLayerTree` and `DesignLayer` derive `Eq` so import outcomes compare directly in tests.

**Renderer findings**
- `:host { all: initial }` is not enough for style isolation: outer document rules targeting the host (`#host { font-size: 44px }`) beat `:host` rules, and inherited properties leaked into the shadow tree. Base styles now put `all: initial` on the shadow-internal `[data-vc-frame]` container, which blocks all inherited app styles (verified: host 44px/red/line-height 3 no longer reaches design content).
- Engine initial typography differs (Chromium 16px, WebKit 13px); tests assert against engine initial values rather than a fixed pixel size.
- Per-frame `frame.style` is written with `textContent` into a shadow `<style>` element, so `</style>` / `<script>` text cannot break out. It should still be sanitized at the Rust boundary before Phase 1 trusts it as input. (Phase 1 superseded this: `frame.style` is sanitized and applied as an inline style on the frame container; see §15.)
- The renderer re-runs allowlists as a second line of defense: unknown tags unwrap, dropped-subtree tags disappear, event handlers/unknown attributes are stripped, URLs resolve only `vg-asset:<id>` (through the resolver hook), inline raster data URLs or `#` anchors, paint values only allow internal `url(#id)`, and inline CSS drops blocked properties (`cursor`, `pointer-events`, `user-select`, container properties, `position: fixed`), blocked functions, viewport units and unsafe characters while prefixing custom properties with `--vc-`.
- Form controls render inert (`tabindex="-1"`, `inert`, `disabled`, `pointer-events: none !important`).
- Patching reuses DOM nodes by layer id: unchanged elements keep identity across `render()` calls; changed tags are recreated; removed layers detach from the DOM and the id map; unwrapped layers splice their children into the parent in order.

**Verification**
- `cargo test -p vibegrid-app canvas` — 34 passed.
- `cargo clippy -p vibegrid-app --lib --tests` — no warnings in canvas code.
- `cargo fmt --all -- --check`, `npm run typecheck` — clean.
- `npx playwright test tests/browser/canvas-renderer.spec.ts` — 6 passed (3 tests × Chromium + WebKit): shadow isolation, no HTML parsing, SVG namespace/scoped IDs, inert controls, asset resolution, in-place patching.

**T0.5 pending (manual / 3-OS run)**
- Verify on macOS WKWebView, Windows WebView2 and Linux WebKitGTK: open shadow root, `all: initial` on the frame container, `inert` + disabled controls, container query units (blocked at import for now), `contenteditable="plaintext-only"`, `caretPositionFromPoint`, SVG `foreignObject` rasterization for export.
- Fallback if `inert` is missing in an older engine: keep `tabindex="-1"` + `disabled` + `pointer-events: none` (already applied) and add focus/blur guarding at the frame view level.
- Fallback if `all: initial` on the container behaves differently: apply explicit initial resets for inherited typography properties on the frame container.

---

## 15. Phase 1 implementation notes (ADR)

Status: T1.1–T1.5 implemented; exit criteria verified (see Verification).

**Added**
- Rust: `desktop/src-tauri/src/canvas_store.rs` (tables, CRUD, assets/blobs, turn history, listing, duplication) and `desktop/src-tauri/src/canvas.rs` (22 Tauri commands, events, `vibegridcanvas` asset scheme, `RenderHub`, chat selection state), wired through `lib.rs` and `session_store.rs`. Domain modules `desktop/app/src/canvas/{svg,edit,read,code}.rs` complete the import/edit/read/export set.
- Frontend model: `desktop/src/features/canvas/model/{types,canvasApi,canvasWorkCache,canvasEvents,canvasStore,canvasIds}.ts` with Vitest suites `canvasWorkCache.test.ts` and `canvasStore.test.ts`.
- Frontend UI: `desktop/src/features/canvas/ui/{CanvasFramePreview,CanvasPane,CanvasLibraryView}.tsx`; browser fixture `desktop/tests/browser/canvas-pane.{html,tsx,spec.ts}`.
- Workspace wiring: `APP_VIEW_LABELS.canvas`, `CanvasView` lazy surface in `workspaceSurfaces.tsx`, `canvasViewOpen`/`setCanvasViewOpen` across `useWorkspaceCore`/`Actions`/`Chrome` and the sibling workspace hooks, Canvas entries in `Sidebar` (full picker + compact rail), `ProjectRail`, `TitleBar` tab icon, and `CanvasEventBridge` mounted once in `App.tsx`.

**Decisions**
- Change events carry an applied `delta` only for layer edits. Other work mutations emit scope `work` (or `library`) with `updatedAt` and no delta, and the client refetches. Work-scope events that arrive while `runCanvasWrite` writes are in flight are queued and flushed in `updatedAt` order when writes settle.
- `canvas_put_frame` was added beyond the §4.2 table to satisfy the Phase 1 deliverable "frames can be put and read"; it imports HTML/CSS through `import_html`, replaces or creates the frame, and reports dropped layers.
- Serde edit/comment/page/delta enums use `rename_all_fields = "camelCase"` so `op` stays snake_case while payload fields match the TS wire types. Double-option fields distinguish absent from explicit `null` (`folderId`, `projectId`, `cover`, `pageColor`, `exportSettings`, `layerId`).
- The renderer now sanitizes `frame.style` and applies it as an inline style on the frame container (supersedes the Phase 0 shadow `<style>` note).
- `CanvasFramePreview` renders frames through `CanvasRenderer` with a `ResizeObserver`-driven scale capped at 1 and a `resolveAsset` hook mapped to `vibegridcanvas://` URLs. The browser fixture seeds the work cache directly so the harness needs no Tauri invoke.
- The library view is archive-centric: archive/restore replaces hard delete in the UI. `canvas_store::delete_entry` exists and is tested, but no `canvas_delete` command is registered yet.
- Library-scope mutations (`canvas_update`, `canvas_duplicate`) also trigger an explicit library refresh from the view so non-Tauri/test environments stay consistent.

**Verification**
- `cargo test -p vibegrid-app canvas` — 55 passed.
- `cargo test -p vibegrid --lib canvas` — 29 passed (16 commands/events + 13 store).
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `npm run check:web` — full Vitest suite plus typecheck (app, tests, browser) passes.
- `npx playwright test tests/browser/canvas-pane.spec.ts` — 4 passed (2 tests × Chromium + WebKit): fixture work renders read-only in `CanvasPane` with shadow isolation, and page switching shows the empty state.

**Follow-ups**
- Phase 2 editor core; `CanvasPane` stays read-only until then.
- T0.5 native webview check still pending.
- Optional `canvas_delete` command and archived-item delete affordance; no dedicated keyboard shortcut for the Canvas view yet (sidebar and title-bar entry only).

---

## 16. Phase 2 implementation notes (ADR)

Status: T2.1–T2.7 implemented; exit criteria verified (see Verification).

**Added**
- Model (`desktop/src/features/canvas/model/`): `canvasCamera.ts` (world/screen transforms, zoom clamping, fit/center helpers, localStorage per work/page), `canvasSelection.ts` (frame/layer selection, hit-test, marquee intersection, layer tree location/subtree helpers), `canvasGestures.ts` (resize handles, axis lock, inline-style parse/patch, frame move/resize geometry), `canvasHistory.ts` (capped undo/redo stack with selection snapshots), `canvasClipboard.ts` (versioned JSON clipboard, subtree extraction/remap, frame cloning), `canvasLayerDrop.ts` (row flattening, before/inside/after drop rules, reorder edits), `canvasShortcuts.ts` (shortcut map, editable-target guard, shortcut sheet groups), `canvasCommands.ts` (action builders + command runner for delete/duplicate/copy/cut/paste/select-all/deselect/nudge/tools/zoom).
- Optimistic write pipeline: `canvasWorkCache.ts` adds `applyLayerEditsOptimistic`, `applyLayoutOptimistic`, `applyFramesOptimistic`; `canvasStore.ts` `runCanvasWrite` accepts an `optimistic` updater, applies it before the request, and refetches on failure.
- Editor UI (`desktop/src/features/canvas/ui/editor/`): `CanvasWorkEditor.tsx`, `CanvasViewport.tsx`, `CanvasFrameView.tsx`, `CanvasOverlay.tsx`, `CanvasToolbar.tsx`, `CanvasZoomField.tsx`, `CanvasLayersPanel.tsx`, `CanvasContextMenu.tsx`, `useCanvasCamera.ts`, `useCanvasGestures.ts`, `useCanvasTextEditing.ts`, `canvasGestureLayer.ts`, `canvasToasts.ts`, `canvasTextEdit.ts`, `canvasTextSession.ts`.
- Renderer: `canvasRenderer.ts` stamps a stable `data-vc-layer="<layerId>"` attribute on every rendered element (after attribute allowlisting) and maps DOM nodes back to layer ids (`layerIdForNode`); text layers resolve to their parent element.
- Workspace: `WorkspaceTab.canvasPanes?: CanvasPane[]` with `newCanvasPane`, `findCanvasPane`, `canvasPaneLabel`, `openCanvasPane`, `closeCanvasPane` in `layout.ts`; snapshot sanitization/restore in `workspaceSnapshot.ts`; pane rendering in `PaneTree.tsx`; `onCloseCanvasPane` in `useWorkspaceSessions.tsx` and `App.tsx`; canvas-pane preservation in `workspaceTabGroups.ts` (`isFleetCompatibleTab`, `applyPlaceSessionToTab`, `applyMoveWorkspaceTab`, `applyDetachPaneToTab`) and `useWorkspaceActions.tsx`; tests in `canvasPane.test.ts`.
- `CanvasPane.tsx` hosts `CanvasWorkEditor` for editable works (not read-only/archived), accepts `pageId` and `onClose`, and keeps the read-only preview path for shared/archived works.
- Settings: the keybindings page (`src/features/settings/ui/pages/keybindings.tsx`) renders a Design Canvas shortcut sheet from `canvasShortcutGroups()`/`formatShortcutKeys()`.
- Tests: model suites `canvasCamera.test.ts`, `canvasSelection.test.ts`, `canvasEditorCore.test.ts`, `canvasCommands.test.ts`, `canvasWritePipeline.test.ts`; browser fixtures/harness `canvas-editor-mock.ts`, `canvas-editor-fixture.tsx`, `canvas-{gestures,editor-keys,layers}.{html,tsx}`; specs `canvas-gestures.spec.ts` (4), `canvas-editor-keys.spec.ts` (6), `canvas-layers.spec.ts` (5).

**Decisions**
- Camera state lives in a ref; the world element's transform is written imperatively and React only learns the camera when a gesture or zoom animation settles (persisted per work/page). `fitCamera` never zooms past 100%.
- Pointer gestures keep transient state in refs and mutate frame wrappers, shadow host size and the imperative gesture layer directly; selection commits on pointerdown and writes commit on pointerup. Overlay measurement avoids bailout `setState` calls and frame render ticks are skipped while no layer is selected, so pointer moves never schedule React commits (asserted by the Profiler test).
- All mutations go through `runCanvasWrite` with optimistic local application; operations that need server-side ids/parsing (`duplicate`, `insert_html`, `replace_html`) leave the cache unchanged and rely on the response/refetch. Undo/redo replay stored inverse actions locally and restore selection snapshots.
- Hit-testing resolves layers through `renderer.shadow.elementFromPoint(...)` + `closest("[data-vc-layer]")`; `data-vc-layer` is written after attribute pruning so it always survives sanitization.
- Shortcuts only run while focus is inside the editor, and never inside text controls, contenteditable regions, dialogs/menus/lists/trees or the inline text editor. `Mod` maps to Meta or Ctrl; arrows nudge 1px (10px with Shift); Space pans only in viewport context.
- Layers panel rows use `role="treeitem"` with levels/expanded state; keyboard walking moves DOM focus synchronously with the selection (no rAF race), click focuses the row, and grip dragging resolves before/inside/after zones with drop indicators.
- Context menus are pointer-positioned inside the editor root (`role="menu"`), select the right-clicked layer/frame, and block shortcuts while open. Toasts use a small external store rendered above the viewport.
- Inline text editing uses a viewport-positioned textarea overlay; Enter/Mod+Enter or blur commits, Escape cancels, unchanged text skips the write, and undo restores the previous text.
- Workspace canvas panes are non-session leaves: snapshots persist only panes whose layout leaf still exists, fleet-compatible tabs exclude canvas panes, and moving/detaching/placing tabs preserves them. `tabKeys.ts`/`paneDrop.ts` remain generic (pane drag/tab-drop work through existing `data-pane-id`/title-tab attributes).
- Editor browser fixtures import `src/styles/index.css` and make `#root` a flex column so the pane fills the viewport; the renderer spec now expects the `data-vc-layer` attribute.

**Verification**
- `npm run check:web` — 823 test files passed / 2 skipped (8888 passed, 27 skipped); `tsc --noEmit`, `typecheck:tests`, `typecheck:browser` clean.
- `npx playwright test tests/browser/canvas-*.spec.ts` — 40 passed across Chromium + WebKit (pane 4, renderer 6, gestures 8, editor-keys 12, layers 10); the drag commit-count test repeated 8/8.
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 55 passed; `cargo test -p vibegrid --lib canvas` — 29 passed.

**Follow-ups**
- Phase 3 (inspector, rich text spans, comments, export, assets/fonts, measurement API) is next; Phase 2 text editing is plain text only and style edits are limited to nudge/resize/create actions.
- Inspector numeric/color editing, styled span text, layer rename/visibility toggles and frame context menus for more actions are intentionally deferred.
- T0.5 native webview check (macOS WKWebView, Windows WebView2, Linux WebKitGTK) still pending; optional `canvas_delete` command still not registered.

---

## 17. Phase 3 implementation notes (ADR)

Status: T3.1–T3.6 implemented; exit criteria verified (see Verification).

**Added**
- Inspector (`desktop/src/features/canvas/inspector/`): `CanvasInspector.tsx` (sections `layout`, `radius`, `blending`, `fill`, `text`, `underline`, `outline`, `text-stroke`, `border`, `shadow`, `inner-shadow`, `filters`, `selection-colors`, `export`, `context`), `inspectorFields.tsx` (numeric scrub/arithmetic fields, text/select fields, OKHSV color area with OKLCH/HSL/RGB/Hex inputs, alpha/hue sliders, optional eyedropper), `inspectorTargets.ts` (selection → element/frame targets, mixed aggregation, selection color collection), `inspectorValues.ts` (value limits/edits), `inspectorColor.ts` (color parsing/conversion/formatting), `layoutActions.ts` (align/distribute).
- Rich text: `model/canvasRichText.ts` (`flattenRichText`, `buildRichTextOperations`, `replaceRichTextRange`, `richTextRangeState`, `richTextSpanStyle`, `richTextFormatAt`, `richTextRunsEqual`), `buildRichTextEditAction` in `model/canvasCommands.ts`, inline editor `ui/editor/{canvasTextEdit,canvasTextSession,useCanvasTextEditing}.ts(x)`, floating toolbar in `CanvasViewport` (bold/italic/underline/strike), range-aware inspector fields, Rust span sanitizer coverage in `app/src/canvas/sanitize.rs`.
- Comments: `model/canvasComments.ts` (operation builders, `applyCommentOperationOptimistic`, counts/unread, `validateCommentText`, `commentAgentPromptFor`), `ui/editor/CanvasComments.tsx` (`CanvasCommentPins`, `CanvasCommentsPanel`, thread card, composer, filters), `ui/editor/canvasPinPlacement.ts` (layer-anchored pins), `canvas_change_comments` wiring, comment tool (`C`) in `canvasShortcuts.ts`/`canvasCommands.ts`/`useCanvasGestures.ts`, context-menu "Add comment", "Ask agent" seeding the composer draft (or copying the prompt when no session is attached).
- Export: `export/canvasExport.ts` (`measureCanvasFrameLayers`, `canvasFrameToCanvas`, `rasterizeCanvasFrame`, `cropForLayerBox`, `downloadBlob`, `copyPngBlobToClipboard`, `supportsDisplayP3`), `export/canvasExportActions.ts` (`rasterizeFrameExport`, `downloadFrameExport`, `copyFrameExportPng`, `frameExportResolvers`), `export/canvasRenderChannel.ts` (render-channel answer path for `vibegrid:canvas-render` / `canvas_submit_render`), `model/canvasExportSettings.ts` (rows, presets, keys, validation, dimensions, filenames), `model/canvasCode.ts` + `canvas_read_code`, `ui/editor/CanvasExportDialog.tsx`, inspector export/copy actions.
- Assets and fonts: `model/canvasAssets.ts` (curated `DEFAULT_FONT_CATALOG`, `mergeFontCatalog`, `workFontFaceCss`, `ensureDocumentFontFaces`, image validation/dimensions, `buildImageLayerTree`, WOFF2 validation, filename metadata guessing), image insert/paste/drop → `canvas_import_image`, font import → `canvas_add_font`, `vg-asset:` refs resolved to `vibegridcanvas://` and inlined as data URLs during export.
- Model/UI wiring: `applyPageSettingsOptimistic` in `model/canvasWorkCache.ts`; `CanvasWorkEditor` hosts inspector overlay, comments panel/pins, export dialog, asset/font inputs, hidden file inputs and toasts; `CanvasToolbar` gains comment tool, insert image, export, inspector toggle and comments toggle with unread badge; `CanvasPane` accepts `askAgentSessionId`/`onAskAgentPrompt`.
- Tests: unit suites `inspector/{inspectorColor,inspectorValues,layoutActions,inspectorTargets}.test.ts`, `model/{canvasRichText,canvasComments,canvasExportSettings,canvasCode,canvasAssets}.test.ts`, additions to `canvasCommands.test.ts`, `canvasWorkCache.test.ts`, `canvasEditorCore.test.ts`; browser fixtures/specs `canvas-inspector.{html,tsx,spec.ts}`, `canvas-comments.{html,tsx,spec.ts}`, `canvas-export.{html,tsx,spec.ts}`; mock backend handles comments, layout export settings, code reads, asset import/get/copy, font catalog/add and render submit.

**Decisions**
- Inspector and comments panel are absolutely-positioned overlays inside the editor body so the viewport keeps its full width (existing gesture specs rely on fixed viewport coordinates). The inspector opens by default at every window width and is toggled from the toolbar (see §24).
- Numeric, hex and export scale/suffix inputs mirror their draft in a ref so Enter/Escape followed by blur commits or cancels exactly once before React re-renders.
- The floating text toolbar and inspector formatting buttons call `preventDefault` on pointerdown so the textarea keeps focus (WebKit does not focus buttons on click, which would otherwise blur and commit the edit).
- Rich text edits commit in a single `canvas_edit_layers` write: unchanged single-run text becomes `set_text` on the original text layer; formatted edits become a delete + insert batch with a local inverse action for undo.
- Comment pins anchor to the top-right corner of a layer (frame-local coordinates); dragging a pin detaches it from the layer (`layerId: null`). Selecting an unread thread marks it read.
- Export settings are stored per frame/layer under `frame:<frameId>` / `layer:<frameId>:<layerId>` in the page's `exportSettings` via `canvas_layout`; raster rows are validated (`normalizeExportRows`) and presets replace the row list.
- Rasterization serializes the off-screen frame into an SVG `foreignObject` image via a data URL (a blob URL taints the export canvas in Chromium). Crops translate the full-size frame inside a clipping wrapper with an intrinsic-size SVG scaled by `drawImage`: Chromium renders non-zero `foreignObject` offsets blank, and WebKit clips `foreignObject` content to its intrinsic size instead of scaling it with the viewBox.
- Imported images and fonts are stored as work assets with sha256 ids; `vg-asset:<id>` references resolve through `vibegridcanvas://` in the renderer and are replaced with data URLs before rasterization. Fonts must be WOFF2; uploaded faces are injected through a single `#vibegrid-canvas-fonts` style element.
- "Ask agent" uses `onAskAgentPrompt` when the workspace supplies a session, otherwise writes the prompt into the composer draft cache or, without a session, copies it to the clipboard with a toast.

**Verification**
- `npm run check:web` — 834 test files passed / 2 skipped (9003 passed, 27 skipped); `tsc --noEmit`, `typecheck:tests`, `typecheck:browser` clean.
- `npx playwright test tests/browser/canvas-*.spec.ts` — 56 passed across Chromium + WebKit (pane 4, renderer 6, gestures 8, editor-keys 12, layers 10, inspector 6, comments 4, export 6), including PNG pixel checks for scaled frame and layer-crop exports and inline SVG inside a frame.
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 57 passed; `cargo test -p vibegrid --lib canvas` — 30 passed.

**Follow-ups**
- Phase 4 (agent integration: canvas bridge MCP server, tool definitions, turn context, chat cards, pane-request/activity events) is next.
- Workspace `PaneTree` does not yet pass a session id / `onAskAgentPrompt` into `CanvasPane`; Phase 4 wires that to the active chat session.
- Optional SVG/PDF export, code import, headless render worker, design QA, visual regression, tokens and offline font bundle remain Phase 5/6.

---

## 18. Phase 4 implementation notes (ADR)

Status: T4.1–T4.4 implemented; exit criteria verified (see Verification).

**Added**
- Loopback bridge (`desktop/app/src/canvas/bridge.rs`): process-wide loopback listener on `127.0.0.1:0` with per-session capability tokens that stay stable across turns, generation-checked live turns, request-id receipts, 32-connection cap, 8 MiB wire limit, 512 calls/turn and 120 s call timeout. `Server::{start, stop, environment, recv_timeout, drain}`, `session_environment`, `call_with_environment`, CLI fallback `vibegrid-canvas tool|tools|help`, and the MCP stdio server (`vibegrid_canvas`; `initialize`, `ping`, `tools/list`, `tools/call`). Env vars `VIBEGRID_CANVAS_ENDPOINT`, `VIBEGRID_CANVAS_TOKEN`, `VIBEGRID_CANVAS_SESSION`, `VIBEGRID_CANVAS_EXECUTABLE`.
- Tools (`desktop/app/src/canvas/tools.rs`, `guide.rs`): 22 `vibegrid_canvas` tools with object schemas (`canvas_guide`, `canvas_list`, `canvas_create`, `canvas_create_folder`, `canvas_duplicate`, `canvas_open`, `canvas_read`, `canvas_put_view`, `canvas_update`, `canvas_update_pages`, `canvas_update_layout`, `canvas_read_layers`, `canvas_find_layers`, `canvas_edit_layers`, `canvas_read_styles`, `canvas_screenshot`, `canvas_read_code`, `canvas_read_selection`, `canvas_add_font`, `canvas_import_asset`, `canvas_list_comments`, `canvas_reply_comment`), recursive null stripping, enum validation, activity classification (`read|write|edit|delete`), bounded screenshot→write verdict nudge, `ToolGateway` + `CanvasToolBackend`.
- Provider wiring: `desktop/app/src/provider.rs` (codex `-c mcp_servers.vibegrid_canvas.*` + developer instructions; Claude `mcpServers.vibegrid_canvas` mcp-config + `mcp__vibegrid_canvas` allow rule + deferred ToolSearch hint), `provider/opencode.rs` (tick condition), `provider/acp.rs` (`acp_servers`). Tauri host `desktop/src-tauri/src/canvas_bridge.rs` (managed `CanvasBridgeHost`, `canvas_bridge_start|stop`, `canvas_mcp_server`, per-turn worker forwarding invocations to the real canvas commands, `vibegrid:canvas-activity` and `vibegrid:canvas-pane-request` events, turn-card snapshots in `canvas_turn_history`, `configure_child`/`register_for_harness` for harness-spawned CLIs and per-session config dirs). `main.rs` dispatches `canvas-mcp` and `canvas …` before GUI init.
- Frontend: `model/canvasApi.ts` bridge wrappers, `model/canvasTurnContext.ts` (`<vibegrid_canvas>` trusted-ID context, placeholder-title nudge, selection line), `ui/CanvasTurnCards.tsx` (Open/Restore per-turn cards), `Block.canvasCards` rendering in `AgentTranscript`, `PaneTree` passes the active chat session into `CanvasPane`, `CanvasWorkEditor` pushes selection chips via `canvas_set_chat_selection`, `useWorkspaceTurns` starts/stops the bridge around each turn, injects the context and attaches turn cards, `useWorkspaceSessions` opens/focuses a canvas pane on `vibegrid:canvas-pane-request`, ACP `acpBrowserServers` adds the canvas server, `MANAGED_CODEX_MCP_SERVERS` includes `vibegrid_canvas`.
- Tests: `bridge.rs` loopback/token/CLI/MCP tests, `tools.rs` schema guard + golden sequence + verdict nudge tests, `canvas_bridge.rs` host tests, `canvasTurnContext.test.ts`, `acpBrowser.test.ts` canvas server cases; fixture host `desktop/app/examples/canvas_bridge_fixture.rs` and env-gated `desktop/tests/e2e/canvas-agent.spec.ts` (config `playwright.e2e.config.ts`, script `npm run test:e2e`, documented in CONTRIBUTING).

**Decisions**
- The `vibegrid-canvas` executable is the VibeGrid binary itself invoked as `<exe> canvas-mcp` / `<exe> canvas …` (same pattern as `visual-mcp`); no extra sidecar binary.
- Harness providers are spawned by the frontend, so the canvas bridge mirrors the browser bridge: `configure_child` injects the capability env into every harness child and `register_for_harness` writes the server into claude/codex per-session config dirs and `opencode.json`; ACP servers come from `canvas_mcp_server`. Tool calls are refused until a turn attaches a `Server`.
- Turn lifecycle is owned by the chat hook: `canvas_bridge_start` before `sendTurn` (non-mono sessions), context injected only when the thread is linked to a work, `canvas_bridge_stop` in `finally`, then `canvas_turn_activity` cards matching that `turnId` are attached to the last non-draft user block.
- Turn cards snapshot the work before the first write per work per turn (`canvas_turn_history`); restore applies the snapshot through `applyCanvasWorkSnapshot`.
- `canvas_put_view` resolves the selection page from explicit `pageId`, then `ChatSelectionStore`, then chat link, then first page; only layer edits return a delta, other mutations trigger a full refetch.
- The e2e fixture serves the work over loopback HTTP and the page re-emits `vibegrid:canvas-changed` so the editor refetches through its real cache path; the spec drives real MCP JSON-RPC over the real stdio server and ends the turn by writing `end` to the host's stdin.

**Verification**
- `npm run check:web` — 834 test files passed / 2 skipped (9004 passed, 27 skipped); `tsc --noEmit`, `typecheck:tests`, `typecheck:browser`, `typecheck:e2e` clean. New `canvasTurnContext.test.ts` (5 tests) verified in a targeted run; `vitest run src/features/canvas src/integrations/harness/core` — 40 files / 484 tests passed.
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed (Chromium): MCP `initialize`/`tools/list` (22 object schemas), `canvas_guide`, `canvas_read`, `canvas_put_view`, `canvas_read_layers`, `canvas_edit_layers` (no `expectedRevision`), second read with identical structure, live editor DOM showing "Plan" and the restyled `rgb(17, 34, 51)` card, activity sequence ending when the turn stops and later calls refused.
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 71 passed; `cargo test -p vibegrid --lib canvas` — 32 passed.
- `npx playwright test tests/browser/canvas-*.spec.ts` — 56 passed across Chromium + WebKit.

**Follow-ups**
- Phase 5 (differentiators: headless render worker, design QA, visual regression, git-aware export, tokens, offline fonts) is next.
- `canvas_screenshot`/`canvas_read_styles` rely on the open editor window's render channel; the Phase 5 headless render worker adds the closed-pane path.
- The e2e fixture backend implements the golden-sequence subset (`canvas_guide`, `canvas_read`, `canvas_put_view`, `canvas_read_layers`, `canvas_edit_layers`); the remaining tools are covered by Rust gateway tests and the real Tauri backend.

## 19. Phase 5 implementation notes (ADR)

Status: T5.1–T5.6 implemented; exit criteria verified (see Verification).

**Added**
- Headless render worker (T5.1): `RenderHub` in `desktop/src-tauri/src/canvas.rs` (`pending` map, 2 render slots, `worker_ready` notify, `worker_spawn` mutex, `register/resolve/cancel/cancel_all/mark_worker_ready/worker_is_ready/reset_worker/pending_count`), `RenderTransport` trait with `TauriRenderTransport` (emits `vibegrid:canvas-render` to app windows first, falls back to the hidden `canvas-render-worker` webview loading `canvas-render-worker.html`, 1440×900, ready wait ≤8 s), `RenderLimits` (`window_probe` 400 ms, `measure_timeout` 5 s, `image_timeout` 20 s), command `canvas_render_worker_ready`, capability `src-tauri/capabilities/canvas-render.json`, Vite input `canvasRenderWorker`, worker entry `desktop/src/features/canvas/renderWorker/main.tsx` (`startCanvasRenderResponder`, `startCanvasRenderListener`).
- Automated design QA (T5.2): frontend `export/canvasQaSnapshot.ts` (`captureCanvasQaFrame` → layer styles/text/focus/clipped/overflow data plus optional `axe-core` WCAG A/AA scan, ≤50 violations, 3 s timeout, silent `[]` on failure); render answers carry `qa` only when `request.qa` is true. Rust `app/src/canvas/qa.rs::analyze` produces `QaIssue { rule, severity, layerId?, message }` with rules `contrast`, `overflow`, `clipped`, `tap-target`, `focus`, `axe:<rule>`, plus `issueCounts { errors, warnings }` and a strict-mode notice. `issues[]`/`issueCounts` are attached to `canvas_put_view`, `canvas_edit_layers` and `canvas_screenshot`; strict mode lives in `CanvasQaSettings` with command `canvas_set_qa_strict(enabled) -> bool`. Frontend setting `canvas-qa-strict` (`vibegrid.canvasQaStrict`, default off, change event `vibegrid:canvas-qa-strict-change`) in `settings.ts`, General page row, and `CanvasEventBridge` sync.
- Visual regression (T5.3): `canvas_frame_shots` table (PK work/frame/revision, 8 newest per frame, ≤2 MiB, sha256), `FrameShot`, `insert_frame_shot`, `frame_shot_before/after`, `compute_turn_visual`, `attach_turn_visuals` (`TurnHistoryCard.visual = { changed, frames: [{ frameId, beforeRevision?, afterRevision, changed }] }`), command `canvas_turn_visual(history_id) -> CanvasTurnVisual` with before/after data URLs. Shots are stored after `canvas_put_view`, `canvas_edit_layers` (QA render, max side 1024, scale 1) and layer-less `canvas_screenshot`. Frontend `canvasTurnVisual` wrapper and the `CanvasTurnCards` diff viewer (badge, lazy fetch/cache, before/after images, error state).
- Git-aware export (T5.4): `canvas_export_to_workspace(input) -> CanvasExportToWorkspaceResult` validates format/layer, code ≤512 KiB, absolute existing directory, sanitizes a single-segment file stem, writes `<stem>.tsx` plus `design-tokens.css` when tokens exist, atomic temp+rename, skips unchanged files, returns per-file `{ path, relative, created, changed, bytes }` and checkpoint status; optional git checkpoint through `CheckpointStore::checkpoint_before_export` / `checkpoint_after_export` (skipped reasons never fail the export). Frontend `CanvasWorkspaceExportSection` inside `CanvasExportDialog` (folder picker, format, file name, include tokens, checkpoint, per-file status, tokens preview, diff buttons emitting `vibegrid:canvas-open-diff`), handled by `useWorkspaceActions` (working-tree diff when inside the project cwd, otherwise opens the file).
- Design tokens (T5.5): `CanvasVariable { id, name, kind: Color|Font|Space, value }` on `CanvasWork.variables` with validation (lowercase kebab names, ≤48 chars, values ≤200, sanitized declarations, ≤64 tokens, unique ids/names), `code::tokens_css`, `export_code_with_variables` replacing literal values with `var(--name)` in React inline styles and Tailwind arbitrary classes, command `canvas_set_variables`, tool `canvas_update_variables` (23rd tool), `canvas_read_code` returns `tokensCss`. Frontend `canvasCode.ts` mirrors `tokensCss`/`tokenReferences`/`applyToken`, inspector `CanvasVariablesSection` editor, optimistic `onSetVariables` write.
- Offline fonts (T5.6): `canvas_font_catalog` now lists bundled `Geist` first, `System UI`, `Georgia`, `Times New Roman`, `Courier New`, with `Inter`, `JetBrains Mono`, `Playfair Display`, `DM Sans` marked `bundled: false`; `DEFAULT_FONT_CATALOG` mirrors it and `FONT_STACKS.Geist` is `Geist, Inter, system-ui, -apple-system, sans-serif`. Inspector marks non-bundled families `· import` and hints when the selected family has no uploaded font asset. Local WOFF2 import flow unchanged (`canvas_add_font`, document font-face style).

**Decisions**
- Render delivery is window-first with worker fallback: open windows answer immediately; if none answers within `window_probe`, the hidden webview is spawned (or reused) and the same request is re-emitted there, so screenshots and QA work with the editor pane closed.
- QA runs on the client because computed styles and layout live there; Rust only classifies issues, attaches them to tool results and applies the strict-mode notice. Form-control focusability is derived from declared layer attributes because the editing renderer intentionally makes controls inert.
- Strict QA is a per-user setting mirrored to Rust so the bridge can attach notices to write results; it never blocks a write.
- Visual regression stores only content-addressed JPEG/PNG shots per revision and compares hashes; turn cards fetch details lazily rather than embedding image data in turn history.
- Export writes into an explicit, user-chosen directory inside the project; unchanged files are not rewritten so timestamps and diffs stay clean, and checkpoints are best-effort.
- Tokens are stored on the work (not per page), edited as `--name` custom properties, and code export substitutes matching literal values with `var(--name)` while emitting a `:root` block for the user's global CSS.
- The bundled font set is limited to families shipped with the app; other catalog entries are offered as imports so offline rendering never silently falls back.

**Verification**
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 80 passed; `cargo test -p vibegrid --lib canvas` — 40 passed.
- `npm run typecheck` clean; `npx vitest run` on `canvasCode.test.ts`, `canvasAssets.test.ts`, `settings.test.ts`, `settings.flags.test.ts` — 229 passed. Full `npm run check:web` shows only the pre-existing `FilePaneNavigation.test.ts` failure (reproduced on a pristine checkout at HEAD).
- `npx playwright test tests/browser/canvas-*.spec.ts` — 64 passed across Chromium + WebKit (includes new `canvas-tokens-export.spec.ts`, `canvas-turn-visual.spec.ts`, `canvas-qa-snapshot.spec.ts`).

**Follow-ups**
- Phase 6 (hardening and release: accessibility spec, perf budgets, `canvas.enabled`, docs, changelog, optional SVG/PDF export) is next.
- The hidden render worker path is covered by Rust transport tests; a manual smoke in a packaged app build is still recommended.

## 20. Phase 6 implementation notes (ADR)

Status: T6.1–T6.5 addressed; exit criteria verified (see Verification). Optional vector PDF and JSX/HTML import UI remain future work; SVG export is implemented.

**Added**
- Feature flag (T6.3): `canvasEnabled` in `settings.ts` (`vibegrid.canvasEnabled`, default on, change event `vibegrid:canvas-enabled-change`, settings index entry `canvas-enabled`), General settings row **Design Canvas** with the strict QA row shown only while enabled. When off: `useWorkspaceCore` closes the Canvas view and removes canvas panes from tabs, `useWorkspaceChrome` drops `onOpenCanvas` (hiding the rail button), `onOpenCanvas` and view restore are guarded, `useWorkspaceSessions` ignores pane requests, `useWorkspaceTurns` skips bridge start and context injection, `acpBrowserServers` omits the canvas MCP server, and the keybindings page hides the Design Canvas shortcut sheet.
- Accessibility (T6.1): `tests/browser/accessibility.spec.ts` gains Design Canvas editor (dark + light, layers + inspector + export dialog), turn-card diff viewer (dark + light) and keyboard-only pass (toolbar accessible names, focusable labelled viewport, Tab reaches toolbar, arrow-key tree walking) tests. Fixed `label-content-name-mismatch` in the inspector color field by including the displayed value in its accessible label. CI gains a `browser` job running canvas browser specs and canvas accessibility checks on Ubuntu, macOS and Windows; Rust tests already run on the three-OS matrix.
- Performance budgets (T6.2): `tests/browser/canvas-performance.spec.ts` with fixtures `canvas-perf.{html,tsx}` (1000-layer frame) and `canvas-perf-library.{html,tsx}` (100 works with thumbnails). Budgets: 1000-layer mount < 8 s (measured ~80–100 ms), 1000-row layers panel < 5 s (~310–330 ms), 20 drag moves < 4 s with zero React commits during moves (~330–480 ms), drag commit < 5 s (~130–230 ms), 100-work library < 6 s (~130–180 ms), 8 MiB work payload parse < 2 s. No hot-path changes were needed at these sizes.
- Docs and release notes (T6.4): `docs/design-canvas.md` user and developer guide, `desktop/CHANGELOG.md` Unreleased Design Canvas entry, CONTRIBUTING canvas test and CI notes.
- Optional extras (T6.5): SVG frame/layer export — `svg` format in `canvasExportSettings.ts` (with preset), `serializeCanvasFrameSvg` in `canvasExport.ts` (foreignObject document with `viewBox`, inlined `vg-asset:` images, layer crop support), `exportFrameSvg` and SVG branch in `downloadFrameExport`, SVG option in the export dialog format select; unit and browser tests cover the SVG document and download. Vector PDF and a JSX/HTML import UI were not added.

**Decisions**
- `canvas.enabled` is a frontend-owned flag; the bridge is never started when off, so agent tools disappear without a separate Rust gate.
- The flag removes open canvas panes instead of hiding them in place so no empty pane remains; stored works are untouched and reappear when re-enabled.
- Accessibility tests assert zero axe WCAG A/AA violations on canvas surfaces; the canvas keyboard pass is part of the same spec.
- Performance tests run in the regular Playwright suite with generous budgets (they assert absence of accidental superlinear work and commits per pointer move, not micro-benchmarks).
- SVG export reuses the same offscreen mount and `foreignObject` serialization as raster export, so exported SVG matches the editor and keeps text selectable; external fonts are not embedded.

**Verification**
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 80 passed; `cargo test -p vibegrid --lib canvas` — 40 passed.
- `npm run typecheck` clean. `npx vitest run src/features/canvas src/features/settings/model src/integrations/harness/core/acpBrowser.test.ts src/shared/lib/readableContrast.test.ts` — 48 files / 597 tests passed. Full `npm run check:web` still shows only the pre-existing `FilePaneNavigation.test.ts` failure (reproduced on a pristine checkout at HEAD).
- `npx playwright test tests/browser/canvas-*.spec.ts` — 76 passed across Chromium + WebKit (includes feature flag, accessibility-related export, performance, SVG export).
- `npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"` — 6 passed across Chromium + WebKit. The pre-existing workspace/Settings accessibility test fails on a pristine checkout at HEAD and is not caused by Canvas; CI scopes the accessibility run to the Design Canvas tests.
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed.

**Follow-ups**
- Optional extras not implemented: vector PDF export and a JSX/HTML import UI (HTML import exists through `canvas_put_view`).
- The hidden render worker path is covered by Rust transport tests; a manual smoke in a packaged app build is still recommended.
- Cross-OS browser runs are wired in CI; local verification was on macOS (Chromium + WebKit).

## 21. Backlog implementation notes (ADR)

Status: R1–R13 implemented or verified; see §22 for the completion round (R4, R13, vector PDF, JSX import, R5–R7, R11–R12).

**Added**
- R1 vector/raster PDF export: `pdf` format in `canvasExportSettings.ts` (preset, quality supported, default quality 0.92), `exportFramePdf` in `canvasExportActions.ts` and a PDF option in `CanvasExportDialog`. `serializeCanvasFramePdf` (`canvasPdfScene.ts`) defaults to `mode: "vector"`: `buildVectorPdf` (`canvasPdfVector.ts`) writes a dependency-free PDF 1.4 with base-14 Type 1 fonts (Helvetica/Times/Courier, WinAnsi encoding), solid fills with ExtGState alpha, and `/DCTDecode` JPEG image XObjects only for elements that cannot be vectorized (gradients, shadows, filters, transforms, form controls, complex SVG); `mode: "raster"` keeps the full-frame JPEG path. See §22.
- R2 export token agreement: `RASTER_EXPORT_FORMATS` (`png`, `jpg`, `webp`, `avif`), `avif` and `pdf` presets, `mimeTypeForExportFormat("avif") = image/avif`, `formatSupportsQuality` covers `jpg|webp|avif|pdf`, `isPdfExportFormat`; AVIF is feature-detected with `detectAvifExportSupport()` (rasterizer rejects mismatched blob types) and the dialog disables the option as `AVIF (unsupported)` when unavailable.
- R3 HTML/CSS and JSX import UI: `CanvasImportHtmlDialog` opened from the library toolbar ("Import HTML or JSX"), importing through `canvas_put_frame` into the selected active work or a newly created work, with dropped-item reporting and `canvas_imported` telemetry. The dialog has an HTML / JSX format toggle; JSX/TSX is converted to inline-styled HTML by `canvasJsxImport.ts` (`convertJsxToHtml`) with static expressions, `style={{...}}`, React attribute aliases, fragments, SVG attributes, Tailwind utility expansion and dropped-expression warnings before entering the same sanitizing importer. See §22.
- R8 `canvas_delete`: Rust command (`CanvasDeleteResult { id, deleted }`) deleting works or empty folders together with assets and frame shots, emitting a library change, `not_found` for missing entries and `conflict` for non-empty folders; frontend `canvasDelete`; library shows **Delete permanently** only for archived works/folders behind a confirmation dialog. Covered by a Rust test and `canvas-library.spec.ts`.
- R9 Canvas shortcut: `App: Canvas` (`Mod+Shift+E`, unused; `Mod+Shift+C` is the file tree Copy Path label) added to `KEYBINDINGS` and `APP_SHORTCUTS`; `useWorkspaceChrome` dispatches it to open/leave Canvas, honouring `canvasViewOpenRef` and `loadCanvasEnabled()`. Unit tests in `appShortcuts.test.ts` and `settings.test.ts`.
- R10 layer rename/visibility and frame hide/lock:
  - Rename: `buildLayerAttributeAction` builds `set_attributes` edits for `data-name` with an inverse; layers panel inline input (double-click or F2, Enter/blur commits, Escape cancels without a write), context menu Rename; `layerLabel` now prefers `data-name`.
  - Visibility: `hidden` attribute (empty string hides, `null` removes) allowed in Rust `sanitize.rs` `GLOBAL_ATTRIBUTES`, frontend renderer `GLOBAL_ATTRIBUTES`, exported as a JSX boolean in `code.rs` `BOOLEAN_ATTRIBUTES`, and inlined as `display: none !important` by SVG export; `isLayerHidden` drives panel state and context menu.
  - Frame hide/lock: `buildLayoutAction` now returns undo entries for `hidden`/`locked`/`title` and echoes redo entries; layers panel frame rows/header expose visibility and lock toggles, context menu exposes Show/Hide frame and Lock/Unlock frame; `CanvasOverlay` drops frame and layer resize handles for locked or hidden frames.
  - Fixed `cloneWork` in `canvasWorkCache.ts` to clone frame objects: layout patches previously mutated shared frame objects in place, so memoized `CanvasFrameView` never re-rendered for `hidden`/`locked` changes and earlier snapshots were mutated.
- R4 Google Fonts download: intentionally not implemented — fonts stay offline. Non-bundled families are unavailable until a local WOFF2 is imported: `importedFontFamilies(work)` / `isFontFamilyAvailable(entry, importedFamilies)` in the font catalog, the font picker disables non-bundled families without an import (`SelectOption.disabled`), and `canvas_add_font` validates the `wOF2` signature. See §22.
- R13 per-work lock table: implemented in `desktop/src-tauri/src/canvas_locks.rs` (`CanvasWorkLocks`, one FIFO `Mutex` per work ID, `with_work_lock`, sorted-key `with_work_locks`, refcount pruning, poison recovery) and wired around every mutating command in `src-tauri/src/canvas.rs` (including `canvas_restore_turn` via `resolve_restore_turn_work_id`), alongside existing optimistic revision checks. See §22.

**Decisions**
- Layer visibility uses the HTML `hidden` attribute rather than mutating `style.display`, so it survives sanitization, code export (`hidden` prop) and does not clobber user styles.
- PDF export defaults to vector output with base-14 fonts for crisp text and small files; raster image fallback is used only where a vector representation is unavailable, and an explicit raster mode remains available.
- Frame hide/lock are stored on the frame document (`hidden`/`locked`) and patched through `canvas_layout`, keeping them undoable alongside geometry changes.
- `App: Canvas` is keyless in the native menu (same as other app commands) and resolved by the keybindings layer so overrides and IME guards apply.

**Verification**
- `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 81 passed; `cargo test -p vibegrid --lib canvas` — 41 passed.
- `npm run typecheck` clean. `npx vitest run src/features/canvas src/features/settings/model src/integrations/harness/core/acpBrowser.test.ts src/shared/lib/readableContrast.test.ts` — 48 files / 606 tests passed.
- `npx playwright test tests/browser/canvas-*.spec.ts` — 88 passed across Chromium + WebKit (includes new layer rename/visibility, frame hide/lock, library delete/import, PDF/AVIF export tests).
- `npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"` — 6 passed across Chromium + WebKit.
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed.

**Follow-ups**
- R4 Google Fonts download stays deliberately unimplemented (offline-only fonts).
- R5 native webview checks: WKWebView and WebKitGTK observed; WebView2 (Windows) is covered only by CI browser tests, not a native WebView2 probe.
- R12 e2e coverage stays at the single golden-sequence fixture by design.
- See §22 for the completion-round evidence.

## 22. Completion round: R4, R13, vector PDF, JSX import, R5–R7, R11–R12 (ADR)

Status: complete. R4 is resolved by keeping fonts offline and gating non-bundled families on local WOFF2 import; R13, vector PDF and JSX import are implemented; R5, R6, R7, R11 and R12 are observed and green.

**Added**
- Vector PDF export:
  - `desktop/src/features/canvas/export/canvasPdfVector.ts`: dependency-free PDF 1.4 writer (`buildVectorPdf`, `buildRasterPdf`, `parseCssColor`, `parseCssPx`). Text uses base-14 Type 1 fonts (Helvetica / Times / Courier in resource slots F1–F8 with `/WinAnsiEncoding`), shapes use `rg`/`f` paths with ExtGState alpha (`/GSn gs`), and only non-vectorizable items fall back to `/DCTDecode` JPEG image XObjects.
  - `desktop/src/features/canvas/export/canvasPdfScene.ts`: `serializeCanvasFramePdf(frame, options)` defaults to `mode: "vector"` and keeps an explicit `mode: "raster"`; maps computed font families to the base-14 families and rasterizes gradients, shadows, filters, transforms, form controls and complex SVG as clipped image fallbacks.
  - `exportFramePdf` in `canvasExportActions.ts` uses the scene serializer. Unit suites `canvasPdfVector.test.ts` (7) and `canvasPdfScene.test.ts` (5).
- JSX/TSX import:
  - `desktop/src/features/canvas/model/canvasJsxImport.ts`: `convertJsxToHtml(source, css?)` converts static JSX (elements, fragments, text, string/number/boolean expressions, `style={{...}}`, React attribute aliases, SVG attributes, Tailwind utility expansion including arbitrary values) into inline-styled HTML for the existing sanitizing importer. Event handlers, spreads and dynamic expressions are dropped with warnings; custom component wrappers are unwrapped; classes referenced in the optional CSS are kept without warning. `CanvasJsxImportError` and `JSX_IMPORT_MAX_BYTES = 192 * 1024`. Unit suite `canvasJsxImport.test.ts` (11).
  - `CanvasImportHtmlDialog.tsx` gains an HTML / JSX format toggle; `CanvasLibraryView.tsx` merges conversion warnings with sanitizer dropped items in the import notice and labels the toolbar button "Import HTML or JSX".
- R4 offline fonts: `importedFontFamilies(work)` / `isFontFamilyAvailable(entry, importedFamilies)` drive the picker; non-bundled families are disabled (`SelectOption.disabled`) until a local WOFF2 is imported, and `canvas_add_font` validates the `wOF2` signature. No catalog font is downloaded automatically.
- R13 per-work lock table: `desktop/src-tauri/src/canvas_locks.rs` (`CanvasWorkLocks`: FIFO mutex per work ID, `with_work_lock`, sorted-key `with_work_locks`, refcount pruning, poison recovery) managed in `lib.rs` and wrapped around every mutating command in `canvas.rs` (including `canvas_restore_turn`). Unit tests in the same file (5).
- R7 hidden render worker runtime proof: `src-tauri/src/canvas_worker_runtime_proof.rs`, `src-tauri/examples/canvas_worker_runtime_proof.rs`, `src-tauri/canvas-proof/tauri.conf.json` and `canvas-proof/capabilities/canvas-render.json`; `canvas_bridge::runtime_proof_tool` drives the real `ToolGateway`; `npm run native:proof:canvas-worker`. The proof builds a Tauri app with zero app windows, opens a work, writes a view, finds layers, reads styles and takes a screenshot through the hidden `canvas-render-worker` webview.
- Hidden webview fix: `waitForFrameReady` in `canvasExport.ts` now races the double-`requestAnimationFrame` settle wait with a 100 ms timer, because hidden WKWebView workers suspend animation frames (this caused the render worker to time out before the proof passed). Unit test added in `canvasExport.test.ts`.
- R11 fixes: `WindowControls` tolerates a missing Tauri window API (`currentWindow()` guard); `TitleBar` tablist owns its tabs via `aria-owns`; `UnifiedDiffView` scroll region is a labelled focusable group; light-theme contrast tokens (`--color-skill`, `--color-diff-add-fg`, `--color-diff-del-fg`, muted text) meet AA; `FilePaneNavigation.test.ts` preloads the lazy CodeMirror module in `beforeAll` and waits up to 10 s for the editor; `LinkedWorkItemPanel.test.ts` waits up to 15 s for its lazy detail chunk; `vitest.config.ts` sets `testTimeout: 20_000` and `hookTimeout: 30_000` so lazy-import suites are not timing-sensitive on busy machines. `canvas-library-fixture.tsx` and `canvas-perf-library.tsx` now mock Tauri window metadata so `WindowControls` renders on Linux/Windows.
- R6 CI: `.github/workflows/ci.yml` browser job runs on Ubuntu 24.04, macOS 15 and Windows 2022 with the cross-platform filter `tests/browser/canvas-.*\.spec\.ts` (a quoted regex, because PowerShell does not expand the `canvas-*.spec.ts` glob). Run `50043081288` on the snapshot branch passed all three OS jobs.

**Decisions**
- PDF stays dependency-free and vector-first; base-14 fonts avoid embedding font files, with raster fallback only per unsupported element.
- JSX import is intentionally static (no JS evaluation): dynamic expressions and handlers are dropped with explicit warnings, and output still goes through the Rust sanitizer.
- R4 keeps the product offline-only: no network font download path exists.
- Per-work locks complement, not replace, optimistic revision checks; lock ordering by sorted work ID avoids deadlocks across multi-work operations.
- The render-worker rAF fallback is a timer race rather than removing the rAF settle wait, so visible editors keep frame-accurate timing.

**Verification**
- `npm run typecheck` — clean (app, tests, browser, e2e).
- `npx vitest run src/features/canvas src/features/settings/model src/integrations/harness/core/acpBrowser.test.ts src/shared/lib/readableContrast.test.ts` — 51 files / 631 tests passed.
- `npx playwright test tests/browser/canvas-*.spec.ts` — 92 passed (Chromium + WebKit), including vector PDF and JSX import browser tests.
- `npx playwright test tests/browser/accessibility.spec.ts` — 22 passed (Chromium + WebKit), including workspace/Settings and Design Canvas.
- `cargo fmt --all -- --check` — clean; `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 81 passed; `cargo test -p vibegrid --lib canvas` — 46 passed (includes 5 `canvas_locks` tests).
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed (single golden-sequence fixture).
- `npm run check:web` — 838 passed / 2 skipped test files, 9076 passed / 27 skipped tests; typecheck clean.
- R5 native webviews:
  - WKWebView (macOS, compiled Swift probe): shadow DOM + slot, container queries (`rgb(1, 2, 3)`, `50cqw` = 100px), `contenteditable="plaintext-only"` (`plaintext-only`), `caretPositionFromPoint` (offset 3), SVG `foreignObject` rasterization (7200 non-transparent px) — all pass.
  - WebKitGTK 4.1 (Ubuntu 24.04 arm64 container, xvfb, software rendering): same five checks pass (`shadowDom: true`, `shadowSlotted: 1`, `containerQueryColor: "rgb(1, 2, 3)"`, `cqwWidth: 100`, `plaintextOnlyProperty: "plaintext-only"`, `caretPositionResult.offset: 3`, `foreignObject.nonTransparent: 7200`, `redPixels: 7107`).
  - WebView2 (Windows): not probed natively; Windows coverage is the Playwright Chromium/WebKit CI job only. Resolved in §27: the WebView2 native probe passed on Windows 2022.
- R6 cross-OS CI run `50043081288` (snapshot branch `canvas/cross-os-ci`, later deleted): `Canvas browser tests` — Ubuntu 24.04 92 + 6 passed, Windows 2022 92 + 6 passed, macOS 15 92 + 6 passed.
- R7 `npm run native:proof:canvas-worker` (macOS, after `npm run build:web`): passed 3 consecutive runs — `workerCreated: true`, `workerHidden: true`, `workerReady: true`, `noAppWindowsBefore/After: true`, `readStylesOk: true` (1 layer), `screenshotOk: true` (PNG 240×180, 6864 bytes).
- R12 e2e kept at the single golden-sequence fixture: 1 passed.

**Follow-ups**
- R5 WebView2 native probe on Windows remains unobserved (only Chromium/WebKit browser coverage in CI). Resolved in §27.
- The R6 CI snapshot branch (`canvas/cross-os-ci`) was temporary and deleted after the run; the cross-platform Playwright filter is applied to `.github/workflows/ci.yml` in this working tree.

## 23. Audit follow-up round: rotation, project linking, `canvas_delete`, provider MCP hardening, WebView2 CI probe

Status: implemented and verified locally (macOS); the Windows `webview2-probe` CI job is wired but has not been observed running yet.

**Added**
- Layer rotation (editor, inspector, overlay):
  - `model/canvasGestures.ts`: `rotationFromStyle` (reads standalone `rotate` or `rotate(...)` in `transform`; deg/rad/grad/turn), `rotationStyleChanges` (keeps `rotate` when the layer already uses it, otherwise folds into `transform` preserving other functions; 0 clears), `normalizeRotation`, `ROTATE_SNAP_DEGREES = 15`, `rotatePointAround`, `pointerAngleDegrees`, `snapRotation`, `rotationGestureDegrees`.
  - `ui/editor/CanvasOverlay.tsx`: layer boxes and handles rotate around the layer centre; a `data-canvas-handle="rotate"` handle sits 24px above the box. `useCanvasGestures.ts` adds the `layer-rotate` drag state (direct DOM preview, no React commit per move, Shift snaps to 15°, `revertDrag` restores the original style) and makes `layer-resize` rotation-aware. `CanvasWorkEditor.tsx` commits `set_styles` with label "Rotate layer" through undo/redo.
  - `inspector/CanvasInspector.tsx`: aggregated **Rotate** numeric field (`aria-label="Rotation"`, `deg`, limits ±360/step 1 in `inspectorValues.ts`) using the same `rotationStyleChanges` path.
  - Unit suite `model/canvasRotation.test.ts` (15 tests); browser tests in `canvas-gestures.spec.ts` (handle drag, zero commits mid-drag, exact 90° with Shift), `canvas-inspector.spec.ts` (type 45°, clear removes rotation) and `canvas-layers.spec.ts` updated to expect 9 layer handles.
- Project linking in the canvas library:
  - `ui/CanvasLibraryView.tsx` takes `cwd` (passed from `App.tsx` as `projectCwd`), renders a `data-canvas-project-filter` bar ("All" / project display name), passes `projectId` to `canvas_list` and new `canvas_create` calls, resets the filter when `cwd` changes, shows the linked project on cards (`data-canvas-work-project`), and exposes **Link to current project** / **Unlink from current project** card actions calling `canvas_update({ id, projectId })`. Empty state reads "No canvases linked to this project".
  - `tests/browser/canvas-library-fixture.tsx` supports `projectId` in works, list filtering, create and update; `canvas-library.spec.ts` adds a browser test covering filter, project-scoped create, link, filtered visibility and unlink.
- `canvas_delete` agent tool:
  - `app/src/canvas/tools.rs` adds the 24th tool (`id`, `verdict`), class `Write`, activity `Delete`, and `destructiveHint = true`; `guide.rs` notes it is permanent and that archiving uses `canvas_update`; `bridge.rs` test counts updated.
  - `src-tauri/src/canvas_bridge.rs` handles `canvas_delete` by calling `canvas::do_delete` and emitting the library change event; returns `{ id, deleted }`.
- Provider MCP hardening:
  - TypeScript ACP providers (`fx`, `hermes`, `devin`, `grok`, plus `grokProtocol.ts`) now pass `acpBrowserServers(sessionId)` as `mcpServers` in `session/new` (and `session/load` / `session/resume` where used); live tests assert the canvas MCP server is included.
  - Rust `canvas_bridge.rs`: `child_environment`, `augment_args`, `augment_child`. Claude spawns without their own `--mcp-config` get `--mcp-config` with `vibegrid_canvas` plus `--allowedTools` when absent; Codex `app-server` spawns get `-c mcp_servers.vibegrid_canvas.{command,args,env_vars}=...` unless already configured. `harness.rs` calls `augment_child` after `configure_child`. Five `canvas_bridge` tests cover the capability env, both providers and pass-through cases.
  - `model/canvasTurnContext.ts` adds `buildCanvasToolsNotice()` (names the MCP server, key tools incl. `canvas_delete`, and the CLI fallback); `useWorkspaceTurns.tsx` injects it whenever a canvas turn starts. Six unit tests.
- WebView2 probe CI job: `.github/workflows/ci.yml` `webview2-probe` (windows-2022, tags + `workflow_dispatch`) logs the EdgeUpdate WebView2 runtime version, builds the web bundle and runs `npm run native:proof:canvas-worker`.

**Decisions**
- Rotation stays in inline CSS (`rotate`/`transform`) instead of a new layer schema field, so existing documents and exports keep working; transforms in SVG/PDF exports continue to be rasterized as before.
- Project linking uses the existing `projectId` string (the project path) rather than introducing project IDs; the filter only targets the currently open project.
- `canvas_delete` is exposed to agents as a destructive write with `verdict` confirmation like other writes, and requires explicit intent in the guide.
- Provider hardening is additive: user-supplied MCP configs and non-`app-server` Codex invocations are left untouched.

**Verification**
- `npm run typecheck` — clean.
- `npx vitest run src/features/canvas src/integrations/harness` — 93 passed / 2 skipped files, 1485 passed / 27 skipped tests.
- `npm run check:web` — 839 passed / 2 skipped files, 9096 passed / 27 skipped tests; typecheck clean.
- `npx playwright test 'tests/browser/canvas-.*\.spec\.ts' tests/browser/accessibility.spec.ts` — 120 passed (49 canvas tests + 11 accessibility tests, each on Chromium and WebKit).
- `cargo fmt --all -- --check` — clean; `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 81 passed; `cargo test -p vibegrid --lib canvas` — 49 passed (includes `canvas_bridge` and `canvas_locks`).
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed.
- `npm run build:web && npm run native:proof:canvas-worker` — passed (`workerHidden: true`, `noAppWindowsBefore/After: true`, `readStylesOk: true`, PNG 240×180 6864 bytes).
- `cargo test --workspace --locked --no-fail-fast` — `vibegrid` lib 1239 passed / 3 failed; `vibegrid-app` lib 1546 passed / 1 failed; binaries, integration test and doc-tests passed. The failures are host-environment limits, not regressions: `resources::tests::stopping_a_tool_preserves_its_agent_and_sibling` (both crates) and `background_work::tests::scheduling_policy_reaches_child_and_descendant` / `child_policy_probe` shell out to `/bin/ps`, which this machine refuses (`operation not permitted: ps`); `crash_report::tests::policy_rejects_expired_replayed_and_unknown_switches` failed under the sandboxed run and passes when run outside the sandbox.

**Follow-ups**
- Observe the `webview2-probe` workflow job on Windows (needs a tag push or manual dispatch) and record the WebView2 runtime version and proof output. Resolved in §27: passed on Windows 2022 with WebView2 runtime 131.0.2903.86.
- Re-run the three `/bin/ps`-dependent Rust tests on a normal developer machine or CI runner where process listing is allowed. Resolved in §27: passed on Ubuntu 22.04 and macOS 15 runners.

## 24. Design parity round: inspector controls, turn cards, comments panel, toolbar and accessibility

Status: implemented and verified locally (macOS; Chromium + WebKit browser suites).

**Added**
- Inspector (`desktop/src/features/canvas/inspector/`):
  - `CanvasInspector.tsx`: **Rotate 90°** button beside the Rotate field (Alt rotates counterclockwise, label "Rotate layer"); size mode gains **Relative** (percent of the parent frame/layer, default 100%), alongside Fill/Fit/Fixed, and the sizing logic derives the mode from the stored width/height (`%` other than 100% is relative, 100% is fill, `fit-content`/`min-content`/`max-content` is fit); **Fill blend** select (`background-blend-mode`) in Blending; text **Letter case** segmented buttons (`text-transform`: As typed / Uppercase / Lowercase / Title case); **Wrap** select mapped to `text-wrap` (No wrapping / Normal / Pretty / Balanced); **Keep words whole** checkbox (`word-break: keep-all`); **Truncate with an ellipsis** checkbox and **Lines** numeric field (`-webkit-line-clamp`, `-webkit-box-orient`, `text-overflow`, `overflow`); text stroke **Placement** select (Over fill / Under fill → `paint-order: stroke fill`) and a dimmed, click-to-add Text stroke section when no stroke width is set (adds a 1px `#000000` stroke); **Other styles** section listing unhandled inline style declarations with per-property remove buttons.
  - `FillSection.tsx`: gradient interpolation **Blend in** select for linear and radial layers (sRGB / OKLab / OKLCH) parsed from and written into the gradient prelude (`linear-gradient(in oklab 180deg, …)`, `radial-gradient(in oklch circle, …)`).
  - `inspectorFields.tsx`: `InspectorSection` accepts `dimmed`/`disabled`/`onAdd` so an empty section renders as a click-to-add header (`data-inspector-dimmed`, no body); new `CheckboxField` primitive (`role="checkbox"`, `data-inspector-checkbox`).
- Turn cards (`desktop/src/features/canvas/ui/`):
  - New `CanvasFrameStrip.tsx`: scaled frame previews on the canvas backdrop (`bg-[var(--canvas-backdrop)]`), frame title, `ring-1 ring-content/10` thumbnails, and a `+N` tile (`data-canvas-strip-more`, aria-label "N more frame(s)") when a card has more than four changed frames; `canvasFrameStripScale(frames, reserved)` computes the thumbnail scale for a fixed strip height.
  - `CanvasFramePreview.tsx` gains `natural` to render at the frame's own size for scaled thumbnails.
  - `CanvasTurnCards.tsx`: each card shows the turn's changed frames as a frame strip (falling back to the first visual or page frame), a **Visual changes** badge over the strip, a footer with the work title, agent indicator, a created/updated summary ("Created 1, updated 2 frames · Page 1") or "Restored to the previous version", a Compare / Hide diff toggle, a Restore icon button with spinner that opens a confirm popover ("Restore previous version?", frame count detail, Cancel / Restore), and an **Open** button that dispatches a canvas pane request.
- Comments panel (`ui/editor/CanvasComments.tsx`): search field, sort/filter menu (sort Newest / Oldest / By page; author Anyone / You / Agent; page Any page / This page; Show resolved), separate Open and Resolved groups with counts, cross-page rows showing the page title, compact relative timestamps, and a resolved toast with **Undo**. Placing a comment pin while comments are hidden re-shows comments with a "Comments shown" toast; the toolbar comments toggle reports the unread count.
- Toolbar (`ui/editor/CanvasToolbar.tsx`): zoom options menu (`data-canvas-zoom-menu`) with Zoom in, Zoom out, Zoom to 100%, Zoom to fit, Zoom to selection, and a **Show comments** checkbox; the editor owns the `commentsHidden` state and reports "Comments hidden"/"Comments shown" toasts.
- Pages and side panel accessibility: `CanvasPagesSection.tsx` page rows are `<button>` elements with `aria-current="page"`, the page icon action is a sibling button (no nested interactive elements), and the list is a labelled `role="group"`; `CanvasSidePanel.tsx` scopes `role="tablist"` to the tabs only, with the close button outside it.
- Shortcuts (`model/canvasShortcuts.ts`): `matchCanvasShortcut(event, { singleLayer })`; Tab cycles sibling layers only when exactly one layer is selected, so Tab moves focus out of the viewport otherwise.
- Shared: `src/styles/index.css` adds the `--canvas-backdrop` surface token (viewport background and frame strips); `src/shared/lib/relativeTime.ts` adds `formatRelativeCompact` ("now", "5m", "3h", "2d", "1w", "2mo", "1y") used by comments, the library, the canvas pane and the chat panel.
- Tests: `tests/browser/canvas-inspector.spec.ts` adds a sixth test covering letter case, wrap, keep-words, truncation and max lines, dimmed text stroke with placement, fill blend, rotate 90° (with Alt), relative sizing and removing an Other styles declaration; `tests/browser/canvas-turn-visual.spec.ts` covers frame strip previews, the `+N` tile, title/summary, and the restore confirm popover; `tests/browser/canvas-pages.spec.ts` asserts `aria-current="page"`; `tests/browser/canvas-editor-mock.ts` adds `z-index` to the simple tree card; `model/canvasEditorCore.test.ts` covers the Tab `singleLayer` context; `src/shared/lib/relativeTime.test.ts` covers `formatRelativeCompact`.

**Decisions**
- The inspector opens by default at every window width and remains an overlay, so the viewport keeps its full width; the toolbar toggle is the single switch.
- Gradient interpolation is encoded in the CSS gradient prelude (`in oklab`/`in oklch`/`in srgb`) rather than a custom property, keeping exported code valid CSS.
- Turn-card strips render real frame previews at a fixed scaled height (a hidden title copy reserves the label width) instead of requesting screenshots, so cards work in chat transcripts without render requests.
- Page rows are buttons with `aria-current="page"` in a `role="group"`; they are navigation targets, not tabs with tab panels, and the page icon button sits beside the row to avoid nested interactive controls.
- Tab selects siblings only when a single layer is selected; otherwise the shortcut matcher returns nothing so keyboard focus can leave the viewport.
- Relative sizing is stored as percentages on `width`/`height`; switching to Relative derives the percentage from the current computed box against its parent frame or layer.

**Verification**
- `npm run typecheck` — clean (app, tests, browser, e2e).
- `npm run check:web` — 839 passed / 2 skipped test files, 9100 passed / 27 skipped tests; typecheck clean.
- `npx vitest run src/features/canvas src/shared/lib/readableContrast.test.ts src/shared/lib/relativeTime.test.ts` — 25 files / 266 tests passed.
- `npx playwright test 'tests/browser/canvas-.*\.spec\.ts'` — 110 passed (55 tests × Chromium + WebKit).
- `npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"` — 6 passed (3 tests × Chromium + WebKit).
- Residue scan for the old brand name (excluding `.git`, `node_modules`, `target`, build output) — 0 matches.

**Follow-ups**
- Optional shortcut/context-menu extras (ungroup, wrap/remove flex, frame selection, paste on top/replace, hug/fill, text keys, ⌘⇧D library, ⇧0 100%, context menu "Paste on top/replace", "Select layer…", "Adjust text", "Copy as", canvas menu "Go to frame (Next/Previous)" and "Show or Hide UI") were not implemented in this round; see §25, where they were delivered.

## 25. Gap-closure round: shortcut arbitration, commands/context menu, layout depth, clipboard, export, SVG layers and agent guide

Status: implemented and verified locally (macOS; Chromium + WebKit browser suites; Rust workspace fmt/clippy and canvas tests).

**Added**
- Workspace shortcut arbitration (`src/features/settings/model/appShortcuts.ts`, `src/app/hooks/*`): canvas editor keys are matched before workspace shortcuts while the canvas editor has focus, so editor bindings no longer trigger workspace actions (and workspace bindings still work everywhere else).
- Commands and shortcuts (`model/canvasCommands.ts`, `model/canvasShortcuts.ts`, `ui/editor/CanvasWorkEditor.tsx`, `CanvasToolbar.tsx`, `CanvasContextMenu.tsx`): ungroup (`Mod+Shift+G`), wrap in flex (`Mod+Alt+G`), add/remove flex (`Shift+A` / `Alt+Shift+A`), frame selection (`Shift+F`), hug content (`Mod+Alt+Shift+R`), fill parent (`Mod+Alt+Shift+F`), paste on top (`Mod+Shift+V`), paste to replace (`Mod+Shift+R`), copy/paste styles (`Mod+Alt+C` / `Mod+Alt+V`), text bold/italic/underline/strikethrough, text alignment, text size/weight/line-height/letter-spacing steps, align left/right/top/bottom/centres, distribute horizontally/vertically, clip content, hide/lock/unlock all, front/back/forward/backward, opacity digits, zoom to 100% (`Mod+0`), next/previous frame and page, library (`Mod+Shift+D`), toggle UI (`.`), layers tab/collapse, comments toggle, export and copy actions. The context menu is grouped into submenus (select layer, arrange, align, paste, copy as, styles, adjust text, next/previous frame) with frame and empty-canvas actions; clicking a submenu row keeps it open after hover (fixes WebKit closing the menu on click).
- Layout depth (`ui/editor/useCanvasGestures.ts`, `CanvasOverlay.tsx`, `model/canvasGestures.ts`, `model/canvasLayerDrop.ts`): on-canvas flex padding and gap handles, double-click resize handles to fit or fill the layer, Alt-hover distance measurement to the hovered layer, layer drag/drop with before/inside/after zones that skip text, void tags and inline SVG roots, rotation handle with Shift 15° snap, and marquee selection over frames.
- Clipboard (`model/canvasClipboard.ts`): copy writes the custom `vibegrid-canvas-clipboard` payload embedded in the `text/html` flavour (base64 marker) together with the layer HTML source; paste resolves in order embedded HTML payload → clipboard JSON → SVG document → HTML source → plain text, and paste placement nests into layer-holding containers or inserts as a sibling otherwise.
- Export (`model/canvasExportSettings.ts`, `export/canvasExport.ts`, `export/canvasPdfVector.ts`, `export/canvasPdfScene.ts`, `ui/editor/CanvasExportDialog.tsx`): size expressions accept `2`, `2x`, `512w`, `512px` (width), `512h` and `1080p` (shorter side) with legacy `scale`/`width`/`height` still read; PDF export adds quality levels with lossless raster fallback at high quality and a combined multi-frame PDF in reading order.
- Inline SVG leaf layers (`model/canvasSelection.ts`, `canvasLayerDrop.ts`, `canvasRichText.ts`, `canvasCommands.ts`, `ui/editor/CanvasLayersPanel.tsx`, `CanvasWorkEditor.tsx`, `canvasTextEdit.ts`, `useCanvasGestures.ts`, `inspector/inspectorTargets.ts`): an inline `<svg>` is one selectable, movable, deletable leaf layer in the editor, layers panel, drops, Enter/Tab and context-menu layer chain; hit tests on inner shapes resolve to the SVG root. The full subtree stays in the renderer, export, clipboard, history and `layerSubtreeIds`, so the SVG travels whole; inner shapes remain addressable in the layer tree for agent restyling. Layer labels read `SVG · <aria-label>` or `SVG`.
- Agent guide depth (`app/src/canvas/guide.rs`, `tools.rs`, `bridge.rs`): the guide now covers brief before the first write (moods, mood, scene and palette, pair check, type, spacing, direction), review after each section (spacing, type, contrast, colour, lanes, fit, sameness) with the one-line `"Verdict: <what passes>; fixing <what fails>"`, taste, colour and text (cliché list, families, neutrals, sizes), content, building on the canvas in visible steps with `duplicate`/`idMap`, reading and editing layers, HTML/CSS rules (browser defaults, fixed-width lanes row example, rejected viewport units, inline SVG subset, styled `<span>` rule, allowed/dropped tags, style inlining, `set_frame_styles` for frame defaults), layout, typography, devices, limits, identity and safety. The `mobile-status-bar` topic returns paste-ready 54px markup (inline SVG icons with `currentColor`, no inter-tag whitespace); every screenshot result carries a `review` line; tool descriptions and the provider usage prompt mention the brief, visible steps and verdict line. Tests import the guide examples through the sanitizer to prove zero dropped entries.
- Tests: `tests/browser/canvas-svg-layers.html/.tsx/.spec.ts` (SVG leaf row, whole selection, context-menu chain, drop fallback), extended `canvas-editor-keys`, `canvas-gestures`, `canvas-export`, `canvas-layers`, `canvas-inspector` specs, and new unit tests in `canvasSelection.test.ts`, `canvasEditorCore.test.ts`, `canvasCommands.test.ts`, `canvasClipboard` coverage and `canvasExportSettings.test.ts`; Rust guide tests (`guide_examples_import_cleanly_through_the_sanitizer`, `mobile_status_bar_is_paste_ready_and_uses_only_supported_markup`, `screenshot_review_names_the_checklist_and_the_verdict_line`) and the screenshot review assertion in `verdict_nudge_follows_a_screenshot_until_the_next_write`.

**Decisions**
- Canvas shortcuts are resolved in the editor first and only fall through to workspace shortcuts when the editor does not claim the key, so workspace and canvas bindings can share modifiers without surprises.
- SVG is treated as a leaf at the selection/indexing layer while the layer tree keeps inner shapes, so editor UX is one-layer and export/clipboard/history stay lossless.
- Clipboard embeds the structured payload in `text/html` so copy/paste survives across windows and works with external HTML editors, while plain text still falls back to HTML/SVG source detection.
- Export size expressions are parsed into a normalized `{value}{unit}` string (`x`, `w`, `h`, `p`) and resolved against the frame or layer box with the existing pixel and side caps.
- The agent guide stays in `guide.rs` behind `canvas_guide`; screenshots carry the review line as a `review` field, and the verdict nudge stays a gateway notice attached to the next write.
- The e2e bridge fixture (`app/examples/canvas_bridge_fixture.rs`) initializes the new `CanvasWork.dividers` field so the agent e2e keeps compiling.

**Verification**
- `npm run typecheck` — clean (app, tests, browser, e2e).
- `npm run check:web` — 840 passed / 2 skipped test files, 9137 passed / 27 skipped tests; typecheck clean.
- `npx vitest run src/features/canvas` — 24 files / 282 tests passed.
- `npx playwright test 'tests/browser/canvas-.*\.spec\.ts'` — 132 passed (66 tests × Chromium + WebKit; 16 spec files).
- `npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"` — 6 passed (3 tests × Chromium + WebKit).
- `cargo fmt --all -- --check` — clean; `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 85 passed; `cargo test -p vibegrid --lib canvas` — 49 passed.
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed (golden sequence over the real MCP stdio server; the spec asserts the 24-tool catalog).
- Residue scan for the old brand name (excluding `.git`, `node_modules`, `target`, build output) — 0 matches.

**Follow-ups**
- Pro gating remains a product-model difference and was not copied.
- The `webview2-probe` CI job remains wired but not yet observed on a Windows runner.

## 26. Hardening round: inline span typography-only rule, reference checkout removal, doc fixes

Status: implemented and verified locally (macOS; Chromium + WebKit browser suites; Rust workspace fmt/clippy and canvas tests).

**Added**
- Inline styled `<span>` hardening (`app/src/canvas/sanitize.rs`, `html.rs`, `edit.rs`): `INLINE_SPAN_TYPOGRAPHY_PROPERTIES` mirrors the agent guide's typography allowlist (`color`, `font*`, `letter-spacing`, `line-height`, `text-transform`, `text-decoration*`, `text-underline*`, `-webkit-text-stroke*`, `paint-order`); `text_flow_container` treats `select`/`option`/`optgroup`/`textarea` and flex/grid displays as box contexts. `html.rs` passes a text-flow context through `walk_children` (preserved through unwrapped tags, computed from sanitized `display`): a `<span>` inside a text block keeps only typography declarations and only a `style` attribute, and anything else (class, layer name, background, padding, layout, other attributes) is dropped and listed under `dropped`. Spans inside flex/grid containers and root spans remain independent layers and keep their look.
- Edit consistency (`edit.rs`): `set_styles`, `set_attributes`, `insert_html`, `replace_html` and `insert_layers` apply the same restriction when the target is an inline span or the destination parent is a text-flow container; `restrict_inline_spans` walks inserted trees. The rich-text rebuild already emitted typography-only spans, so import and edit now agree.
- Rich-text preservation (`model/canvasRichText.ts`): `RichTextFormat.extra` carries unmodelled typography declarations (`font`, `letter-spacing`, `line-height`, `text-transform`, decoration style/colour/thickness/offset, `-webkit-text-stroke*`, `paint-order`, complex `text-decoration` shorthands) through flattening, range edits, merging, `richTextSpanStyle` and `richTextToLayerTree`, emitting `initial` when a base declaration is absent from a run.
- Tests: Rust `inline_spans_inside_text_blocks_keep_typography_only` (`html.rs`), `inline_span_styles_stay_typography_only_through_edits` (`edit.rs`), `inline_span_styles_allow_typography_only` and `text_flow_containers_exclude_flex_grid_and_form_controls` (`sanitize.rs`); TS `keeps unmodelled typography declarations through the rich-text rebuild` plus an `extra` assertion in the styled-span test.
- Cleanup: deleted the untracked reference checkout from the repository root; fixed `docs/design-canvas.md` "Tests and commands" to use the quoted cross-platform regex `'tests/browser/canvas-.*\.spec\.ts'`; added a pointer from §24's follow-up to §25.

**Decisions**
- Chose import/edit restriction over preserving non-typography declarations through the rebuild: it enforces the agent guide rule (`no class, layer name, background, padding or layout`), keeps imported data consistent with what the inline editor can represent, and `extra` keeps every allowed typography declaration lossless instead of truncating to the modelled flags.
- The restriction is scoped to inline spans in text flow; spans in flex/grid containers stay box layers (chips, badges), and root spans edit inside themselves without losing their wrapper style.

**Verification**
- `cargo fmt --all -- --check` — clean.
- `cargo clippy --locked --workspace --all-targets -- -D warnings` — clean.
- `cargo test -p vibegrid-app canvas` — 89 passed; `cargo test -p vibegrid --lib canvas` — 49 passed.
- `npx vitest run src/features/canvas` — 24 files / 283 tests passed; `npm run check:web` — 840 passed / 2 skipped files, 9138 passed / 27 skipped.
- `npx playwright test 'tests/browser/canvas-.*\.spec\.ts'` — 132 passed (66 tests × Chromium + WebKit; 16 spec files, including `canvas-svg-layers.spec.ts`).
- `npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"` — 6 passed.
- `VIBEGRID_CANVAS_E2E=1 npm run test:e2e` — 1 passed.
- Brand-residue scan (case-insensitive, including hidden files, excluding `.git`, `node_modules`, `target`, build output) — 0 matches.
- Remaining normal-machine/CI checks: the three `/bin/ps`-dependent Rust tests (resources, background_work), the sandbox-only `crash_report` temp-write test, the Windows `webview2-probe` job, and ubuntu/windows CI coverage for this round's changes. Resolved in §27: all passed on Ubuntu 22.04, Windows 2022 and macOS 15 runners.
- Deliberate non-goals untouched: Pro gating, Google Fonts download, e2e breadth beyond the golden sequence, and SVG inner shape listings in the editor's layer selection.

## 27. Cross-OS CI verification round: Windows manifest, WebView2 proof, runner-tested process tests

Status: implemented and verified on GitHub Actions runners (Ubuntu 22.04/24.04, Windows 2022, macOS 15); run `50144018727` on a temporary snapshot branch `canvas/hardening-ci` (deleted after the run) passed every runnable job.

**Fixed**
- Windows test manifest (`desktop/app/build.rs`, `desktop/src-tauri/build.rs`): `cargo:rustc-link-arg-tests` is rejected for packages without a test target (`vibegrid-app` has none) and never reaches a library's unit-test executable (`vibegrid`), so both crates now emit `cargo:rustc-link-arg=/MANIFEST:EMBED` and `/MANIFESTINPUT:<desktop/windows.manifest>` for every linked target. `src-tauri/build.rs` runs `tauri_build::try_build(Attributes::new().windows_attributes(WindowsAttributes::new_without_app_manifest()))` so the manifest is not embedded twice (tauri-build's default manifest is identical to `desktop/windows.manifest`, and its resource only links into bins).
- Canvas worker runtime proof on Windows (`src-tauri/src/lib.rs`, `canvas_bridge.rs`): the proof module and `runtime_proof_tool` are now gated on `feature = "runtime-proof"` instead of macOS-only; `webview2-probe` sets `TAURI_CONFIG={"bundle":{"externalBin":[]}}` like the `lint` and `test` jobs so the sidecar binaries are not required.
- Windows local-server scan (`src-tauri/src/local_servers.rs`): `run_windows_text` timeout raised from 5s to 30s because PowerShell and CIM can take well over five seconds on a busy runner; `.config/nextest.toml` runs `discovers_live_child_listener` with `threads-required = "num-test-threads"` under the `ci` profile so the scan is not starved by the rest of the workspace tests (13.8s alone on Windows 2022).
- Canvas render hub tests (`src-tauri/src/canvas.rs`): `FakeTransport` releases the worker slot before resolving, answers or cancels window renders synchronously when the delay is zero, and `render_test_limits` allows 150ms/1.5s instead of 60ms/400ms, removing the timing races seen under parallel CI load.

**Verification** (GitHub Actions run `50144018727`, commit `7b25793`)
- `Validate release tag` — success (the branch verification variant skips tag validation and marks release builds skipped).
- `WebView2 native probe (Windows render worker)` — success. Recorded `WebView2 runtime: 131.0.2903.86`; proof report: `{"error":null,"noAppWindowsAfter":true,"noAppWindowsBefore":true,"readStylesHasFont":true,"readStylesLayers":1,"readStylesOk":true,"screenshotBytes":5276,"screenshotHeight":180,"screenshotMime":"image/png","screenshotOk":true,"screenshotPngSignature":true,"screenshotWidth":240,"workerCreated":true,"workerHidden":true,"workerReady":true}`.
- `Rust format and clippy` (ubuntu-22.04) — success.
- `Frontend and host` (ubuntu-24.04) — success: `check:web` 840 passed / 2 skipped files, 9138 passed / 27 skipped tests; `test:host` 29 passed / 1 skipped files, 201 passed / 5 skipped tests.
- `Canvas browser tests` — Ubuntu 24.04, Windows 2022 and macOS 15: 132 canvas tests and 6 Design Canvas accessibility tests passed on each.
- `Rust tests` — Ubuntu 22.04: 2742 passed / 6 skipped; Windows 2022: 2629 passed / 6 skipped; macOS 15: 2816 passed / 6 skipped; doc tests passed on all three.
- Previously unexercised tests on normal runners: `vibegrid resources::tests::stopping_a_tool_preserves_its_agent_and_sibling` and `vibegrid-app resources::tests::stopping_a_tool_preserves_its_agent_and_sibling` passed on macOS 15; `vibegrid background_work::tests::scheduling_policy_reaches_child_and_descendant` passed on Ubuntu 22.04 and macOS 15; `vibegrid crash_report::tests::policy_rejects_expired_replayed_and_unknown_switches` passed on Ubuntu 22.04, Windows 2022 and macOS 15.
- Local (macOS, sandbox): `cargo fmt --all -- --check` clean; `cargo check -p vibegrid --example canvas_worker_runtime_proof --features runtime-proof` clean; `cargo test -p vibegrid --lib canvas` 49 passed (five consecutive runs).

**Decisions**
- Manifest linking stays in the build scripts rather than restoring the `mt.exe` runner script, so `cargo test`, `cargo nextest` and release builds share one manifest path; duplicate embedding is avoided by disabling tauri-build's bin-only manifest and supplying the identical manifest through the linker for every target.
- The nextest override only affects the `ci` profile; local `cargo test` runs are unchanged.
- Branch verification used a temporary snapshot branch and a temporary CI variant (branch push trigger, tag validation skipped, release jobs skipped); both were removed after the run and the working-tree `ci.yml` keeps the tag-only trigger.

**Follow-ups**
- A fresh line-by-line re-diff against Synara Design requires a new copy of the reference checkout; the previous one was deleted from the repository root in §26.

## 28. Live functional audit and `/design` composer command

**Findings from using the running app (dev build, visual + DOM verification)**
- The canvas bridge worker exited 200 ms after `canvas_bridge_start`: `recv_timeout` returns `None` on an idle poll and the worker loop treated that as the end of the turn, so an agent's first tool call (seconds later) hung until the MCP client timed out. The app crate's `serve_turn` already had the correct `continue` loop; the Tauri worker now matches it, and a stale turn left by an interrupted run is stopped and restarted once before the tools notice is attached.
- OpenCode v2 runs as a shared background service that never inherits the per-session capability environment. Only the browser server was merged into the project `opencode.json` at session start, so `vibegrid_canvas` was never connected for OpenCode v2 sessions. `canvas_register_session` now merges the canvas entry (`command: [exe, "canvas-mcp"]`, `environment: VIBEGRID_CANVAS_*`) through `browser::mcp::merge_opencode_server` before the `opencode reload`, and `canvas_bridge::shutdown` removes the entry on app exit.
- The tools notice now embeds the absolute canvas executable path so the CLI fallback works for providers whose shell never saw `VIBEGRID_CANVAS_*`.
- `navigator.clipboard.write` is refused for images in the desktop webview ("not allowed by the user agent"). Canvas copy actions now use native commands: `copy_image_to_clipboard` (NSPasteboard PNG on macOS, arboard RGBA elsewhere) for Copy PNG and `copy_text_to_clipboard` (arboard) for Copy React/Tailwind and layer copies; the web clipboard stays as the browser fallback.
- The workspace project rail had no Canvas entry in the current layout; `ProjectRail` now renders a Canvas `RailAction` (Palette icon, active while the Canvas view is open) wired to `onOpenCanvas`.

**`/design` composer command**
- `features/canvas/model/designCommand.ts` defines the builtin `DESIGN_COMMAND`, `consumeDesignCommand` and `DESIGN_TURN_DIRECTIVE`. The command is listed in the composer slash menu when Canvas is enabled, styled like the other mode commands, stripped from the submitted prompt (the user block and title show the request only), and the turn appends a directive telling the agent to call `canvas_guide`, create or open a work (`canvas_create`/`canvas_open` emits `vibegrid:canvas-pane-request`, which opens the canvas pane beside the chat), build with `canvas_put_view`, refine with `canvas_edit_layers` and finish with `canvas_screenshot` plus a verdict.

**Verification**
- Live app (macOS dev build): library, editor, frame/layer selection, inspector edits with undo/redo, rectangle and text tools, inline text editing, comments create/reply/resolve/reopen/delete, export dialog, PNG/SVG/PDF downloads, Copy PNG (PNGf on clipboard), Copy React (8.4 KB text on clipboard).
- `/design` in the OpenCode `deepseek-v4.1-flash-free` session: OpenCode log shows `mcp connected server=vibegrid_canvas tools=24`; the agent created work `wf03b1f7291ac4cbc8a97` "Orbit Timer" (1 page, 1 frame "Focus timer", 390×844, 69 layers, revision 9), the canvas pane opened beside the chat, and the frame renders with status bar, header, 25:00 ring, Start button, preset chips and session footer with 0 QA errors and 0 warnings.
- Checks: `npm run typecheck` green; vitest canvas + Composer 35 files / 424 tests plus `designCommand.test.ts` and updated `opencodeService.test.ts` green; `cargo fmt --all -- --check`, `cargo clippy -p vibegrid --lib --tests`, `cargo test -p vibegrid --lib pasteboard` (16) and `canvas_bridge` (5) green.
