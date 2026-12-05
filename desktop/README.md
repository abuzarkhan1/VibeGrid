# VibeGrid Desktop

This directory contains the desktop application and its local host. Run the commands below from this directory.

## Layout

- `src/` — React application. `app/` owns the shell and orchestration; `features/` contains product domains; `shared/`, `platform/`, and `integrations/` hold reusable UI, native boundaries, and provider integrations.
- `src/features/vibes/` — persistent Vibe agents, their conversations, memory, and scheduled habits.
- `src-tauri/` — Tauri entry point, native commands, windows, platform integrations, and sidecars.
- `crates/app-core/` — `vibegrid-app-core`, shared Rust domain and service logic used by the native application.
- `crates/mobile-link/` — protocol code still used by desktop remote connectivity.
- `host/` — standalone host and its packaging tools.
- `tests/` — browser-level tests and fixtures. Unit tests also live alongside the code they exercise.
- `scripts/`, `public/`, and `vendor/` — build tools, static assets, and vendored native dependencies.
- `docs/` — desktop implementation and operational documentation.

`build/`, `dist/`, `target/`, and `node_modules/` are generated or installed locally.

## Development

- `npm ci` — install frontend dependencies.
- `npm run dev` — start the Vite development server.
- `npm run tauri -- dev` — run the desktop app with Tauri.
- `npm run build` — typecheck and build the frontend.
- `npm test` — run frontend unit tests.
- `cargo check -p vibegrid-app-core` — check the shared Rust crate.

Existing Vibe data and command contracts still contain legacy names. Treat these as persisted formats: migrate readers and writers together before changing them.
