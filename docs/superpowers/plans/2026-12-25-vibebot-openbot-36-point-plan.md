# VibeBot (Crew) 36-Point OpenBot Parity & Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade VibeGrid Desktop's **VibeBot (Crew)** across all **36 audited functional, OS-level, multi-agent, and UI/micro-interaction gaps** compared to OpenBot Desktop — while keeping VibeGrid's Tauri/Rust lightweight native architecture, Git Worktree/Merge-Proof coding strengths, daily USD spend caps, and custom Strays mascots intact.

**Architecture:** Five independently shippable, test-gated phases built strictly on sibling Rust modules (`desktop/src-tauri/src/teammates_*.rs`, lazy `CREATE TABLE IF NOT EXISTS` SQLite schemas, Tauri v2 multi-window + tray + global-shortcut APIs) and focused React/TypeScript feature modules (`desktop/src/features/teammates/`), reusing existing VibeGrid chat primitives (`TranscriptFind`, `PromptOutline`, `TranscriptSelectionMenu`, `ContextInspector`, `InlineVisualBlocks`, `Canvas`) wherever possible rather than duplicating them.

**Tech Stack:** React 19, TypeScript (strict), Tailwind CSS v4, Vitest (`happy-dom`), Tauri v2, Rust (`rusqlite`, `tokio`, `tauri-plugin-global-shortcut`, `tauri::tray::TrayIconBuilder`, `WebviewWindowBuilder`), SQLite.

---

## Global Constraints

1. **NEVER modify Strays Mascots design:** Do not edit `desktop/src/features/teammates/kit/straysFigure.tsx`, `straysWardrobe.tsx`, `mascotAvatars.ts`, or `Mascot.tsx`.
2. **Modular Rust layout:** Never bloat `desktop/src-tauri/src/teammates.rs` (already 6,200+ lines). Every new backend subsystem lives in its own sibling module (`teammates_pins.rs`, `teammates_threads.rs`, `teammates_channels.rs`, `teammates_trace.rs`, `teammates_followups.rs`, `teammates_mcp_acl.rs`, `teammates_tables.rs`, `dynamic_island.rs`, `agent_dock.rs`, `screen_ask.rs`, `keep_awake.rs`, `crew_local_api.rs`) registered in `desktop/src-tauri/src/lib.rs`.
3. **Zero destructive SQLite migrations:** All new SQLite tables use idempotent `CREATE TABLE IF NOT EXISTS` helpers; additive columns use `ALTER TABLE ... ADD COLUMN` guarded by `PRAGMA table_info(...)` inspection so existing user databases upgrade cleanly without data loss.
4. **Tailwind v4 CSS safety:** Never write unlayered global `textarea:focus-visible` or broad element selectors inside `teammates.css` that override `@layer utilities` (`outline-none`, `rounded-full`). Scope all Crew styles under `.tm .tm-*` classes, guard hover rules with `@media (hover: hover) and (pointer: fine)`, respect `prefers-reduced-motion`, and verify Dark, Light (`html.theme-light`), and Glass themes.
5. **Secret redaction boundary:** Every log, trace span, HTTP local API response, webhook payload, and browser takeover form must mask secrets (`redact_secret_tokens`) and never store raw passwords/tokens in chat transcripts or SQLite `blocks`.
6. **Vitest mock resilience:** Any frontend helper calling Tauri `invoke()` must check `isTauri()` or validate runtime return shapes (e.g., `typeof raw === "string"`, `Array.isArray(raw)`) so existing tests mocking `invoke` as `[]` or `null` never break.
7. **Verification gate per task:** Every task must pass `cd desktop && npx tsc --noEmit`, targeted `npx vitest run ...`, and (for Rust changes) `cd desktop && cargo test -p vibegrid --lib <module> && cargo check -p vibegrid --tests`. Every phase ends with `cd desktop && npm run build`.

---

## Architecture & Phasing Roadmap

```mermaid
flowchart LR
    P1["Phase 1 (P0)<br/>Tasks 1-10<br/>UI Polish & Chat Wiring"]
    P2["Phase 2 (P1)<br/>Tasks 11-19<br/>Channels, Threads & Automation"]
    P3["Phase 3 (P2)<br/>Tasks 20-26<br/>Dynamic Island, Dock & Screen Ask"]
    P4["Phase 4 (P2/P3)<br/>Tasks 27-31<br/>Workflow Canvas, Trace & Visuals"]
    P5["Phase 5 (P3)<br/>Tasks 32-36<br/>Proactivity, Voice, Bridges & Apps"]
    P1 --> P2 --> P3 --> P4 --> P5
```

---

## Master 36-Point Traceability Matrix

| Audit # | Feature / UI Gap | Phase | Task | Primary Deliverable |
| :---: | :--- | :---: | :---: | :--- |
| `#1` | macOS Dynamic Island / Floating Notch Pill | P3 | Task 20 | `dynamic_island.rs` + `DynamicIslandApp.tsx` |
| `#2` | Screen-Edge Liquid Agent Dock | P3 | Task 21 | `agent_dock.rs` + `AgentDockApp.tsx` + `liquidPhysics.ts` |
| `#3` | Global `Option+Space` Screen Ask + Markup | P3 | Task 22 | `screen_ask.rs` + `ScreenAskApp.tsx` + `ScreenMarkupCanvas.tsx` |
| `#4` | Pop-Out Detached Windows + Split View | P3 | Task 23 | `vibe_chat.rs` multi-window + `TeammatesPage` split mode |
| `#5` | Menu Bar Quick Actions, Keep Awake & Quit Guard | P3 | Task 24 | `keep_awake.rs` + `QuitGuardDialog.tsx` + tray menu upgrade |
| `#6` | Narrow-Window Single-Pane + Startup Continuity | P3 | Task 25 | `TeammatesPage` `<760px` drawer + `CrewStartupShell.tsx` |
| `#7` | Multi-Thread Sliding Tabs Per Teammate | P2 | Task 11 | `teammates_threads.rs` + `TeammateThreadTabs.tsx` |
| `#8` | Multiple Named Channels + Resource Wait Queue | P2 | Task 12 | `teammates_channels.rs` + `ChannelCreateDialog.tsx` + `ChannelWaitBanner.tsx` |
| `#9` | Proactivity & Personal Follow-Ups Engine | P5 | Task 32 | `teammates_followups.rs` + `CrewFollowUpsPanel.tsx` |
| `#10` | Visual Node-Based Playbook Workflow Canvas | P4 | Task 27 | `PlaybookCanvasModal.tsx` + `playbookGraph.ts` |
| `#11` | Backup / Fallback Model Chain & Auto-Failover | P2 | Task 15 | `backupModels.ts` + `BackupModelsSection.tsx` |
| `#12` | Per-Teammate Busy Mode (`Steer` vs `Queue`) + Quick Ack | P2 | Task 16 | `busyMode` in profile + `QueueControlBar.tsx` |
| `#13` | Zero-Cost Check Scripts, Quiet Runs, Watch Model & Webhooks | P2 | Task 17 | `watch_script.rs` + quiet-run suppression + webhook endpoint |
| `#14` | Full Context Inspector + Category Breakdown + Fresh Chat | P1 | Task 6 | `CrewContextPopover.tsx` wiring `ContextInspector` |
| `#15` | Per-Agent Browser Profiles, Teach Mode, Secret Card & PiP | P5 | Task 33 | `teammates_browser.rs` + `BrowserTeachBar.tsx` + `BrowserSecretCard.tsx` |
| `#16` | Voice Ecosystem (Hold-to-Talk Morph, TTS Voices, Selection Speech, `/meet`) | P5 | Task 34 | `VoiceRecordingMorph.tsx` + `crewSpeech.ts` + `SpeakingBar.tsx` |
| `#17` | Interactive Execution Trace Waterfall + Live Replay | P4 | Task 28 | `teammates_trace.rs` + `CrewTraceWaterfall.tsx` |
| `#18` | Rich Interactive Sandboxed Chat Visuals & DataTables | P4 | Task 29 | `CrewVisualFrame.tsx` + `InlineVisualBlocks` wiring |
| `#19` | Messaging Bridges, Per-Agent MCP ACL, OAuth Marketplace, Vaults, Local API | P5 | Task 35 | `teammates_mcp_acl.rs` + `crew_bridges.rs` + `crew_local_api.rs` |
| `#20` | Built-In Crew Workspace Apps (Shared Tables, Library/Storage, Dashboards) | P5 | Task 36 | `teammates_tables.rs` + `CrewSharedTablesView.tsx` + `CrewLibraryView.tsx` |
| `#21` | Duplicate, Archive/Hide, Undo Delete Toast, Deep Links & Templates | P2 | Task 14 | `TeammateUndoToast.tsx` + `teammatesLifecycle.ts` |
| `#22` | Managed CLI Auto-Installer, Auto-Updater & Local Server Detection | P4 | Task 31 | `provider_runtime.rs` + `ProviderRuntimeDrawer.tsx` |
| `#23` | In-Chat Search (`⌘F`) in Crew Threads & War Room | P1 | Task 1 | `TranscriptFind` wired in `ThreadPane` & `CrewWarRoom` |
| `#24` | Hover-Revealed Prompt Scroll Rail Minimap | P1 | Task 2 | `CrewScrollRail.tsx` in `ThreadPane` & `CrewWarRoom` |
| `#25` | Sticky Floating `CrewRunDock` for Off-Screen Work | P1 | Task 3 | `CrewRunDock.tsx` in `ThreadPane` |
| `#26` | Text-Selection Floating AI Toolbar + CSS Highlight | P1 | Task 4 | `CrewSelectionToolbar.tsx` in `MessageList` & `CrewWarRoom` |
| `#27` | Pinned Messages Bar & Popover | P1 | Task 5 | `teammates_pins.rs` + `PinnedMessagesPopover.tsx` |
| `#28` | Sidebar Folders/Sections, Filter Chips, Sort & "Needs You" Group | P2 | Task 13 | `sidebarSections.ts` + `TeammatesRail.tsx` upgrade |
| `#29` | Cinematic Conversational Crew Onboarding | P4 | Task 30 | `TeammatesIntro.tsx` 3-step animated Strays flow |
| `#30` | Deep Chat Appearance, Custom Backdrops, JSON Themes & Sweep Ripple | P3 | Task 26 | `crewAppearance.ts` + `themeSweep.ts` + `theme_palettes.rs` |
| `#31` | Physics Micro-Interactions (`SlidingTabs`, `ScrollEdges`, `ActivityShine`, `DigitRoll`, Sounds & Notification Matrix) | P1 | Task 7 | `CrewMotionKit.tsx` + `NotificationMatrixSection.tsx` |
| `#32` | Unified `CrewBlockCard` + Collapsed 1-Line Audit Record + `CrewHoldButton` | P1 | Task 8 | `CrewBlockCard.tsx` + `CrewHoldButton.tsx` |
| `#33` | Header Guardrail Lock Pill, Pending Model Popover & `ComposerStackCard` | P1 | Task 9 | `ComposerStackCard.tsx` + `ThreadPane` header polish |
| `#34` | Crew Keyboard Shortcuts & Visual Keybinding Recorder | P2 | Task 18 | `crewShortcuts.ts` + `keybindings.tsx` Crew section |
| `#35` | Clickable `SettingLinkCard` + `revealSettingRow` Highlight | P1 | Task 10 | `SettingLinkCard.tsx` + `TeammateSheet` row focus |
| `#36` | Multi-Language i18n Foundation for Crew | P2 | Task 19 | `crewI18n.ts` + `useCrewText()` hook |

---

# Phase 1 (P0): High-Craft UI Polish & Existing VibeGrid Wiring (Tasks 1–10)

> **Phase Goal:** Close all 10 high-visibility UI & chat-ergonomics gaps immediately by wiring VibeGrid's existing battle-tested chat primitives into Crew and upgrading Crew's visual physics, cards, headers, and notification controls. Zero breaking changes; highest visual & UX return per hour.

---

### Task 1 (`#23`): In-Chat Search (`⌘F`) in `ThreadPane` and `CrewWarRoom`

**Files:**
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx`
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx`
- Test: `desktop/src/features/teammates/ui/CrewSearchAndRail.test.tsx`

**Interfaces:**
- Consumes: `TranscriptFind` (`desktop/src/features/sessions/ui/TranscriptFind.tsx`), `Session.blocks` (`Block[]`), `WarRoomMessage[]` mapped to synthetic `Block[]` (`{ id: m.id, role: m.senderKind === "user" ? "user" : "assistant", text: m.text }`).
- Produces: `[data-message-id="<id>"]` DOM anchor on every rendered message row in `MessageList` and `CrewWarRoom`, plus `data-search-match="active"` highlight ring.

