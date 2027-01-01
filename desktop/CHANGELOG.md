# VibeGrid Desktop changelog

## [Unreleased]

## [0.22.1] - 2027-01-02

### Design Canvas

- Design Canvas is back in the app you download. A build mistake had left it out of 0.20.0, 0.21.0 and 0.22.0. Open Canvas from the tools on the left. If you changed those tools before, add it under More tools → Customize tools.

## [0.22.0] - 2027-01-01

### Phone access

- Settings → Mobile lets the VibeGrid Android app follow and continue your sessions. It is off by default, and a phone sees only the projects you choose.
- Traffic stays on your private Tailscale network. You confirm each phone on this computer before it sees anything, and removing one takes effect right away.
- The Android app is in beta. Download it from thevibegrid.com/download. It needs Android 10 or later and Tailscale on both devices.

### Profile

- A new Profile page in Settings shows your name and photo, a year of activity, streaks, token use and the models you use most.

### Usage & Analytics

- The whole page has a new design, with new charts that fit every theme.
- Response times now come only from turns that were measured. The estimated percentiles are gone.

### Crew and orchestration

- HQ and Tasks have a new layout with clearer status, activity and workload.
- You can ask for changes to an orchestration plan before it starts. Each task shows when it counts as done and which files it may change.
- Tasks stuck behind one that did not finish are now marked as blocked.

### Chat

- The composer has a new format bar, and you can follow an agent's thinking while it works.
- Alysis now shows its own logo in the model picker.

### VibeGrid Signature

- VibeGrid Signature is now the default look for new installs and for anyone who never picked a theme. A theme, accent color or wallpaper you already chose stays as it is.
- Signature dark is now plain near-black with neutral greys. The colored glows are gone.
- Settings → Appearance shows Signature and Classic as large preview cards, and the new theme opens out from where you click.
- The home screen uses calmer sizes.

### App

- The settings menu in the sidebar can check for updates and install them.
- Crew and Mobile settings now share one launch at login setting.
- Keep awake now stops on battery when it is set to work only while plugged in.

## [0.21.0] - 2026-12-31

### Agents

- WorkBuddy Code by Tencent is a new agent. Install its CLI, enter /login in it once to sign in, and pick it in the model menu. The WorkBuddy desktop app has a separate sign-in.
- WorkBuddy Code shows the credits each reply and chat used. The Quota tab in Usage & Analytics adds up what you spent from VibeGrid this month, and links to WorkBuddy's website for your remaining balance.
- When WorkBuddy credits run out, the chat says so and offers a Check balance button.
- MiniMax, Step Code and Alysis now show their real logos.
- The cost OpenCode reports for a reply is now saved with the chat, so it counts in Usage & Analytics.

### Updates

- App updates have a new card in the sidebar. It follows the download from start to restart, and folds away when you choose Later.
- A failed update explains what went wrong and offers the right next step.
- Release notes have a new design that is easier to read and browse.

## [0.20.0] - 2026-12-31

### Agents

- Step Code by StepFun is a new agent. Install its CLI, sign in from a terminal, and pick it in the model menu.
- Agents that cannot restore an earlier conversation now say so instead of quietly starting a new one.
- Cursor reports a sign-in that did not finish, and Codex no longer shows the same error twice.

### VibeGrid Signature

- A new optional theme with light and dark versions, its own home screen, terminal colors and motion. Choose it in Settings → Appearance → My Themes. Your current theme does not change.
- It follows reduced motion, and has settings for transparency, sending and recording sounds, and trackpad feedback.

### Performance

- Decorative animations pause when VibeGrid is in the background or idle for 30 seconds.
- The Git changes panel and inactive terminals check for updates with less work.

### Board

- The Board is now a workspace for your AI work: plan tasks, run them with an agent or assign them to Crew, and queue tasks that you can pause.
- Tasks can have requirements and acceptance criteria, subtasks, dependencies, due dates and a repeat schedule.
- Review a finished task from the board: read the session report, send changes back, accept it, create a pull request or clean up its worktree.
- Save views, rename planning columns, and import GitHub or Jira issues as drafts.

