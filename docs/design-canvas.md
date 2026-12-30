# Design Canvas

Design Canvas is VibeGrid Desktop's in-app design surface. Coding agents create
and revise static designs as structured, editable layer trees, and you refine
them beside the chat in a real editor. Designs are stored locally in the
existing SQLite session store. The optional local preview loads your development app, which can make its own network requests.

Implementation plan and phase history: [`docs/plans/design-canvas.md`](plans/design-canvas.md).

---

## User guide

### Opening Canvas

- Click **Canvas** in the project rail, open it from the **Project shortcuts**
  compact rail when the rail is collapsed, or press `Mod+Shift+E` (`App: Canvas`
  in **Settings → Keybindings**).
- **Settings → General → Design Canvas** turns the feature on or off (on by
  default). Turning it off hides the Canvas entry point, closes open canvas
  panes, hides the canvas shortcuts sheet, and stops the agent from receiving
  canvas tools. Canvas documents already stored are kept.
- **Settings → General → Strict design QA** (visible while Canvas is on) makes
  agent write results carry a notice whenever contrast, overflow, tap-target or
  focus issues are found, so the agent fixes them before moving on.

### Library

The Canvas view lists works and folders on the left and shows the selected work
on the right. You can:

- Search works, filter archived items, and create, rename, duplicate, archive
  or restore works and folders. Archived works and empty folders can be deleted
  permanently after a confirmation.
- When Canvas is opened from a project, a **Project** bar filters the list to
  works linked to that project (or **All**). Work cards show their linked
  project and expose **Link to current project** / **Unlink from current
  project** actions; canvases created while the filter is active are linked to
  that project automatically.
- **Import HTML or JSX** pastes HTML (and optional CSS) or static JSX/TSX
  (converted to inline-styled HTML, with Tailwind utilities expanded) into a
  new frame through the same sanitizing importer the agent uses, reporting
  anything the sanitizer dropped and any JSX expressions or event handlers that
  were not converted. It adds the frame to the selected active work or creates
  a new work.
- Open a work to see its pages and frames in the editor. Works remember their
  pages, comments, export settings and design tokens.

### Editor

- **Canvas**: an infinite canvas of frames. Pan with space-drag or the middle
  button, zoom with the zoom field or shortcuts, fit frames to the viewport.
- **Tools**: select, frame, rectangle, text, comment, hand. Shortcuts
  are listed in **Settings → Keybindings → Design Canvas**.
- **Frames and layers**: drag frames by their margin, resize from handles,
  nudge with arrow keys (Shift for larger steps), and edit layer geometry in
  the inspector. Dragging flex containers exposes on-canvas padding and gap
  handles, double-clicking a resize handle fits or fills the layer, and
  Alt-hover measures distances to the hovered layer. A selected element layer
  also gets a rotation handle above its box: drag to rotate around its centre
  (hold Shift to snap to 15° steps), or type an angle in the inspector's
  **Rotate** field. Rotation is stored in the layer's inline CSS (`rotate` or
  `transform: rotate(...)`) and is undoable like any other style edit.
- **Inline SVG**: an inline `<svg>` is one leaf layer in the editor, layers
  panel, drag/drop, keyboard traversal and context menu; clicking a shape
  selects the whole SVG, and inner shapes are not listed as separate rows.
  The SVG stays whole in the layer tree, clipboard, history and exports, so
  moving, duplicating or restyling it never splits its parts.
- **Clipboard**: copy writes a `vibegrid-canvas-clipboard` payload into the
  `text/html` flavour along with the layer HTML source. Paste accepts the
  embedded payload first, then clipboard JSON, an SVG document, HTML source or
  plain text, and drops into a layer-holding container or beside the selection.
- **Layers panel**: tree of the active frame with selection, collapse,
  drag-to-reorder, duplicate, delete, keyboard tree walking, inline rename
  (double-click or F2; Enter commits, Escape cancels), per-layer visibility
  toggles and frame hide/lock controls. The same hide/show, lock/unlock, rename
  and visibility actions are available from the context menu; hidden layers
  stay in the tree but do not render or export, and locked frames hide resize
  handles.