- [ ] **Step 1: Write the failing test**

```tsx
// desktop/src/features/teammates/ui/CrewSearchAndRail.test.tsx
// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { CrewWarRoom } from "./CrewWarRoom";

describe("Crew in-chat search (Cmd+F)", () => {
  it("opens TranscriptFind on Cmd+F in CrewWarRoom and highlights matching message", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(CrewWarRoom, { sessions: [], onOpenTeammate: vi.fn(), onOpenPlaybooks: vi.fn() }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true }));
    });
    expect(container.querySelector('input[placeholder*="Find"]')).not.toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewSearchAndRail.test.tsx`
Expected: FAIL — `TranscriptFind` input is null in `CrewWarRoom`.

- [ ] **Step 3: Wire `TranscriptFind` into `ThreadPane.tsx`, `CrewWarRoom.tsx`, and `MessageList.tsx`**
  - Add `data-message-id={block.id}` and `data-search-match={activeSearchBlockId === block.id ? "active" : undefined}` on message rows in `MessageList.tsx` and `CrewWarRoom.tsx`.
  - Render `<TranscriptFind blocks={transcriptBlocks} visible={visible} focused={composerFocused} onNavigate={handleSearchNavigate} />` inside `ThreadPane.tsx`, where `handleSearchNavigate(blockId)` calls `reveal(blockId)` if needed, sets `activeSearchBlockId`, and scrolls `[data-message-id="${CSS.escape(blockId)}"]` into view with `block: "center"`.
  - Map `messages` in `CrewWarRoom.tsx` to `warRoomBlocks` and mount `<TranscriptFind blocks={warRoomBlocks} visible focused onNavigate={scrollToWarRoomMsg} />`.
  - Add `.tm [data-search-match="active"] .tm-bubble { box-shadow: 0 0 0 2px var(--tm-accent); }` in `teammates.css`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewSearchAndRail.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/ThreadPane.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewSearchAndRail.test.tsx
git commit -m "feat(crew): wire Cmd+F TranscriptFind into ThreadPane and CrewWarRoom"
```

---

### Task 2 (`#24`): Hover-Revealed Prompt Scroll Rail (`CrewScrollRail`)

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewScrollRail.tsx`
- Modify: `desktop/src/features/teammates/ui/Transcript.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx`
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/CrewSearchAndRail.test.tsx`

**Interfaces:**
- Produces:
```ts
export type CrewScrollRailAnchor = {
  readonly id: string;
  readonly prompt: string;
  readonly replyPreview?: string | undefined;
};
export function CrewScrollRail(props: {
  readonly anchors: readonly CrewScrollRailAnchor[];
  readonly scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  readonly onJump: (id: string) => void;
}): JSX.Element | null;
```

- [ ] **Step 1: Write the failing test**
Add test to `CrewSearchAndRail.test.tsx` rendering `CrewScrollRail` with 3 prompt anchors, verifying 3 tick buttons render, hovering tick #2 opens a preview popover showing `prompt` + `replyPreview`, and clicking calls `onJump("msg-2")`.

- [ ] **Step 2: Run test to verify it fails**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewSearchAndRail.test.tsx`
Expected: FAIL — `CrewScrollRail` module not found.

- [ ] **Step 3: Implement `CrewScrollRail.tsx` and wire into `Transcript` / `ThreadPane` / `CrewWarRoom`**
  - Render right-edge minimal vertical tick strip (only when `anchors.length >= 2`), tracking active prompt via scroll listener + `[data-message-id]` bounding rects.
  - Hovering a tick elongates it (`10px → 22px`, ripple on neighbor ticks) and displays a `<Popover>` preview card showing user prompt + first line of assistant reply.
  - Clicking jumps smoothly via `onJump(id)` (respecting `prefers-reduced-motion`).
  - Expose optional `railAnchors?: readonly CrewScrollRailAnchor[]` and `onRailJump?: (id: string) => void` props on `Transcript.tsx`; pass user-turn anchors from `ThreadPane` and `CrewWarRoom`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewSearchAndRail.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewScrollRail.tsx desktop/src/features/teammates/ui/Transcript.tsx desktop/src/features/teammates/ui/ThreadPane.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewSearchAndRail.test.tsx
git commit -m "feat(crew): add hover-revealed CrewScrollRail prompt minimap"
```

---

### Task 3 (`#25`): Sticky Floating `CrewRunDock` Pill for Off-Screen Active Work

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewRunDock.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/CrewRunDock.test.tsx`

**Interfaces:**
- Produces:
```ts
export function CrewRunDock(props: {
  readonly activeTasks: readonly TeammateTask[];
  readonly activeDelegations: readonly TeammateDelegation[];
  readonly onOpenTask: (taskId: string) => void;
  readonly onStopTask?: (taskId: string) => void;
}): JSX.Element | null;
```

- [ ] **Step 1: Write the failing test**
Render `CrewRunDock` with 1 `working` task and 1 `waiting` task; assert `waiting` sorts first (`Needs approval`), pill displays count `"2 active"`, expanding reveals both rows with clickable jump & stop actions.

- [ ] **Step 2: Run test to verify it fails**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewRunDock.test.tsx`
Expected: FAIL — file does not exist.

- [ ] **Step 3: Implement `CrewRunDock.tsx` & mount in `ThreadPane.tsx`**
  - Show a compact glassmorphic pill docked at top-center of `.tm-transcript-wrap` whenever the teammate has `working / starting / waiting / queued` tasks or open delegations and the user has scrolled away from the task card (`data-under-top` or off-viewport IntersectionObserver check).
  - Rank rows: `waiting` (amber dot) → `working` (pulsing emerald dot + `LiveElapsedTimer`) → `queued`.
  - Clicking expands a `<Popover>` listing each active item with `Open task` and `Stop`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewRunDock.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewRunDock.tsx desktop/src/features/teammates/ui/ThreadPane.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewRunDock.test.tsx
git commit -m "feat(crew): add sticky CrewRunDock pill for off-screen active tasks"
```

---

### Task 4 (`#26`): Instant Text-Selection Floating AI Toolbar (`CrewSelectionToolbar`) + CSS Custom Highlight

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewSelectionToolbar.tsx`
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx`
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/CrewSelectionToolbar.test.tsx`

**Interfaces:**
- Produces:
```ts
export type SelectionQuickAction = "quote" | "ask" | "explain" | "remember" | "remember-shared" | "copy";
export function CrewSelectionToolbar(props: {
  readonly scopeRef: React.RefObject<HTMLElement | null>;
  readonly onAction: (action: SelectionQuickAction, text: string, messageId: string) => void;
}): JSX.Element | null;
```

- [ ] **Step 1: Write the failing test**
Simulate a `selectionchange` / `mouseup` inside `[data-selection-message-id="m-1"]`, verify floating `role="toolbar"` appears with `Quote`, `Ask`, `Explain`, `Remember`, `Team brain`, and `Copy`, and clicking `Explain` calls `onAction("explain", selectedText, "m-1")`.

- [ ] **Step 2: Run test to verify it fails**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewSelectionToolbar.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `CrewSelectionToolbar.tsx` with `CSS.highlights` persistence**
  - Capture single-message selection within `scopeRef` on `mouseup`/`keyup` (ignoring inputs/buttons).
  - Register `Highlight` under `CSS.highlights.set("crew-selection", new Highlight(range))` when available so selection stays visually highlighted (`::highlight(crew-selection)`) while user types in composer.
  - Wire into `MessageList.tsx` and `CrewWarRoom.tsx`: `quote` inserts quote card; `ask` pre-fills composer with quoted text and focuses; `explain` submits `"Explain this clearly:\n> <text>"`; `remember` / `remember-shared` append to `MEMORY.md` or shared `CREW_MEMORY.md`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewSelectionToolbar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewSelectionToolbar.tsx desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewSelectionToolbar.test.tsx
git commit -m "feat(crew): add instant floating CrewSelectionToolbar with CSS Custom Highlight"
```

---

### Task 5 (`#27`): Pinned Messages (`teammates_pins.rs` + `PinnedMessagesPopover`)

**Files:**
- Create: `desktop/src-tauri/src/teammates_pins.rs`
- Modify: `desktop/src-tauri/src/lib.rs` (register module + 3 commands)
- Create: `desktop/src/features/teammates/model/pinnedMessages.ts`
- Create: `desktop/src/features/teammates/ui/PinnedMessagesPopover.tsx`
- Modify: `desktop/src/features/teammates/ui/MessageMenu.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx`
- Test: `desktop/src/features/teammates/model/pinnedMessages.test.ts` + Rust unit test in `teammates_pins.rs`

**Interfaces:**
- SQLite table: `teammate_pinned_messages (id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, message_id TEXT NOT NULL, snippet TEXT NOT NULL, author_name TEXT NOT NULL, pinned_at INTEGER NOT NULL, UNIQUE(scope_key, message_id))`
- Tauri commands: `teammates_pins_list(scope_key)`, `teammates_pins_toggle(scope_key, message_id, snippet, author_name)`, `teammates_pins_remove(scope_key, message_id)`.

- [ ] **Step 1: Write failing Rust & TS tests**
Write `#[test] fn toggles_lists_and_removes_pinned_messages()` in `teammates_pins.rs` and localStorage fallback test in `pinnedMessages.test.ts`.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_pins && npx vitest run src/features/teammates/model/pinnedMessages.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_pins.rs`, `pinnedMessages.ts`, `PinnedMessagesPopover.tsx`, and wire into `MessageMenu`, `ThreadPane`, `CrewWarRoom`**
  - Add `Pin message` / `Unpin message` item in `MessageMenu.tsx`.
  - Render `<PinnedMessagesPopover>` badge button in `ThreadPane` header and `CrewWarRoom` header showing pin count; clicking lists pinned snippets with `Jump` and `Unpin` actions.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_pins && npx tsc --noEmit && npx vitest run src/features/teammates/model/pinnedMessages.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_pins.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/pinnedMessages.ts desktop/src/features/teammates/model/pinnedMessages.test.ts desktop/src/features/teammates/ui/PinnedMessagesPopover.tsx desktop/src/features/teammates/ui/MessageMenu.tsx desktop/src/features/teammates/ui/ThreadPane.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx
git commit -m "feat(crew): add SQLite-backed Pinned Messages in DM threads and War Room"
```

---

### Task 6 (`#14`): Full Context Window Inspector + Category Breakdown + One-Click Fresh Chat in `ThreadPane`

**Files:**
- Create: `desktop/src/features/teammates/model/crewContextBreakdown.ts`
- Create: `desktop/src/features/teammates/ui/CrewContextPopover.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Test: `desktop/src/features/teammates/model/crewContextBreakdown.test.ts`

**Interfaces:**
- Consumes: `ContextInspector` (`desktop/src/features/sessions/ui/ContextInspector.tsx`), `Session.context`, `profile.instructions`, `profile.memory`, `profile.pinnedSkills`, `session.blocks`.
- Produces: `estimateCrewContextCategories(input)` returning `{ systemPrompt, memoryFiles, skills, toolResults, messages, totalEstimated }` + `CrewContextPopover` with **Compact context** and **Start fresh chat (keep memory)** actions.

- [ ] **Step 1: Write the failing test**
Test `estimateCrewContextCategories` splits token estimates accurately across `systemPrompt`, `memoryFiles`, `skills`, `toolResults`, and `messages` without returning negative values or NaN.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/crewContextBreakdown.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `crewContextBreakdown.ts` and `CrewContextPopover.tsx` and wire into `ThreadPane.tsx`**
  - Replace bare `ContextMeter` click in `ThreadPane.tsx` with `<CrewContextPopover>` embedding `ContextInspector`, a segmented horizontal bar for the 5 Crew context categories (`System & Instructions`, `MEMORY.md`, `Pinned Skills`, `Tool Results`, `Conversation`), auto-compact warning threshold marker, `Compact now`, and `Start fresh chat` (archives current session blocks via new session id while preserving `MEMORY.md`).

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewContextBreakdown.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/crewContextBreakdown.ts desktop/src/features/teammates/model/crewContextBreakdown.test.ts desktop/src/features/teammates/ui/CrewContextPopover.tsx desktop/src/features/teammates/ui/ThreadPane.tsx
git commit -m "feat(crew): wire ContextInspector with category breakdown and Start fresh chat"
```