### File previews

- HTML, CSV and TSV tables, JSON, Vega and Vega-Lite charts, Jupyter notebooks, SVG and Markdown files open as a preview beside the chat.

### Design Canvas

- Page changes such as add, rename, delete and reorder can be undone.
- The fill inspector edits radial gradients and image fills, and keeps gradient stop positions when a color changes.
- Duplicating a work keeps its prototype links and linked instances pointing at the copied frames.

### Crew

- A teammate without push permission can no longer run `git push`; fetching and committing still work.
- Path limits and approval rules check the real file paths of an edit, including paths outside the project.

### Feedback

- Replies to your feedback appear in the app and stay after a restart.
- Files can be attached without agreeing to receive a reply.

### Improvements

- Tooltips and menus show your own keyboard shortcuts, and the browser pane follows them on macOS.

### Privacy

- Setup now asks whether to share anonymous usage data. It stays off unless you turn it on, and you can change it any time in Settings → General → Privacy.
- When it is on, VibeGrid also reports which Crew, War Room and Playbooks features are used, along with the processor type, system version and language. Prompts, code, file names and messages are never sent.
- Turning it on also shares your daily token totals by provider and model from the last 28 days, so usage totals are complete. If anonymous usage data is already on, nothing earlier is sent unless you turn it off and on again.

## [0.19.0] - 2026-12-29

### Crew

- **Crew desktop app**: VibeGrid now includes a full multi-agent workspace. Hire AI teammates with roles, mascots, instructions and capabilities, then work with them from Mission Control (HQ), team threads, named channels, the War Room and shared project memory. Crew has its own view beside Chat, and the Crew interface is localized in English, Spanish, French, German, Japanese, Chinese, Urdu and Hindi with live language switching.
- **Mission Control (HQ)** brings a daily briefing, Needs you / Working now / Ready to ship columns, today's spend, workload and a handoff graph, with deep links back to the source message or task.
- **War Room (`#crew`)** is a shared multi-agent channel where teammates and the lead coordinate. You can ask for a lead summary, pin or explain messages, copy or speak replies, and review handoffs, timeline and workload.
- **Visual Playbooks** turn saved workflows into a node-based DAG canvas with pan, zoom, minimap, branches, approval gates, parallel joins, live node state, a zero-cost check script step and a run summary.
- **Execution trace waterfall**: turns record spans with tokens, cost, duration and failures in a searchable, interactive waterfall with live replay; estimates are flagged when a provider omits usage data.
- **Backup models and failover**: teammates can keep up to four distinct backup models. A transient provider error advances to the next backup automatically and stops on cancellation or tool use, with per-watch model overrides.
- **Spend guardrails**: a per-teammate token and cost ledger, spend analytics in the info panel and Mission Control, daily budget caps, and a capability matrix with path-scope enforcement.
- **Tasks and worktrees**: tasks run in isolated Git worktrees with fail-closed safety, automatic and manual cleanup, inline diff summaries, a diff inspector, one-click retry, pause/resume/stop/reassign controls, a resource wait queue, per-file checkpoint restore and visual proof screenshots for UI/QA tasks.
- **Steer vs Queue**: choose a busy mode per teammate to steer a running turn or queue the next message, with a quick acknowledgment for long foreground prompts.
- **Super-composer**: `@Teammate`, `@File` and `/Skill` mentions, dictation, prompt enhancement, context compaction, quoted-reply previews, a guardrail lock pill and a pending-model popover that explains which model the next turn will use.
- **Chat tools**: in-chat `⌘F` search, a hover-revealed prompt scroll rail, a floating run dock for off-screen work, an instant text-selection AI toolbar, pinned messages, unified block cards with collapsed one-line audit records, hold-to-confirm actions, tactile motion and per-teammate sound and notification preferences.
- **Threads, channels and sidebar**: sliding multi-thread tabs per teammate with working/unread indicators, archive, restore and per-thread model overrides; multiple named channels with a wait queue; collapsible sidebar folders, filter chips, sort order, a Needs You group, drag-to-reorder and pinning.
- **Memory and follow-ups**: structured memory editing, one-click Remember This, a shared Crew Brain (`CREW_MEMORY.md`), project notes, event-driven supervisor wakeups, and a proactivity engine with due follow-ups and daily digests.
- **Watches**: richer triggers (`pr-comments`, `ci-failure`, `file-pattern`, `daily-digest`), zero-cost check scripts, quiet no-update runs, per-watch models, local webhooks and a dry-run Test Watch Now.
- **Approvals and security**: approval cards and rules with Always allow runtime, fail-closed per-agent MCP ACLs across all 15 coding harnesses, Vault CLI secret scrubbing, isolated browser profiles, a hardened local scripts API and messaging bridges.
- **Browser and voice**: per-teammate isolated browser profiles with a Teach Mode recorder, step review, login takeover, secret card and picture-in-picture preview; hold-to-talk with a recording morph, per-teammate TTS read-aloud, selection speech and a `/meet` companion that transcribes meetings after consent.
- **Onboarding and packs**: conversational Crew onboarding, starter crew selection, expanded role presets and shareable `.vibegrid-crew.json` crew packs.
- **Crew workspace apps**: built-in shared tables with sorting and JSON export, a Crew library and storage, and agent dashboards with artifact views, refresh controls and scheduled dashboard refresh.
- **Provider lifecycle**: opt-in managed CLI auto-install and updates for supported harnesses from the bundled manifest, plus local model server detection and custom OpenAI-compatible endpoints.

