# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a security problem, and do not include exploit details, credentials, or private data in any public issue or discussion.

Report vulnerabilities privately through the [VibeGrid security page](https://thevibegrid.com/security). Include:

- the VibeGrid version (Settings → General shows the build you are running),
- your operating system,
- a minimal reproduction,
- what you expected the app to restrict and what actually happened.

Use synthetic files and test accounts. Do not test other people's accounts or infrastructure.

## Scope

VibeGrid runs agent CLIs you have installed and signed in to. Provider credentials stay with those CLIs. VibeGrid's own local data lives under the app data directory on your machine, including session and checkpoint data, the encrypted browser vault, and the external endpoint configuration.

Reports about the behaviour of third-party agent CLIs, MCP servers, or plugins are best sent to their own maintainers. Tell us if VibeGrid's handling of them is the problem.

## Supported versions

Security fixes are made on the default branch. There is no separate support period for older releases, and no response time is promised.