---

### Task 7 (`#31`): Tactile Physics Micro-Interactions + Custom Sounds & Per-Teammate Notification Matrix

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewMotionKit.tsx` (`SlidingTabs`, `ScrollEdges`, `ActivityShine`, `DigitRoll`)
- Create: `desktop/src/features/teammates/model/teammateNotifyPrefs.ts`
- Modify: `desktop/src/features/teammates/model/teammateNotifications.ts`
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (use `SlidingTabs`, `ScrollEdges`, add Notification Level & Sound selector in Guardrails tab)
- Modify: `desktop/src/features/teammates/ui/TeammatesRail.tsx` (add `Mute / Unmute` in right-click menu + `ScrollEdges`)
- Modify: `desktop/src/features/teammates/ui/CrewHqView.tsx` (use `DigitRoll` on USD spend / active task counters + `ActivityShine` on working badges)
- Modify: `desktop/src/features/teammates/styles/teammates.css` (universal `.tm button:active` `scale(0.97)` under `@media (hover: hover)`, sliding pill indicator, scroll fade masks, shimmer keyframes)
- Test: `desktop/src/features/teammates/model/teammateNotifyPrefs.test.ts`

**Interfaces:**
- Produces:
```ts
export type TeammateNotificationLevel = "all" | "needs-me" | "errors-only" | "muted";
export type CrewSoundChoice = "chime" | "pop" | "ping" | "subtle" | "none";
export function shouldNotifyTeammateEvent(
  level: TeammateNotificationLevel,
  kind: "reply" | "approval" | "question" | "error" | "quiet-watch",
): boolean;
```

- [ ] **Step 1: Write the failing test**
Test `shouldNotifyTeammateEvent`: `"muted"` suppresses everything; `"errors-only"` allows only `"error"`; `"needs-me"` allows `"approval" | "question" | "error"` and suppresses `"reply"`; `"quiet-watch"` is suppressed at all levels.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/teammateNotifyPrefs.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `CrewMotionKit.tsx`, `teammateNotifyPrefs.ts`, and wire across Crew UI**
  - `SlidingTabs`: measures active `[role="tab"]` offsetLeft/offsetWidth via `ResizeObserver` and animates a single sliding backdrop pill with `transition: transform 200ms cubic-bezier(.22,1,.36,1), width 200ms cubic-bezier(.22,1,.36,1)` (instant under `prefers-reduced-motion`).
  - `ScrollEdges`: wraps scroll containers and toggles `data-fade-top` / `data-fade-bottom` CSS mask gradients dynamically.
  - `ActivityShine`: gradient shimmer text span for `"Working…"`, `"Drafting…"`, `"Reviewing…"`.
  - `DigitRoll`: smoothly rolls numeric transitions for spend `\$` and task counts.
  - Wire WebAudio synth presets (`chime`, `pop`, `ping`, `subtle`, `none`) + per-teammate `Mute / Unmute` in `TeammatesRail` context menu & `TeammateSheet`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/teammateNotifyPrefs.test.ts src/features/teammates/ui/CrewEvolution.integration.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewMotionKit.tsx desktop/src/features/teammates/model/teammateNotifyPrefs.ts desktop/src/features/teammates/model/teammateNotifyPrefs.test.ts desktop/src/features/teammates/model/teammateNotifications.ts desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/ui/TeammatesRail.tsx desktop/src/features/teammates/ui/CrewHqView.tsx desktop/src/features/teammates/styles/teammates.css
git commit -m "feat(crew): add SlidingTabs, ScrollEdges, ActivityShine, DigitRoll and notification matrix"
```

---

### Task 8 (`#32`): Unified `CrewBlockCard` Anatomy + Collapsed 1-Line Audit Record + `CrewHoldButton`

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewBlockCard.tsx`
- Create: `desktop/src/features/teammates/ui/CrewHoldButton.tsx`
- Modify: `desktop/src/features/teammates/ui/ApprovalCard.tsx`
- Modify: `desktop/src/features/teammates/ui/QuestionCard.tsx`
- Modify: `desktop/src/features/teammates/ui/ChoiceCards.tsx`
- Modify: `desktop/src/features/teammates/ui/TaskPane.tsx` (use `CrewHoldButton` for destructive force-clean / merge confirmation)
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/CrewBlockCard.test.tsx`

**Interfaces:**
- Produces:
```ts
export function CrewBlockCard(props: {
  readonly icon: React.ReactNode;
  readonly tone?: "neutral" | "accent" | "warning" | "danger" | "success";
  readonly title: string;
  readonly subtitle?: string;
  readonly resolved?: { readonly status: "approved" | "denied" | "answered" | "skipped"; readonly summary: string };
  readonly actions?: React.ReactNode;
  readonly children?: React.ReactNode;
}): JSX.Element;

export function CrewHoldButton(props: {
  readonly label: string;
  readonly holdMs?: number; // default 750ms
  readonly onConfirm: () => void;
  readonly className?: string;
}): JSX.Element;
```

- [ ] **Step 1: Write the failing test**
Test `CrewBlockCard` renders full 2-column card when unresolved, collapses into a single compact 1-line expandable audit pill (`✓ Approved · npm test`) when `resolved` is provided, and expands details when clicked. Test `CrewHoldButton` does NOT fire on short click (`100ms`) and fires after holding `>= 750ms`.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewBlockCard.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `CrewBlockCard.tsx` and `CrewHoldButton.tsx` and refactor `ApprovalCard` / `QuestionCard`**
  - Strict 2-column layout (`20px` mark column + `8px` gap + aligned body, max-width `440px`, neutral bubble surface, `20px` radius).
  - Resolved state collapses to an inline 1-line pill with chevron toggle (`aria-expanded`), eliminating disabled button clutter in long transcripts.
  - `CrewHoldButton` renders a smooth fill-progress sweep on pointerdown/Space-hold and cancels cleanly on pointerleave/keyup.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewBlockCard.test.tsx src/features/teammates/ui/CrewEvolution.integration.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewBlockCard.tsx desktop/src/features/teammates/ui/CrewHoldButton.tsx desktop/src/features/teammates/ui/ApprovalCard.tsx desktop/src/features/teammates/ui/QuestionCard.tsx desktop/src/features/teammates/ui/ChoiceCards.tsx desktop/src/features/teammates/ui/TaskPane.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewBlockCard.test.tsx
git commit -m "feat(crew): unify in-chat CrewBlockCard with 1-line resolved collapse and CrewHoldButton"
```

---

### Task 9 (`#33`): Header Guardrail Lock Pill, Pending Model Badge & Smooth `ComposerStackCard`

**Files:**
- Create: `desktop/src/features/teammates/ui/ComposerStackCard.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx` (add `"New messages"` unread divider pill)
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (add `Enter` vs `Cmd+Enter` Crew send shortcut preference)
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/ComposerStackCard.test.tsx`

**Interfaces:**
- Produces: `ComposerStackCard` (CSS `grid-template-rows: 0fr → 1fr` smooth accordion for quote preview & message queue bars), Guardrail Lock Pill in `ThreadPane` header (shows active restrictions like `"Read-only · No shell · \$2/d cap"` and clicks straight to `TeammateSheet` Guardrails tab), and Pending Model Badge (`"Next turn: <model>"` when switching models mid-turn).

- [ ] **Step 1: Write the failing test**
Test `ComposerStackCard` toggles `data-open="true"|"false"` cleanly without throwing; test `ThreadPane` renders the Guardrail Lock pill when teammate has restricted capabilities (`!canWriteFiles || !canRunShell || enforcePathScope`) or a daily budget cap.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/ComposerStackCard.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `ComposerStackCard.tsx` and upgrade `ThreadPane` header + `MessageList` unread divider**
  - Wrap Quote preview bar and `MessageQueue` in `ComposerStackCard` so composer height animates smoothly without snapping.
  - Display Guardrail Shield/Lock pill next to teammate name in `ThreadPane` header whenever capabilities are restricted or budget cap is set; clicking opens `TeammateSheet` directly on `"guardrails"`.
  - When user changes model while `running === true`, display a compact `"Applies next turn"` badge with Popover explaining which model finishes the current turn.
  - Render `"New messages"` divider line in `MessageList.tsx` at `readAtOnOpen` boundary when `unreadCount > 0`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/ComposerStackCard.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/ComposerStackCard.tsx desktop/src/features/teammates/ui/ThreadPane.tsx desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/ComposerStackCard.test.tsx
git commit -m "feat(crew): add Header Guardrail Lock pill, pending model badge and smooth ComposerStackCard"
```

---

### Task 10 (`#35`): Clickable `SettingLinkCard` + `revealSettingRow` Highlight

**Files:**
- Create: `desktop/src/features/teammates/ui/SettingLinkCard.tsx`
- Modify: `desktop/src/features/teammates/model/teammateUiBus.ts` (add `initialTab` & `highlightRowId` to `openEditTeammateDialog`)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (accept `initialTab` & `highlightRowId`, scroll & pulse-highlight `[data-setting-row="..."]`)
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx` (render guardrail/budget hold notices as interactive `SettingLinkCard`)
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/SettingLinkCard.test.tsx`

**Interfaces:**
- Produces:
```ts
export type TeammateSettingTarget = {
  readonly teammateId: string;
  readonly tab: "profile" | "guardrails" | "watches";
  readonly rowId: "budget-cap" | "can-write-files" | "can-run-shell" | "can-use-browser" | "enforce-path-scope" | "watches";
};
export function openEditTeammateDialog(profileId: string, target?: Omit<TeammateSettingTarget, "teammateId">): void;
```

- [ ] **Step 1: Write the failing test**
Render `SettingLinkCard` for `"Guardrail held approval: Shell commands disabled"`, click it, assert `openEditTeammateDialog("tm-qa", { tab: "guardrails", rowId: "can-run-shell" })` fires and `TeammateSheet` opens on `"guardrails"` with `data-setting-highlighted="true"` on the shell toggle row.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/SettingLinkCard.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `SettingLinkCard.tsx`, upgrade `teammateUiBus.ts` & `TeammateSheet.tsx`, wire into `MessageList.tsx`**
  - Add `data-setting-row` attributes to all guardrail/budget/watch rows in `TeammateSheet.tsx` and trigger a 1.6s accent highlight ring animation on mount when `highlightRowId` matches.
  - Detect guardrail/budget system notices in `MessageList.tsx` (and explicit `[[setting:guardrails:can-run-shell]]` tags) and render `SettingLinkCard` built on `CrewBlockCard`.

- [ ] **Step 4: Run Phase 1 Full Verification Gate**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates && npm run build && cargo test -p vibegrid --lib teammates_pins && cargo check -p vibegrid --tests`
Expected: 0 TS errors, all tests PASS, production Vite bundle green.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/SettingLinkCard.tsx desktop/src/features/teammates/model/teammateUiBus.ts desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/SettingLinkCard.test.tsx
git commit -m "feat(crew): add clickable SettingLinkCard jumping straight to highlighted TeammateSheet row"
```

---

# Phase 2 (P1): Multi-Channel, Side Threads, Sidebar Power-Up & Smarter Automation (Tasks 11–19)

> **Phase Goal:** Scale VibeBot from 1-DM-per-mate + 1 War Room into a full multi-threaded, multi-channel autonomous crew platform with bulletproof failover, busy-mode control, zero-cost check scripts, sidebar organization, and keyboard mastery.

---

### Task 11 (`#7`): Multi-Thread Sliding Tabs Per Teammate (`teammates_threads.rs` + `TeammateThreadTabs.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/teammates_threads.rs`
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/model/teammateThreads.ts`
- Create: `desktop/src/features/teammates/ui/TeammateThreadTabs.tsx`
- Modify: `desktop/src/features/teammates/ui/TeammatesPage.tsx`
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx`
- Test: `desktop/src/features/teammates/model/teammateThreads.test.ts` + Rust unit test in `teammates_threads.rs`

