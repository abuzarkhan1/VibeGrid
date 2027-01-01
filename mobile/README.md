# VibeGrid for Android

A companion for VibeGrid on your computer. The computer runs the agents and keeps the projects. The phone reads chats, answers requests and sends messages over your own Tailscale network. There is no VibeGrid server in between.

- Setup for people who use the app: [docs/mobile/setup.md](../docs/mobile/setup.md)
- What owns which data: [docs/mobile/runtime-map.md](../docs/mobile/runtime-map.md)
- Threat model: [docs/mobile/threat-model.md](../docs/mobile/threat-model.md)
- Release steps and the state of every requirement: [docs/mobile/release-checklist.md](../docs/mobile/release-checklist.md)

## Work on the app

Versions are pinned in [toolchain.json](toolchain.json) and `package-lock.json`. You need Node 22.11 or newer. You need JDK 17 and the Android SDK only for the Android build.

```sh
npm ci
npm run lint
npm run typecheck
npm test
```

| Command | What it does |
|---|---|
| `npm run contracts` | Generates types, validators and fixtures from `contracts/mobile/v1`. Add `-- --check` to compare only |
| `npm run licenses` | Collects the licence texts shown in the app. Add `-- --check` to compare only |
| `npm run web` | Opens the real screens in a desktop browser with demo data |
| `npm run screens` | Saves a picture of every screen. Run `npm run web` in another terminal first |
| `sh ../desktop/scripts/mobile-live/run.sh` | Runs the real desktop gateway with throwaway projects and a scripted agent. With `npm run web` running, open `http://127.0.0.1:5199/?live=1` |
| `npm run mock-host` | Serves the demo desktop on this computer only |

## Build for Android

```sh
cd android
./gradlew assembleFixtureDebug
```

A beta debug build loads its code from Metro. To install one on a phone without a cable, build it with `./gradlew assembleBetaDebug -Pstandalone`.

To judge speed, use an optimized build signed with your local debug key: `./gradlew assembleBetaRelease -PtestSigned -PreactNativeArchitectures=arm64-v8a,armeabi-v7a`. A debug build is much slower and larger. Never publish a test-signed build.

| Flavor | Application ID | Data |
|---|---|---|
| fixture | `com.vibegrid.mobile.fixture` | Demo data, no network |
| beta | `com.vibegrid.mobile.beta` | A real computer |
| production | `com.vibegrid.mobile` | A real computer |

The bundler leaves everything in `src/dev` out of beta and production builds.

Release signing reads `VIBEGRID_KEYSTORE`, `VIBEGRID_KEYSTORE_PASSWORD`, `VIBEGRID_KEY_ALIAS` and `VIBEGRID_KEY_PASSWORD` from the environment. Without them a release build stays unsigned. Never put a key in this repository.

## Flows on a device

```sh
maestro test e2e/flows
```

The flows use the fixture build. Its footer shows how many times the demo desktop was asked to change something.
