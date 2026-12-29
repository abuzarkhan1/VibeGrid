# Crew implementation and verification

This checklist uses the audit IDs from the 36-point VibeBot plan. The four groups cover the 29 remaining areas. It records the combined behavior of existing code and this implementation. Automated coverage varies by row. The final section lists the verification boundary.

## 1. Core workflows

| ID | User-visible behavior | Important boundary |
| --- | --- | --- |
| 8 | Member tasks can be paused, resumed, stopped or reassigned. The queue shows resource holders. | A revision check protects reassignment. The original task ID, brief and worktree are retained. The previous worker is stopped and the new owner starts from the queue. No running process is migrated. |
| 11 | Backups can be reordered. A transient provider error can advance through up to four distinct backups. | Retry stops on cancellation or tool use. This avoids repeating actions that may have already run. |
| 12 | Queue or steer by teammate. Send now uses the queue steering action. Long foreground prompts can show a quick acknowledgment. | Steering depends on the running provider. |
| 13 | Watch settings include quiet runs, model override, consecutive failure tracking and webhook URL copy. | Repeated failures are flagged after three. Quiet markers are filtered from chat, unread counts and alerts. Webhook POST requires a local API token. |
| 9 | Due follow-ups are checked by the active sweep leader according to local cadence and notification settings. HQ can jump to a source message or fall back to the task. | Only sources carrying message IDs can open an exact message. The sweep does not start an extra paid turn. |
| 10 | Saved workflows support pan, zoom, minimap navigation, branch selection, approval, live node state and joining parallel paths. | Tests cover gate blocking, skipped branches, successful joins and duplicate sweeps. |
| 17 | Turn metrics, tool and wait spans feed the searchable waterfall and replay. | Estimates remain possible when a provider omits usage data. |

## 2. Interaction and interface

| ID | User-visible behavior |
| --- | --- |
| 7 | Side threads support reordering, working and unread indicators, archive, restore and model overrides. Side threads retain the parent teammate context and separate model choices. |
| 18 | Sandboxed visuals support interactive replies, HTML and embedded JSON copy, eligible raster images and a static visual backdrop including rendered canvases. Snapshots over 1,000,000 encoded characters are rejected. |
| 25 | The run dock checks active task and delegation card positions against the transcript viewport on scroll, resize and content changes. |
| 26 | War Room selections support personal and shared memory, sender or lead explanations, editable questions, copy and speech. |
| 28 | Rename folders inline, drag to reorder folders, assign teammates by drop or move them back to the ungrouped list. |
| 31 | Scroll fades update when panel content changes. Teammate notifications have individual event choices alongside existing level, sound and motion preferences. |
| 32 | Questions, task cards, approvals and settings use shared card styling. Hold confirmation protects channel archive, persistent shell rules and task actions. |
| 33 | The pending model popover explains the next turn. Quoted content has a removable composer preview. Collapsed content is inert on exit. |
| 34 | Crew shortcuts are editable in Crew and central Keybindings settings. Outside Crew they open the corresponding view. Next attention uses the rail’s waiting and unread state. |
| 35 | Explicit setting tags can focus supported sections and highlight the addressed watch by ID. |

## 3. Desktop

| ID | User-visible behavior |
| --- | --- |
| 1 | Chat and Crew share Auto, Notch and Pill preferences. On macOS, Notch can attach at the top of a display without a camera cutout. The optional idle indicator ignores clicks. |
| 2 | Drag to reorder teammates and channels. Right-click to pin. The shelf keeps the last four task completions observed by the Dock. Open or dismiss a task from the shelf. Auto-hide waits 900 ms after pointer exit. |
| 3 | Configurable Screen Ask shortcut, capture, crop, pen, redaction and dictation where available. |
| 4 | Channel pop-out from the sidebar, teammate windows and split conversations. |
| 5 | Tray counts, pause and resume watches, Keep Awake and quit guard. |
| 6 | Restore the last Crew route, sidebar width, inspector, matching side thread and split target. Narrow windows suppress the inspector and split during startup. The project rail owns width persistence. |
| 30 | Custom backdrop, palette loading, local JSON changes, theme reconciliation and theme sweep. |

## 4. Integrations

| ID | User-visible behavior | Important boundary |
| --- | --- | --- |
| 15 | Teach opens a temporary browser pane. Review, remove or add steps before saving. Existing login takeover and PiP controls remain available. | The recorder stores a user-provided start URL, site origins and structural selectors. It omits typed values. Fast page changes can discard pending clicks. Review redirects and dynamic selectors before replay. |
| 16 | Hold the microphone button or hold Space while it has focus. The macOS level meter uses the existing audio tap. After meeting consent, start or pause transcription and review the draft. | Captures microphone speech only. Headphone output is excluded. End notes or use `/meet leave` to stop listening. Close the external call in its browser. |
| 19 | Harness-specific MCP access, OAuth presets, bridge events, vault references and authenticated loopback API. | OAuth presets requiring an app registration still need connector configuration. Unsupported restricted providers fail closed. Bridge delivery requires configured accounts. |
| 20 | Shared tables include sorting and JSON export. Library and dashboard views expose artifacts, refresh controls and scheduled dashboard refresh. | Configured refreshes can consume provider usage. |
| 22 | Opt in per CLI to install missing supported binaries and update managed copies on launch. | Only versions in the bundled manifest with the existing verification checks are eligible. System installations are skipped by automatic updates. |

## Verification results for the 19 follow-up items

| Check | Result |
| --- | --- |
| Phase 1 · 8, 9, 11, 13, 25 | 298 frontend and 65 focused Rust tests passed. |
| Phase 2 · 26, 28, 31, 32, 33, 34, 35 | 301 frontend tests passed. |
| Phase 3 · 1, 2, 6 | 301 frontend and 6 Dynamic Island browser tests passed. |
| Phase 4 · 15, 16, 18, 22 | 306 frontend tests passed after correcting a TypeScript compatibility issue. |
| Final frontend regression | 1,139 tests across 148 files passed. Includes four-backup exhaustion and cancellation, managed install eligibility, Dock task opening, and dictation level events. |
| Desktop Rust library | 1,394 passed, 4 ignored, 0 failed. |
| App library teammate tests | 28 passed. |
| Browser tests | 10 passed in Chromium and WebKit. They cover simulated Island activity, exclusion of sensitive fields in Teach, and a static snapshot of a rendered canvas. |
| Builds and checks | Production web build, debug desktop binary, configured TypeScript checks and Git whitespace check passed. |

Phase counts overlap. The final regression counts supersede the earlier runs. The web build warned about CSS highlight pseudo-elements and large chunks. The excluded-Canvas bundle check was skipped because the build includes Canvas. Some frontend fixtures logged React act warnings and unavailable native file calls while passing.

### Limits of this run

The automated checks did not exercise real paid sessions, physical notch and multi-monitor placement, fullscreen Spaces, OS-level startup, live microphone or meeting capture, browser account sign-in, real vault credentials, external bridge delivery or downloading and running a new provider binary. No external messages were sent. The desktop build was a debug binary. No release package was signed or deployed.