### Dynamic Island, Liquid Agent Dock and Screen Ask

- **Dynamic Island**: on macOS a floating notch pill attaches to the top of a display (including displays without a camera cutout), expands into approvals and a compact conversation, and can sit idle with a click-through indicator. Chat and Crew share Auto, Notch and Pill preferences.
- **Liquid Agent Dock**: a screen-edge dock with spring physics shows active teammates as mascots, keeps the last four task completions on a shelf, opens or dismisses tasks, and auto-hides 900 ms after pointer exit.
- **Screen Ask**: the global shortcut (default `Alt+Shift+Space`, configurable) opens a screen capture overlay with crop, pen markup, black-box redaction and dictation, then sends the annotated capture to a chosen teammate with a prompt.
- **Keep Awake and Quit Guard**: menu bar quick actions pause or resume watches and show tray counts; Keep Awake holds the machine awake while teammates work, and Quit Guard confirms before quitting with active work while quit/restart commits stay atomic so installers never race the app.
- **Windows and layout**: pop-out teammate and channel windows, an in-app split view, a narrow-window single-pane layout below 760 px, and startup continuity that restores the last Crew route, sidebar width, inspector, side thread and split target.

### Appearance and Liquid Glass

- **Adaptive Liquid Glass**: the Glass theme samples its wallpaper palette to choose a light or dark glass tone and an Auto accent color. Text and surfaces adapt to the image, and wallpaper intensity is controlled separately from Dark mode.
- **Six new built-in wallpapers** — Glacier, Obsidian, Ethereal, Kyoto, Dusk and Midnight — join the five earlier wallpapers, with six Home gradients (Blue hour, Aurora, Afterglow, Iris, Lagoon and Graphite).
- Glass, Dark and Light each remember their own chat background; theme switches use a circular view-transition sweep that respects reduced motion, and custom JSON theme palettes hot-reload with a sweep ripple.
- Crew chat appearance adds tinted or flat bubbles with contrast-checked ink, subtle-grid and ambient-mesh backdrops, custom backdrop images and hot-reloaded JSON theme palettes.

### Design Canvas

