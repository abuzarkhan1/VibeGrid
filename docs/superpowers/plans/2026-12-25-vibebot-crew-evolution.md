# VibeBot (Crew) Full Evolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` or subagent-driven task execution to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade VibeGrid's Crew (VibeBot) from a strong messaging/delegation engine into a world-class, safe, and differentiated multi-agent desktop product across 3 cohesive phases (14 independently testable tasks).

**Architecture:** Extends the existing SQLite-backed Rust Crew state (`desktop/src-tauri/src/teammates*.rs` + `desktop/app/src/teammates/*.rs`) and React/TypeScript Crew UI (`desktop/src/features/teammates/**`) by reusing VibeGrid's existing battle-tested primitives (`useDictation`, `usePromptEnhance`, `useComposerSkills`, `removeWorktree`, `modelPricing`, `onCompactContext`, and `vibegrid-bridge` browser capture) while splitting new Rust logic into dedicated modules rather than growing the 6,171-line `teammates.rs` monolith.

**Tech Stack:** Rust (Tauri v2, `rusqlite`, `serde_json`, `vibegrid-app`), TypeScript + React 19 + Tailwind CSS v4 + Vitest (`happy-dom`) + Cargo unit tests.

## Global Constraints

- **DO NOT touch or alter the Strays mascots design:** `desktop/src/features/teammates/kit/straysFigure.tsx`, `straysWardrobe.tsx`, `mascotAvatars.ts`, and `Mascot.tsx` are strictly read-only.
- **No new monolith bloat:** Do NOT add new large subsystems into `desktop/src-tauri/src/teammates.rs` (already 6,171 lines); put new Rust commands and logic in focused sibling modules (`teammates_diff.rs`, `teammates_budget.rs`, `teammates_warroom.rs`, `teammates_playbooks.rs`, `teammates_packs.rs`) and wire them in `lib.rs`.
- **UI/Theme parity:** Every new component MUST follow VibeGrid's `Modal` (`px-5 pb-5 pt-1` / `.tm-dialog` `px-6`), `.tm-card` (`14px`), Glass theme (`html.theme-glass`), and Light theme (`html.theme-light`) rules, with zero unlayered focus-outline leaks.
- **Backward-compatible SQLite migrations:** All new tables/columns MUST use `CREATE TABLE IF NOT EXISTS` or guarded `ALTER TABLE ... ADD COLUMN` checks in `ensure_tables` so existing local databases upgrade cleanly with zero data loss.
- **Zero regressions:** Every task MUST end with passing Vitest tests, `npx tsc --noEmit`, and `cargo check -p vibegrid --tests` + `cargo test` for any Rust changes.

---

## Phase Summary & Task Index

### Phase 1: Core Power, Reliability & Super-Composer
- **Task 1:** Fail-Closed Worktree Safety & Automatic/Manual Worktree Cleanup (`teammates_diff.rs`, `worktreeLifecycle.ts`, `useTeammateWorkspaceBridge.ts`)
- **Task 2:** Task Inline Diff Summary, Diff Inspector Modal & One-Click Retry (`teammates_diff.rs`, `TaskDiffModal.tsx`, `TaskCard.tsx`, `TaskPane.tsx`)
- **Task 3:** Crew Super-Composer (`@Teammate`, `@File`, `/Skill`, Dictation, Prompt Enhance, Context Compact) (`crewComposerTokens.ts`, `CrewComposerOverlay.tsx`, `VibeComposer.tsx`, `ThreadPane.tsx`)
- **Task 4:** Structured Memory UI, One-Click "Remember This" & Shared Crew Brain (`CREW_MEMORY.md`) (`memoryEntries.ts`, `MessageMenu.tsx`, `TeammateInfoPanel.tsx`, `teammateContextBuilder.ts`)
- **Task 5:** Event-Driven Supervisor Wakeups (`teammates_supervisor.rs`, `teammateOutboxRuntime.ts`)

### Phase 2: Mission Control HQ, Spend Guardrails & Navigation
- **Task 6:** Per-Teammate Token/Cost Ledger, Spend Analytics & Daily Budget Caps (`teammates_budget.rs`, `teammateSpend.ts`, `TeammateInfoPanel.tsx`, `TeammateSheet.tsx`)
- **Task 7:** Crew Mission Control / HQ Dashboard (`CrewHqView.tsx`, `TeammatesPage.tsx`, `TeammatesRail.tsx`)
- **Task 8:** Rail Quick Search, Unread Counts & Drag-to-Reorder Pinned Tiles (`railOrder.ts`, `TeammatesRail.tsx`)
- **Task 9:** Expanded Role Presets & Shareable Crew Packs (`.vibegrid-crew.json`) (`teammates_packs.rs`, `templates.ts`, `CrewPacksModal.tsx`)

### Phase 3: War-Room, Playbooks, Visual Proof, Rich Watches & Hard Guardrails
- **Task 10:** Group War-Room (`#crew`) Multi-Agent Channel (`warRoom.ts`, `CrewWarRoom.tsx`, `teammates.rs`)
- **Task 11:** Visual Playbook Pipelines (`playbooks.ts`, `PlaybookRunnerModal.tsx`)
- **Task 12:** Richer Watch Triggers (`pr-comments`, `ci-failure`, `file-pattern`, `daily-digest`) + Dry-Run "Test Watch Now" (`watch_gate.rs`, `teammates_supervisor.rs`, `TeammateSheet.tsx`)
- **Task 13:** Hard Per-Teammate Capability Matrix & Path-Scope Enforcement (`capabilityGuard.ts`, `teammates_budget.rs`, `approvalRulesRuntime.ts`, `TeammateSheet.tsx`)
- **Task 14:** Automated Visual Proof Screenshots on UI/QA Tasks (`visualProof.ts`, `teammateWorkerRuntime.ts`, `TaskCard.tsx`, `TaskPane.tsx`)

*(Full detailed step-by-step TDD specifications and code templates are stored in the active conversation plan artifact `vibebot-crew-evolution-plan.md`.)*
