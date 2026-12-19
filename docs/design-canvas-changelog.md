# Design Canvas changelog (held back from releases)

Design Canvas is excluded from release builds unless a build sets
`VIBEGRID_INCLUDE_CANVAS=1` (see `docs/design-canvas.md#release-builds`), so
these entries are kept out of `desktop/CHANGELOG.md` and out of the app's
bundled release notes. Move them back under `[Unreleased]` in
`desktop/CHANGELOG.md` when the feature ships.

## Pending for the next Canvas release

### Desktop

- Design Canvas: create, organize and edit design works and folders in an in-app canvas with frames, layers, selection, drag/resize, undo/redo, clipboard, comments, an inspector with layout, fills, typography and effects, rich text editing, and PNG/JPG/WebP/SVG export plus React/Tailwind code copy.
- Agents can build and revise designs through 24 `vibegrid_canvas` MCP tools over a per-session loopback bridge: live layer edits, screenshots and style reads (including from a hidden render worker when the editor pane is closed), design QA checks with an optional strict mode, per-turn restore cards with before/after visual diffs, design tokens, and permanent deletion of archived works (`canvas_delete`).
- The canvas MCP server is wired across providers: ACP providers pass it in their session parameters, Claude and Codex spawns add it on the command line when no per-account config exists, every harness gets the capability environment, and turns include a tools notice with a CLI fallback.
- Layers can be rotated with a rotation handle above the selection (hold Shift to snap to 15°) or the inspector's **Rotate** field; rotation is stored in inline CSS and is undoable.
- When Canvas is opened from a project, the library can filter to works linked to that project, shows each work's project, and lets you link or unlink works from the work card; new works created while filtered belong to that project.
- Design tokens are work-level color, font and space variables edited in the inspector, exported as CSS custom properties and substituted into exported code as `var(--name)`.
- Export to workspace writes component code and `design-tokens.css` into a project folder with per-file status, a diff jump into the existing editor, and an optional git checkpoint.
- Bundled offline fonts (Geist, system UI, Georgia, Times New Roman, Courier New) render without network access; non-bundled catalog families stay disabled in the font picker until a local WOFF2 file is imported (validated by its `wOF2` signature), and fonts are never downloaded automatically.
- Settings → General adds a Design Canvas toggle (on by default) that hides all Canvas entry points and agent tools when off, plus a Strict design QA toggle.
- Export a frame as a vector PDF (base-14 fonts, vector shapes, embedded JPEG fallback only for effects that cannot be vectorized) or AVIF where supported, alongside PNG/JPG/WebP/SVG.
- Import HTML with optional CSS or static JSX/TSX into a new frame from the library; JSX is converted to inline-styled HTML (including Tailwind utility expansion) with dropped-item and dropped-expression reporting.
- Layers panel adds inline layer rename (double-click or F2), layer visibility toggles, and frame hide/lock controls; the context menu exposes the same actions.
- Archived canvases and empty folders can be deleted permanently after a confirmation dialog.
- `Mod+Shift+E` toggles the Canvas view (`App: Canvas` in Settings → Keybindings).
- Canvas inspector adds letter case, text wrap, keep-words-whole, ellipsis truncation with a max-lines field, text stroke placement and a click-to-add dimmed stroke section, gradient interpolation (sRGB, OKLab, OKLCH), fill blend mode, a **Rotate 90°** button, relative sizing and an **Other styles** list with per-property removal; the inspector opens by default at every window width.
- Canvas turn cards show the changed frames as scaled preview strips with a `+N` overflow tile, the work title and a created/updated summary, an **Open** button, and a confirmation popover before restoring a turn.
- The canvas comments panel adds search, sort (newest, oldest, by page), author/page/resolved filters, Open/Resolved groups, cross-page rows and an Undo toast when resolving; placing a pin while comments are hidden shows them again.
- The canvas toolbar adds a zoom options menu (Zoom in/out, 100%, fit, selection, Show comments), and timestamps in the library, pane, chat and comments use compact relative labels.
- Canvas editor shortcuts no longer collide with workspace shortcuts while the canvas editor has focus, and the editor adds the full command set with matching shortcuts and grouped context-menu submenus (select layer, arrange, align, paste, copy as, styles, adjust text, frame navigation): ungroup, wrap/add/remove flex, frame selection, hug content, fill parent, paste on top/replace, copy/paste styles, text formatting and size/weight/line-height/letter-spacing keys, align and distribute, opacity digits, library and view toggles.
- Canvas layout editing adds on-canvas flex padding and gap handles, double-click resize handles to fit or fill a layer, Alt-hover distance measurement, container-aware layer drops, rotation with Shift snapping and marquee frame selection.
- Canvas clipboard writes the structured payload into the `text/html` flavour alongside layer HTML source, so copy/paste works across windows and external editors; paste resolves the embedded payload, clipboard JSON, SVG document, HTML source or plain text in that order.
- Export size fields accept scale, width, height and shorter-side expressions (`2x`, `512w`, `512h`, `1080p`); PDF export adds quality levels with lossless fallback and can export the whole page as one combined PDF in reading order.
- Inline SVG layers behave as one leaf layer in the editor, layers panel, drag/drop and context menu while their shapes stay whole in the layer tree, clipboard, history and exports.
- The Design Canvas agent guide covers the brief before the first write, seven-check review with a one-line verdict, taste, colour and text, content, building in visible steps, reading and editing layers, HTML/CSS rules, devices and limits; screenshot results carry the review line, and the `mobile-status-bar` topic returns paste-ready 54px markup.
- Inline styled `<span>` elements inside a canvas text block are restricted to typography declarations (font, size, weight, style, colour, spacing, line height, case, decoration, text stroke): classes, layer names, backgrounds, padding and layout on such a span are dropped and reported on import and layer edits, matching what the inline text editor writes; spans inside flex/grid containers remain independent box layers.
- The canvas inline rich-text editor preserves unmodelled typography declarations (letter spacing, line height, text transform, complex decoration, text stroke) across edits instead of dropping them.
- `/design` in the composer starts a Design Canvas turn: the command is listed in the slash menu (when Canvas is enabled), stripped from the prompt, and the agent is told to call `canvas_guide`, create or open a work with `canvas_create`/`canvas_open` (which opens the canvas pane beside the chat), build with `canvas_put_view` and finish with a screenshot verdict.
- The Canvas rail entry is back in the workspace project rail (palette icon, active state while the Canvas view is open), so the canvas library is reachable by click as well as `Mod+Shift+E`.
- OpenCode v2 sessions receive the `vibegrid_canvas` MCP server: because the shared OpenCode service never inherits a session environment, the host merges the canvas entry into the project `opencode.json` before reloading the service (the same path the browser server takes) and removes it again on app exit.