- **Redesign a local app**: send `@canvas http://localhost:3000/dashboard` (loopback origins only) or choose **Project → Open local app** to preview a running app, capture visible layout and text into editable layers, compare pixels against the design, and ask the agent to propose visual fixes.
- **Source files and two-way sync**: choose a JSX, TSX, HTML, Vue or Svelte source file, preview the markup as layers, review a region and its replacement before applying, and optionally sync one approved static region both ways (checked every 1.2 seconds while the Canvas page is open; undo can write the previous version back to the file; both-side edits stop sync for manual review). Selecting a complete inline `style` attribute enables **Review styles only** so handlers and children stay intact.
- **Auto-match styles** rasterizes static markup against the target frame, matches elements by structure and tries up to four style passes, offering only a lower pixel difference for review. **Check in running app** verifies a patch against a hot-reloading dev server and restores the original file unless two consecutive improved scores are reached.
- **Linked instances**: **Library → Insert linked** places a component from another screen on the same page, propagates edits through nested sources when auto-sync is enabled, keeps local text or attribute overrides, and can be detached before structural edits.
- **Prototype timeline**: animate destination-screen layers with keyframe tracks for translation, rotation, scale, opacity, delay and easing; playback and the exported interactive app respect reduced motion.
- **Responsive and flow review**: **Review → Check breakpoints** audits frames at multiple widths, prototype links can match layers by name or ID with Smart motion and set or test values such as `cart=full`, and the design-system library can snapshot and merge tokens for later requests.
- **Live drawing and inline AI**: Canvas turns stream partial tool arguments or marked assistant text into a temporary preview with element and edit counts (only a Canvas tool call commits), and a floating composer edits the selected layer in place.
- **History recovery and limits**: **History → Recover as copy** restores the last locally cached AI draft as a separate frame; pause holds incoming writes and cancel stops the active turn. Pages now hold up to 320 frames (up from 48), and the Canvas benchmark covers 300 screens in simple and dense configurations.

## [0.18.0] - 2026-12-23

### Design Canvas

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

### Canvas Studio

- **Canvas tools** opens a studio panel on the page with Find, Prototype, Layout, Components, Styles, AI design, History, Review and Code tabs. Find searches screens, layers and commands; the panel works beside the canvas without leaving the page.
- **AI design** can ask the agent to create or revise screens and layer edits with **Review AI screens and layer edits before saving** enabled per page: proposals show the proposed screen or layer operations, let you uncheck individual operations and preview the result, and must be accepted within 60 seconds; rejected, expired or stale proposals never overwrite work. Providers that stream partial tool arguments show a live draft of the incoming screen as it arrives.
- **Layout and Components** add linked sizes and component masters: create a linked screen, turn on **Auto-sync layer edits to linked screens** to propagate supported local edits (undoable together), and use **Update linked screens** after external changes. Instance overrides, sections and a component mapping keep repeated UI in sync.
- **Prototype** connects screens with navigation wires: choose a trigger (Click, Hover, Focus, Enter, Drag, After delay), destination, transition (Fade, Slide, Instant, Overlay, Drawer), delay, duration, easing and form condition (Always, Valid form, Invalid form). The prototype player previews the flow at the chosen width.
- **Flows and states**: screens can be split into states such as Default, Loading, Empty, Error, Success, Hover, Focus, Active and Disabled, with domain presets (Processing, Declined, Confirmed, No matches, Permission denied, Buffering, Playing, Idle, Running, Paused, Saved, Offline, Timeout, Partial, Expired). Flow review lists missing states and screen links, and the canvas map shows pages, screens and connections at a glance.
- **History** saves named checkpoints and versions of the page and restores them; studio records (links, bindings, sections, mapping, preferences and history) are stored with the work in the `canvas_studio_records` table.
- **Code → Run web app** runs the connected screens as an interactive prototype, and **Download HTML** saves the connected visible screens and linked sizes as one offline file with no backend or network access. **Save review copy** exports the page for asynchronous review; **Leave feedback** saves comments as a JSON file and **Load feedback** lets you confirm each comment before adding it to the canvas.
- **Canvas chat** adds an agent chat panel beside the canvas, with chat history, a message box and agent activity; **Code review** compares exported component JSX with the static screen, and render status shows per-frame progress while screens render.
- **`@canvas:` mentions** in the composer reference a page or screen from the linked Canvas or a UI file from the active project. The agent receives visible frames, known navigation links, design tokens, frequent styles and candidate states, and a source file contributes hints from itself and up to eight related layout, routing or theme files. A redesign creates a separate editable alternative by default; asking explicitly for an in-place change reuses the original.
- **AI design → Edit selected layer** edits the selected layer from a request in the Canvas tools panel or Canvas chat, with per-operation review when enabled.
- Canvas keyboard shortcuts have a dedicated shortcut sheet, and the canvas gesture layer supports trackpad pan/zoom, marquee selection, rotation snapping, Alt-hover measurement and drag/drop into containers.