- **Context menu**: grouped submenus for selecting layers in the chain,
  arranging, aligning and distributing, pasting (on top, to replace), copying
  as, styles, text adjustments, and frame navigation; frame and empty-canvas
  menus expose frame, paste, zoom and view actions.
- **Inspector**: layout (including a **Rotate 90°** button beside the angle
  field, absolute/fill/fit/relative sizing and fill blend mode), fills with
  gradient interpolation (sRGB, OKLab, OKLCH), borders, typography (letter
  case, wrapping, keep-words-whole, ellipsis truncation and max lines), text
  stroke placement, effects, text range formatting, selection colors, design
  tokens, an **Other styles** list for unhandled inline declarations, and
  export. Sections with nothing to edit yet (such as text stroke) show a
  dimmed click-to-add header.
- **Pages and side panel**: pages are listed beside the layers panel with
  inline rename, icons and drag ordering; the side panel switches between
  Layers and Comments.
- **Text editing**: double-click text to edit inline; select a range to format
  bold/italic/underline/strikethrough from the floating toolbar or inspector.
  Styled ranges are plain `<span>` elements inside a text block and carry
  typography declarations only (font, size, weight, style, colour, spacing,
  line height, case, decoration, text stroke); classes, layer names,
  backgrounds, padding and layout on such a span are dropped and reported on
  import and edits, matching what the editor writes back. A span inside a
  flex or grid container is a box layer of its own and keeps its look.
- **Comments**: drop pins on the canvas or use the comment tool, search and
  filter threads by sort order, author, page and resolved state, reply, edit,
  resolve and reopen threads (with an Undo toast), and hand a thread to the
  agent as a prompt. The toolbar and zoom menu can hide or show all comment
  pins.
- **Toolbar**: the zoom options menu offers Zoom in, Zoom out, Zoom to 100%,
  Zoom to fit, Zoom to selection and Show comments.
- **Undo/redo**: style edits, text edits, layout changes, layer operations, page
  changes (including deleting a page) and prototype or component link changes
  are undoable. Page changes can be undone until the canvas is closed.

### Redesign a page from the composer

In a desktop chat with Canvas enabled, type `@canvas:` and start typing a name.
Choose a page or screen from the linked Canvas, or a UI file from the active
project. Use the arrow keys and Enter to insert the reference.

- `@canvas:"Checkout summary" Trace the previous and next screens. Redesign the summary in the same style.`
- `@canvas:src/pages/Orders.tsx Keep our theme and design an empty state with a recovery action.`

The agent receives a summary of visible frames, known navigation links,
design tokens, frequently used styles and candidate states. For a source file,
VibeGrid extracts hints from the file and up to eight related layout, routing
or theme files. The agent must verify dynamic navigation and inspect the
surrounding code. A redesign requests a separate editable alternative by
default. Ask explicitly for an in-place change to reuse the original.

For a smaller change, select a layer, open **Canvas tools → AI design**, type
a request and choose **Edit selected layer**. You can also use the Canvas chat
with the layer selected. When review is enabled, uncheck individual operations
and inspect the updated preview before choosing **Accept selected**. Dependent
changes must form a valid batch. Whole-screen replacements are reviewed as a
single change.

### From AI draft to a running app

Open **Canvas tools** on the page you want to edit.

1. In **AI design**, enable **Review AI screens and layer edits before saving**
   for this page in the current desktop session. Ask the agent for a flow such as
   `Checkout · Loading`, `Checkout · Error` and `Checkout · Success`. Providers
   that expose partial tool arguments can show work as it arrives. Other agents
   show progress as they submit changes. Review each proposed screen or layer
   edit within 60 seconds. A rejected, expired or stale proposal cannot overwrite
   your work. This switch covers `canvas_put_view` and `canvas_edit_layers`.
2. In **Layout**, create a linked size. In **Components**, turn on **Auto-sync
   layer edits to linked screens** to propagate supported local edits and undo
   them together. Use **Update linked screens** after external changes.
