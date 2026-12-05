# Desktop performance baseline — 2026-12-01

This is a synthetic browser baseline, not a native-desktop qualification. It
was run on an Apple M3, macOS 27.0.1, Chrome 158, from `main` at `13347a3f`
with the in-progress composer queue changes in the working tree. Each number
below is one run, so compare repeated runs on the same machine before drawing
conclusions. No optimization or before/after speedup was established here.

| Check | Result | Scope |
| --- | --- | --- |
| Warm switch across six large sessions | p95 30.6 ms; budget 50 ms | Release-style benchmark fixture; 12 warm samples after six initial visits |
| Warm switch with simulated streams | p95 34.2 ms; budget 50 ms | Same fixture and sample count; streams begin after six initial visits |
| Long transcript behavior | 8/8 passed | Development browser fixture: streaming bursts, scroll anchoring, cached revisits, eviction |
| Many running processes | 1/1 passed | Development browser fixture: 60 simulated processes; functional and layout check, not a CPU or memory benchmark |

The release-style switching fixture reported no page errors. The console did
report a resource 404; its cause was not investigated in this baseline. The
build also reported CSS optimizer warnings and large chunks; neither alone
establishes a measured runtime bottleneck. A profiling build passed the switch
budget too, but its component names were minified, so it did not isolate a
reliable optimization target.

## Reproduce

Install the project's Playwright browsers, then from the repository root:

```sh
npx playwright test --config=tests/browser/performance.config.ts --project=chromium --grep 'switches six large sessions'
STREAMING=1 npx playwright test --config=tests/browser/performance.config.ts --project=chromium --grep 'switches six large sessions'
npx playwright test tests/browser/session-performance.spec.ts --project=chromium
npx playwright test tests/browser/resource-pressure.spec.ts --project=chromium
```

The first two commands build a benchmark-mode bundle; the others run the dev
server. This run used local Google Chrome in place of the unavailable bundled
Playwright Chromium. Repeat the release tests several times on an otherwise
idle machine and retain their `workspace-switch` and `acceptance` attachments.

## Next measurements

1. Measure cold and warm startup to interactive in a packaged app, including
   IPC, on representative macOS and Windows machines. The benchmark fixture
   does not execute the normal desktop bootstrap.
2. Record input-to-paint latency and dropped frames during sustained streaming
   with a long chat, terminals and browser panes active; also record memory
   over time. The current long-chat tests primarily check behavior, not latency.
3. Measure sidebar expansion and navigation with many real projects and tabs,
   plus native window resizing and battery use. Profile any repeatable slow
   interaction before changing its implementation, then rerun the same test.
