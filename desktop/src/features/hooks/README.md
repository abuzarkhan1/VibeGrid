# Workspace hooks

Workspace hooks run user-configured shell commands on VibeGrid lifecycle
events. They are dispatched centrally from the shared harness event seam, so
every provider (`claude`, `codex`, `cursor`, `grok`, `opencode`, `kimi`, ...)
fires the same hooks without provider-specific code.

## Configuration paths

- **Workspace file:** `<workspace-root>/.vibegrid/hooks.json`. Managed from
  **Settings -> Hooks** in the app or edited directly. Workspace hooks only run
  after **Trust workspace hooks file** is enabled in Settings.
- **App settings:** `localStorage["vibegrid.hooks"]` holds the master
  `enabled` switch, `trustWorkspaceConfig`, and optional app-level `hooks`
  (`{ "enabled": boolean, "trustWorkspaceConfig": boolean, "hooks": [...] }`).
  App hooks run in every workspace once the master switch is on.

## JSON schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["version", "hooks"],
  "properties": {
    "version": { "const": 1 },
    "hooks": {
      "type": "array",
      "maxItems": 100,
      "items": {
        "type": "object",
        "required": ["id", "event", "command"],
        "properties": {
          "id": { "type": "string", "minLength": 1, "maxLength": 100 },
          "event": {
            "enum": [
              "session.start",
              "turn.before",
              "turn.after",
              "tool.request",
              "session.end"
            ]
          },
          "command": { "type": "string", "minLength": 1, "maxLength": 8000 },
          "matcher": { "type": "string" },
          "timeoutMs": { "type": "integer", "minimum": 50, "maximum": 60000 },
          "mode": { "enum": ["observe", "gate"] },
          "onFailure": { "enum": ["continue", "block"] },
          "enabled": { "type": "boolean" }
        }
      }
    }
  }
}
```

Defaults: `timeoutMs` 5000, `mode` `"observe"`, `onFailure` `"continue"`,
`enabled` true. Hook ids must be unique within a file. Hooks run sequentially
in declaration order (workspace hooks in file order, then app hooks; a
workspace hook id shadows an app hook with the same id). A timeout outside
50-60000 ms is rejected by the config validator and clamped by the runner.

### Matcher

`matcher` is optional. Omitted or `*` matches every event. Otherwise it is a
case-insensitive glob (`*` matches any run of characters, `?` matches one
character); `|` separates alternatives (for example `edit|write`). For
`tool.request`, targets are the tool kind, title, call id, affected paths, and
preview path/query. For other events, the event name is the target.

## Lifecycle events

| Event | Fired when | Gate veto enforced? |
| --- | --- | --- |
| `session.start` | Harness emits `session.started` | No (observe only) |
| `turn.before` | A provider turn is submitted, before the harness is called | Yes: blocks submission; supports prompt modify |
| `turn.after` | A turn settles (completed, failed, or cancelled) | No (observe only) |
| `tool.request` | Harness emits `tool.started` (`data.phase = "started"`) or `approval.requested` (`data.phase = "approval"`) | Only for `phase = "approval"`: denies the pending approval |
| `session.end` | Harness emits `session.ended` | No (observe only) |

`tool.started` hooks are observation-only because the provider has already
started the tool; gate decisions there are logged, not enforced. Gate vetoes on
`approval.requested` automatically answer the approval with `deny` and add a
status line to the session.

Hooks never run in isolated internal text-prompt runs (session titles, commit
messages, PR text, diff review, and VibeGrid-owned compaction prompts): those
calls use the text-prompt runner and do not pass through the workspace
turn/event seam. VibeGrid-native slash commands also skip `turn.before`.

## Execution contract

Each matching hook receives:

- **Working directory:** the workspace root (or the session worktree when one
  is assigned).
- **Environment variables:** `VIBEGRID_HOOK_EVENT`, `VIBEGRID_HOOK_ID`,
  `VIBEGRID_HOOK_WORKSPACE`, `VIBEGRID_HOOK_CWD`, and when known
  `VIBEGRID_HOOK_SESSION_ID`, `VIBEGRID_HOOK_PROVIDER`,
  `VIBEGRID_HOOK_TURN_ID`.
- **stdin:** the JSON payload:

```json
{
  "event": "tool.request",
  "hookId": "freeze-writes",
  "workspace": "/repo",
  "cwd": "/repo",
  "sessionId": "session-1",
  "provider": "claude",
  "turnId": "turn-1",
  "timestamp": 1760000000000,
  "data": { "phase": "approval", "requestId": 7, "title": "Write file", "kind": "edit" }
}
```

The command runs through `sh -c` (macOS/Linux) or `cmd /C` (Windows) with
captured stdout/stderr (capped at 64 KiB each) and a hard timeout. A timed-out
child process group is killed.

## Failure policy and gate semantics

- **Observe mode (default):** hooks never block, modify, or fail a turn. Any
  non-zero exit, timeout, spawn error, or malformed decision is recorded in
  **Recent hook errors** in Settings and the turn continues.
- **Gate mode:** `mode: "gate"` opts into veto/modify semantics:
  - Exit code `2` vetoes the action. The reason is stderr, or a JSON decision's
    `reason`.
  - Exit code `0` with a JSON object on stdout can decide:
    - `{ "decision": "deny", "reason": "..." }` - veto.
    - `{ "decision": "allow" }` - continue.
    - `{ "decision": "modify", "promptSuffix": "...", "reason": "..." }` -
      append `promptSuffix` to the provider prompt. Only honored for
      `turn.before`; ignored elsewhere.
  - `onFailure: "block"` makes timeouts, spawn errors, and other non-zero exits
    veto as well. The default `onFailure: "continue"` logs the error and lets
    the action proceed, so hooks never block a turn unless explicitly
    configured to.
  - The first veto stops later hooks for that event. Multiple `modify`
    decisions concatenate in order.

## Security

- Only commands written by the user in the workspace file or app settings are
  executed; there is no remote or model-authored hook source.
- The master **Enable hooks** switch disables all hooks. Workspace file hooks
  are ignored until **Trust workspace hooks file** is turned on.
- Hook output is never interpreted as a shell command; gate decisions are
  parsed as JSON only.
- Commands run with the user's normal OS permissions in the workspace cwd;
  VibeGrid does not elevate privileges or bypass its own sandbox flags.