3. In **Prototype**, choose a trigger and destination, then connect the screens.
   For forms, use required inputs and set separate valid and invalid routes.
   Choose the transition, duration and easing. Save a checkpoint in **History**
   before trying a different direction.
4. Select a start screen and choose **Code → Run web app**. **Download HTML**
   saves the connected, visible screens on this page and their linked sizes in
   one offline file. Test navigation and form validation at different widths.
   The file has no backend or network access.
5. For asynchronous review, share a **Save review copy** export. The reviewer
   uses **Leave feedback** to save a JSON file and returns it to you. Use
   **Load feedback** and confirm each comment before adding it to the canvas.

### Redesign a local app

Start your dev server and send `@canvas http://localhost:3000/dashboard` followed by the redesign request. Canvas opens a temporary preview, captures visible layout and text in editable layers, and passes the frame reference to the agent. Use **Project → Open local app** when the page needs time to load or you want to navigate first. Only loopback HTTP and HTTPS origins are supported.

- The importer samples the visible DOM at a single size. Images use their alt text. Embedded documents, private elements and input values are skipped. Canvas drawings, video and dynamic behavior need reconstruction. Use demo data. A macOS screenshot can still contain any visible information, including private content.
- **Project → Choose source file** reads JSX, TSX, HTML, Vue or Svelte markup. Select just the markup, then preview the editable layers. Enable automatic refresh to stage changes to recognized regions while the panel is open. Review the preview before replacing a screen. For interactive components, select a complete static inline style attribute in the source and use **Review styles only** to preserve handlers and children. Use **Review source change** to inspect the exact region and its replacement. Only approve static markup you can safely replace. Bindings, handlers and component calls inside it will be removed. Undo is available in the same panel and checks the file contents first.
- **Compare pixels** shows a scaled comparison when a macOS capture is available. Compare matching viewport sizes. Differences can include fonts and rasterization. **Propose visual fixes** asks the connected agent to inspect both views and propose changes.
- Use the Select tool and choose a layer to edit it with the floating composer. The region tool selects layers by their centers. **Library** can copy a subtree from another screen and remember a snapshot of the design system for future requests in this work. Refresh it after style changes.
- Use **Review → Check breakpoints** for a responsive audit. In **Prototype**, connect screens across pages, match layers by name or ID with Smart motion, or set a value such as `cart=full` on arrival and use it as a condition on a later link.
- **History → Recover as copy** adds the last locally cached AI draft as a separate frame. This may be an incomplete or unapproved proposal. Discard it to clear the cache. Pause holds incoming writes temporarily. Cancel stops the active turn.

### Live previews, linked designs and source updates

- **Live drawing** uses partial tool arguments when the provider exposes them. Canvas turns can also stream marked assistant text into a temporary preview. The draft shows the current element or edit count. Only a Canvas tool call can commit the change. A provider that buffers all output can only show the preview once it releases the data.
- **Library → Insert linked** places a component from another screen on the same page. Edits propagate through nested sources when auto-sync is enabled. Select an instance layer and choose **Keep local properties** to preserve its text or attributes. Structural changes come from the source. Detach before changing the structure locally.
- **Prototype → Timeline** animates layers on the destination screen. Add a track, move the playhead between two keyframes, then add a keyframe. Set translation, rotation, scale, opacity, delay and easing. Playback and the exported interactive app respect reduced motion.
- **Project → Review source change** offers optional two-way sync for a single approved static region. After approval, the editor checks for layer and file changes every 1.2 seconds while this Canvas page remains open, including when the tools modal is closed. Undoing an edit on Canvas can write the previous version back to the file. Choose **Disconnect** to stop. Both-side edits, changed boundaries or unsupported imports stop sync for manual review. Avoid dynamic components.
- To synchronize an interactive component, select its complete literal `style` attribute in **Source markup**, then choose **Review styles only**. Enable **Auto-write future edits** to link just that style to the selected layer. Handlers, children, bindings and surrounding source remain intact. Dynamic values inside the selected attribute require manual review.
- **Project → Auto-match styles** rasterizes the selected static markup and the target frame, matches elements by structure, and tries up to four style passes. Only a lower pixel difference qualifies for review. Check the proposed replacement before approving. A perfect static match does not account for application state, external styles or runtime data.

