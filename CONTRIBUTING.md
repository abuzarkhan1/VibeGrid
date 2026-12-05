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

The CI workflow defines Windows and Linux package builds. These builds are unsigned and their presence alone does not establish release readiness. Do not commit build outputs, credentials, certificates, private keys, or local environment files.

## Open a pull request

1. Push your branch to your fork and open a pull request against `main`.
2. Explain the problem, the change, and any visible behavior changes. Include screenshots for UI changes when useful.
3. List the checks you ran and identify anything you could not test.
4. Respond to review feedback and keep the branch focused on the proposed change.

By contributing, you agree that your contribution can be distributed under the repository's [MIT License](LICENSE). Make sure you have the right to submit your changes and preserve required third-party notices.

## Security

Please do not include exploit details, credentials, or private data in a public issue. Use the contact information on the [VibeGrid security page](https://thevibegrid.com/security) to report a vulnerability privately.
