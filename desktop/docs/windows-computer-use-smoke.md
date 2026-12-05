# Windows Computer Use smoke test and AIsa demo

This is a manual qualification procedure for the Windows backend, not a claim
that it has passed on Windows. It exercises the same `computer_*` tools an agent
uses, including the three native approval prompts. The existing
`native:proof:computer-use` example is macOS-only and is not this test.

## Setup

1. On an interactive Windows desktop, build and run this branch in VibeGrid
   with a working agent session and its Computer Use MCP tools/bridge. Use the
   project's usual Windows build prerequisites (`npm install`, Rust MSVC,
   WebView2, and `npm run build:windows` for a packaged build). A standalone
   bridge launched in an unrelated terminal does not have the session's bridge
   credentials; use the agent in the VibeGrid chat.
2. Open a fresh, non-elevated Notepad window with a distinctive title, such as
   `VibeGrid Windows smoke`, and a short, non-sensitive marker in its editor.
   Keep it visible and unminimized on the primary display. Close or cover other
   sensitive windows. Run VibeGrid at the same integrity level as Notepad.
3. Start a screen recording if preparing the submission. Show both the Notepad
   marker and the VibeGrid chat. Do not include bridge tokens or private data.

## Run and pass criteria

Paste this into the VibeGrid agent chat:

> Use Computer Use to list windows, capture the window titled “VibeGrid Windows
> smoke”, then pause so I can cover it with another window. After I say
> continue, focus that same window. Ask for each native approval; use
> the window ID, PID and executable identity returned by the list, never a
> guessed target. Do not click, type, press keys, scroll, or interact with any
> other window. Report each tool result and release the approvals afterwards.

Approve the listing, read, and control dialogs only when they name the expected
operation and target. The control approval covers more than focus; the prompt
above restricts this demo to focus. If the agent proposes additional actions,
stop it.

- **List:** `computer_windows` returns the distinctive Notepad title and a
  nonzero `target.windowId`, `target.pid`, and `target.bundleId` (the executable
  name on Windows). Record these fields from this run; do not reuse them later.
- **Capture:** `computer_observe` with those three values and `capture: true`
  returns an observation with `content.kind: "capture"`, positive dimensions,
  and nonempty `pngBase64`. Decode/view the returned PNG if the agent UI does
  not render it: it must visibly contain the distinctive Notepad marker, not a
  black, blank, stale, or unrelated window. An image payload alone is not a
  pass. Keep the raw payload out of public evidence.
- **Approved action:** arrange for another ordinary window to cover Notepad;
  tell the agent to continue. It should call `computer_act` with `action: "focus"`
  and the same target after the control approval. The receipt must say `effect: "dispatched"`,
  and a human must see that exact Notepad window come to the foreground. The
  receipt alone is not a pass: Windows can refuse foreground activation. The
  default post-action read is a capture; `observedAfter: true` means only that
  the read succeeded, not that focus was achieved. A screenshot of a window
  alone does not prove focus.
- **Cleanup:** confirm `computer_release` ran. If anything unexpected happens,
  stop the agent and use Control+Shift+Escape or the Computer Use kill switch in
  Settings → General. Re-arm only after reviewing the result.

If the agent cannot invoke the tools, cannot find the target, a dialog is
missing, the capture is wrong, or Notepad does not come forward, mark the step
**FAIL/BLOCKED** with the exact error or observation. Do not call a dispatch a
success. The agent may need to pause for you to arrange the covering window;
perform no other desktop interaction while an action is being dispatched.

## Submission evidence

Record: branch and commit, Windows version, build/run method, display scaling and
monitor layout, target application and integrity level, date, and PASS/FAIL for
each criterion above. A short demo can show the request, each approval, the
listed target, the actual decoded capture, the focus receipt and visible window
change, then release. Describe it as “approved window listing, capture and
focus on Windows” only after the recorded run passes. Avoid claiming Windows
accessibility-tree support, background input, or automatic effect verification.

## Code-review gaps to qualify separately

- Windows accessibility inspection is unsupported; use screenshots, not
  element IDs. The post-action read is a screenshot, and cannot prove the
  intended action happened. `PrintWindow` can return blank or stale content;
  inspect the decoded image. The capture code calls `GetDIBits` while the
  bitmap is selected into the DC, a Win32 contract concern if capture fails.
- The current backend checks foreground activation and target identity before
  input and bounds-checks pointer actions, but these protections have not been
  qualified on a Windows desktop. Input and focus changes are not atomic with
  those checks; another window can appear in the intervening interval.
- Pointer normalization uses virtual-screen dimensions without the Win32
  virtual-desktop input flag; multi-monitor pointer input needs qualification.
  DPI scaling, elevated targets, occlusion, minimized windows and the kill
  shortcut also need their own runtime tests. Enumeration requires a visible,
  titled top-level window and a readable process executable.