### Fixes

- The canvas bridge worker no longer exits 200ms after the turn starts: `recv_timeout` returns `None` on an idle poll, and the old `while let Some(...)` loop treated that as the end of the turn, so the first agent tool call (typically seconds later) hung until timeout. The worker now keeps polling until the turn is actually inactive, and a stale turn left by an interrupted run is stopped and restarted once before the tools notice is attached.
- The canvas bridge worker no longer exits 200ms after the turn starts: `recv_timeout` returns `None` on an idle poll, and the old `while let Some(...)` loop treated that as the end of the turn, so the first agent tool call (typically seconds later) hung until timeout. The worker now keeps polling until the turn is actually inactive, and a stale turn left by an interrupted run is stopped and restarted once before the tools notice is attached.
- Canvas "Copy PNG" and code copies work in the desktop webview: the webview refuses `navigator.clipboard.write` for images ("not allowed by the user agent"), so PNG bytes go to a new native `copy_image_to_clipboard` command and plain-text copies (Copy React, Copy Tailwind, layer copy) go to `copy_text_to_clipboard`, with the web clipboard kept as the browser fallback.
- The canvas tools notice names the absolute canvas executable path, so the CLI fallback works even for providers whose shell never saw `VIBEGRID_CANVAS_*`.
- Context-menu submenus stay open when clicked in WebKit: clicking a submenu row no longer toggles closed a submenu that hover had already opened.
- The agent e2e spec expects the full 24-tool catalog and its bridge fixture initializes the `dividers` field on `CanvasWork`; the canvas host files pass `cargo fmt --all -- --check`.
- Canvas editor accessibility: the side panel tablist contains only tabs, page rows are buttons marked `aria-current="page"` in a labelled group with no nested interactive controls, and Tab moves focus out of the viewport unless exactly one layer is selected.
- Inspector color fields include the visible value in their accessible name so screen readers and automated checks agree with the displayed color.
- Frame hide/lock and other layout changes update the rendered frame immediately and no longer mutate the previous work snapshot.
- Hidden render-worker screenshots and style reads no longer time out: the frame-ready settle wait falls back to a timer when the webview suspends `requestAnimationFrame`.
- Mutating Canvas commands serialize per work through an in-process lock table, preventing interleaved writes from concurrent agent and editor calls.
- A `webview2-probe` CI job logs the Windows WebView2 runtime version and runs the hidden canvas render worker proof on Windows 2022.
- Canvas render hub tests no longer race on fake window and worker timing.
