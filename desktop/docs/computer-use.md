# Computer Use

Computer Use lets an agent in a chat act on the desktop outside VibeGrid: read a
window, click a control, type into a field. macOS is the reference backend;
Windows and Linux ship their own native backends (`computer_use_windows.rs`,
`computer_use_linux.rs`).

Ground rules, in the order they protect you:

- **Nothing happens without you.** Listing, reading one window, and acting in
  one are approved separately. An approval expires on its own (3 minutes to act,
  5 to read a listing) and holds an action budget. Tickets capture the current
  release epoch before a dialog opens; `computer_release` invalidates pending
  dialogs/tickets and listing consent for that agent session, so a late dialog
  response cannot redeem an old approval.
- **The kill switch ends active approvals.** When global-shortcut registration
  succeeds, pressing ⌘⇧Esc (Control + Shift + Escape on Windows and Linux) in
  another app engages it. Registration can fail without stopping the feature;
  status exposes `killShortcutRegistered`, and Settings → General → Computer Use
  always provides the switch. `computer_kill` does not depend on registration.
  Re-arming needs a second confirmation, and existing approvals stay revoked.
- **Password managers and OS security prompts are refused, with no override.**
  No consent flow, no per-app allowlist and no tool flag can reach them, because
  the refusal happens while the grant is minted. The list and the matching live
  in `crates/app-core/src/computer_use.rs` (`DENYLIST_IDS`,
  `DENYLIST_PREFIXES`, `deny_reason`): 1Password, AgileBits, LastPass, Bitwarden,
  KeePassXC, Apple Passwords and Keychain Access, System Settings, SecurityAgent,
  Consent UI and the polkit/GNOME keyring prompts. A denied window is not
  returned by listing, and a target that names one answers `protected_window`.
- **VibeGrid is never a target.** Its own windows are refused by pid and by
  bundle id, so an agent cannot drive the app that is asking it.

## What an agent gets

The tools ride the same authenticated loopback as `browser_*`, so one MCP
server serves both families and the bearer token is minted per session.

| Tool | What it does | Approval |
| --- | --- | --- |
| `computer_status` | Platform, permissions, live approvals | none |
| `computer_windows` | Window ids, apps, sizes | once per session, 5 min |
| `computer_observe` | One window: a PNG, plus its controls with element ids when `capture: false` | read, per window |
| `computer_act` | Click, double-click, move, drag, type, key, scroll, focus | act, per window |
| `computer_kill` | Ends every approval | none |
| `computer_release` | Drops this session's approvals | none |

The CLI form, for a harness with no MCP registration:

```bash
vibegrid-bridge computer-windows
vibegrid-bridge computer-observe 42 900 com.example.notes
vibegrid-bridge computer-act click 42 900 com.example.notes --element 7
vibegrid-bridge computer-act type 42 900 com.example.notes --element 12 --text "hello"
vibegrid-bridge computer-act key 42 900 com.example.notes --key enter
vibegrid-bridge computer-act click 42 900 com.example.notes --delivery foreground
```

`computer-act` accepts `--delivery foreground|background` or the equivalent
`--foreground` switch, but rejects both together. Unknown or duplicate flags and
missing values fail before dispatch instead of silently changing the request.

## Elements before coordinates

`computer_observe` returns the window's accessibility tree as addressable
controls: `id`, `role`, `title`, `value`, `description`, `bounds`, `enabled`. An
action that names one of those ids is performed by the app itself (`AXPress`, or
`AXValue` for a field), which is why it lands on the control rather than on
whatever pixel happens to be there now. On macOS that semantic action also works
while the window stays in the background. Explicit `foreground` element actions
first pass through the same exact-window focus gate as coordinate actions.

Coordinates still work, and are the only route into a surface with no
accessibility tree. Both are revalidated against the live window after native
queueing and before anything is posted.

Element ids belong to the window they came from and to the inspection that
returned them: a second `computer_observe` of the same window replaces them, and
a failed reinspection invalidates the previous ids before it starts. A stale id
is `element_not_found` rather than a guess. Before every AX mutation, the live
element is asked which window it belongs to and must still name the approved
window. Focusing an element uses `AXFocused`; it does not claim that every
application interprets focus as a particular user-visible selection. A semantic
double-click repeats that live-window check and authorization check for each
press.

## Background by default

On macOS, `delivery` defaults to `background`: input is posted to the target's
process, so the user's focus, their front window and their Space do not move.
Background pointer movement is PID-targeted and does not warp the global cursor.
`delivery: "foreground"` raises the window first, requires `FocusWindow`, and is
for what the user asked to watch; validation checks the exact frontmost
CoreGraphics window id, not only the frontmost application. App activation is
accepted only when it makes that exact window current; otherwise an exact AX
raise is attempted when available, and focus fails closed without title or
bounds guessing. Focus is restored on a best-effort basis.
Windows and Linux have one system-wide input pipeline, so they must focus the
target before injection even when the request says `background`; their grants
must therefore include `FocusWindow` for every action. Immediately before each
pointer injection, including every drag step and scroll notch, they also query
which window is under the point and accept only the target or one of its child
windows. An overlapping unapproved window refuses the action instead of
receiving the click, move, drag or wheel event.

