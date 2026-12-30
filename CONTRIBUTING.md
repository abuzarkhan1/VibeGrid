# Contributing to VibeGrid

Thanks for helping improve VibeGrid. This guide covers the desktop repository; the website and administration services are maintained separately.

## Before you start

For a bug, describe what happened, what you expected, your operating system, and steps to reproduce. For a larger change, open an issue to discuss the approach before investing in an implementation. Remove credentials, personal data, and private project content from logs and screenshots.

## Set up your environment

Install Git, Node.js 20 with npm, the stable Rust toolchain, and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian-based Linux systems, the repository also provides `npm run setup:linux:deb`; review the script before running it.

Fork and clone the repository, then create a branch:

```bash
git clone https://github.com/YOUR_USERNAME/VibeGrid-Desktop.git
cd VibeGrid-Desktop
git switch -c your-branch-name
cd desktop
npm ci
npm run tauri -- dev
```

Install and sign in to any agent CLI you need to exercise separately. The app does not install provider accounts for you.

## Make and check changes

Keep changes focused and add or update tests where they cover meaningful behavior. Run the checks relevant to your change from `desktop/`:

```bash
npm test                   # frontend unit tests
npx tsc --noEmit            # frontend typecheck
npm run typecheck:tests    # test typecheck
cargo fmt --all -- --check
cargo test -p vibegrid-app
```

For broader coverage, `npm run check` runs the project's web and Rust checks. `npm run test:host` covers the local host. Browser tests use `npm run test:browser` and require Playwright's browser dependencies. Native and platform-specific changes should also be tested on the affected operating system when possible.

The Design Canvas agent end-to-end check is env-gated and lives outside the default browser suite. It builds and starts the loopback canvas bridge fixture (`app/examples/canvas_bridge_fixture.rs`), speaks MCP JSON-RPC through the real stdio server and drives the real editor in Chromium, so it needs no signed-in provider, credentials, or paid requests. Run it from `desktop/`:

```bash
VIBEGRID_CANVAS_E2E=1 npm run test:e2e
```

The fixture binds its own loopback ports (Vite on 1436 and an ephemeral bridge port) and terminates its child process when the test finishes; it never connects to a running app instance. Set `VIBEGRID_CANVAS_FIXTURE_BIN` to reuse a prebuilt `canvas_bridge_fixture` binary instead of building it on first run. Without `VIBEGRID_CANVAS_E2E=1` the spec is skipped.

Design Canvas has its own browser suites and budgets, all run from `desktop/`:

```bash
npx playwright test tests/browser/canvas-*.spec.ts      # editor, inspector, comments, export, tokens, turn cards, feature flag
npx playwright test tests/browser/accessibility.spec.ts -g "Design Canvas"
npx playwright test tests/browser/canvas-performance.spec.ts
cargo test -p vibegrid-app canvas
cargo test -p vibegrid --lib canvas
```

Canvas browser fixtures share the mock backend in `tests/browser/canvas-editor-mock.ts`; the performance spec asserts budgets for a 1000-layer frame, a 100-work library and an 8 MiB work payload. The user and developer guide lives in `docs/design-canvas.md`.

CI (`ci.yml`) runs on every push to `main`: types, unit tests, clippy, Rust tests and Canvas browser specs on Linux, macOS and Windows. Pull requests run only the checks their files need, with the browser specs on Linux.

To release, push the version commit to `main`, then push its tag. `release.yml` builds the installers straight away and waits for that commit's CI run; the draft release appears once both succeed. Stable tags (`vX.Y.Z`) build unsigned Windows and Linux packages; beta tags (`vX.Y.Z-beta.N`) build signed updater packages for macOS, Windows and Linux. If CI fails, fix or rerun it, then rerun the failed release jobs; finished installers are kept. Review and publish the draft manually. Unsigned stable packages alone do not establish release readiness. Do not commit build outputs, credentials, certificates, private keys, or local environment files.

## Open a pull request

1. Push your branch to your fork and open a pull request against `main`.
2. Explain the problem, the change, and any visible behavior changes. Include screenshots for UI changes when useful.
3. List the checks you ran and identify anything you could not test.
4. Respond to review feedback and keep the branch focused on the proposed change.

By contributing, you agree that your contribution can be distributed under the repository's [MIT License](LICENSE). Make sure you have the right to submit your changes and preserve required third-party notices.

## Security

Please do not include exploit details, credentials, or private data in a public issue. Use the contact information on the [VibeGrid security page](https://thevibegrid.com/security) to report a vulnerability privately.