**Interfaces:**
- SQLite table: `teammate_side_threads (thread_id TEXT PRIMARY KEY, teammate_id TEXT NOT NULL, session_id TEXT NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL, archived_at INTEGER, model_override_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
- Tauri commands: `teammates_threads_list(teammate_id)`, `teammates_threads_create(teammate_id, title)`, `teammates_threads_rename(thread_id, title)`, `teammates_threads_reorder(teammate_id, thread_ids)`, `teammates_threads_archive(thread_id, archived)`, `teammates_threads_set_model(thread_id, model_json)`.

- [ ] **Step 1: Write failing Rust & TS tests**
Test creating 2 side threads for `tm-qa`, renaming, reordering (`[t2, t1]`), archiving `t1`, and restoring `t1`.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_threads && npx vitest run src/features/teammates/model/teammateThreads.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement backend + `TeammateThreadTabs.tsx` + wire into `TeammatesPage` & `ThreadPane`**
  - Render browser-style sliding tab bar inside `ThreadPane` top strip: `[Main]` + side thread tabs + `[+]` button + `[Archived ▾]` popover.
  - Interactions: double-click or `F2` for inline rename, middle-click or `×` to archive, drag-and-drop horizontal reorder, per-tab unread/working dot, and optional per-thread model override!
  - Switching tabs swaps the active `session` in `TeammatesPage` while keeping the same teammate profile, `MEMORY.md`, and guardrails.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_threads && npx tsc --noEmit && npx vitest run src/features/teammates/model/teammateThreads.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_threads.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/teammateThreads.ts desktop/src/features/teammates/model/teammateThreads.test.ts desktop/src/features/teammates/ui/TeammateThreadTabs.tsx desktop/src/features/teammates/ui/TeammatesPage.tsx desktop/src/features/teammates/ui/ThreadPane.tsx
git commit -m "feat(crew): add multi-thread sliding tabs per teammate with rename, reorder and archive"
```

---

### Task 12 (`#8`): True Multi-Channel Architecture + Resource Wait Queue (`teammates_channels.rs`)