- To verify a proposed replacement on a local app, start a hot-reloading development server, set **Local app URL**, review the patch, then choose **Check in running app**. Navigate to a stable screen and choose **Approve and verify live**. The editor compares scaled screenshots against the selected design. It requires two stable baseline measurements before writing, then two consecutive improved scores within ten samples. Otherwise it attempts to restore the original file. A concurrent disk change blocks restoration. This requires macOS screenshot support. Use a disposable development session because a temporary write can trigger build or reload hooks. Verify behavior and responsive layouts separately.

### Reproducing the Canvas checks

Run these commands from `desktop/`. The benchmark uses 300 screens in both simple and dense configurations, with 64 additional nodes per dense screen. It measures camera updates over 180 animation frames under scripted wheel events. Run it in isolation. GPU presentation time and frame rates on other devices can vary.

The model test uses Apple Foundation Models on a supported Mac with an available on-device model and Swift, or an OpenAI-compatible streaming chat endpoint. The fixture adapts real synthetic card output to preview messages, routes them through the turn event router, checks the visible draft during generation, then commits via the Rust MCP bridge. A second model request chooses a color from a palette. The test checks that edit through both layer readback and browser rendering. The fixture supplies tool orchestration and file dialogs. Provider login and autonomous tool selection are outside this check.

```sh
VIBEGRID_CANVAS_BENCH=1 node_modules/.bin/playwright test canvas-benchmark --workers=1
VIBEGRID_INCLUDE_CANVAS=1 cargo build -p vibegrid-app --example canvas_bridge_fixture
VIBEGRID_CANVAS_E2E=1 VIBEGRID_CANVAS_MODEL=apple npm run test:e2e -- canvas-agent
# With a local llama-server serving the qwen-coder alias on port 18967
VIBEGRID_CANVAS_E2E=1 VIBEGRID_CANVAS_MODEL=qwen-coder npm run test:e2e -- canvas-agent
```

Set `VIBEGRID_CANVAS_CHAT_URL` to the full chat completions endpoint for another provider. Supply `VIBEGRID_CANVAS_TEST_KEY` through the test environment only when the endpoint requires it. The test sends synthetic prompts only.

### Design tokens

The inspector's **Design tokens** section edits work-level color, font and
space variables. Tokens are stored on the work, validated (lowercase kebab
names, unique names, ≤64 tokens), and exported as CSS custom properties:

```css
:root {
  --color-surface: #101215;
  --space-card: 24px;
}
```

Code export substitutes matching literal values with `var(--name)` and prepends
the token block for your global CSS. `canvas_update_variables` lets the agent
edit the same tokens.

### Export

The toolbar export button opens the export dialog for the selected frame or
layer:

- **PNG / JPG / WebP / AVIF** at a chosen size, quality and color space, with
  per-row suffixes. Size accepts scale multipliers (`2`, `2x`), widths
  (`512w`, `512px`), heights (`512h`) and shorter-side sizes (`1080p`). AVIF is
  offered only when the platform can encode it. Rows and presets are stored per
  frame or layer in the page.
- **SVG** serializes the frame (or layer crop) to a standalone SVG document
  with selectable text and inlined `vg-asset:` images.
- **PDF** writes a vector PDF 1.4 by default: text uses base-14 Type 1 fonts
  (Helvetica, Times, Courier) with WinAnsi encoding, rectangles/paths keep
  solid fills with alpha, and only elements that cannot be represented
  (gradients, shadows, filters, transforms, form controls, complex SVG) are
  embedded as clipped JPEG images (lossless at high quality). Frames whose
  content is entirely unsupported fall back to a raster PDF. The dialog also
  exports all frames of the page as one combined PDF in reading order.