### Themes and appearance

- Theme Studio builds a custom theme from a prompt, screenshot or mood board. Type `/theme` in the composer or choose **Create theme** in Settings → Appearance to open the editor with the prompt prefilled; add reference images, pin an accent swatch, choose the primary reference, and generate paired light and dark variants with UI colors, syntax colors and Home/Chat wallpapers.
- Generation reports reading colors, building variants and checking contrast (with cancel and retry), repairs weak contrast automatically, falls back safely when repair is not possible, and saves to **My Themes** only after the local write succeeds. Preview switches Light/Dark and Home/Chat/Code in one place; **Apply** switches the live app and **Undo** restores the previous appearance.
- **My Themes** in Settings → Appearance lists saved themes with paired swatches, static wallpaper thumbnails and an active checkmark; apply, edit (**Save changes** or **Save as new**), duplicate, rename, export, import and delete themes from the card or its menu. Deleting the active theme restores Default and the user's accent settings.
- Themes are portable as data-only `.vibegrid-theme.json` files: export omits screenshots, prompts, private paths and overrides; import validates the schema, rejects foreign fields, invalid values, unknown major versions and files over 64 KiB, assigns a new local identity when content differs, and reuses an existing entry when the design is identical.
- The theme library persists in a SQLite database (`themes/library.sqlite3`) with WAL mode, a busy timeout, expected-revision checks and change events, so multiple windows and concurrent writes stay consistent; the browser fallback uses local storage.
- Active theme CSS variables are mirrored to `vibegrid.activeThemeVars` and applied by the pre-paint script in `index.html`, so startup and new windows show the theme without a flash. Floating chat and quick composer windows start the theme library and paint the active theme.
- Five built-in wallpapers (Morning tide, Alpine moon, Ember coast, Cedar mist, Lilac dusk), animated wallpaper effects (dots, rain, ASCII, none) with bounded speed, density and opacity, separate Home and Chat scenes, reduced-motion static frames, and solid theme stylesheets for non-glass surfaces.
- **Customize composer**: a settings panel with Layout, Style, Text and Tools tabs tunes toolbar/workspace/attachments placement, image size, width, max height, padding and tool spacing; frost and 3D mascot, surface, tint strength, border, shadow, corners, send button, button size, tool icons and accent; alignment, placeholder, typeface, weight, font size, line height, markdown highlighting and character count; model settings, formatting bar, attach files, context meter, access label, enhance prompt and dictation. Every adjustable value has an explicit Auto state, and saved layouts upgrade from the earlier schema.

### Prompt enhancement

- Prompt enhancement uses the selected helper model (with catalog-driven suggestions) and can run on the local on-device model on macOS 26 when available, falling back to the provider when it is not; the local model runs through a native Swift bridge with a 12,000-character input limit and a 30-second timeout.
- The enhancement request times out after 60 seconds instead of 20, keeps the original draft available, and shows the provider's actual error message (such as a free-usage limit notice) instead of a generic connection hint.

### Providers and agent sessions

