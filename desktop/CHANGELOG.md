# VibeGrid Desktop changelog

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
