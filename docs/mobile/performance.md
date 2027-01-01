# Performance

No measurement on a phone exists yet. The numbers in the plan are targets, not results. Nothing here may be quoted as a result until it has a device, build and trace.

## Known today

| What | Value | How |
|---|---|---|
| JavaScript bundle, production | 5.1 MB of Hermes bytecode | `react-native bundle` and `hermesc`, 2026-12-31 |
| Demo code in the production bundle | None found | Search of the bundle |

## Record for every run

Device and memory, Android version, refresh rate, battery state, temperature, app version and commit, network path (direct, relay or mobile data), test data. Use a signed release build with no debugger. Report the 95th percentile and the worst case, not only the mean.

## Targets

| ID | Target | Result |
|---|---|---|
| F01 | Cold start under 2 s, 30 launches | Not measured |
| F02 | 95% of frames within 16.67 ms at 60 Hz | Not measured |
| F03 | 95% of frames within 8.33 ms at 120 Hz | Not measured |
| F04 | Feedback under 100 ms, 100 taps | Not measured |
| F05 | First summary under 2 s on a warm direct path, 30 samples | Not measured |
| F06 | 10,000 blocks and 100 sessions without lost position | Not measured |
| F07 | 10 streams at once without mixed content | Not measured |
| F08 | 220 MiB on a 4 GB phone, 300 MiB on 8 GB | Not measured |
| F09 | At most 5 points of battery in 30 minutes | Not measured |
| F10 | APK of at most 100 MiB | Not measured. The release job refuses a larger file |

## Commands

```sh
adb shell am start-activity -W -S com.vibegrid.mobile.beta/com.vibegrid.mobile.MainActivity
adb shell dumpsys gfxinfo com.vibegrid.mobile.beta framestats
adb shell dumpsys meminfo com.vibegrid.mobile.beta
adb shell dumpsys thermalservice
```