- **Copy PNG** copies a raster export to the clipboard.
- **Copy React / Tailwind** generates component code; design tokens are applied
  as CSS variables.
- **Export to workspace** writes `<Name>.tsx` (or the selected format) and
  `design-tokens.css` into a chosen folder inside the project, skips unchanged
  files, shows per-file Created/Updated/Unchanged status, and offers **Show
  diff**, which opens the file in the working-tree diff or editor pane.
  Optionally it creates a git checkpoint before writing.

### Fonts and images

- Bundled fonts (Geist, system UI, Georgia, Times New Roman, Courier New) render
  offline. Other catalog families are labelled `· import`, are disabled in the
  font picker until a local WOFF2 file is added through the inspector, and show
  a hint until one is added. Catalog fonts are never downloaded automatically;
  only local WOFF2 files (`wOF2` signature validated) are accepted.
- Images can be inserted, pasted or dropped; they are stored as work-owned
  assets and inlined into exports.

### Agent workflow

When a chat turn starts with Canvas enabled, VibeGrid starts a loopback bridge
and gives the agent the `vibegrid_canvas` MCP tools plus a short context block
naming the linked work and selection, followed by a tools notice that lists the
key canvas tools (including permanent `canvas_delete`) and the CLI fallback
(`$VIBEGRID_CANVAS_EXECUTABLE canvas tools`) for harnesses without MCP support.
Every harness receives the per-session capability environment; Claude and Codex
spawns also get the canvas MCP server on their command line when they have no
per-account config directory, and ACP providers pass it in their session
parameters. During the turn:

- Agent writes appear live in the editor and emit activity for the chat.
- When the agent opens a work, a canvas pane opens or focuses beside the chat.
- Each turn that changes a work gets a turn card with the changed frames
  shown as scaled previews (plus a `+N` tile when more than four changed),
  the work title and a created/updated summary, **Open**, **Restore** (with a
  confirmation popover), and, when screenshots changed, a **Visual changes**
  badge and a before/after diff viewer.
- A render channel answers screenshots and style reads from the open window, or
  from a hidden render worker when the editor pane is closed.
- Design QA issues (contrast, overflow, clipping, tap-target, focus and
  `axe-core` findings) are attached to edit and screenshot results.
- `canvas_guide` serves the full design method once per chat: post a short
  brief before the first write, build one visual group per write, review each
  section against the seven checks (spacing, type, contrast, colour, lanes,
  fit, sameness) and send a one-line `verdict` (`Verdict: <what passes>;
  fixing <what fails>`) on the next write. Screenshot results include the
  review line, and a write after a screenshot without a verdict gets a nudge.
  The `mobile-status-bar` topic returns paste-ready 54px markup for phone
  frames.

---

## Developer guide

### Architecture

```
desktop/app/src/canvas/          pure domain logic (Rust, no Tauri dependency)
  model.rs sanitize.rs css.rs html.rs svg.rs edit.rs read.rs code.rs qa.rs
  bridge.rs tools.rs guide.rs
desktop/src-tauri/src/
  canvas.rs          Tauri commands, events, render hub/transport
  canvas_store.rs    SQLite persistence (works, assets, turn history, frame shots)
  canvas_bridge.rs   per-turn bridge host, MCP wiring, QA settings
desktop/src/features/canvas/
  model/             types, API wrappers, cache/store, editor model, code/tokens
  ui/                library view, editor, layers, overlay, comments, turn cards
  inspector/         inspector sections and field primitives
  export/            offscreen renderer, raster/SVG export, QA snapshot, render channel
  renderWorker/      hidden render worker responder
desktop/canvas-render-worker.html  worker entry
```

- **Domain (Rust)**: validation, sanitization, CSS/HTML import, layer edits with
  applied deltas, reads, code generation, QA classification, tool schemas and
  the loopback bridge. Covered by `cargo test -p vibegrid-app canvas`.
