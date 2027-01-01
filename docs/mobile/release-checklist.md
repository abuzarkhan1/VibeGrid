# Release checklist

**State on 2027-01-01: not ready to release.** All three variants compile, and the native unit tests and Android lint pass. The signing key exists, but no signed release does. One person paired one phone with a Mac and passed six checks by hand: live replies, mobile data, one approval that ran once, a dropped connection, a desktop restart and removing the phone. The counts below are from 2026-12-31 and do not include that.

| State | Meaning | Count |
|---|---|---|
| Checked | An automated check that ran covers the requirement | 45 |
| Needs a phone | The code is written. The requirement can only be met on a real device | 137 |
| Off | Left out on purpose. The app does not offer it | 9 |
| Open | Not done | 43 |

"Checked" is not a sign-off. Each row still needs a build number and a reviewer before release.

## Before the first release

- [x] Install the Android SDK, compile all three variants and run the native unit tests.
- [ ] Run the native device tests on a phone or emulator.
- [ ] Run the eight Maestro flows on Android 10 and on a current version.
- [ ] Pair a real phone on mobile data with a computer on another network. Follow one live chat from both. Remove the phone, restart the desktop, and confirm that nothing was sent twice.
- [ ] Repeat with the desktop window minimized on macOS, Windows and Linux.
- [ ] Create the signing key, two offline copies and a restore drill.
- [ ] Update a signed build in place and confirm that pairing is kept.
- [ ] Record the traffic of a release build.
- [ ] Measure every row in [performance.md](performance.md).
- [ ] Go through the screens on a phone with TalkBack, 200% text, right to left and a keyboard.
- [ ] Check the current [developer verification](https://developer.android.com/developer-verification) rules for each region.
- [ ] Publish the privacy page again with its Updates section, then put the release on offer with `npm run android:release`.
- [ ] Confirm `minimumDesktop` in `mobile/src/app/releases.ts` names the first desktop release with **Settings → Mobile**.
- [ ] Update from one signed release to the next inside the app, on Android 10 and on a current version.

Stop the release on any leak between projects, any action done twice, any public route, or a terminal that outlives its permit.

## Journeys done by hand

**Pairing.** Start from a clean install. Scan the code, compare the words and allow the phone. Repeat by typing the code. Then try an expired code, five wrong codes, Deny on the computer, and no camera permission.

**Update.** Install the previous signed release and pair. Write a draft. Install the new build with `adb install -r`. The computer, the draft and the settings must still be there, with no new pairing.

**Update inside the app.** Do this with the second release, because the first has nothing to update from. Put the new release on offer, open the older app and wait for the card on Home.

1. Choose **Download and install**. Turn the network off halfway, then on again, and choose **Try again**. It must continue, not start over.
2. Android asks once to allow installs from VibeGrid. Allow it and come back. The install must continue by itself.
3. Choose Cancel in Android's dialog. The app must still say **Ready to install**.
4. Install it. The app closes. With alerts allowed, a notification opens it again. The pairing, the draft and the settings must still be there.
5. Repeat with almost no free storage, and once with mobile data.

## Make a release

1. Raise `version` in `mobile/package.json`. Add the notes and the oldest desktop version it works with in `mobile/src/app/releases.ts`. The app shows these notes before the update.
2. In `mobile/`, run `npm test`, `npm run typecheck`, `npm run lint` and `npm run test:release`. GitHub runs no Android checks.
3. Merge to `main`.
4. On the Mac that holds the signing key, run `npm run release:apk -- android-vX.Y.Z`, or `android-vX.Y.Z-beta.N` for a beta. It builds, signs and checks the APK in `mobile/release/`.
5. Install that exact file on a phone and do both journeys above.
6. Publish a GitHub release for that tag with the APK, `SHA256SUMS.txt` and `android-release.json`.
7. In `website/`, run `npm run android:release -- path/to/android-release.json`, then deploy the website.

Step 7 puts the APK on the download page and offers it to every installed app, at most a day later. The script refuses an older version and a different signing key. Both the page and the app get the file from `https://thevibegrid.com/updates/android/`, which streams it from the GitHub release.

The script reads the key from `~/VibeGrid-Keys` and its password from the Mac Keychain. Neither goes to GitHub.

**To go back:** turn the feature off on the desktop, run `npm run android:release -- none` and deploy the website, and publish a fixed build with a higher version. Android does not install an older one over a newer one.

## Requirements

### Technology

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| T01 | React Native Reanimated 4.9.0 + Worklets 0.15.0 | Needs a phone | Built and type checked. Tests use stand-ins for the native parts |
| T02 | React Native Gesture Handler 3.5.2 | Needs a phone | Built and type checked. Tests use stand-ins for the native parts |
| T03 | React Native Skia 2.14.0 | Off | Skia. No effect needs it |
| T04 | React Navigation native 7.5.5 + screens 4.31.0 + safe-area-context 5.11.1 | Needs a phone | Built and type checked. Tests use stand-ins for the native parts |
| T05 | Zustand 5.1.1 | Checked | State tests. No token or server object is saved |
| T06 | TanStack Query 5.109.0 | Checked | Client and connection tests. No automatic retry of a change, nothing saved to disk |
| T07 | React Native Unistyles 3.9.2 + Nitro Modules 0.37.2 | Off | Unistyles. Theme tokens go through `useTheme` |
| T08 | FlashList 2.3.3 | Needs a phone | Built and type checked. Tests use stand-ins for the native parts |
| T09 | Markdown renderer via markdown-it 15.3.0 | Checked | Chat tests cover unfinished fences, nested lists, bad links and HTML |
| T10 | Syntax highlighter via lowlight 3.3.0 | Checked | Chat tests. Unknown languages and large blocks fall back to plain text |
| T11 | Icon library lucide-react-native 1.98.0 + SVG 15.16.2 | Needs a phone | Single icon imports, labels checked by lint. Right to left not looked at |
| T12 | Bottom Sheet library @gorhom/bottom-sheet 5.2.14 | Off | Replaced by one small sheet of our own |
| T13 | Haptic feedback library react-native-haptic-feedback 3.0.0 | Off | Replaced by the phone's own vibration calls |
| T14 | Native terminal renderer, Kotlin TerminalView + audited VT parser | Needs a phone | Our own parser passes its tests for Unicode, resize, the alternate screen and blocked clipboard codes. Drawn with React Native text, not a Kotlin view |
| T15 | Ajv 8.21.0 as Zod equivalent | Checked | The same fixtures pass and fail in Rust and in the phone's validators |
| T16 | Maestro for E2E automation | Open | Eight flows written. Maestro has never run them. Pairing and update are by hand |

### Architecture

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| D01 | Complete mobile folder structure | Open | A clean checkout has not been built for Android |
| D02 | Dependency selection and version matrix | Open | JavaScript is locked. Gradle versions are set but have no lock or checksums yet |
| D03 | React Native New Architecture compatibility | Needs a phone | Kotlin compiles against the generated interfaces. Not run yet |
| D04 | Native module architecture | Needs a phone | Kotlin compiles against the generated interfaces. Not run yet |
| D05 | Component naming conventions | Checked | Source lint |
| D06 | Shared TypeScript contracts | Checked | Generated types. `npm run contracts -- --check` fails on a difference |
| D07 | State ownership rules | Checked | Ownership tests and the runtime map |
| D08 | Dependency injection strategy | Checked | Tests replace every native port. No fixed host address |
| D09 | Centralized error handling | Checked | Client tests map each failure to one next step |
| D10 | Logging architecture | Checked | Tests. At most 200 entries, no text, paths or addresses |
| D11 | Feature flags | Checked | Flag tests, checked again on the desktop |
| D12 | Environment configuration | Needs a phone | Three application IDs, read from the built APKs. Installing them side by side not tried |
| D13 | Mock desktop server | Checked | `tools/mock-host.ts` ran on this computer only, including removal of access |
| D14 | Offline development mode | Checked | Demo data, used by the tests and the screens |
| D15 | API contract generation | Checked | Generating twice gives the same files |
| D16 | Dependency update policy | Open | Dependabot is set up. The first review has not happened |
| D17 | Design system playground | Open | Playground built. Right to left is not complete in it |
| D18 | Code quality and linting rules | Checked | Strict types, ESLint and `scripts/lint-source.mjs` pass |

### Design

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| U01 | Complete design language | Needs a phone | Built. Seen in a desktop browser with demo data |
| U02 | Brand visual identity | Needs a phone | Built. Seen in a desktop browser with demo data |
| U03 | Exact font families and weights | Needs a phone | Fonts and licences included. Line fit on Android not checked |
| U04 | Complete typography scale | Needs a phone | Fonts and licences included. Line fit on Android not checked |
| U05 | Semantic color palette | Checked | Contrast tests for every preset, including syntax and selected states |
| U06 | Desktop themes synchronization | Checked | Imported colours are checked for shape and contrast. No code or fonts |
| U07 | Custom theme creation | Checked | Theme tests reject bad values. Undo and reset exist |
| U08 | AMOLED black theme | Checked | Contrast tests cover the preset |
| U09 | Theme switching animations | Needs a phone | Colours change behind a short fade. Instant with reduced motion |
| U10 | Gradient and blur specifications | Needs a phone | Accent wash on Welcome. Overlays use a solid surface instead of blur |
| U11 | Shadows and elevation system | Needs a phone | Built. Seen in a desktop browser with demo data |
| U12 | Border radius system | Needs a phone | Built. Seen in a desktop browser with demo data |
| U13 | Iconography guidelines | Needs a phone | Built. Seen in a desktop browser with demo data |
| U14 | Reusable component library | Needs a phone | Built. Seen in a desktop browser with demo data |
| U15 | Button variants and states | Needs a phone | Built. Seen in a desktop browser with demo data |
| U16 | Input field design | Needs a phone | Built. Seen in a desktop browser with demo data |
| U17 | Toast and snackbar design | Needs a phone | Built. Seen in a desktop browser with demo data |
| U18 | Skeleton loading system | Needs a phone | Built. Seen in a desktop browser with demo data |
| U19 | Empty state illustrations | Needs a phone | Built. Seen in a desktop browser with demo data |
| U20 | Error state designs | Needs a phone | Built. Seen in a desktop browser with demo data |
| U21 | Pixel-level screen specifications | Open | Pictures can be made with one command. Measured frames and reviews do not exist |
| U22 | High-fidelity screen mockups | Open | Pictures can be made with one command. Measured frames and reviews do not exist |
| U23 | Android tablet-specific layouts | Needs a phone | Rail, two panes and insets built. Seen at 700 and 1100 wide in a browser |
| U24 | Edge-to-edge immersive design | Needs a phone | Rail, two panes and insets built. Seen at 700 and 1100 wide in a browser |

### Motion

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| M01 | Global animation tokens | Checked | Lint refuses other durations in screens |
| M02 | Spring physics configurations | Needs a phone | Built. Real motion has not been seen on a phone |
| M03 | Easing curves | Checked | Tokens in `ui/motion.ts`, used by every transition |
| M04 | Shared element transitions | Needs a phone | Built. Real motion has not been seen on a phone |
| M05 | Screen-specific entrance and exit animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M06 | Interactive swipe-back transitions | Needs a phone | Built. Real motion has not been seen on a phone |
| M07 | Bottom sheet physics | Needs a phone | Built. Real motion has not been seen on a phone |
| M08 | Button press animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M09 | Animated navigation indicators | Needs a phone | Built. Real motion has not been seen on a phone |
| M10 | Agent thinking animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M11 | Typing and streaming effects | Needs a phone | Built. Real motion has not been seen on a phone |
| M12 | Animated code block expansion | Needs a phone | Built. Real motion has not been seen on a phone |
| M13 | Tool execution animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M14 | Approval success animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M15 | Connection and reconnection animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M16 | Animated status indicators | Needs a phone | Built. Real motion has not been seen on a phone |
| M17 | Theme transition effects | Needs a phone | Built. Real motion has not been seen on a phone |
| M18 | Keyboard-aware animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M19 | Pull-to-refresh animations | Needs a phone | Built. Real motion has not been seen on a phone |
| M20 | Haptic feedback mapping | Needs a phone | Built. Real motion has not been seen on a phone |
| M21 | Motion performance budgets | Open | Not measured |
| M22 | Emotional feedback system | Needs a phone | Built. Real motion has not been seen on a phone |

### Chat

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| H01 | Image attachments | Needs a phone | Picker, limits and upload built. Photos are turned, reduced and cleaned of hidden details in code that has not run on a phone |
| H02 | File attachments | Needs a phone | Picker, limits and upload built. Photos are turned, reduced and cleaned of hidden details in code that has not run on a phone |
| H03 | Camera capture | Needs a phone | Picker, limits and upload built. Photos are turned, reduced and cleaned of hidden details in code that has not run on a phone |
| H04 | Voice-to-text prompts | Needs a phone | Uses recognition on the phone when there is one. Says so first when there is not |
| H05 | Voice message support | Off | No agent accepts audio yet. Voice to text is offered instead |
| H06 | Android share integration | Needs a phone | Shared content waits in its own draft screen. Nothing is sent by itself |
| H07 | Message editing | Needs a phone | Built. Not used with a real agent from a phone |
| H08 | Message regeneration | Needs a phone | Built. Not used with a real agent from a phone |
| H09 | Message copying and selection | Needs a phone | Built, with tests for the parsing parts |
| H10 | Message bookmarking | Needs a phone | Built. Not used with a real agent from a phone |
| H11 | Reply to specific message | Needs a phone | Built. Not used with a real agent from a phone |
| H12 | Chat branching and forking | Needs a phone | Built. Not used with a real agent from a phone |
| H13 | Agent steering during execution | Needs a phone | Built. Not used with a real agent from a phone |
| H14 | Message queue | Needs a phone | Built. Not used with a real agent from a phone |
| H15 | Slash commands | Checked | Tests. Only commands the desktop offers are shown |
| H16 | @ file mentions | Needs a phone | Built. Not used with a real agent from a phone |
| H17 | Skills selection | Needs a phone | Built. Not used with a real agent from a phone |
| H18 | Context management | Needs a phone | Built. Not used with a real agent from a phone |
| H19 | Token usage visualization | Needs a phone | Built. Not used with a real agent from a phone |
| H20 | Context window indicator | Checked | Tests for the 80% and 95% steps. Hidden when the limit is unknown |
| H21 | Agent thinking and reasoning summaries | Needs a phone | Built. Not used with a real agent from a phone |
| H22 | Interactive Markdown rendering | Needs a phone | Built, with tests for the parsing parts |
| H23 | Mermaid diagram rendering | Needs a phone | Built, with tests for the parsing parts |
| H24 | Code block actions | Needs a phone | Built, with tests for the parsing parts |
| H25 | Inline image previews | Needs a phone | Built, with tests for the parsing parts |
| H26 | Artifact previews | Needs a phone | Built, with tests for the parsing parts |
| H27 | Conversation export | Checked | Tests. Secrets are removed from both formats, attachments left out |

### VibeGrid

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| V01 | VibeBot integration | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V02 | Crew and teammates | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V03 | Subagent monitoring | Checked | Tree tests. Only allowed children, no duplicates |
| V04 | Multi-agent orchestration | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V05 | Parallel task monitoring | Checked | Tests. One failed task does not change the others |
| V06 | Agent activity timeline | Checked | Timeline tests, including gaps after a resync |
| V07 | Agent switching | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V08 | Provider-specific settings | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V09 | Model usage and quota dashboard | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V10 | Cost tracking | Checked | Usage tests. No double count, currencies kept apart, missing cost shown |
| V11 | MCP server status | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V12 | Skills management | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V13 | Session goals | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V14 | Checkpoints | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V15 | Session rollback | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V16 | Automations monitoring | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V17 | Scheduled tasks | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V18 | Project worktrees | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V19 | Session pinning | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V20 | Session archiving | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V21 | Session renaming and deletion | Needs a phone | Built against the desktop's own handlers. Not used with a real workspace from a phone |
| V22 | Session organization and sorting | Checked | Grouping and sorting tests |

### Tailscale

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| N01 | Automatic Tailscale installation detection | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N02 | Guided Tailscale onboarding | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N03 | Automatic desktop discovery | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N04 | Multiple network handling | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N05 | VPN conflict detection | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N06 | Direct versus relay connection indicator | Off | The screen says the path is unknown. The desktop can not yet match a phone to a Tailscale device with certainty |
| N07 | Real-time latency indicator | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N08 | Network quality monitoring | Checked | Connection tests for the three failure and two success rule |
| N09 | Wi-Fi to mobile data handoff | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N10 | Adaptive synchronization frequency | Checked | Tests for one poll, backoff and Retry-After |
| N11 | Bandwidth optimization | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N12 | Data saver mode | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N13 | Desktop IP and hostname changes | Checked | Tests. A changed name or identity stops and asks to pair again |
| N14 | Device migration flow | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N15 | Connection troubleshooting wizard | Needs a phone | Built, with tests for the decisions. Needs real networks |
| N16 | Desktop startup automation | Needs a phone | Opens at login if the person asks. Not tried after a real restart |
| N17 | Reconnect after desktop reboot | Checked | Rust and phone tests. New epoch, receipts checked, nothing replayed |
| N18 | Platform-specific Windows, macOS and Linux setup | Open | No desktop system tried with a real Serve route |
| N19 | Alternative if Tailscale Serve is unavailable | Off | Pairing stays off without Tailscale Serve |

### Android

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| A01 | Predictive back gestures | Needs a phone | Kotlin and resources compile. Never run |
| A02 | Android home screen widgets | Needs a phone | Kotlin and resources compile. Never run |
| A03 | Quick Settings tile | Needs a phone | Kotlin and resources compile. Never run |
| A04 | App shortcuts | Needs a phone | Kotlin and resources compile. Never run |
| A05 | Notification action buttons | Needs a phone | Kotlin and resources compile. Never run |
| A06 | Optional foreground service | Off | No Android background service type fits this use. The choice is left out of the app |
| A07 | Background synchronization strategy | Needs a phone | Kotlin and resources compile. Never run |
| A08 | Battery optimization handling | Needs a phone | Kotlin and resources compile. Never run |
| A09 | Android split-screen support | Needs a phone | Kotlin and resources compile. Never run |
| A10 | Hardware keyboard support | Needs a phone | Kotlin and resources compile. Never run |
| A11 | Clipboard integration | Needs a phone | Kotlin and resources compile. Never run |
| A12 | Native share sheet | Needs a phone | Kotlin and resources compile. Never run |
| A13 | Deep linking and App Links | Open | App links need the release certificate. Only the app's own link type is accepted |
| A14 | Adaptive launcher icons | Needs a phone | Kotlin and resources compile. Never run |
| A15 | Themed Android icons | Needs a phone | Kotlin and resources compile. Never run |
| A16 | System navigation bar styling | Needs a phone | Kotlin and resources compile. Never run |
| A17 | Dynamic color support | Needs a phone | Kotlin and resources compile. Never run |
| A18 | Foldable device support | Needs a phone | Kotlin and resources compile. Never run |

### Security

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| S01 | Formal threat model | Open | Written. Has no named owner or outside review |
| S02 | Mobile database encryption strategy | Needs a phone | Built. Native tests written, not run |
| S03 | Rooted device handling | Needs a phone | Shown as advice. Never claims to be complete |
| S04 | Certificate lifecycle management | Needs a phone | Android checks the certificate and name. Expired and wrong certificates not tried |
| S05 | Authentication key rotation | Needs a phone | A new key means pairing again. The desktop drops old access at once |
| S06 | Biometric fallback policy | Needs a phone | Uses the phone's own lock. Not tried without one |
| S07 | Secure clipboard handling | Needs a phone | Built. Native tests written, not run |
| S08 | Sensitive content masking | Needs a phone | Built. Native tests written, not run |
| S09 | Screenshot protection settings | Needs a phone | Built. Native tests written, not run |
| S10 | Clipboard expiration | Needs a phone | Built. Native tests written, not run |
| S11 | Lost device recovery | Needs a phone | Removal tested in Rust. Not rehearsed with a phone |
| S12 | Session timeout customization | Needs a phone | Built. Native tests written, not run |
| S13 | Suspicious activity detection | Checked | Rust tests count repeated failures and limit attempts. Shown in desktop Settings |
| S14 | Dependency vulnerability management | Open | Two high advisories in code the app does not reach. Rust and Gradle not reviewed |
| S15 | APK signing key recovery | Open | No signing key, copies or drill |
| S16 | Privacy policy | Open | Published on 2027-01-01. The Updates section added later is not live yet |
| S17 | Data deletion policy | Needs a phone | Built. Native tests written, not run |
| S18 | Third-party SDK privacy audit | Open | Libraries listed. Release traffic not recorded |

### Performance targets

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| F01 | Cold startup | Open | Not measured |
| F02 | UI animations | Open | Not measured |
| F03 | High-refresh devices | Open | Not measured |
| F04 | Local interaction feedback | Open | Not measured |
| F05 | Warm connection | Open | Not measured |
| F06 | Large conversations | Open | Not measured |
| F07 | Simultaneous agents | Open | Not measured |
| F08 | Memory usage | Open | Not measured |
| F09 | Battery consumption | Open | Not measured |
| F10 | APK size | Open | Not measured |

### Performance work

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| B01 | Memory leak detection | Open | Not run |
| B02 | Image compression | Needs a phone | Built. No measurement |
| B03 | Markdown rendering optimization | Needs a phone | Built. No measurement |
| B04 | Streaming batching | Needs a phone | Built. No measurement |
| B05 | Lazy loading | Needs a phone | Built. No measurement |
| B06 | Cache eviction strategy | Needs a phone | Built. No measurement |
| B07 | Database cleanup | Needs a phone | Built. No measurement |
| B08 | Low-end device optimization | Needs a phone | Built. No measurement |
| B09 | Network payload compression | Off | Not compressed, for the reason in the threat model |
| B10 | Thermal throttling tests | Open | Not run |

### Testing and release

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| Q01 | Automated visual regression testing | Open | No approved pictures or motion recordings |
| Q02 | Screenshot testing for every theme | Open | No approved pictures or motion recordings |
| Q03 | Animation regression testing | Open | No approved pictures or motion recordings |
| Q04 | Component testing strategy | Open | Component and screen tests exist. Not every public component is covered |
| Q05 | Automated end-to-end journeys | Open | Written, not run |
| Q06 | Real-device testing matrix | Open | Not run |
| Q07 | Network interruption simulation | Open | Not run |
| Q08 | Long-running stability tests | Open | Not run |
| Q09 | Battery drain tests | Open | Not run |
| Q10 | Memory profiling | Open | Not run |
| Q11 | Security review checklist | Open | The review has not happened |
| Q12 | Crash reporting with user consent | Needs a phone | Reports are shown before sharing. There is no collector |
| Q13 | Offline diagnostic reports | Needs a phone | Tests check the contents. Deleting the shared copy after a day needs the native code |
| Q14 | Beta testing program | Open | No beta group |
| Q15 | Release versioning strategy | Open | The release script checks versions, certificate and checksum. No release made |
| Q16 | Backward compatibility policy | Open | Unknown versions are refused in tests. No older pair of versions exists to try |
| Q17 | User feedback mechanism | Needs a phone | The form shows the text and lets the person choose where it goes |
| Q18 | In-app bug reporting | Needs a phone | The form shows the text and lets the person choose where it goes |

### References

| ID | Requirement | State | Evidence or reason |
|---|---|---|---|
| R01 | Screen-by-screen reference analysis | Checked | Compared in section 17 of the plan. The design choice is built |
| R02 | Navigation comparison | Checked | Compared in section 17 of the plan. The design choice is built |
| R03 | Chat composer comparison | Checked | Compared in section 17 of the plan. The design choice is built |
| R04 | Agent interaction patterns | Checked | Compared in section 17 of the plan. The design choice is built |
| R05 | Project switching experience | Checked | Compared in section 17 of the plan. The design choice is built |
| R06 | Approval UX comparison | Checked | Compared in section 17 of the plan. The design choice is built |
| R07 | Mobile gesture analysis | Checked | Compared in section 17 of the plan. The design choice is built |
| R08 | Animation and transition analysis | Open | Needs recordings on a phone |
| R09 | Visual design comparison | Checked | Compared in section 17 of the plan. The design choice is built |
| R10 | Feature comparison matrix | Checked | Compared in section 17 of the plan. The design choice is built |
| R11 | Reference screenshots where available | Open | Links are in the plan. No pictures stored |
| R12 | What to adopt, improve and avoid | Checked | Compared in section 17 of the plan. The design choice is built |

## Screens

All of them open with demo data in a desktop browser at 360 × 800 in the dark theme. None has been signed off on a phone, so every one is **Needs a phone**.

| ID | Screen | Build | Reviewer |
|---|---|---|---|
| 01 | Welcome | | |
| 02 | Network | | |
| 03 | Scan | | |
| 04 | ManualPair | | |
| 05 | PairStatus | | |
| 06 | Home | | |
| 07 | Projects | | |
| 08 | Project | | |
| 09 | Thread | | |
| 10 | Inbox | | |
| 11 | Changes | | |
| 12 | Diff | | |
| 13 | NewChat | | |
| 14 | Connection | | |
| 15 | Settings | | |
| 16 | Search | | |
| 17 | Files | | |
| 18 | Reader | | |
| 19 | Editor | | |
| 20 | Alerts | | |
| 21 | GitReview | | |
| 22 | Terminal | | |
| 23 | Preview | | |
| 24 | Computers | | |
| 25 | Splash | | |
| 26 | AppLock | | |
| 27 | AgentActivity | | |
| 28 | ProviderSettings | | |
| 29 | UsageQuota | | |
| 30 | Crew | | |
| 31 | Subagent | | |
| 32 | Tasks | | |
| 33 | AttachmentPreview | | |
| 34 | ImageViewer | | |
| 35 | ArtifactViewer | | |
| 36 | SessionDetails | | |
| 37 | Archived | | |
| 38 | Bookmarks | | |
| 39 | Appearance | | |
| 40 | ThemeEditor | | |
| 41 | Accessibility | | |
| 42 | SecurityPrivacy | | |
| 43 | DeviceHistory | | |
| 44 | StorageCache | | |
| 45 | Troubleshoot | | |
| 46 | Automations | | |
| 47 | Updates | | |
| 48 | HelpSupport | | |
| 49 | AboutLicenses | | |
| 50 | WhatsNew | | |

| Overlay | Purpose | State |
|---|---|---|
| O1 | Host sheet | Needs a phone |
| O2 | Filters | Needs a phone |
| O3 | Model picker | Needs a phone |
| O4 | Tool details | Needs a phone |
| O5 | Decision | Needs a phone |
| O6 | Confirm action | Needs a phone |
| O7 | Unlock | Needs a phone |
| O8 | Connection recovery | Needs a phone |

| Desktop | Purpose | State |
|---|---|---|
| D1 | Settings → Mobile | Written. Not used with a real phone |
| D2 | Pair phone | Written. Not used with a real phone |
| D3 | Confirm device | Written. Not used with a real phone |
| D4 | Devices | Written. Not used with a real phone |
