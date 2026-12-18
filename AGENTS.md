<!-- vibegrid-browser:begin -->
## VibeGrid browser

This session drives the VibeGrid browser pane through the `browser_*` MCP
tools: `browser_status`, `browser_navigate`, `browser_back`,
`browser_forward`, `browser_reload`, `browser_snapshot`, `browser_click`,
`browser_hover`, `browser_type`, `browser_press`, `browser_select`,
`browser_scroll`, `browser_wait`, `browser_text` and `browser_screenshot`.

Prefer these tools over the editor's built-in browser. OpenCode's built-in
`tabs.*` tools report `[browser.disconnected]` here, because the pane
belongs to VibeGrid rather than to the editor's desktop app.

If the `browser_*` tools are missing from the tool list, run the same tools
through the sidecar:

```
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge status
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge navigate http://localhost:3000
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge snapshot
```

Snapshot before clicking: a ref from an older snapshot is rejected as
stale. Every call acts on the browser pane the user has open for this
session.

## VibeGrid Computer Use

The `computer_*` tools drive the desktop itself: `computer_status`,
`computer_windows`, `computer_observe`, `computer_act`, `computer_kill` and
`computer_release`. Nothing happens without the user answering a native
dialog: listing windows, reading one window and acting in one are approved
separately, every approval expires on its own, and the kill switch ends
them all.

- List windows first and observe the window you mean; never guess an id.
- Act by `elementId` from `computer_observe` whenever the control appears
there. Coordinates are for surfaces with no accessibility tree.
- Leave `delivery` at background. `foreground` raises the window over the
user's work and is for what they explicitly asked to watch.
- A receipt says `dispatched`, not verified. Read the verification, and
treat a window that did not change as a failed step.
- Ask before typing a credential, and decline the task if it turns into
reading one.

```
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge computer-windows
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge computer-observe 42 900 com.example.notes
/Users/abuzar/Desktop/VibeGrid-Desktop-OpenSource/desktop/target/debug/VibeGrid.app/Contents/MacOS/../../../vibegrid-bridge computer-act click 42 900 com.example.notes --element 7
```


## VibeGrid task list

When a request needs more than one step, call `todowrite` before you start
editing. Write 3-7 short, concrete items, keep exactly one item
`in_progress`, and mark each item `completed` as soon as it is done. Keep
the list current for the whole turn. Do not create a list for a single-step
request.
<!-- vibegrid-browser:end -->
