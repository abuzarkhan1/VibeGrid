# Alysis Code × VibeGrid ACP integration — implementation notes

Status: initial working implementation (core connection layer + provider wiring).
Date: 2026-12-20

## What was built

Alysis Code is registered as a first-class ACP harness (`alysis`) using VibeGrid's
existing generic ACP layer. No protocol translation was needed: `alysis acp` is a
native ACP v1 agent over stdio.

### Rust / Tauri

- `desktop/app/src/provider/kind.rs` — `Kind::Alysis` added to `Kind::ALL` (now 15),
  id `alysis`, label `Alysis Code`, binary `alysis`, install hint `pipx install alysis-code`.
  `is_acp()` is true (default branch), so the generic ACP lifecycle covers it.
- `desktop/app/src/provider/acp.rs` — `configure()` falls through to the default
  `command.arg("acp")`, so the spawn is `alysis acp`. `acp_options()` maps:
  - planning / `ReadOnly` → `read_only` (fail-closed if not advertised; never escalates to `auto`)
  - `FullAccess` (non-planning) → `auto` (only if advertised)
  - everything else → `default`
  - permission handling: VibeGrid `Auto` mode does not auto-approve Alysis tool calls
    (Alysis stays in `default` mode and prompts for permission); `AutoAcceptEdits`
    auto-approves only `kind: "edit"` calls client-side while other calls prompt;
    `FullAccess` selects Alysis `auto` mode and allows all requests.
  - adds probe/initialize/configure timeouts, `session/load` fallback, `stopReason` checks, `configOptions` current-model extraction, and broad-workspace error guidance.
- `desktop/app/src/provider.rs` / `kind.rs` / `discovery.rs` / `accounts/login.rs` — ephemeral empty probe dir for Rust `catalog_for`, pipx/uv `install_dirs`, `--help`/marker binary identity verification, and `login`/`logout` auth commands.
- `desktop/src-tauri/src/harness.rs` — `harness_resolve_alysis` (with `is_alysis_agent` identity verification across PATH and pipx/uv locations), `harness_probe_dir` (idempotent user-cache probe directory), process argv token `alysis`, default resolver arm, configured-binary name `alysis`.
- `desktop/src-tauri/src/lib.rs` — command registered.
- `desktop/src-tauri/src/crash_report.rs` — provider allow-list extended.
- `desktop/app/src/remote/protocol.rs` — `supported_providers()` includes `alysis`.

### TypeScript

- `desktop/src/integrations/harness/providers/alysis/`
  - `alysis.ts` — `createAcpHarness({ id: "alysis", label: "Alysis Code", authHelp, errorHelp, resolveBinary, modeId, planModeId: "read_only", supportsResume: false, initializeTimeoutMs: 20_000, additionalFolderArgs: "before", clientCapabilitiesMeta: { alysis: { aiSources: true } } })` (additional folders remain gated off in `providerParity.ts` with `additionalFolders: false` until verified end-to-end)
  - `alysisAdapter.ts` — `HarnessAdapter`, `canSteer: false`, registered in `register.ts`
  - `alysisProtocol.ts` — mode mapping (fail-closed planning), broad-workspace matcher, grouped `aiSources` model discovery, offline plan-stub detection, shared ACP re-exports
  - `alysisCatalog.ts` — `initialize` (20s timeout, `_meta.alysis.aiSources: true`) → `session/new` (25s timeout) model probe via idempotent `probeHarnessDir("alysis")` with broad-workspace fallback, degraded stub filtering (returns `[]` so it is not cached), and stderr diagnostics
  - `alysisProtocol.test.ts` & `alysisCatalog.test.ts` — mode/model/grouped-source/permission/stream/catalog probe tests
- `desktop/host/` — wired `alysis` into `process.ts`, `providers.ts`, `server.ts`, and `child-backend.ts` (`harness_probe_dir`).
- `desktop/src/assets/providers/alysis.svg` — provider icon.
- Wiring: `session.ts` (`HarnessId`, `HARNESSES`, labels), `models.ts` (default model,
  order), `connections/model/protocol.ts` (`REMOTE_PROVIDERS`),
  `providerCliProfiles.ts`, `providerParity.ts` (seeded fork, no steering, no accounts),
  `providerCapabilities.ts`, `telemetry.ts`, `availability.ts`, `availabilityState.ts`,
  `child.ts` (`resolveAlysisBinary`), `auth.ts` (`LOGIN_RESOLVERS.alysis` → `resolveAlysisBinary`,
  shared login dedupe/timeout), `authSupport.ts` (`alysis login`), `launchFlags.ts`
  (launch hint + sandbox capability rows), `HarnessIcon.tsx`.
- Tests updated for the new provider: `providerParity.test.ts`, `fork.test.ts`,
  `acpProtocolReuse.test.ts`, `newAcpProviders.test.ts`, `ModelPicker.test.ts`
  (model picker flyout height is bounded to 360px with a scrollable provider rail).

## Verification run

- `npx tsc --noEmit` — clean for new code (4 pre-existing errors in `src/features/themes/`).
- `npx tsc --noEmit -p tsconfig.test.json` — clean.
- `npx vitest run src/features/providers src/integrations/harness src/features/sessions/model ...`
  — 202 files, 2865 tests passed, 27 skipped.