- Alysis Code is supported as an ACP provider: binary discovery, sign-in and setup help, a model catalog with modes mapped to Alysis permissions, plan mode mapped to read-only, and help when the workspace is too broad for Alysis to open.
- Alysis sessions allow up to 20 seconds to initialize in the app and 20 seconds for catalog probes (25 seconds for session creation), so a cold CLI start no longer fails the first connection.
- ACP sessions handle resume and load more carefully: providers that do not support resume open `session/load` with empty parameters, session binding keeps the negotiated modes and config options, model changes go through `session/set_config_option`, and plan mode stays unavailable until modes are verified.
- Probe directories are cleaned before use, so stale entries from an interrupted run do not leak into a new provider probe.
- The model picker uses the compact popover card with the right padding, row height and typography, roving keyboard focus across provider tabs, and the `/theme` command strips a model prefix from the prompt before generating.

### Updates

- Update downloads show detailed progress in the sidebar pill and update dialog: starting, percentage, downloaded and total size, installing, restarting, and a clear failure message with retry.
- The update check re-checks on window focus after the cooldown and repeats in the background on the configured interval.
- On Windows the installer is deferred until the app has quit cleanly, and quit/restart commits are validated atomically so the installer and app shutdown no longer race.

### Workspace and interface

- Sidebar, dock panes and the project rail received a polish pass: dock browser panes open their requested page, missing dock styles are restored, right-chrome tab strips follow the WAI-ARIA tablist pattern with roving focus and correct labels, and the rail's open/close animation settles reliably with compact mode and drawer resizing.
- Settings received a polish pass: the highlighted setting flashes and clears correctly, groups share a single border, provider account actions sit beside their account details, usage cards show the extra-usage balance even without usage windows, error alerts and secondary text meet contrast targets, and focus rings are visible on update dialogs, shortcut editors and compact controls.
- The modal can be dismissed while an async action is busy without deadlocking, nested dialogs handle Escape predictably, and the image lightbox fades as one surface.
- The composer resizes without `ResizeObserver loop` errors, the model picker opens in the compact card, and composer design controls update the preview without committing each pointer move.
- Workspace motion respects reduced motion, code highlight workers are disposed on unmount, and project backgrounds use the saved empty-session opacity.

### Fixes

- The canvas bridge worker no longer exits 200ms after the turn starts: an idle poll is not treated as the end of the turn, so the first agent tool call no longer hangs until timeout. The worker now keeps polling until the turn is actually inactive, and a stale turn left by an interrupted run is stopped and restarted once before the tools notice is attached.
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
- Canvas shortcut handling adds `Mod+Shift+=` and `Mod+Shift+-` zoom, a preset-frame creation guard that ignores a stale page, and a hidden-tab safe fit; the ASCII shader uses integer row and column math so columns align on every cell size.
- Theme Studio removes a pinned accent only when no remaining reference uses it, hides wallpaper dots when the effect is off, uses a static frame for inline previews, trims share slugs with a fallback name, and gives buttons distinct hover, disabled and reduced-motion states.
- `saveChatBackgroundOpacity` persists empty and session opacity separately and clamps the stored value; project background dialogs default to the saved empty opacity.
- Sidebar and workspace accessibility tests, right-chrome browser tests and file-pane navigation tests are aligned with the updated layout and pass.

## [0.17.9] - 2026-12-19

### Fixes

- The model picker's menus open in the app's compact popover card again, with the right padding, row height and typography instead of oversized unstyled text.
- Prompt enhancement shows the provider's actual error message (such as a free-usage limit notice) instead of a generic connection hint.
- Resizing the composer no longer raises `ResizeObserver loop` errors or the dev error overlay; the textarea is remeasured on the next animation frame.
- OpenCode sessions default to DeepSeek V4.1 Flash (free) instead of an unreleased GLM 5 entry, and a saved GLM 5 selection resolves to the new default.
- File pane navigation tests and the workspace/Settings accessibility test pass, so `npm run check:web` is green.
- Windows Rust tests build and launch on Windows: test, example and sidecar executables receive the Common Controls v6 manifest through `rustc-link-arg` (`desktop/windows.manifest`) instead of the removed `mt.exe` runner script.
- The Windows local-server scan waits up to 30 seconds for PowerShell/CIM helpers before timing out, and its live-listener test runs alone under nextest on CI.

## [0.17.8] - 2026-12-15

