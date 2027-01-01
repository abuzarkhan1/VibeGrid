# Threat model

**Owner:** not assigned. A named person has to review this page before the first release.
**Last changed:** 2026-12-31. Review it again for every new grant, native module or outside library.

## What we protect

Source code, chats, credentials on the computer, the power to run commands there, the device key on the phone, and the key that signs the app.

## Who we defend against

- Someone who finds or steals the phone
- Another person or device on the same Tailscale network
- Another program on the computer or a web page in its browser
- Text written by an agent, or a file or link in a project
- Someone who offers a changed copy of the app

A computer whose system is already taken over is out of scope. So is a person who holds the unlocked phone, until the phone is locked or removed.

## Boundaries

| Boundary | Protection | What remains |
|---|---|---|
| Phone to desktop | A key per computer in Android Keystore. Each sign-in signs a new challenge bound to the host, device and audience. Tokens last 10 minutes and stay in memory. Every request checks the current grant | An unlocked phone can use its grants until it is locked or removed |
| App updates | The record and the file come over TLS from one fixed address. Redirects are refused. The size, SHA-256, application ID, version and signing key are checked before Android sees the file, and the bytes are hashed again while they are handed over. Android refuses another key. An older version is never offered. A person confirms each install | Whoever controls both the website and the signing key can ship an update. Whoever controls only the website can withhold one |
| Tailscale network | Being on the network gives no access. Names must end in `.ts.net`, over TLS checked by Android. Redirects are refused. Funnel is refused | Tailscale can see which devices connect |
| Pairing | One use, five minutes, attempts limited, locked after five wrong codes. Both screens show words, and the computer has the last say | Someone who ignores different words could allow the wrong phone |
| Local programs and browsers | The gateway listens on 127.0.0.1 only and refuses requests with an Origin or Cookie header. It does not trust proxy headers | A program running as the same user can read the user's files anyway |
| Project scope | Files are named by sealed IDs. Path tricks, symlinks out of the project, `.git` internals and files that look like secrets are refused | An agent can quote a file in its reply. A shell has the rights of the whole user account |
| Agent text | Markdown is drawn with native views. No HTML, no scripts, no automatic images. Links ask first and show the address | People can still open a bad link |
| Android entry points | Links hold IDs only and can not cause an action. Shared files must come from another app's provider | |
| Phone storage | Records are encrypted and tied to their name. Nothing is in backups. Chats are not written to storage | The request count in the widget is visible on the home screen |
| The app itself | Signed with one key, checked against a stored fingerprint, with a checksum and build record | See the recovery drill below |

## Design choices that need care

- **Secret detection is a helper, not a wall.** `redact.rs` and the file rules catch common shapes. Treat every shared project as sensitive.
- **Responses are not compressed.** Project text can be written by an attacker and may sit beside private data. Compressing both together can leak information through its size.
- **Signs of a rooted phone are advice only.** The app shows them and does not claim to detect every case.
- **The terminal** needs its own grant and a 15 minute permit from the computer. It ends when the permit or the grant ends, together with its child processes.

## Outside code on the phone

The app has no analytics, advertising or crash service. The only addresses it contacts are the paired computer, and pages the person opens in a browser. Speech recognition may use a service chosen by Android, and the app says so first. Licences are listed in the app.

## Known advisories

`npm audit` reports 5 packages (3 moderate, 2 high), all through `react-native-svg` → `css-select`. That code parses CSS inside SVG text. The app draws fixed icons and never parses SVG text, so it is not reachable. There is no fixed version yet. Check again before each release.

## If the signing key is lost or stolen

- Keep two encrypted offline copies, held by different people.
- Before the first release, restore one copy on a clean computer and compare the certificate fingerprint.
- If it is lost, say so plainly. People have to install a new app and pair again.
- If it is stolen, remove the download, publish a notice and issue a new application ID.

Neither the copies nor the drill exist yet.