## Receipts are honest

A mutating call answers `effect: "dispatched"` — never "succeeded". With
`verify` on (the default) the agent separately requests read approval. The
response keeps the mutation receipt even if that read fails: `observedAfter` is
a boolean, the fresh inspection is under `verification`, and a read failure is
under `verificationError`. With verification off, `verification` is `null`.
Default verification uses `inspect` on macOS, `capture` on Windows, and
`observe` on Linux or an unrecognized platform. Each read is a fresh request
with its own approval. A failed read leaves the dispatched mutation receipt
intact under `verificationError`; the read is evidence for the agent to compare
with what it expected, not proof that the intended effect occurred.

Every action is correlated with its grant and action id in the host audit log;
Settings shows live grants and their remaining budgets, not the audit log. The
audit holds the action, target and outcome, never typed text.

## Platforms

| Platform | List | Capture | Inspect (elements) | Act | Notes |
| --- | --- | --- | --- | --- | --- |
| macOS | yes | yes | yes (`AXPress`, `AXValue`) | yes | Background delivery by default |
| Windows | yes | yes (`PrintWindow`) | no | yes (`SendInput`) | One system input pipeline, so an action brings its window forward |
| Linux (X11) | yes | no | no | yes (`XTest`) | Keyboard input follows focus, so the target is raised first; pointer bounds/focus/identity and the window under the point are refreshed before each injection |

Windows and Linux refuse `inspect` instead of answering an empty tree, so an
agent there works from a screenshot (Windows) or from the window list and
coordinates (Linux). Native Wayland sessions are unsupported because the backend
has no compositor-approved input injection; an Xwayland session without a usable
X display also reports Computer Use as unsupported.

## Permissions

| Grant | Needed for |
| --- | --- |
| Accessibility | Reading controls and delivering input (macOS) |
| Screen Recording | Screenshots (macOS) |

Windows needs no per-application grant; a window elevated above VibeGrid is
refused by the operating system (UIPI) and reported as a failed dispatch. X11
lets a client inject input without a grant.

Missing Accessibility refuses input; missing Screen Recording only removes
images.

## Limits worth knowing

- A macOS accessibility inspection records at most 200 controls inside a 2.5 s
  caller budget. Each string field is limited to 16 KiB of UTF-8 bytes; the
  aggregate serialized elements are limited to 256 KiB, including JSON escaping
  and id growth; and window search examines at most 512 candidates under the
  same deadline. A truncated tree, exhausted bound or timeout refuses with an
  error instead of returning a partial tree as success. Only one detached AX
  worker may be active process-wide; the operating-system call itself cannot be
  cancelled and may finish later. Detached AX workers, macOS main-thread workers
  and Windows `PrintWindow` workers retain a process-wide native-work lease after
  the caller times out, so later work cannot overlap the native call. Lease and
  main-thread queue waits count against the caller's existing deadline. Native
  action work also has a 12 s caller timeout and a process-wide main-thread gate.
  Windows `PrintWindow` has the same non-cancellable-worker limitation.
- Kill invalidates queued work immediately, but it cannot atomically undo a
  focus change that the operating system already committed. Windows and Linux
  hit-test immediately before pointer injection, but no OS API provides an
  atomic hit-test-plus-inject transaction; another window can still appear in
  the narrow interval between those two operations.
- Element action is unavailable where the app exposes no accessibility element
  for its window: `computer_observe` reports that rather than inventing an empty
  tree.
- The window-id bridge uses `_AXUIElementGetWindow`, a private symbol. If macOS
  stops resolving it, inspection refuses instead of guessing.
- Linux reads the owning pid from `_NET_WM_PID`, which an X11 client supplies.
  Live pid, executable and window-id checks reject later identity changes, but
  they do not independently authenticate that initial property against the X
  server's resource owner. A malicious X client can therefore forge this initial
  attribution. PID/window ids on every platform are also not bound to process
  start time; live identity checks reduce, but cannot eliminate, reuse races.
- Captures use a unique `0700` workspace and remove it on normal return. Reads
  are bounded to 10 MiB compressed data; protected-window inspection rejects
  invalid PNGs and dimensions above 16,384 per side, 16,777,216 total pixels or
  64 MiB decoder allocation before decoding. Target identity is checked again
  after capture. A process crash or forced kill can still leave a capture file.
- Runtime qualification needs a signed build on a real desktop: the review
  checklist is `src-tauri/src/computer_use_runtime_proof.rs`, which exercises
  native approval, grant redemption, Settings revocation, stale/revoked replay,
  focus, observe, capture, inspect, element press, background delivery, kill and
  re-arm. That proof runs on macOS only.
- The Windows and Linux backends compile and are unit-tested for their pure
  parts, but have not been driven on a real Windows or Linux desktop in this
  build. Treat them as unqualified until equivalent Tauri Computer Use runtime
  proofs are run on those hosts.

For a focused Windows qualification and AIsa recording procedure, see
[Windows Computer Use smoke test](windows-computer-use-smoke.md).