- **Host (Tauri)**: commands (`canvas_*`), SQLite transactions, event emission
  (`vibegrid:canvas-*`), asset serving through `vibegridcanvas://`, render
  request registry, chat selection, QA strict mode, checkpointed export.
- **Frontend (React)**: renders only the validated layer model into open shadow
  roots (no HTML parsing), owns editor interaction, undo/redo, inspector,
  comments, export, and the render responder.

### Data model and limits

A `CanvasWork` holds up to 32 pages; each page holds up to 320 frames with
comment threads, export settings, an optional background color and icon. A
`DesignFrame` holds a `DesignLayerTree` (element and text nodes, ≤3000 layers,
depth ≤64). Work documents are capped at 8 MiB; assets ≤192 per work, each
≤2 MiB. See the constants in `app/src/canvas/model.rs` and the table in the
plan.

Layer edits (`canvas_edit_layers`) are atomic batches of ≤100 operations with
an idempotency `mutationId` and optional `expectedRevision`. Only layer edits
return an incremental delta; other mutations trigger a refetch.

### Agent tools and bridge

- Loopback bridge (`app/src/canvas/bridge.rs`): `127.0.0.1:0`, per-session
  capability tokens, generation-checked live turns, 32 connections, 8 MiB wire
  limit, 512 calls per turn, 120 s call timeout. The executable is the VibeGrid
  binary itself (`<exe> canvas-mcp` for stdio MCP, `<exe> canvas tool|tools|help`
  for the CLI).
- 24 `vibegrid_canvas` tools in `tools.rs` (including `canvas_update_variables`
  and permanent `canvas_delete`), with object schemas, null stripping and
  activity classification.
- Per-turn lifecycle lives in `useWorkspaceTurns`: start the bridge before
  sending, inject the `<vibegrid_canvas>` context (trusted IDs only) and the
  `<vibegrid_canvas_tools>` notice, stop in `finally`, and attach turn cards
  from `canvas_turn_history`.

### Rendering, QA and visual regression

- The editing window answers `vibegrid:canvas-render` requests through
  `CanvasRenderResponder`. If no window answers within the probe window,
  `TauriRenderTransport` spawns the hidden `canvas-render-worker` webview
  loading `canvas-render-worker.html` and re-emits the request there, so
  screenshots and QA work with the editor closed. `waitForFrameReady` races
  the double-`requestAnimationFrame` settle wait with a timer because hidden
  webviews suspend animation frames.
- QA snapshots (`export/canvasQaSnapshot.ts`) capture layer boxes, styles,
  declared focusability, clipping and an optional `axe-core` WCAG A/AA scan.
  Rust `qa.rs::analyze` classifies issues and attaches `issues[]` /
  `issueCounts` to writes and screenshots.
- Frame shots are stored per revision in `canvas_frame_shots` (hash-addressed,
  ≤8 per frame); `canvas_turn_visual` returns before/after data URLs for the
  turn card diff viewer.

### Storage

Tables added to the session SQLite database: `canvas_works`, `canvas_asset_blobs`,
`canvas_assets`, `canvas_turn_history`, `canvas_frame_shots` and `canvas_studio_records`.
Studio records keep local history and page preferences alongside the work.
Each design mutation is
one SQLite transaction with optimistic revision checks. Mutating Tauri commands
also serialize per work through `CanvasWorkLocks` (`src-tauri/src/canvas_locks.rs`):
one FIFO mutex per work ID, multi-work operations acquire locks in sorted ID
order to stay deadlock-free, and idle entries are pruned by refcount. Archived
works are read-only. Deleting a work removes its assets and frame shots.

### Tests and commands

Run from `desktop/`:

```bash
# Unit + typecheck
npm run check:web
npx vitest run src/features/canvas src/features/settings

# Canvas browser suites (Chromium + WebKit)
npx playwright test 'tests/browser/canvas-.*\.spec\.ts'
npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"
npx playwright test tests/browser/canvas-performance.spec.ts

# Rust
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test -p vibegrid-app canvas
cargo test -p vibegrid --lib canvas
cargo test -p vibegrid --lib canvas_locks

# Env-gated agent end-to-end (loopback fixture + real MCP stdio server)
VIBEGRID_CANVAS_E2E=1 npm run test:e2e

# Hidden render worker runtime proof (macOS and Windows; builds the proof example)
npm run build:web && npm run native:proof:canvas-worker
```

