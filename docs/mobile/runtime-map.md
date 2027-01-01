# What owns what

The desktop owns every run, permission and transcript. The phone holds a view of them. This page names the owner of each operation so that new work does not create a second one.

## Path of a request

```text
Phone client (mobile/src/api)
  → Tailscale Serve, TLS
  → Rust gateway on 127.0.0.1 (desktop/src-tauri/src/mobile)
  → the window that registered as owner (owner.rs)
  → useMobileBridge.ts → dispatch.ts
  → the same handlers the desktop buttons call
```

A session keeps its ID and run ID when a phone reads it. [`ownership.test.ts`](../../desktop/src/features/mobile/ownership.test.ts) checks this, along with revisions while text streams.

## Owners

| Data or action | Owner | Notes |
|---|---|---|
| Live run and provider process | The window running the session | No second agent process is started for a phone |
| Pending requests and questions | The same window | A request answered on the desktop shows as resolved on the phone |
| Create, send, steer, stop, decide, answer, queue, fork, regenerate, compact, rename, archive, goals, checkpoints | `dispatch.ts`, `sessionActions.ts` | Offered only when the provider supports them. See `catalog.ts` |
| Files, search, Git, terminal, previews, uploads | Rust gateway | They reuse the desktop Git and process code and do not need a window |
| Devices, grants, receipts, audit | Rust gateway, its own SQLite file | No transcript is stored there |
| Event cursor | Rust gateway memory | Starts a new epoch after a restart |
| Unsent text, bookmarks, preferences | Phone | Encrypted. Never sent until the person acts |
| Device private key | Android Keystore | Can not leave the phone |

## Several windows

Each window registers with a number that changes every time it registers. The gateway routes an action to the window that runs the session, and ignores an answer from an older registration. If two windows show a session, only the one running it answers.

If no window is registered, reads that need one return `owner_unavailable` and every session action is refused. The phone shows the computer as unavailable. It never queues the action for later.

## One action, one effect

1. The phone makes an ID for the action and keeps it until the result is known.
2. The gateway records a receipt before it does anything.
3. The same ID with the same content returns the first result. The same ID with other content is refused.
4. If the answer is lost, the phone shows "Checking delivery" and asks for the receipt.
5. After a desktop restart, a receipt without a result becomes "unknown". Nothing is replayed.

## What each provider supports

The desktop works this out while it runs, in [`catalog.ts`](../../desktop/src/features/mobile/catalog.ts). Steer, fork, regenerate and compact depend on the provider. The phone hides an action that is missing from the list, and the desktop checks again when it arrives.

## Not proven yet

- A real turn seen from a phone on mobile data, compared with the desktop.
- A minimized desktop window on macOS, Windows and Linux. The bridge lives in the window, so if the system slows it down, answers slow down too. If that happens, the dispatcher has to move into Rust before release.