### Desktop

- Workspace lifecycle hooks let you define commands in Settings and run them around workspace actions and gates.
- The workspace safety guard moves deletions to the OS trash and enforces worktree and sandbox boundaries.
- Headless orchestration drives runs from the CLI with scoped grants.
- Session goals verify completion with evidence before they are marked achieved.
- Search adds content, files, and count modes, paging, glob and regex filters, and ripgrep acceleration.
- Multiple accounts are supported across more providers, with isolated profiles, per-account sign-in, and usage views.
- MiniMax Code is supported end to end, including sign-in profiles, model discovery, steering, questionnaires, titles, and fleet terminals.

### Fixes

- Git stage, unstage, and discard work in repositories that do not have a commit yet.
- Saving a file detects changes made on disk and asks before overwriting.
- Browser pane geometry errors no longer appear after a tab closes.
- Linux window discovery uses the XQueryTree success convention correctly.
- In-app update downloads show a floating progress popup with a circular ring in the rail, replacing the inline sidebar row.

## [0.17.7] - 2026-12-13

### Desktop

- The transcript's live status now shows an activity orb that reflects the running step: searching, editing, running a command, thinking or writing, and it pauses while waiting for approval.
- On dark themes the composer background is an interactive ASCII ink field whose ripples respect reduced motion, forced colors and higher contrast.
- What's New is a redesigned release dialog with highlights, a full-notes view, and a wallpaper masthead.
- Liquid Glass settings get a frosted reading surface, and pane slides finish quickly at narrow widths.

### Fixes

- The transcript keeps its reading position while a file pane opens or closes instead of jumping during the slide.

## [0.17.6] - 2026-12-13

### Desktop

- Tune the workspace in Settings: compact, standard, or roomy density, contrast and motion, plus wallpaper intensity and sidebar opacity for the glass theme.
- Switch the project rail between Chat and Bot, and open Recent to find sessions grouped by Pinned, Today, Yesterday, and Earlier.
- Start from a redesigned landing with a project picker and suggested prompts for exploring code, reviewing changes, planning, and drafting.
- Composer model controls adapt to the pane width, and switching projects warns when attachments may be dropped.

### Fixes

- Workspace preference save errors appear in Settings and can be retried.

## [0.17.5] - 2026-12-12

### Desktop

- Customize the workspace with a glass appearance, a companion pet, and optional composer frost effects.
- Explore improvements to the composer, transcript, context controls, and prompt history.
- Review updated provider capabilities, usage views, and plugin management.

## [0.17.4] - 2026-12-09

### Desktop

- Search sessions opens a keyboard-friendly palette with recent sessions, quick actions, and filters for sessions, files, and projects.
- The composer shows context usage next to the model picker. Long model names fit in narrower panes.
- The transcript keeps the model name and elapsed time steady while an agent works. The activity indicator respects Reduce Motion.
- Project rows in the sidebar use a neutral folder icon.

### Fixes

- Open What's New after installing an update to read the bundled release notes.

## [0.17.3] - 2026-12-08

### Desktop updates

- Follow download and installation progress in the sidebar or update dialog. Multiple windows share one installer.

### Fixes

- Settings search scrolls to the right control when opening a section for the first time.
- Restored chats can repair their history concurrently.
- Feedback attachments and replies use the correct collector routes.

## [0.17.2] - 2026-12-08

### Desktop updates

- Update from 0.17.1 inside VibeGrid on Apple Silicon macOS, Windows x64, and Linux AppImage.
- Upgrade Linux DEB installations by installing the new DEB package.

## [0.17.1] - 2026-12-08

### In-app updates

- Install this beta once to enable in-app updates on Apple Silicon macOS, Windows x64, and Linux AppImage.
- Update Linux DEB installations by installing the new package manually.

## [0.17.0] - 2026-12-08

### Desktop chat

- The composer stays in place when the conversation starts.
- Reasoning, tool calls, and subagent steps are grouped under Activity.
- The task strip shows completion counts and expands to show the checklist.