Browser fixtures live in `tests/browser/canvas-*.html/.tsx` with the shared
mock backend in `tests/browser/canvas-editor-mock.ts`; `canvas-svg-layers`
covers the inline-SVG leaf behaviour. Performance budgets
(1000-layer frame drag/paint, 100-work library, 8 MiB payload) are asserted in
`tests/browser/canvas-performance.spec.ts`. Accessibility checks cover the
editor, export dialog, turn cards and a keyboard-only pass in
`tests/browser/accessibility.spec.ts`. CI runs the Rust tests on Linux, macOS
and Windows and the canvas browser specs plus canvas accessibility checks on
all three operating systems. A separate `webview2-probe` job (release tags and
`workflow_dispatch`) logs the installed WebView2 runtime version on Windows
2022 and runs `npm run native:proof:canvas-worker`; it has passed on Windows
2022 with WebView2 runtime 131.0.2903.86 (hidden worker ready, style read and a
240×180 PNG screenshot with zero app windows). The proof builds on macOS and
Windows; Windows test executables receive the Common Controls v6 manifest from
`desktop/windows.manifest` through `rustc-link-arg` in both build scripts.

### Release builds

Design Canvas ships in release builds by default. The feature is still
build-time gated, so a release bundle can be built without it:

- **Frontend**: Vite defines `__VIBEGRID_CANVAS__` as `true` unless
  `VIBEGRID_INCLUDE_CANVAS=0` is set for `vite build` (the dev server and
  Vitest always include Canvas). `features/canvas/model/canvasFeature.ts`
  exposes that as `CANVAS_INCLUDED`; every non-Canvas module gates its Canvas
  imports behind `if (CANVAS_INCLUDED)`, `dropUnreachableChunks()` in
  `vite.config.ts` deletes orphaned Canvas chunks, and
  `scripts/verify-release-bundle.mjs` (run by `npm run build` and
  `npm run build:web`) fails the build if a Canvas file or marker string
  survives in `dist/` when the exclusion is requested.
- **Rust**: both build scripts set `cfg(canvas_feature)` unless
  `VIBEGRID_INCLUDE_CANVAS=0`; an excluded build compiles out the Canvas
  modules, Tauri commands, `vibegridcanvas://` scheme, harness hooks, session
  tables and the `canvas-mcp`/`canvas` CLI modes. `app/src/canvas_stub.rs`
  keeps the provider adapters compiling with no-op bridge functions.
- **Excluding Canvas**: `VIBEGRID_INCLUDE_CANVAS=0 npm run build:web` and
  `VIBEGRID_INCLUDE_CANVAS=0 cargo clippy --locked --workspace --all-targets
  -- -D warnings` build and check the excluded configuration. CI runs that
  bundle check in the `web` job. Set the repository Actions variable
  `VIBEGRID_INCLUDE_CANVAS` to `0` to exclude Canvas from release jobs.
- **Canvas proof**: `VIBEGRID_INCLUDE_CANVAS=1 cargo run --example
  canvas_worker_runtime_proof --features runtime-proof` exercises the hidden
  render worker; CI runs it in the `webview2-probe` job.
- Release notes live in `desktop/CHANGELOG.md`; Canvas entries are part of the
  normal release notes now that the feature ships.

### Safety

- Untrusted design HTML/CSS is parsed and sanitized in Rust (`sanitize.rs`,
  `css.rs`, `html.rs`) with deny-by-default allowlists before it becomes layer
  nodes; the renderer never parses HTML and never loads remote resources.
- Assets and fonts are work-owned; exports inline asset data URLs.
- Export writes are confined to an explicit, existing absolute directory and
  use single-segment file names with atomic temp-file renames.