**Files:**
- Create: `desktop/src-tauri/src/teammates_channels.rs`
- Modify: `desktop/src-tauri/src/teammates_warroom.rs` (add `channel_id TEXT NOT NULL DEFAULT 'crew'` column via safe `PRAGMA table_info` migration)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/model/crewChannels.ts`
- Create: `desktop/src/features/teammates/ui/ChannelCreateDialog.tsx`
- Create: `desktop/src/features/teammates/ui/ChannelWaitBanner.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx` (accept `channelId`, channel settings drawer with memory/folders/members, Stop/Resume/Reassign task controls, and `ChannelWaitBanner`)
- Modify: `desktop/src/features/teammates/ui/TeammatesRail.tsx` (list Channels section with `+ New channel`)
- Modify: `desktop/src/features/teammates/ui/TeammatesPage.tsx` (route `channel:<id>` views)
- Test: `desktop/src/features/teammates/model/crewChannels.test.ts` + Rust tests in `teammates_channels.rs`

**Interfaces:**
- SQLite table: `teammate_channels (channel_id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, member_ids_json TEXT NOT NULL, project_cwds_json TEXT NOT NULL, memory_md TEXT NOT NULL DEFAULT '', archived_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
- Wait queue descriptor: `ChannelWaitItem = { teammateId: string; reason: "browser-lock" | "worktree-lock" | "concurrency-cap" | "rate-limit" | "teammate-busy"; holderTeammateId?: string; detail: string }`.

- [ ] **Step 1: Write failing Rust & TS tests**
Test creating `#release` channel with `[tm-lead, tm-qa]`, persisting channel-scoped messages separately from default `#crew`, updating channel memory, archiving/restoring, and formatting `ChannelWaitBanner` explanations.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_channels && npx vitest run src/features/teammates/model/crewChannels.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_channels.rs`, `crewChannels.ts`, `ChannelCreateDialog.tsx`, `ChannelWaitBanner.tsx`, and wire into `CrewWarRoom` & `TeammatesRail`**
  - Default `#crew` channel is auto-seeded so existing War Room history migrates with zero friction.
  - Channel header displays member avatar stack, Channel Settings button (members, project folders, channel `MEMORY.md`, Archive/Restore), and active task owner bar (`Stop` / `Resume` / `Reassign to @mate`).
  - `ChannelWaitBanner` renders live resource contention reasons derived from `state.tasks` (`queued` / `queueReason`) and active browser/worktree holders.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_channels && cargo test -p vibegrid --lib teammates_warroom && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewChannels.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_channels.rs desktop/src-tauri/src/teammates_warroom.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/crewChannels.ts desktop/src/features/teammates/model/crewChannels.test.ts desktop/src/features/teammates/ui/ChannelCreateDialog.tsx desktop/src/features/teammates/ui/ChannelWaitBanner.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx desktop/src/features/teammates/ui/TeammatesRail.tsx desktop/src/features/teammates/ui/TeammatesPage.tsx
git commit -m "feat(crew): upgrade War Room to full multi-channel architecture with resource wait banners"
```

---

### Task 13 (`#28`): Sidebar Power-Up — Collapsible Folders, Filter Pills, Sort Order & "Needs You" Group

**Files:**
- Create: `desktop/src/features/teammates/model/sidebarSections.ts`
- Modify: `desktop/src/features/teammates/ui/TeammatesRail.tsx`
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/model/sidebarSections.test.ts`

**Interfaces:**
- Produces:
```ts
export type RailFilter = "all" | "waiting" | "working" | "unread";
export type RailSort = "recent" | "manual" | "name";
export type CrewSidebarSection = { id: string; name: string; collapsed: boolean; teammateIds: string[] };
export function partitionRailEntries(entries: readonly TeammateListEntry[], opts: { filter: RailFilter; sort: RailSort; sections: readonly CrewSidebarSection[]; hiddenIds: ReadonlySet<string> }): {
  waiting: TeammateListEntry[];
  sections: Array<{ section: CrewSidebarSection; items: TeammateListEntry[] }>;
  ungrouped: TeammateListEntry[];
  hidden: TeammateListEntry[];
};
```

- [ ] **Step 1: Write the failing test**
Test `partitionRailEntries` hoists `waiting` teammates into the top `"Needs You"` group, respects `"working"` / `"unread"` filters, sorts alphabetically when `sort: "name"`, and places assigned teammates into their custom folders.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/sidebarSections.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `sidebarSections.ts` and upgrade `TeammatesRail.tsx`**
  - Add compact filter pill row (`All | Waiting | Working | Unread`) + sort selector (`Recent | Name | Manual`) in `TeammatesRail`.
  - Render collapsible **"Needs You"** top section with amber count badge whenever any teammate is waiting on an approval/question.
  - Support creating/renaming/deleting custom folders (`+ New folder`), dragging teammates into folders, right-click `Move to folder ▸` submenu, and rich hover tooltips showing live status + last snippet.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/sidebarSections.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/sidebarSections.ts desktop/src/features/teammates/model/sidebarSections.test.ts desktop/src/features/teammates/ui/TeammatesRail.tsx desktop/src/features/teammates/styles/teammates.css
git commit -m "feat(crew): add sidebar folders, filter pills, sort order and Needs You group"
```

---

### Task 14 (`#21`): Agent Lifecycle Utilities — Duplicate, Archive/Hide, Undo Delete Toast, Deep Links & Templates

**Files:**
- Create: `desktop/src/features/teammates/model/teammatesLifecycle.ts`
- Create: `desktop/src/features/teammates/ui/TeammateUndoToast.tsx`
- Modify: `desktop/src/features/teammates/ui/TeammatesRail.tsx`
- Modify: `desktop/src/features/teammates/ui/CrewPacksModal.tsx` (add single-teammate publishable template card export)
- Test: `desktop/src/features/teammates/model/teammatesLifecycle.test.ts`

**Interfaces:**
- Produces: `duplicateTeammateProfile(profile)` (clones instructions, scope, skills, guardrails, budget, mascot with `" (Copy)"` suffix), `hideTeammateId` / `restoreTeammateId`, `buildCrewDeepLink(teammateId, messageId?)` (`vibegrid://crew/<id>`), and `scheduleSoftDeleteTeammate(profile, onCommit, delayMs = 6000)` returning `{ cancel }`.

- [ ] **Step 1: Write the failing test**
Test `duplicateTeammateProfile` strips runtime IDs and appends `" Copy"`; test `scheduleSoftDeleteTeammate` delays permanent removal by `6000ms` and `cancel()` aborts removal cleanly; test `buildCrewDeepLink` encodes IDs safely.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/teammatesLifecycle.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammatesLifecycle.ts`, `TeammateUndoToast.tsx`, and wire context menu actions in `TeammatesRail.tsx`**
  - Add `Duplicate`, `Hide / Archive` (moves into collapsible `Hidden (N)` drawer at rail bottom with `Restore`), `Copy deep link`, `Copy ID`, and `Export template card` to `TeammatesRail` right-click menu.
  - Replace immediate destructive removal with optimistic hide + 6-second bottom-right `TeammateUndoToast` (`"Removed QA · Undo"`).

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/teammatesLifecycle.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/teammatesLifecycle.ts desktop/src/features/teammates/model/teammatesLifecycle.test.ts desktop/src/features/teammates/ui/TeammateUndoToast.tsx desktop/src/features/teammates/ui/TeammatesRail.tsx desktop/src/features/teammates/ui/CrewPacksModal.tsx
git commit -m "feat(crew): add Duplicate, Hide/Restore, Undo Delete toast and deep links"
```

---

### Task 15 (`#11`): Automatic Backup / Fallback Model Chain & Auto-Failover

**Files:**
- Create: `desktop/src/features/teammates/model/backupModels.ts`
- Create: `desktop/src/features/teammates/ui/BackupModelsSection.tsx`
- Modify: `desktop/src-tauri/src/teammates_budget.rs` (store optional `backup_models_json` in `teammate_capabilities` via safe column check)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (mount `BackupModelsSection` in Guardrails & Budget tab)
- Modify: `desktop/src/features/teammates/model/crewSweepRunner.ts` (auto-fallback on `429` / `rate_limit` / `quota_exceeded` error)
- Test: `desktop/src/features/teammates/model/backupModels.test.ts`

**Interfaces:**
- Produces:
```ts
export type BackupModelEntry = { readonly harness: HarnessId; readonly model: string; readonly modelSettings?: Record<string, string> };
export function selectFallbackModel(
  chain: readonly BackupModelEntry[],
  failedKeys: ReadonlySet<string>,
  errorText: string,
): BackupModelEntry | null;
```

- [ ] **Step 1: Write the failing test**
Test `selectFallbackModel` returns backup #1 when primary fails with `"429 rate limit exceeded"`, skips already-failed entries to return backup #2, and returns `null` for non-failover errors (e.g., `"user cancelled"`).

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/backupModels.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `backupModels.ts`, `BackupModelsSection.tsx`, persistence, and sweep failover**
  - Allow adding up to 4 ordered fallback models with drag/up-down reorder in `TeammateSheet`.
  - When a teammate turn or worker task terminates with rate-limit/overloaded error, `crewSweepRunner` automatically retries once on the next available backup model and emits a subtle chat notice (`"Primary model rate-limited — switched to <fallback>"`).

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_budget && npx tsc --noEmit && npx vitest run src/features/teammates/model/backupModels.test.ts src/features/teammates/model/crewSweepRunner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/backupModels.ts desktop/src/features/teammates/model/backupModels.test.ts desktop/src/features/teammates/ui/BackupModelsSection.tsx desktop/src-tauri/src/teammates_budget.rs desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/model/crewSweepRunner.ts
git commit -m "feat(crew): add ordered Backup Model failover chain with auto-retry on rate limits"
```

---

### Task 16 (`#12`): Per-Teammate Busy Message Mode (`Steer` vs `Queue`) + Quick Ack

**Files:**
- Create: `desktop/src/features/teammates/model/busyMessageMode.ts`
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (add `When busy: Queue | Steer mid-turn` + `Quick acknowledgement` toggle in Guardrails tab)
- Modify: `desktop/src/features/teammates/ui/ThreadPane.tsx` (apply busy mode on submit + add `"Send now (Steer)"` button on queued messages)
- Test: `desktop/src/features/teammates/model/busyMessageMode.test.ts`

**Interfaces:**
- Produces: `type CrewBusyMode = "queue" | "steer"`; `resolveBusySubmission(mode: CrewBusyMode, sessionBusy: boolean): "submit-now" | "enqueue" | "steer-running"`.

- [ ] **Step 1: Write the failing test**
Test `resolveBusySubmission`: idle session always returns `"submit-now"`; busy session with `"queue"` returns `"enqueue"`; busy session with `"steer"` returns `"steer-running"`.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/busyMessageMode.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `busyMessageMode.ts` and wire into `TeammateSheet` & `ThreadPane`**
  - Persist per-teammate `busyMode` and `quickAck` alongside capabilities.
  - When `busyMode === "steer"`, submitting while busy calls the steer path (interrupt-or-inject follow-up); when `"queue"`, enqueues into `MessageQueue` with an explicit `"Steer now"` action button on each queued item.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/busyMessageMode.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/busyMessageMode.ts desktop/src/features/teammates/model/busyMessageMode.test.ts desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/ui/ThreadPane.tsx
git commit -m "feat(crew): add per-teammate Busy Mode (Steer vs Queue) and Quick Ack toggle"
```

---

### Task 17 (`#13`): Zero-Cost Watch Check Scripts, Quiet No-Update Runs, Per-Watch Model & Local Webhooks

**Files:**
- Create: `desktop/src-tauri/src/teammates_watch_ext.rs` (sandboxed check-script executor returning `{"wakeAgent": false}`, per-watch model/webhook metadata, 3-failure counter)
- Modify: `desktop/src-tauri/src/lib.rs`
- Modify: `desktop/src/features/teammates/model/watchForm.ts`
- Modify: `desktop/src/features/teammates/model/crewSweepRunner.ts` (suppress unread/sound/preview when reply is `[[no-update]]` or check script skips)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (add optional Check Script path, Watch Model Override, Quiet-when-no-update toggle, and Copy Webhook URL in Watches tab)
- Test: `desktop/src/features/teammates/model/watchQuiet.test.ts` + Rust unit test in `teammates_watch_ext.rs`

**Interfaces:**
- Rust check-script runner: executes only files strictly inside `<workspace>/.vibegrid/watch-scripts/` (canonicalized, symlink-escape rejected, `60s` timeout, `64 KiB` output cap, no shell). Last non-empty line `{"wakeAgent":false}` marks run `quiet-skipped` with 0 LLM calls.
- TS helper: `isQuietWatchReply(text: string): boolean` recognizing `[[no-update]]`, `[NO_UPDATE]`, `[SILENT]`.

- [ ] **Step 1: Write failing Rust & TS tests**
Write Rust test verifying path traversal (`../evil.sh`) is rejected and a script echoing `{"wakeAgent":false}` returns `WakeDecision::SkipQuiet`; write TS test verifying `isQuietWatchReply("[[no-update]]")` is `true` while `"Found 2 bugs [[no-update]]"` is `false`.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_watch_ext && npx vitest run src/features/teammates/model/watchQuiet.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_watch_ext.rs`, quiet suppression in `crewSweepRunner.ts`, and Watch form fields in `TeammateSheet.tsx`**
  - Add consecutive provider failure counter; on 3rd failure, emit one warning banner card in teammate chat.
  - When a watch run completes with `isQuietWatchReply(text)`, skip unread bump, skip notification/sound, and collapse the run into a quiet `"Nothing new"` row.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_watch_ext && npx tsc --noEmit && npx vitest run src/features/teammates/model/watchQuiet.test.ts src/features/teammates/model/crewSweepRunner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_watch_ext.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/watchForm.ts desktop/src/features/teammates/model/watchQuiet.test.ts desktop/src/features/teammates/model/crewSweepRunner.ts desktop/src/features/teammates/ui/TeammateSheet.tsx
git commit -m "feat(crew): add zero-cost watch check scripts, quiet no-update runs and watch model overrides"
```

---

### Task 18 (`#34`): Crew Keyboard Shortcuts & Visual Keybinding Recorder

**Files:**
- Create: `desktop/src/features/teammates/model/crewShortcuts.ts`
- Modify: `desktop/src/features/settings/model/settings.ts` (register 7 Crew keybinding actions with defaults)
- Modify: `desktop/src/features/settings/ui/pages/keybindings.tsx` (render `Crew` group with click-to-record key caps & `Reset`)
- Modify: `desktop/src/app/App.tsx` (bind global Crew shortcuts when window focused)
- Test: `desktop/src/features/teammates/model/crewShortcuts.test.ts`

**Interfaces:**
- Default bindings: `crew.openHq` (`Mod+Shift+H`), `crew.openWarRoom` (`Mod+Shift+W`), `crew.nextTeammate` (`Alt+ArrowDown`), `crew.prevTeammate` (`Alt+ArrowUp`), `crew.nextAttention` (`Alt+U`), `crew.toggleInfo` (`Mod+I`), `crew.openPlaybooks` (`Mod+Shift+P`).

- [ ] **Step 1: Write the failing test**
Test `matchCrewShortcut` resolves default and user-overridden bindings, ignores shortcuts while typing inside `<input>`/`<textarea>` except `Mod+Shift+*`, and `findNextAttentionTeammate` prioritizes `waiting` over `unread`.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/crewShortcuts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `crewShortcuts.ts`, register in `settings.ts` & `keybindings.tsx`, and wire into `App.tsx`**
  - Add interactive keycap recorder row in `keybindings.tsx` with `Esc` cancel and `Reset to default`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewShortcuts.test.ts src/features/settings/model/settings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/crewShortcuts.ts desktop/src/features/teammates/model/crewShortcuts.test.ts desktop/src/features/settings/model/settings.ts desktop/src/features/settings/ui/pages/keybindings.tsx desktop/src/app/App.tsx
git commit -m "feat(crew): add customizable Crew keyboard shortcuts and keybinding recorder"
```

---

### Task 19 (`#36`): Multi-Language i18n Foundation for Crew

**Files:**
- Create: `desktop/src/features/teammates/model/crewI18n.ts`
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (add Language selector)
- Test: `desktop/src/features/teammates/model/crewI18n.test.ts`

**Interfaces:**
- Produces: `type CrewLocale = "en" | "es" | "fr" | "de" | "ja" | "zh" | "ur" | "hi"`, `useCrewText()` returning `{ locale, setLocale, t(key, vars?) }` with strict TypeScript key checking and automatic fallback to `"en"`.

- [ ] **Step 1: Write the failing test**
Test `t("crew.hq.title")` returns localized strings, interpolates `{count}` placeholders safely, and falls back to `"en"` when a secondary locale omits a key.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/crewI18n.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `crewI18n.ts` and expose locale preference in `TeammatesSettingsPage.tsx`**
  - Extract core Crew navigation, status badges, guardrail titles, and button labels into typed message catalogs; persist selection in `localStorage` and emit cross-component updates.

- [ ] **Step 4: Run Phase 2 Full Verification Gate**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates && npm run build && cargo test -p vibegrid --lib teammates && cargo check -p vibegrid --tests`
Expected: 100% green across frontend, build, and Rust.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/crewI18n.ts desktop/src/features/teammates/model/crewI18n.test.ts desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx
git commit -m "feat(crew): add typed multi-language i18n foundation and locale selector"
```

---

# Phase 3 (P2): OS-Level Ambient Presence, Multi-Window & Appearance Magic (Tasks 20–26)

> **Phase Goal:** Deliver OpenBot's signature OS-level desktop presence — Dynamic Island Notch Pill, Screen-Edge Liquid Agent Dock, Global `Option+Space` Screen Ask with Markup, Pop-Out Teammate Windows, Keep Awake + Quit Guard, Narrow-Window Responsive Mode, and Deep Chat Personalization.

---

### Task 20 (`#1`): Native macOS Dynamic Island / Floating Notch Pill (`dynamic_island.rs` + `DynamicIslandApp.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/dynamic_island.rs`
- Modify: `desktop/src-tauri/src/lib.rs` (register commands & startup lifecycle)
- Create: `desktop/dynamic-island.html`
- Create: `desktop/src/features/teammates/island/dynamicIslandMain.tsx`
- Create: `desktop/src/features/teammates/island/DynamicIslandApp.tsx`
- Create: `desktop/src/features/teammates/island/dynamicIsland.css`
- Modify: `desktop/vite.config.ts` (add `dynamic-island.html` multi-page rollup entry)
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (enable/disable, idle visibility, notch vs floating pill)
- Test: `desktop/src/features/teammates/island/DynamicIslandApp.test.tsx`

**Interfaces:**
- Rust commands: `dynamic_island_set_enabled(enabled)`, `dynamic_island_push_state(payload: DynamicIslandState)`, `dynamic_island_set_interactive(interactive: bool, keyboard: bool)`, `dynamic_island_action(action)`.
- Window spec: Transparent frameless always-on-top `WebviewWindow` (`label: "dynamic-island"`), pinned at top-center of primary display, click-through when idle (`set_ignore_cursor_events(true)` except over pill bounds).
- Presentation states: `"idle" | "working" | "message" | "question" | "approval" | "failed"`.

- [ ] **Step 1: Write the failing test**
Render `DynamicIslandApp` across `"idle"`, `"working"`, `"approval"`, and `"question"` states; verify hover/click expands pill, `"approval"` renders 1-click `Allow` / `Deny` buttons firing `dynamic_island_action`, and `"working"` shows active teammate Strays mascot + elapsed status.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/island/DynamicIslandApp.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `dynamic_island.rs`, multi-entry Vite target, `DynamicIslandApp.tsx`, and state sync bridge**
  - Push live `DynamicIslandState` from `useTeammateWorkspaceBridge` whenever active working/waiting/approval state changes (priority order: `approval > question > failed > working > message > idle`).
  - Animate compact ↔ expanded spring geometry smoothly (respecting `prefers-reduced-motion`); add inline quick-reply input when expanded on `message` or `question`.

- [ ] **Step 4: Run Rust + TS tests & build**
Run: `cd desktop && cargo check -p vibegrid --tests && npx tsc --noEmit && npx vitest run src/features/teammates/island/DynamicIslandApp.test.tsx && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/dynamic_island.rs desktop/src-tauri/src/lib.rs desktop/dynamic-island.html desktop/vite.config.ts desktop/src/features/teammates/island/ desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx
git commit -m "feat(crew): add native Dynamic Island notch/floating status pill with inline approvals"
```

---

### Task 21 (`#2`): Screen-Edge Liquid Agent Dock (`agent_dock.rs` + `AgentDockApp.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/agent_dock.rs`
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/agent-dock.html`
- Create: `desktop/src/features/teammates/dock/liquidPhysics.ts` (damped spring solver + SVG goo filter)
- Create: `desktop/src/features/teammates/dock/AgentDockApp.tsx`
- Create: `desktop/src/features/teammates/dock/agentDockMain.tsx`
- Create: `desktop/src/features/teammates/dock/agentDock.css`
- Modify: `desktop/vite.config.ts` (add `agent-dock.html` entry)
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (edge: left/right, auto-hide strip toggle)
- Test: `desktop/src/features/teammates/dock/liquidPhysics.test.ts` + `AgentDockApp.test.tsx`

**Interfaces:**
- Produces: `SpringSolver` (`SOFT`, `SNAPPY`, `LIQUID_OPEN`, `LIQUID_CLOSE`), `AgentDockSeat` (`{ kind: "teammate" | "channel"; id: string }`), auto-hide `4px` edge strip expanding on hover, inline mini-chat popover + finished-task Shelf cards.

- [ ] **Step 1: Write the failing tests**
Test `SpringSolver` converges cleanly to target and jumps immediately when `reducedMotion: true`; test `AgentDockApp` renders teammate & channel seats, tucks to edge strip when `tucked: true`, and opens inline composer when clicking a seat.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/dock/`
Expected: FAIL.

- [ ] **Step 3: Implement `agent_dock.rs`, `liquidPhysics.ts`, and `AgentDockApp.tsx`**
  - Support pinning teammates AND channels to the dock, drag-to-reorder seats, 900ms idle tuck-to-edge strip, inline quick-chat drawer, and floating Shelf notifications for completed tasks.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo check -p vibegrid --tests && npx tsc --noEmit && npx vitest run src/features/teammates/dock/`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/agent_dock.rs desktop/src-tauri/src/lib.rs desktop/agent-dock.html desktop/vite.config.ts desktop/src/features/teammates/dock/ desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx
git commit -m "feat(crew): add auto-hiding screen-edge Liquid Agent Dock with mini-chat and shelf"
```

---

### Task 22 (`#3`): Global `Option+Space` "Ask About the Screen" Overlay (`screen_ask.rs` + `ScreenAskApp.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/screen_ask.rs` (registers global shortcut via `tauri-plugin-global-shortcut`, captures active display PNG via macOS `screencapture -x -t png` / cross-platform fallback, spawns fullscreen transparent overlay window)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/screen-ask.html`
- Create: `desktop/src/features/teammates/screen-ask/ScreenMarkupCanvas.tsx` (region crop, freehand highlight pen, redact/blur rectangle tool, undo/clear)
- Create: `desktop/src/features/teammates/screen-ask/ScreenAskApp.tsx`
- Create: `desktop/src/features/teammates/screen-ask/screenAskMain.tsx`
- Modify: `desktop/vite.config.ts`
- Modify: `desktop/src/features/settings/ui/pages/keybindings.tsx` (customizable Screen Ask global shortcut)
- Test: `desktop/src/features/teammates/screen-ask/ScreenMarkupCanvas.test.tsx`

**Interfaces:**
- Rust commands: `screen_ask_open()`, `screen_ask_snapshot() -> { imageBase64, width, height, workArea }`, `screen_ask_submit(teammate_id, prompt, cropped_png_base64)` (writes cropped PNG into attachment cache & dispatches turn to chosen teammate).

- [ ] **Step 1: Write the failing test**
Test `ScreenMarkupCanvas` computes normalized crop rectangle from pointer drag, records pen and redact-blur marks, supports Undo (`Cmd+Z`), and closes on `Escape`.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/screen-ask/ScreenMarkupCanvas.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `screen_ask.rs`, `ScreenMarkupCanvas.tsx`, and `ScreenAskApp.tsx`**
  - Overlay displays frozen screen capture + subtle vignette outside drag selection + floating toolbar (Pen color, Redact blur box, Undo, Teammate picker, Voice/Text prompt box, Send).
  - Submitting saves only the marked cropped PNG and dispatches directly to the selected teammate, opening the reply in Agent Dock or main window.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo check -p vibegrid --tests && npx tsc --noEmit && npx vitest run src/features/teammates/screen-ask/`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/screen_ask.rs desktop/src-tauri/src/lib.rs desktop/screen-ask.html desktop/vite.config.ts desktop/src/features/teammates/screen-ask/ desktop/src/features/settings/ui/pages/keybindings.tsx
git commit -m "feat(crew): add global Option+Space Screen Ask overlay with pencil markup and redaction"
```

---

### Task 23 (`#4`): Pop-Out Detached Teammate & Channel Windows + In-App Split Crew View

**Files:**
- Modify: `desktop/src-tauri/src/vibe_chat.rs` (allow spawning independent `crew-win:<id>` detached windows for any teammate or channel without replacing existing floating window)
- Modify: `desktop/src/features/teammates/ui/TeammatesRail.tsx` (add `"Open in new window"` and `"Open in split pane"` to right-click menu)
- Modify: `desktop/src/features/teammates/ui/TeammatesPage.tsx` (support dual-pane split view: e.g., Lead + `#crew` or Frontend + QA side-by-side with resizable divider)
- Test: `desktop/src/features/teammates/ui/TeammatesSplitView.test.tsx`

**Interfaces:**
- Rust command: `crew_open_detached_window(target_kind: "teammate" | "channel", target_id: String)`.
- Frontend state: `splitTargetId: string | null` in `TeammatesPage`.

- [ ] **Step 1: Write the failing test**
Render `TeammatesPage` with `splitTargetId="tm-qa"` alongside primary `activeTeammateId="tm-lead"`; assert both thread panes render side-by-side and clicking the close split button returns to single-pane layout.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/TeammatesSplitView.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement multi-window pop-out in `vibe_chat.rs` and split view in `TeammatesPage.tsx` / `TeammatesRail.tsx`**
  - Each detached window receives its target via URL query `?detached=crew&kind=...&id=...` and syncs live over existing Tauri events.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo check -p vibegrid --tests && npx tsc --noEmit && npx vitest run src/features/teammates/ui/TeammatesSplitView.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/vibe_chat.rs desktop/src/features/teammates/ui/TeammatesRail.tsx desktop/src/features/teammates/ui/TeammatesPage.tsx desktop/src/features/teammates/ui/TeammatesSplitView.test.tsx
git commit -m "feat(crew): add pop-out detached teammate/channel windows and in-app split view"
```

---

### Task 24 (`#5`): Background Reliability Suite — Keep Awake, Quit Guard, Launch at Login & Menu Bar Quick Actions

**Files:**
- Create: `desktop/src-tauri/src/keep_awake.rs` (manages macOS `caffeinate -di` child handle with clean Drop teardown, plus optional battery-aware guard via `pmset -g batt`)
- Modify: `desktop/src-tauri/src/vibe_chat.rs` (upgrade tray menu with `"Ask about screen"`, active Crew working/waiting count, `"Pause all watches"`, `"Keep awake"` checkmark)
- Modify: `desktop/src-tauri/src/lib.rs` (register `keep_awake` commands + intercept `RunEvent::ExitRequested` for Quit Guard when teammates are actively working)
- Create: `desktop/src/features/teammates/ui/QuitGuardDialog.tsx`
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (Keep awake, Keep awake on battery, Quit guard `working | always | never`, Launch at login)
- Test: `desktop/src/features/teammates/ui/QuitGuardDialog.test.tsx` + Rust unit test in `keep_awake.rs`

**Interfaces:**
- Rust commands: `app_set_keep_awake(enabled: bool, on_battery: bool)`, `app_set_quit_guard(mode: "working" | "always" | "never")`, `app_confirm_quit()`.

- [ ] **Step 1: Write failing tests**
Test `keep_awake.rs` battery parser (`"Now drawing from 'Battery Power'"` vs `"'AC Power'"`); test `QuitGuardDialog` lists currently working teammates and offers `"Wait until idle"` vs `"Quit anyway"`.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib keep_awake && npx vitest run src/features/teammates/ui/QuitGuardDialog.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `keep_awake.rs`, tray quick-actions, Quit Guard intercept, and settings controls**
  - Cleanly kill `caffeinate` child on app exit or when disabled so zero orphan processes remain.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib keep_awake && cargo check -p vibegrid --tests && npx tsc --noEmit && npx vitest run src/features/teammates/ui/QuitGuardDialog.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/keep_awake.rs desktop/src-tauri/src/vibe_chat.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/ui/QuitGuardDialog.tsx desktop/src/features/teammates/ui/QuitGuardDialog.test.tsx desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx
git commit -m "feat(crew): add Keep Awake, working-crew Quit Guard and enhanced menu bar actions"
```

---

### Task 25 (`#6`): Narrow-Window Single-Pane Responsive Crew Mode & Startup Continuity Shell

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewStartupShell.tsx`
- Modify: `desktop/src/features/teammates/ui/TeammatesPage.tsx` (detect `window.innerWidth < 760` via `matchMedia`, show back-to-crew-list toggle in narrow mode)
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/CrewResponsive.test.tsx`

**Interfaces:**
- Produces: responsive `data-crew-narrow="true"` layout supporting widths down to `420px` + `CrewStartupShell` wireframe skeleton matching last saved rail/pane dimensions until `state.loaded` resolves.

- [ ] **Step 1: Write the failing test**
Test `CrewStartupShell` renders geometric skeleton bars matching persisted layout dimensions without flashing empty text, and `TeammatesPage` toggles narrow-pane navigation cleanly.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewResponsive.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `CrewStartupShell.tsx` and narrow-window responsive CSS/state**
  - Save last active Crew view geometry (`railWidth`, `activeId`, `infoOpen`) in `localStorage` for instant zero-jank paint on restart.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewResponsive.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewStartupShell.tsx desktop/src/features/teammates/ui/TeammatesPage.tsx desktop/src/features/teammates/styles/teammates.css desktop/src/features/teammates/ui/CrewResponsive.test.tsx
git commit -m "feat(crew): add narrow-window single-pane mode and startup blueprint continuity shell"
```

---

### Task 26 (`#30`): Deep Chat Appearance, Custom Backdrops, Hot-Reload JSON Theme Palettes & Theme Sweep Ripple

**Files:**
- Create: `desktop/src-tauri/src/theme_palettes.rs` (reads `~/.config/VibeGrid/themes/*.json` or `$APPDATA/themes/*.json`, validates hex colors, watches directory for live hot-reload)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/model/crewAppearance.ts` (bubble style `tinted | flat`, per-teammate color override, light/dark chat backdrops, animated ambient bubbles)
- Create: `desktop/src/features/teammates/ui/CrewBackdropLayer.tsx`
- Create: `desktop/src/shared/lib/themeSweep.ts` (`document.startViewTransition` circular ripple reveal on dark ↔ light toggle)
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx` & `TeammateSheet.tsx` & `TeammatesSettingsPage.tsx`
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/model/crewAppearance.test.ts` + Rust unit test in `theme_palettes.rs`

**Interfaces:**
- Palette JSON schema: `{ name: string, appearance: "dark" | "light", colors: { canvas, surface, sidebar, text, textMuted, border, accent, success, warning, danger } }`.

- [ ] **Step 1: Write failing Rust & TS tests**
Write Rust test verifying valid palette JSON loads cleanly and invalid hex/missing keys are safely skipped; write TS test verifying `bubbleStyle: "flat"` strips bubble fill while preserving readability and `themeSweep` falls back cleanly when `startViewTransition` is unavailable.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib theme_palettes && npx vitest run src/features/teammates/model/crewAppearance.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `theme_palettes.rs`, `crewAppearance.ts`, `CrewBackdropLayer.tsx`, and `themeSweep.ts`**
  - Add Bubble Style (`Tinted bubbles | Minimal flat`), Chat Backdrop (`None | Subtle grid | Ambient mesh | Custom image`), Per-Teammate Bubble Color override, and JSON theme picker in Settings.

- [ ] **Step 4: Run Phase 3 Full Verification Gate**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates && npm run build && cargo test -p vibegrid --lib keep_awake && cargo test -p vibegrid --lib theme_palettes && cargo check -p vibegrid --tests`
Expected: 100% green across all tests and Vite multi-entry production build.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/theme_palettes.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/crewAppearance.ts desktop/src/features/teammates/model/crewAppearance.test.ts desktop/src/features/teammates/ui/CrewBackdropLayer.tsx desktop/src/shared/lib/themeSweep.ts desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx desktop/src/features/teammates/styles/teammates.css
git commit -m "feat(crew): add bubble styles, chat backdrops, hot-reload JSON themes and theme-sweep transition"
```

---

# Phase 4 (P2/P3): Visual Workflow Canvas, Trace Waterfall, Interactive Chat Visuals, Onboarding & Provider Lifecycle (Tasks 27–31)

> **Phase Goal:** Upgrade Crew from text-only orchestration to visual node workflows, interactive trace debugging, rich sandboxed chat visuals, cinematic onboarding, and 1-click provider runtime management.

---

### Task 27 (`#10`): Visual Node-Based Playbook Workflow Canvas (`PlaybookCanvasModal.tsx`)

**Files:**
- Create: `desktop/src/features/teammates/model/playbookGraph.ts` (DAG model, cycle validation, topological executor with `condition` branching & `approval` pause/resume gates, serialization to/from existing `PlaybookDefinition`)
- Create: `desktop/src/features/teammates/ui/PlaybookCanvasModal.tsx` (pan/zoom canvas, node cards, Bezier edge connectors, Add-Node palette, Minimap, Zoom HUD, Undo/Redo stack, live running-node pulse)
- Modify: `desktop/src/features/teammates/ui/PlaybookRunnerModal.tsx` (add `"Visual Canvas"` toggle button to open/edit any playbook as a node graph)
- Modify: `desktop/src/features/teammates/model/playbookRuntime.ts` (execute DAG edges, evaluate `condition` nodes on upstream output regex/status, pause on `approval` nodes until user approves)
- Test: `desktop/src/features/teammates/model/playbookGraph.test.ts` + `PlaybookCanvasModal.test.tsx`

**Interfaces:**
- Node kinds: `"trigger" | "prompt" | "agent" | "condition" | "approval" | "output"`.
- Produces: `validatePlaybookGraph(graph)`, `nextRunnableGraphNodes(graph, completedOutputs)`, `convertPlaybookToGraph(pb)`.

- [ ] **Step 1: Write the failing tests**
Test `validatePlaybookGraph` rejects cycles; test `nextRunnableGraphNodes` routes a `condition` node (`contains("FAIL")`) to the `"Debugger"` branch on failure and `"QA"` branch on pass, and halts at an unapproved `"approval"` gate node.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/playbookGraph.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `playbookGraph.ts`, `PlaybookCanvasModal.tsx`, and DAG runner integration in `playbookRuntime.ts`**
  - Support dragging nodes, connecting output → input ports, selecting a node to edit its prompt/teammate/condition/output target in a clean right inspector, undo/redo (`⌘Z` / `⌘⇧Z`), and live status badges while running.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/playbookGraph.test.ts src/features/teammates/model/playbookRuntime.test.ts src/features/teammates/ui/PlaybookCanvasModal.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/playbookGraph.ts desktop/src/features/teammates/model/playbookGraph.test.ts desktop/src/features/teammates/ui/PlaybookCanvasModal.tsx desktop/src/features/teammates/ui/PlaybookCanvasModal.test.tsx desktop/src/features/teammates/ui/PlaybookRunnerModal.tsx desktop/src/features/teammates/model/playbookRuntime.ts
git commit -m "feat(crew): add visual node-based Playbook Workflow Canvas with branching and approval gates"
```

---

### Task 28 (`#17`): Interactive Execution Trace Waterfall & Live Replay Debugger (`teammates_trace.rs` + `CrewTraceWaterfall.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/teammates_trace.rs`
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/model/crewTrace.ts`
- Create: `desktop/src/features/teammates/ui/CrewTraceWaterfall.tsx`
- Modify: `desktop/src/features/teammates/ui/TaskPane.tsx` (add `"Trace"` tab/modal button)
- Modify: `desktop/src/features/teammates/ui/CrewHqView.tsx` (add `"Inspect Trace"` on completed/active runs)
- Test: `desktop/src/features/teammates/model/crewTrace.test.ts` + Rust unit test in `teammates_trace.rs`

**Interfaces:**
- SQLite table: `teammate_trace_spans (span_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, parent_span_id TEXT, teammate_id TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, cost_usd REAL, failed INTEGER NOT NULL DEFAULT 0)`
- Kinds: `"model" | "tool" | "waiting" | "handoff"`.
- Features: hierarchical tree lines, `⌘F` span search filter, per-span duration/tokens/cost popover, and **1x / 2x / 5x / 10x live replay scrubber**.

- [ ] **Step 1: Write failing Rust & TS tests**
Test storing nested parent/child spans (Lead → handoff → QA → tool), querying by `root_id`, computing total critical-path duration & cost rollup, and stepping replay timestamp cleanly.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_trace && npx vitest run src/features/teammates/model/crewTrace.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_trace.rs`, `crewTrace.ts`, `CrewTraceWaterfall.tsx`, and wire into `TaskPane` & `CrewHqView`**
  - Record spans automatically from session tool/turn timestamps + delegation handoffs (redacting any command secrets before persistence).

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_trace && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewTrace.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_trace.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/crewTrace.ts desktop/src/features/teammates/model/crewTrace.test.ts desktop/src/features/teammates/ui/CrewTraceWaterfall.tsx desktop/src/features/teammates/ui/TaskPane.tsx desktop/src/features/teammates/ui/CrewHqView.tsx
git commit -m "feat(crew): add interactive Execution Trace Waterfall with token/cost breakdown and replay"
```

---

### Task 29 (`#18`): Rich Interactive Sandboxed Chat Visuals (`CrewVisualFrame.tsx` + `InlineVisualBlocks`)

**Files:**
- Create: `desktop/src/features/teammates/ui/CrewVisualFrame.tsx` (sandboxed `iframe` with `sandbox="allow-scripts"`, zero host DOM access, strict `postMessage` allowlist for theme sync, auto-height, and interactive reply clicks + fullscreen & side-panel expand)
- Create: `desktop/src/features/teammates/ui/CrewDataTable.tsx` (sortable, filterable CSV/JSON/Markdown table viewer with CSV export)
- Modify: `desktop/src/features/teammates/ui/MessageList.tsx` (wire VibeGrid's existing `InlineVisualBlocks`, `CrewVisualFrame` for ` ```visual-html ` blocks, and `CrewDataTable` for structured tables)
- Modify: `desktop/src/features/teammates/ui/CrewWarRoom.tsx` (render interactive visuals in channel messages too)
- Test: `desktop/src/features/teammates/ui/CrewVisualFrame.test.tsx`

**Interfaces:**
- Produces: `CrewVisualFrame` enforcing strict CSP (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'`), theme variable injection (`--foreground`, `--card`, `--accent`, `--chart-1..8`), and `onInteractiveReply(text)` callback.

- [ ] **Step 1: Write the failing test**
Test `CrewVisualFrame` renders sandboxed iframe with `sandbox="allow-scripts"` (never `allow-same-origin`), ignores forged postMessages from unknown origins/shapes, accepts valid `{ type: "crew-visual:reply", text }` messages, and `CrewDataTable` sorts columns ascending/descending.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/CrewVisualFrame.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `CrewVisualFrame.tsx`, `CrewDataTable.tsx`, and wire `InlineVisualBlocks` into `MessageList` & `CrewWarRoom`**
  - Add toolbar buttons on each visual card: `Expand fullscreen`, `Copy data`, and `Use as chat backdrop`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewVisualFrame.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/ui/CrewVisualFrame.tsx desktop/src/features/teammates/ui/CrewDataTable.tsx desktop/src/features/teammates/ui/CrewVisualFrame.test.tsx desktop/src/features/teammates/ui/MessageList.tsx desktop/src/features/teammates/ui/CrewWarRoom.tsx
git commit -m "feat(crew): add sandboxed interactive CrewVisualFrame, sortable DataTable and InlineVisualBlocks"
```

---

### Task 30 (`#29`): Cinematic Conversational Crew Onboarding (`TeammatesIntro.tsx`)

**Files:**
- Create: `desktop/src/features/teammates/model/onboardingPresets.ts` (maps detected stack + user goals to tailored starter crew + initial playbooks + watch suggestions)
- Modify: `desktop/src/features/teammates/ui/TeammatesIntro.tsx` (upgrade from static modal to 3-step interactive conversational builder featuring animated Strays mascot stage, workspace scan, goal chips, and 1-click crew provisioning)
- Modify: `desktop/src/features/teammates/styles/teammates.css`
- Test: `desktop/src/features/teammates/ui/TeammatesIntro.test.tsx`

**Interfaces:**
- Produces: `recommendStarterCrew({ detectedFolders, goals }): { teammates: PresetId[], playbooks: string[] }`.

- [ ] **Step 1: Write the failing test**
Test 3-step wizard advances from Step 1 (Workspace & Goals) → Step 2 (Provider Check & Model Pick) → Step 3 (Review & Launch Starter Crew), creating selected teammates without mutating Strays mascot artwork.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/ui/TeammatesIntro.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `onboardingPresets.ts` and upgrade `TeammatesIntro.tsx`**
  - Include `"Skip setup"` escape hatch at every step and persist completion flag via `saveTeammateIntroSeen(true)`.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/ui/TeammatesIntro.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/onboardingPresets.ts desktop/src/features/teammates/ui/TeammatesIntro.tsx desktop/src/features/teammates/ui/TeammatesIntro.test.tsx desktop/src/features/teammates/styles/teammates.css
git commit -m "feat(crew): upgrade TeammatesIntro to 3-step conversational onboarding with stack scan"
```

---

### Task 31 (`#22`): Managed Provider CLI Auto-Downloader, Auto-Updater & Local Model Server Detection

**Files:**
- Create: `desktop/src-tauri/src/provider_runtime.rs` (probes local ports `11434` Ollama & `1234` LM Studio, detects installed CLIs + versions, manages app-local managed runtime bin folder under `$APPDATA/runtimes/` with SHA-256 checksum verification + update status)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/ui/ProviderRuntimeDrawer.tsx`
- Modify: `desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx` (embed Provider Runtime health + 1-click Install/Update + Custom OpenAI-compatible endpoint configurator)
- Test: `desktop/src/features/teammates/ui/ProviderRuntimeDrawer.test.tsx` + Rust unit test in `provider_runtime.rs`

**Interfaces:**
- Rust commands: `provider_runtime_probe() -> Vec<ProviderRuntimeStatus>`, `provider_runtime_detect_local_servers() -> Vec<LocalModelServer>`, `provider_runtime_install(provider_id)`.

- [ ] **Step 1: Write failing Rust & TS tests**
Write Rust test verifying version parsing and checksum mismatch rejection; write TS test verifying `ProviderRuntimeDrawer` renders detected Ollama models and shows `Install` / `Update available` / `Ready` pills.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib provider_runtime && npx vitest run src/features/teammates/ui/ProviderRuntimeDrawer.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `provider_runtime.rs` and `ProviderRuntimeDrawer.tsx`**
  - Probe local Ollama/LM Studio with tight 800ms localhost timeout; never touch user's global system CLI installs when installing managed copies.

- [ ] **Step 4: Run Phase 4 Full Verification Gate**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates && npm run build && cargo test -p vibegrid --lib teammates_trace && cargo test -p vibegrid --lib provider_runtime && cargo check -p vibegrid --tests`
Expected: 100% green.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/provider_runtime.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/ui/ProviderRuntimeDrawer.tsx desktop/src/features/teammates/ui/ProviderRuntimeDrawer.test.tsx desktop/src/features/teammates/ui/TeammatesSettingsPage.tsx
git commit -m "feat(crew): add managed provider CLI runtime probe/installer and local Ollama/LM Studio detection"
```

---

# Phase 5 (P3): Proactivity, Browser Teach/Profiles, Voice Ecosystem, External Bridges & Shared Workspace Apps (Tasks 32–36)

> **Phase Goal:** Close the final strategic platform moat — proactive commitment follow-ups, isolated browser profiles + Teach Mode, full voice ecosystem, external messaging bridges + per-teammate MCP ACL + local automation API, and built-in Crew Shared Tables / Library / Dashboards.

---

### Task 32 (`#9`): Proactivity & Personal Follow-Ups Engine (`teammates_followups.rs` + `CrewFollowUpsPanel.tsx`)

**Files:**
- Create: `desktop/src-tauri/src/teammates_followups.rs`
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/model/crewFollowUps.ts`
- Create: `desktop/src/features/teammates/ui/CrewFollowUpsPanel.tsx` (4 tabs: `Topics | List | Alerts | Sources`)
- Modify: `desktop/src/features/teammates/ui/CrewHqView.tsx` (add `"Follow-Ups & Deadlines"` live card with Snooze / Done / Ask Lead actions)
- Modify: `desktop/src/features/teammates/model/crewSweepRunner.ts` (periodic due-followup check respecting attention budget & snooze)
- Test: `desktop/src/features/teammates/model/crewFollowUps.test.ts` + Rust unit test in `teammates_followups.rs`

**Interfaces:**
- SQLite table: `teammate_followups (id TEXT PRIMARY KEY, topic TEXT NOT NULL, title TEXT NOT NULL, source_teammate_id TEXT NOT NULL, source_message_id TEXT, due_at INTEGER, snoozed_until INTEGER, status TEXT NOT NULL, priority TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
- Topics: `"commitment" | "deadline" | "waiting-reply" | "next-step" | "idea"`.

- [ ] **Step 1: Write failing Rust & TS tests**
Test extracting structured follow-up items, snoozing by 2h/tomorrow, clearing/restoring, and filtering due items excluding snoozed/completed rows.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_followups && npx vitest run src/features/teammates/model/crewFollowUps.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_followups.rs`, `crewFollowUps.ts`, `CrewFollowUpsPanel.tsx`, and HQ card**
  - Let users designate Primary Proactivity Agent (defaults to Lead), toggle each of the 5 topics, set attention cadence, and click any follow-up to jump straight to the originating chat message.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_followups && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewFollowUps.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_followups.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/model/crewFollowUps.ts desktop/src/features/teammates/model/crewFollowUps.test.ts desktop/src/features/teammates/ui/CrewFollowUpsPanel.tsx desktop/src/features/teammates/ui/CrewHqView.tsx desktop/src/features/teammates/model/crewSweepRunner.ts
git commit -m "feat(crew): add Proactivity & Personal Follow-Ups engine with 4-tab panel and HQ card"
```

---

### Task 33 (`#15`): Per-Teammate Isolated Browser Profiles, Browser Teach Mode, Secret Takeover & PiP

**Files:**
- Create: `desktop/src-tauri/src/teammates_browser.rs` (manages isolated browser profile directories under `$APPDATA/crew-browser-profiles/<profile_id>/`, stores recorded Teach Mode step sequences as reusable Playwright/bridge recipes)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/ui/BrowserTeachBar.tsx` (Record / Stop & Save / Discard bar with live timer)
- Create: `desktop/src/features/teammates/ui/BrowserSecretCard.tsx` (in-chat safe human login/2FA takeover card — password never enters transcript!)
- Create: `desktop/src/features/teammates/ui/BrowserPipPreview.tsx` (compact draggable floating live preview while teammate browses)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (assign isolated Browser Profile in Guardrails tab)
- Test: `desktop/src/features/teammates/ui/BrowserTeachBar.test.tsx` + Rust unit test in `teammates_browser.rs`

**Interfaces:**
- Rust commands: `teammates_browser_profiles_list()`, `teammates_browser_profiles_create(name, color)`, `teammates_browser_teach_save(teammate_id, title, steps_json)`.

- [ ] **Step 1: Write failing Rust & TS tests**
Test creating/deleting isolated browser profiles with safe directory names; test `BrowserTeachBar` starts recording timer, saves step sequence into teammate's skill/recipe folder, and `BrowserSecretCard` invokes takeover without echoing input values to messages.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_browser && npx vitest run src/features/teammates/ui/BrowserTeachBar.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_browser.rs`, `BrowserTeachBar.tsx`, `BrowserSecretCard.tsx`, `BrowserPipPreview.tsx`, and `TeammateSheet` selector**
  - Pass `--profile-dir` when launching browser sessions for teammates with assigned profiles.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_browser && npx tsc --noEmit && npx vitest run src/features/teammates/ui/BrowserTeachBar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_browser.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/ui/BrowserTeachBar.tsx desktop/src/features/teammates/ui/BrowserSecretCard.tsx desktop/src/features/teammates/ui/BrowserPipPreview.tsx desktop/src/features/teammates/ui/BrowserTeachBar.test.tsx desktop/src/features/teammates/ui/TeammateSheet.tsx
git commit -m "feat(crew): add isolated browser profiles, Teach Mode recording, secret takeover and PiP"
```

---

### Task 34 (`#16`): Full Voice Ecosystem (Hold-to-Talk Morph, Per-Teammate TTS Read-Aloud, Selection Speech & `/meet` Companion)

**Files:**
- Create: `desktop/src/features/teammates/model/crewSpeech.ts` (Web Speech / macOS `say` / configurable TTS provider adapter, per-teammate voice + rate preference, speech queue with pause/stop/skip)
- Create: `desktop/src/features/teammates/ui/VoiceRecordingMorph.tsx` (animated live audio-level waveform pill inside `VibeComposer` + Hold-to-Talk keybinding listener)
- Create: `desktop/src/features/teammates/ui/SpeakingBar.tsx` (compact floating playback bar with speed `1x/1.25x/1.5x/2x`, pause, stop)
- Modify: `desktop/src/features/teammates/ui/MessageMenu.tsx` & `CrewSelectionToolbar.tsx` (add `"Read aloud"` action)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (add per-teammate Voice picker in Profile tab)
- Modify: `desktop/src/features/teammates/model/crewComposerTokens.ts` (register `/meet <url>` slash command launching guided browser-call transcription companion with explicit participant-consent confirmation modal)
- Test: `desktop/src/features/teammates/model/crewSpeech.test.ts`

**Interfaces:**
- Produces: `speakTeammateMessage({ teammateId, text, voiceId, rate })`, `stopSpeaking()`, `VoiceRecordingMorph` (`phase: "idle" | "recording" | "transcribing"`).

- [ ] **Step 1: Write the failing test**
Test `crewSpeech` strips markdown code fences/URLs before TTS playback, respects per-teammate voice & rate, stops cleanly on `stopSpeaking()`, and `/meet https://meet.google.com/abc-defg-hij` triggers the consent confirmation state before joining.

- [ ] **Step 2: Run test to verify failure**
Run: `cd desktop && npx vitest run src/features/teammates/model/crewSpeech.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `crewSpeech.ts`, `VoiceRecordingMorph.tsx`, `SpeakingBar.tsx`, and wire into `ThreadPane`, `TeammateSheet`, and `CrewSelectionToolbar`**
  - Require explicit user consent dialog before `/meet` opens any call session and provide `/meet leave` immediate teardown.

- [ ] **Step 4: Run tests & typecheck**
Run: `cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates/model/crewSpeech.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src/features/teammates/model/crewSpeech.ts desktop/src/features/teammates/model/crewSpeech.test.ts desktop/src/features/teammates/ui/VoiceRecordingMorph.tsx desktop/src/features/teammates/ui/SpeakingBar.tsx desktop/src/features/teammates/ui/MessageMenu.tsx desktop/src/features/teammates/ui/CrewSelectionToolbar.tsx desktop/src/features/teammates/ui/TeammateSheet.tsx desktop/src/features/teammates/model/crewComposerTokens.ts
git commit -m "feat(crew): add VoiceRecordingMorph, per-teammate TTS Read-Aloud, SpeakingBar and /meet flow"
```

---

### Task 35 (`#19`): Per-Teammate MCP ACL, 1-Click OAuth MCP Catalog, Messaging Bridges, Password Vaults & Crew Local Scripts API

**Files:**
- Create: `desktop/src-tauri/src/teammates_mcp_acl.rs` (per-teammate MCP server allowlist + multi-account `#account-<id>` key isolation + local loopback OAuth proxy never exposing raw tokens to prompts)
- Create: `desktop/src-tauri/src/crew_local_api.rs` (`127.0.0.1` ephemeral-port HTTP automation API with `0600` bearer token file, strict `Origin`/`Host` rejection, per-hour rate limit, scoped message/watch/approval endpoints)
- Create: `desktop/src-tauri/src/crew_bridges.rs` (Slack, Discord, Telegram, WhatsApp webhook/bot adapter + 1Password `op` / Bitwarden `bw` secret-handle resolver that injects values into subprocess env without exposing plaintext in chat)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/ui/CrewIntegrationsModal.tsx` (Curated MCP Catalog, Per-Teammate MCP ACL checkboxes, Messaging Bridges setup, Password Manager connector, Local Scripts API toggle)
- Modify: `desktop/src/features/teammates/ui/TeammateSheet.tsx` (show allowed MCP servers list in Guardrails tab)
- Test: `desktop/src/features/teammates/ui/CrewIntegrationsModal.test.tsx` + Rust security tests in `teammates_mcp_acl.rs`, `crew_local_api.rs`, `crew_bridges.rs`

**Interfaces:**
- Security invariants (mandatory):
  1. `crew_local_api.rs` rejects any request with an `Origin` header or non-loopback `Host` BEFORE checking bearer token, and enforces `max_runs_per_hour` (default `30`).
  2. `teammates_mcp_acl.rs` filters MCP server injection per teammate at session boot (`allowed_teammate_ids: Option<Vec<String>>`).
  3. Password manager bridge resolves `op://...` / `bw://...` references only inside isolated tool execution env and registers every resolved secret for output redaction.

- [ ] **Step 1: Write failing Rust security & TS tests**
Write Rust tests asserting: (a) `crew_local_api` returns `403` when `Origin: https://evil.com` is sent even with valid token; (b) `teammates_mcp_acl` denies unassigned MCP servers to restricted teammates; (c) rate limiter blocks request #31 within 1 hour.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_mcp_acl && cargo test -p vibegrid --lib crew_local_api && cargo test -p vibegrid --lib crew_bridges`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_mcp_acl.rs`, `crew_local_api.rs`, `crew_bridges.rs`, and `CrewIntegrationsModal.tsx`**
  - Wire curated MCP catalog JSON with 1-click OAuth/key setup, per-teammate MCP toggles, Slack/Discord/Telegram/WhatsApp webhook+bot panels, 1Password/Bitwarden connector status, and Local Scripts API controls.

- [ ] **Step 4: Run Rust + TS tests**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_mcp_acl && cargo test -p vibegrid --lib crew_local_api && cargo test -p vibegrid --lib crew_bridges && npx tsc --noEmit && npx vitest run src/features/teammates/ui/CrewIntegrationsModal.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_mcp_acl.rs desktop/src-tauri/src/crew_local_api.rs desktop/src-tauri/src/crew_bridges.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/ui/CrewIntegrationsModal.tsx desktop/src/features/teammates/ui/CrewIntegrationsModal.test.tsx desktop/src/features/teammates/ui/TeammateSheet.tsx
git commit -m "feat(crew): add per-teammate MCP ACL, messaging bridges, vault connectors and Local Scripts API"
```

---

### Task 36 (`#20`): Built-In Crew Workspace Apps — Shared Tables, Crew Library/Storage & Agent Dashboards

**Files:**
- Create: `desktop/src-tauri/src/teammates_tables.rs` (structured SQLite tables created/edited jointly by teammates and humans, plus Crew artifacts storage scanner & retention cleanup)
- Modify: `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src/features/teammates/ui/CrewSharedTablesView.tsx` (inline cell editing, column types `text | number | status | date | teammate`, filter/sort, CSV/JSON export)
- Create: `desktop/src/features/teammates/ui/CrewLibraryView.tsx` (mosaic & list view of all teammate-generated screenshots, visual proofs, diffs, and artifacts + storage usage bar + retention auto-cleanup)
- Create: `desktop/src/features/teammates/ui/CrewDashboardsView.tsx` (pin & view sandboxed agent-built HTML/chart dashboards via `CrewVisualFrame` with manual/scheduled refresh)
- Modify: `desktop/src/features/teammates/ui/CrewHqView.tsx` & `TeammatesRail.tsx` (add quick sub-view tabs: `Overview | Tables | Library | Dashboards`)
- Test: `desktop/src/features/teammates/ui/CrewWorkspaceApps.test.tsx` + Rust unit test in `teammates_tables.rs`

**Interfaces:**
- SQLite tables: `crew_shared_tables (table_id TEXT PRIMARY KEY, name TEXT NOT NULL, schema_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`, `crew_shared_rows (row_id TEXT PRIMARY KEY, table_id TEXT NOT NULL, data_json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL)`, `crew_dashboards (dashboard_id TEXT PRIMARY KEY, title TEXT NOT NULL, html TEXT NOT NULL, owner_teammate_id TEXT NOT NULL, updated_at INTEGER NOT NULL)`.

- [ ] **Step 1: Write failing Rust & TS tests**
Test creating a `"Release Checklist"` shared table, inserting/updating/deleting rows, computing artifact storage breakdown bytes, and rendering `CrewSharedTablesView` + `CrewLibraryView` + `CrewDashboardsView`.

- [ ] **Step 2: Run tests to verify failure**
Run: `cd desktop && cargo test -p vibegrid --lib teammates_tables && npx vitest run src/features/teammates/ui/CrewWorkspaceApps.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `teammates_tables.rs`, `CrewSharedTablesView.tsx`, `CrewLibraryView.tsx`, `CrewDashboardsView.tsx`, and HQ sub-navigation**
  - Reuse `CrewVisualFrame` inside `CrewDashboardsView` so every agent dashboard is strictly sandboxed and auto-themed.

- [ ] **Step 4: Run Final End-to-End Verification Gate (Entire Repo)**
Run:
```bash
cd desktop && npx tsc --noEmit && npx vitest run src/features/teammates src/features/vibes src/app/hooks/useTeammateWorkspaceBridge.test.ts && npm run build && cargo test -p vibegrid-app --lib teammates && cargo test -p vibegrid --lib && cargo check -p vibegrid --tests
```
Expected: 0 TypeScript errors, 100% Vitest pass, clean Vite multi-entry production build, 0 Rust test failures, 0 Cargo warnings.

- [ ] **Step 5: Commit**
```bash
git add desktop/src-tauri/src/teammates_tables.rs desktop/src-tauri/src/lib.rs desktop/src/features/teammates/ui/CrewSharedTablesView.tsx desktop/src/features/teammates/ui/CrewLibraryView.tsx desktop/src/features/teammates/ui/CrewDashboardsView.tsx desktop/src/features/teammates/ui/CrewWorkspaceApps.test.tsx desktop/src/features/teammates/ui/CrewHqView.tsx desktop/src/features/teammates/ui/TeammatesRail.tsx
git commit -m "feat(crew): add Shared Tables, Crew Library/Storage manager and Agent Dashboards"
```

---

## Plan Self-Review Checklist

- [x] **100% 36/36 Coverage:** Every audit item `#1` through `#36` maps 1-to-1 to an explicit task in the Master Matrix and has concrete files, schemas, interfaces, tests, and verification commands.
- [x] **Zero Placeholders:** No `"TBD"`, `"TODO"`, or `"similar to above"`; every task is self-contained.
- [x] **Strays Mascots Protected:** Explicitly locked in Global Constraint #1 across all 36 tasks.
- [x] **Incremental Ship Safety:** Each of the 5 phases leaves `main` fully compiling, tested, and shippable (`tsc --noEmit` + `vitest` + `npm run build` + `cargo test`).