- `cargo check --workspace --locked` — clean.
- `cargo test -p vibegrid-app --locked` — 1555 passed, 0 failed.
- `cargo test --workspace --locked` — 1242 passed, 2 failed; both failures
  (`checkpoint::turn::tests::undo_after_a_merge_leaves_the_incoming_files_alone`,
  `crash_report::tests::policy_rejects_expired_replayed_and_unknown_switches`) pass when
  run individually and are unrelated to this change (timing-sensitive under parallel load).
- `node scripts/lint-comments.mjs` — 15 pre-existing disallowed comments in unrelated files;
  none in the Alysis files.
- `cargo fmt --all -- --check` — only pre-existing diffs in `src-tauri/src/lib.rs`
  (module ordering); the Alysis test formatting was fixed.

## Assumptions and gaps

1. **Binary name and install layout.** Assumed `alysis` on PATH plus pipx/uv locations
   (`~/.local/bin/alysis`, `~/.local/pipx/venvs/alysis-code/bin/alysis`). Windows
   `alysis.exe` is covered, but the exact installer PATH location was not verified on Windows.
2. **No `authMethods`.** `alysis acp` uses the machine's existing `alysis login`; the
   `Authenticate` stage is skipped and failures surface as an `authHelp` message.
3. **No `session/resume`.** Only `session/load` is documented; `supportsResume: false`
   skips `session/resume` and goes straight to `session/load`, falling back to
   `session/new` if the session is gone.
4. **Mode mapping.** Alysis has `default` / `auto` / `read_only` and no `plan` mode.
   Planning/read-only maps to `read_only` (fail-closed if not advertised); VibeGrid
   `Auto` and `AutoAcceptEdits` stay on Alysis `default` mode (`Auto` still prompts for
   approvals, `AutoAcceptEdits` auto-approves edit-kind calls client-side);
   `FullAccess` uses Alysis `auto` when advertised.
5. **No steering / structured questions.** No mid-turn steer method is documented, so
   `canSteer: false`; `respondQuestion` is wired to the generic no-op path.
6. **Model selection.** Advertises `clientCapabilities._meta.alysis.aiSources: true`
   during `initialize` in both TS and Rust so `session/new` returns all connected AI
   sources (Alysis plan plus connected accounts and API-key profiles) with display names
   and supports `session/set_config_option` for plan picks (`auto`, `maxi`, `<model>`)
   and `<profile>::<model>` picks. TS probe timeouts are 20s for `initialize` and 25s for
   `session/new` (covering Alysis's 12s gateway read window); `sendTurn` also uses the 20s
   initialize timeout via `initializeTimeoutMs`. Rust uses 20s for initialize/configure
   and 30s for probe stages. A degraded offline plan-only response
   is never cached: TS returns `[]` (leaving any previous catalog in place so a live
   refresh can retry), while Rust returns an explicit `plan-only model catalog; retry
   once AI sources are reachable` error before the cache insert.
7. **MCP servers.** VibeGrid mounts browser/canvas MCP servers via `session/new`
   `mcpServers` (stdio). Alysis supports stdio + HTTP, no SSE; its tool budget
   (64 tools / 120k schema chars by default) may push extra tools behind `tool_search`.
8. **Sandbox.** Alysis sandboxes shell commands; strict mode refuses when no backend is
   available. Not surfaced in VibeGrid UI beyond the generic error path; users may need
   `alysis sandbox setup` / `alysis sandbox doctor --smoke`.
9. **Accounts/profiles.** Not enabled: no verified profile-directory env override for
   Alysis, so `accounts: false`, `accountProfiles: false`.
10. **Live verification (2026-12-20).** `alysis` 0.18.6 installed at
    `~/.local/bin/alysis` (uv tool). Verified against the real `alysis acp` process:
    - `initialize` → protocolVersion 1, `authMethods: []`, `loadSession: true`,
      `promptCapabilities.image: true`, `mcpCapabilities.http: true`.
    - `session/new` in a project folder → sessionId, modes `default` / `auto` /
      `read_only`, `configOptions` with `mode` and `model` (12 models).
    - `session/set_mode` → `read_only`, then `session/prompt` → `stopReason: end_turn`
      with `agent_message_chunk` + `usage_update` notifications.
    - **Broad-workspace guard:** `session/new` refuses `~` and `/tmp` with
      `-32603 "home directory is a broad workspace"` / `"plain directory has many
      top-level entries"`. The `--allow-broad-workspace` flag suggested by the error
      does not exist on `alysis acp` (help lists only `--help`), and no env override
      worked. A subfolder inside `~` or an empty temp dir works.
      Mitigations in this integration: the catalog probe runs in an idempotent backend
      probe directory (`harness_probe_dir` under the app cache / host state dir in TS/host,
      and an ephemeral temp dir in Rust `catalog_for`), and a session opened in `~` or a
      large plain folder gets a clear `errorHelp` message telling the user to open a
      project folder.
    - `session/resume` is skipped via `supportsResume: false` so reconnects use
      `session/load` directly.
