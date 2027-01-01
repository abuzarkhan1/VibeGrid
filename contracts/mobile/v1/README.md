# VibeGrid mobile wire contract, version 1

These JSON Schemas are the single source of operation and field names for the Android companion and the desktop gateway.

- `mobile/scripts/contracts.mjs` generates the TypeScript types and standalone validators. CI regenerates them and fails on a diff.
- `desktop/src-tauri/src/mobile/protocol.rs` implements the request side in Rust. `cargo test --lib mobile::protocol` runs every request fixture through it.
- `fixtures/valid` must be accepted and `fixtures/invalid` must be rejected by both implementations.

Rules:

- Requests are closed. An unknown field or action is rejected.
- Responses are open. A client ignores additional optional fields.
- An unknown major version is answered with HTTP 426.
- `answer.values` holds `questionId=optionId` for a chosen option and `questionId~text` for a typed answer.
- `expectedRevision` is specific to the target. It is the session `turnRevision` for chat actions, the pending ID for decisions and answers, the content hash for `save`, and the change list revision for Git actions.
