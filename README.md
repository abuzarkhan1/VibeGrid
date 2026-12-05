<div align="center">
  <img src="desktop/public/logo.png" alt="VibeGrid logo" width="112" />
  <h1>VibeGrid</h1>
  <p><strong>A workspace for your coding agents.</strong></p>
  <p>Bring sessions, terminals, project files, and Git work into one desktop app.</p>
  <p>
    <a href="https://thevibegrid.com">Website</a> &nbsp;·&nbsp;
    <a href="#getting-started">Get started</a> &nbsp;·&nbsp;
    <a href="CONTRIBUTING.md">Contribute</a> &nbsp;·&nbsp;
    <a href="LICENSE">License</a>
  </p>
</div>

---

## One place to work with agents

VibeGrid is a desktop workspace for working with coding agents across your projects. Start and revisit sessions, use a terminal alongside your work, and inspect the files and changes that matter without juggling separate windows.

The desktop app includes integrations for tools such as **Codex, Claude Code, Cursor, and OpenCode**. Availability and capabilities depend on the installed tool, its configuration, and your account.

## What you can do

- **Work across sessions** — organize agent conversations and return to earlier work.
- **Keep your project in view** — browse files, use terminals, and inspect Git changes from the workspace.
- **Bring your tools** — connect supported agent CLIs and configure the providers you use.
- **Shape your workspace** — work with panes, project settings, and agent workflows.
- **Work across machines** — configure remote connections when your workflow calls for them.

## Getting started

### Install

Visit [the VibeGrid website](https://thevibegrid.com) for current download availability. Windows and Linux packaging workflows are included in this repository, but production releases, signing, and platform support should be checked against the published download page.

### Run from source

You'll need Git, **Node.js 20**, npm, the stable Rust toolchain, and the platform dependencies described in the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Install and authenticate the agent CLI you want to use separately.

```bash
git clone https://github.com/abuzarkhan1/VibeGrid-Desktop.git
cd VibeGrid-Desktop/desktop
npm ci
npm run tauri -- dev
```

The first native build can take a while. Tauri runs the development server and prepares the required sidecars as part of startup.

## Under the hood

| Path | Purpose |
| --- | --- |
| `desktop/src/` | React and TypeScript desktop interface |
| `desktop/src-tauri/` | Tauri app, native commands, and sidecars |
| `desktop/app/` | Shared Rust services and application logic |
| `desktop/host/` | Local host and remote-workspace tooling |
| `desktop/tests/` | Browser-level tests and fixtures |

The interface is built with React and TypeScript; the desktop shell and native services use Tauri and Rust.

## Contributing

Bug reports, fixes, and improvements are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks, and pull request guidance. For security concerns, use the contact information on the [security page](https://thevibegrid.com/security) instead of posting sensitive details in a public issue.

## License

The repository is provided under the [MIT License](LICENSE). Third-party components may have their own licenses.
