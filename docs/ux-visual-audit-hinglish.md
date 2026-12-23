# VibeGrid Desktop — UX aur Visual Beautification Audit (Hinglish Report)

**Version:** `vibegrid-desktop` 0.17.9 (`desktop/package.json`)
**Audit scope:** `desktop/` (React 19 + TypeScript + Vite 7 + Tailwind CSS v4 frontend, Tauri 2 shell integration, styles, shared UI primitives, browser tests)
**Mode:** Read-only code audit — kisi existing file mein edit nahi kiya gaya, app relaunch nahi kiya gaya. Yeh file pehli aur akeli nayi file hai.
**Report language:** Explanation poori tarah Hinglish (Roman script) mein hai. Proposed UI labels/copy **English** mein diye gaye hain kyunki app ka existing UI text English hai.

---

## 0. Scope, Methodology aur Dhyan Dene Wali Baatein

### 0.1 Working tree aur Release scope
1. **Current working tree audit kiya gaya hai:** Repo mein active WIP changes hain (jaise untracked `desktop/src/features/themes/` theme studio/library, modified `appearance.tsx`, `index.css`, glass styles). Isliye report yeh assume nahi karti ki WIP theme features release mein hain, aur jahan theme pickers ke beech parity gap hai wahan use "working tree parity" context mein likha hai.
2. **Canvas release build mein default OFF hai:** `desktop/vite.config.ts` mein `includeCanvas = command !== "build" || process.env.VIBEGRID_INCLUDE_CANVAS === "1"` hai. Isliye `npm run build` (release) mein `CANVAS_INCLUDED` false hota hai. Report release mein reachable screens par focus karti hai; Canvas ke baare mein sirf tab reference aaya hai jab comparison ke liye relevant hai (jaise Canvas mein `?` shortcut help hai par main app mein nahi).
3. **Purane/stale findings repeat nahi kiye:** Pehle ke review docs mein kuch cheezein abhi fix ho chuki hain — jaise `Modal` jab caller `onClose` ko decline karta hai to freeze hone ka issue (`Modal.close.test.ts` iska regression test hai — **abhi working hai**), aur `.dock-bar`/`.dock-strip`/`.dock-start` CSS ab `workspace.css:765–807` mein maujood hai. Yeh report sirf current tree mein verify kiye hue issues list karti hai.

### 0.2 Evidence kaise verify kiya gaya
- **File:line code reading:** Har item mein exact file path aur line numbers diye hain (`desktop/src/...`).
- **WCAG contrast math:** Dark aur Light dono theme ke actual token values ko sRGB relative luminance formula se compute kiya gaya (transparency ko background ke saath alpha-blend karke, kyunki `color-mix` aur `text-content/NN` opacity blend hote hain).
- **Built CSS verification:** `desktop/dist/assets/` ke 6 built CSS bundles (total ~398 KB) mein actual selectors search kiye gaye. Sirf `text-danger`, `text-state-warning`, `bg-state-success` jaise 11 classes ka **0 selector** mila, jabki `text-danger-fg`, `text-warn-fg`, `leading-label`, `outline-ring` maujood hain.
- **Grep counts:** Contrast classes (`text-content-muted`, `text-content/40` etc.) aur `title=` attributes ki occurrences `.test.` files ko chhod kar TSX mein count ki gayi hain.
- **Performance items ki honesty:** PF items static code analysis par based hain (kya main-thread/blocking pattern likha hai). Unki actual millisecond impact measure karne ke liye React Profiler aur Chrome/WebKit Performance trace recommend kiya gaya hai — report koi fake "x% faster" number claim nahi karti.

### 0.3 Jo foundations already achhi hain (inhe reuse karein, dubara invent na karein)
Audit mein kuch cheezein genuinely strong mili — unhe acknowledge karna zaroori hai kyunki neeche ke fixes inhi ko reuse karte hain:
- **`Modal` focus scope:** `useDialogFocusScope` ke saath focus trap, background `inert` (`Modal.tsx:68–72`), opener focus restore, aur `onClose` decline hone par panel freeze na hone ka guard (`Modal.close.test.ts`).
- **`Popover` topmost Escape stack:** `Popover.tsx:94–120` `popoverEscapeScopes` maintain karta hai aur sirf sabse upar wala layer Escape handle karta hai (yehi pattern `Modal` mein missing hai — IF-03).
- **`Segmented` radiogroup keyboard contract:** `shared/ui/Segmented.tsx:30–75` mein sahi `role="radiogroup"`, `role="radio"`, `aria-checked`, roving `tabIndex`, Arrow/Home/End keys sab kuch already implement hai — icon pickers aur mode switches isko reuse kar sakte hain.
- **`RailTooltip` (`app/shell/RailTooltip.tsx`):** Custom `role="tooltip"` Popover jo hover par aur keyboard `:focus-visible` par (`:78–85`) dono show hota hai, click ke baad ya `aria-expanded="true"` par hide hota hai, aur `detail` (shortcut) + `+additions`/`-deletions` stats support karta hai (`:102–114`). Abhi sirf kuch lists use karti hain — isko dock tabs aur icon buttons par laana cheap hai.
- **`startTransition` view openers:** `useWorkspaceActions.tsx` mein 11+ `startTransition` calls hain (jaise `openSettings` at `:1454`) — cold lazy view open karte waqt purana UI screen nahi hatta. Section switch mein yeh missing hai.
- **`lazySurface` ka retry-ready `preload`:** `lazySurface.tsx:31–34` failure par `pending = undefined` reset karta hai — yaani retry architecturally supported hai, bas UI layer crash hone se pehle usko call nahi karti (PF-02).
- **Transcript rendering optimizations:** `content-visibility` / `checkVisibility` guard (`AgentTranscript.tsx`), `PooledTranscript` pooling, `persistence` status component, `formatShortcutKeys.ts`, aur `prefers-reduced-motion` ke targeted CSS blocks (`index.css`, `chat.css`, `useAnimatedReorder.ts`).
- **Existing thin scrollbar recipe:** `.task-strip-scroll` (`index.css:470–478`) mein already thin subtle scrollbar likha hai — VD-06 isko global default banane ki baat karta hai.

### 0.4 Priority aur Effort Legend
| Tag | Meaning |
|---|---|
| **P0** | Broken/visible UI defect ya core workflow blocker — foran fix karein |
| **P1** | High daily UX friction, major accessibility failure, ya misleading behavior |
| **P2** | Visual polish, consistency, medium friction — release quality ko kaafi upar uthata hai |
| **P3** | Long-term structural investment / low-frequency polish |
| **S** (Small) | **Quick win:** `< 1 din` (aksar kuch ghante ka diff) |
| **M** (Medium) | 1–3 din (component change + tests + cross-screen QA) |
| **L** (Large) | 3+ din (cross-cutting architecture / multiple registries ya stores unify karna) |

---

## 1. Executive Summary — Sabse Badi Baatein (Dil ki Baat)

VibeGrid ka design direction (dark monochrome chrome, glass option, clean typography, dock + transcript workspace) modern aur distinctive hai. Lekin code ke andar **"design system ka scale / tokens banaye gaye hain, par har jagah consume nahi ho rahe"** wali tension dikh rahi hai. Iski wajah se sabse zyada nuksan user ko un moments mein hota hai jab usko system par **trust** karna chahiye:

1. **Error aur status colors gayab ho rahe hain — literally CSS class hi nahi hai.**
   `text-danger`, `bg-danger`, `text-state-warning`, `bg-state-success` jaisi 11 Tailwind classes code mein use ho rahi hain par `@theme` mein tokens defined hi nahi hain. Result: Settings mein **Revoke access** button plain body text jaisa dikhta hai, agent ke warning cards bina warning color ke aate hain, MCP OAuth `paired/waiting/expired` pills unstyled hain, aur Board ka `Done` dot invisible hai (VD-01). Ye P0 visual bug hai jisko user "app jaldi bana hua / rough" samajhta hai.

2. **Light theme mein contrast girta hai — hardcoded text opacities, status tokens aur double-dimmed icons par.**
   - `text-content/35` se `text-content/60` tak (`/35` 29, `/40` 106, `/45` 114, `/50` 100, `/55` 55, `/60` 116 — **kul 520 occurrences**) raw `--color-content` opacity use karte hain. Inka contrast Light surface `#e5e2da` par **1.95:1 (`/35`) se 3.51:1 (`/60`)** tak hai — **saare 520 WCAG AA 4.5:1 fail hain**. Dark theme mein bhi `/35` (2.90:1), `/40` (3.40:1), `/45` (3.96:1) fail hain. Sabse badi baat: **Appearance → Contrast slider (`--secondary-ink`) sirf `text-content-muted` ko badhta hai — yeh 520 raw opacity elements us slider se kabhi boost nahi hote** (`index.css:588`, `workspaceStyle.ts:66`). (Note: `text-content-muted` token khud non-glass themes mein default `76%` mix se ~5.2:1 deta hai — woh pass hai.)
   - Status tokens Light mein `#10b981` green (**1.96:1**), `#d97706` amber (**2.46:1**), `#f97316` orange (**2.17:1** — rail ke `"Needs your attention"` `!` badge par!), aur `#ef4444` red (**2.91:1**, Settings ke bahar) hain.
   - Inactive rail/settings icons `text-content-muted` + `opacity-70` ki **double dimming** se Light par **2.46:1** par chale jaate hain (VD-03, AX-01, AX-08).

3. **Keyboard user ke liye focus ring patla aur halka hai, aur kuch inputs par focus indicator hai hi nahi.**
   Global `:focus-visible` ring `1px` at 60% opacity hai -> **2.13–2.16:1** contrast (`index.css:436–447`). Saath hi 7 verified input/textarea spots par `focus:outline-none` hai aur koi replacement border/ring nahi hai (`EnvironmentPanel`, `BrowserPaneView`, `InlineVisualBlocks`). Shortcut editor (`ShortcutEditor`) mein bare `Tab` dabaane se focus agle shortcut input par jaata hai aur turant dobara recording start ho jaati hai — keyboard trap (VD-02, AX-02, IF-02).

4. **"Command Palette" (`Cmd+Shift+P`) chat screen par sirf `Reload VibeGrid` dikhata hai.**
   Command list `editor` truthy hone par hi banti hai (`FilePicker.tsx:225–265`). Non-editor screen par user ke paas app ke 30+ real actions (New session, Open project, Theme switch, Settings pages, Toggle sidebar) kisi bhi single searchable place se accessible nahi hain. Search (`Cmd+K`), Command Palette, MenuBar, Keybindings aur context menus — 5 alag command lists hain jo alag labels aur shortcuts dikhaati hain (`"PRs"` vs `App: Inbox` -> Keybindings search mein `"PRs"` type karne par "No matching shortcuts") (NV-01, NV-04, CS-01).

5. **Approval prompts (Allow / Deny) multi-agent workflow ke liye fragile hain.**
   - Agar user ne kisi project ki notifications mute ki ya `"Agent approvals and questions"` category band ki, to **in-app Allow/Deny toast bhi gayab ho jaata hai** (`ApprovalToasts.tsx:66–74` + `notificationPreferences.ts:36–37`). User sochega notifications sirf OS banner band hui hain, par agent silently blocked reh jaata hai.
   - Toast stack mein `max-h` ya collapse nahi hai — 4–5 parallel sessions mein approvals aaye to poore right side screen (composer/transcript ke upar) cover ho jaata hai.
   - Command `line-clamp-3` se kat jaata hai, sirf Allow/Deny hain (scope/Always allow nahi), aur composer mein type karte user tak buttons pahunchane ka keyboard shortcut nahi hai (IF-04).

6. **Onboarding user ko un-authenticated ya project-less setup ke saath finish karne deta hai.**
   Providers step par status text hai (`Signed out`, `Check in Settings`), lekin **Sign in button, Settings link ya Recheck button nahi hai** — status sirf mount par ek baar check hota hai. User bina sign-in aur bina project ke Continue kar sakta hai. Tour card copy kehti hai `"Four spots"`, par spots actually **5** hain (IF-01, IF-05).

7. **Dead-end aur confusing navigation choices primary chrome mein hain.**
   `Chat | Bot` mode switch ka `Bot` tab sirf `"Coming soon"` dikhata hai. Narrow window par context window meter `display: none` se chhup jaata hai. Workspace dock tabs mein >2 tabs aur diff stats hone par `Changes` tab ka text aur icon dono chhu jaate hain — sirf `+12 −3` likha dikhta hai jiske paas `title` bhi nahi hai (NV-03, LY-02, LY-01).

8. **Lazy surface loading aur crash handling ka blast radius poora app hai.**
   Cold settings section switch par body `null` render karta hai (na spinner, na skeleton), `onSelectSettingsSection` `startTransition` wrap mein nahi hai. Kisi bhi lazy chunk load failure par `lazySurface` error rethrow karta hai jo root `AppErrorBoundary` tak jaata hai -> poora app `"VibeGrid stopped unexpectedly"` screen ban jaata hai (sirf Reload button, no Copy diagnostics). Production mein boundary asli `error`/`info` ko console par log bhi nahi karti aur telemetry mein sirf fixed `errorCode: "react_render"` jaata hai — developers ko bug pata hi nahi chalega (PF-01, PF-02).

**Overall verdict:** Architecture mein achhi building blocks hain. Sabse bada ROI **2–4 din ke token/class hygiene fixes** aur **dialog/approval/command primitives ko enforce karne** mein hai — naye redesign ki zaroorat nahi, existing components ko consistent banana aur enforce karna hi 80% visual + UX uplift dega.

---

## 2. Highest-Impact Quick Wins (Effort: S — 1 din ya usse kam)

Yeh woh items hain jo **sabse kam effort** mein **sabse bada daily UX / visual impact** dete hain. Top 12 ko pehle 2 din mein pick karna ideal hai; baaki 20+ items usi week mein aaraam se aa sakte hain. Full detail neeche respective Area section mein item ID se mil jayegi.

### 2.1 Top 12 Quick Wins (Sabse Pehle Ye)

| Rank | ID | Pri | Area | Screen / Component | Kya change karein (short) | User Impact |
|---:|---|---|---|---|---|---|
| 1 | **VD-01** | P0 | Visual | Settings Remote Devices, MCP settings, Browser pane, Inline visual blocks, Board, Connectors, Terminal | Missing 11 Tailwind classes ko valid tokens se replace karein (`text-danger-fg`, `bg-state-danger/10`, `text-warn-fg`, `text-state-done` etc.) | Danger buttons, errors, warnings, status dots turant visible; broken-looking UI fix |
| 2 | **VD-02** | P1 | Visual / A11y | Global `:focus-visible` (`index.css:436–447`) | `1px / 60%` ring hata kar `2px solid` high-contrast `--color-focus-ring` (dark `#d4d4d4` ~10:1, light `#4b5563` ~5.8:1), `offset: 2px`, inputs/selects/menuitems bhi include | Keyboard user hamesha dekh sake ki focus kahan hai (2.16:1 -> >5:1) |
| 3 | **AX-08** | P1 | Accessibility / Visual | Inactive icons `text-content-muted` + `opacity-70` (`SettingsRail.tsx:108`, `RailAction.tsx:82`) | Child icon `opacity-70` / `opacity-90` hata kar single inherited token color use karein | Light theme mein inactive icons **2.46:1 → ~5.2:1** contrast — teen files mein 10 minute ka fix |
| 4 | **VD-03** | P1 | Visual | Light theme status/link tokens (`index.css:300–358`) | Text ke liye darkened `-fg` tokens use karein: done `#065f46`, warn/working `#92400e`, waiting `#9a3412`, danger `#b91c1c`, link/mention `#a63a10` | Light theme mein Done/Working/Waiting badges, links, errors padhne yogya (>4.5:1) |
| 5 | **AX-02** | P1 | Accessibility | 7 bare `focus:outline-none` inputs + Keybindings search | `focus:outline-none` wahin hataayein jahan koi ring/border replacement nahi hai (EnvironmentPanel 5, BrowserPane 1, InlineVisual 1) | Currently invisible keyboard focus on inputs becomes visible instantly |
| 6 | **AX-04** | P1 | Accessibility | `RailAction`, `SettingsSearch`, `SettingsNav`, `ProjectRail` `!` | Non-compact `RailAction` par `aria-current="page"`/`aria-pressed`; unread count `aria-label` mein; combobox `aria-activedescendant`; generic `div/span` labels fix | Screen reader user ko active view, unread count aur highlighted search result pata chale |
| 7 | **IF-03 (part A)** | P1 | Interaction | `Modal.tsx:78–94` Escape listener + `EnvironmentPanel.tsx:1012–1018` | `Popover` jaisa topmost stack banayein (sirf sabse upar wala dialog Escape handle kare) aur `defaultPrevented` guard har handler mein ho | Escape dabane par galat (peeche wala) dialog band hona ya do dialogs ek saath band hona fix |
| 8 | **PF-02** | P1 | Performance / Resilience | `lazySurface.tsx:54`, `AppErrorBoundary.tsx:20–49` | `lazySurface` ke andar retryable boundary + `"Try again"` button; production mein real `error`/`info` log karein; UI par `"Copy diagnostics"` | Lazy page fail hone par poora app crash nahi hota; user reload ke bina recover kare; developers ko crash info mile |
| 9 | **PF-01** | P1 | Performance | `lazySurface.tsx:56`, `SettingsView` section switch | `lazySurface` ko real `fallback` (centered spinner/skeleton with `role="status"`) dein; `onSelectSettingsSection` ko `startTransition` mein wrap karein | Settings/page open par blank white/dark body flash band |
| 10 | **AX-04 / NV-04 / CS-06** | P1/P2 | Nav / Polish | Keybinding `"PRs"` search, Board filtered-empty, Empty states | Keybinding rows par `keywords` aliases (`PRs` -> `App: Inbox`); filtered-empty states par `"Clear filters"` button; `BoardView` `text-content/40` empty text hataayein | Search mein action milte hain; filters laga kar empty aaye to ek click mein reset |
| 11 | **IF-01 (part A)** | P1 | Interaction | Onboarding Providers & Tour copy | `"Four spots"` copy ko `"Five spots"` (ya dynamic count) karein; Providers step par `"Open provider settings"` / `"Recheck"` button aur link add karein; theme swatches par `aria-pressed` | Naya user sign-in bina kiye confusion mein na phanse; button labels sahi count bolenge |
| 12 | **VD-09** | P1 | Visual | 10 `role="alert"` + `text-content-muted` spots | Error alerts ka color `text-content-muted` se `text-danger-fg` + `CircleAlert` icon karein (`ProjectRail`, `EnvironmentPanel`, `Inbox`, `BrowserPaneView`, `GeneratedImage`) | Users ko visually dikhe ki error hua hai (abhi error aur subtitle dono grey dikhte hain) |

*Note on item 10:* isme teen chhoti independent class/state edits club kiye gaye hain taaki table compact rahe — har ek ka apna full detail card alag section mein hai (`AX-04`, `NV-04`, `CS-06`).

### 2.2 Baaki High-Value Quick Wins (Bhi S Effort)

| ID | Pri | Area | Screen / Component | Kya change karein | User Impact |
|---|---|---|---|---|---|
| **VD-05** | P2 | Visual | Font tokens (`index.css:221–227`) | `ui-timestamp`, `chat-meta`, `chat-tiny` 9px -> 11px; `ui-2xs` 10px -> 11px | 9px chhota text padhne mein aankhon par zor nahi |
| **VD-06** | P1 | Visual / Layout | Global scrollbar rule (`index.css:460–468`) | `* { scrollbar-width: none }` hataayein; `.task-strip-scroll` wala 6px thin scrollbar default banayein; `.scrollbar-none` sirf horizontal tab strips ke liye | Users ko scroll length, position aur niche content pata chale |
| **VD-08** | P2 | Visual | Settings `Toggle` (`settingsPrimitives.tsx:136–143`) | Off knob `bg-white` -> `bg-content/65` (knob vs track ~4:1 both themes); track ko visible subtle bg dein | ON/OFF state clearly readable in both themes |
| **VD-10** | P2 | Visual | `Modal.tsx:32–36, 115, 138, 150` | Description `truncate` -> `line-clamp-2`; Close icon `text-content/45` -> `text-content/75`; consistent modal top position | Long description nahi kat-ti; Close icon clearly visible |
| **VD-04** | P1 | Visual | Selection tokens (`index.css:284–288, 328–332`) | `--selection-strength` light `5%` -> `11%`, dark `7%` -> `11%`; active rail/tab par 2px inset bar ya font-medium | Active screen/tab/page ek nazar mein pakde |
| **LY-04** | P2 | Layout | `SettingsView.tsx:412`, `settings.css:33` | Empty `.settings-save-status` (`h-7`) ko tabhi render karein jab `saveStatus` ho; non-clickable `.settings-row` se hover highlight hataayein | Settings mein extra blank band nahi; fake clickability affordance nahi |
| **LY-05** | P2 | Layout | `SessionPane.tsx:1067` vs `SplitPaneHeader` | Normal session header ko `h-9` + `border-b border-stroke` karein (shared `PaneHeader` use karke) | Split on/off karte waqt transcript 4px upar-neeche jump nahi karega |
| **LY-06** | P2 | Layout | `RailAction.tsx:73–82` | Compact icon se `ml-4` hataayein; count badge corner pip ya `ml-auto` flow mein | Compact 32px button mein icon center mein rahe aur badge overlap na kare |
| **NV-03** | P1 | Navigation | `ProjectRail.tsx:1093–1124` `Chat \| Bot` | `Bot` "Coming soon" dead-end ko primary mode switch se hataayein | Primary nav mein dead-end click nahi; trust banta hai |
| **NV-04** | P1 | Navigation | Labels across rail/MenuBar/Keybindings | `Inbox` vs `PRs`, `Agents` vs `CLI Agent`, `Close Pane` vs `Close Other Tabs`, `Mono` vs `Vibe` conflict message unify karein | Ek feature ka naam har screen par same -> search aur help samajh aaye |
| **NV-02 (part A)** | P1 | Navigation | `SearchView.tsx:502` title & actions labels | Modal `title="Search VibeGrid"` karein; `"Open folder"` -> `"Open project…"`; action keywords add karein (`settings`, `terminal`, `theme`) | Search `Cmd+K` mein expected commands milte hain |
| **AX-05** | P1 | Accessibility | Small targets (`Toggle`, tab close `size-5`, search clear `size-4`, toast Deny) | Visual size chhota rakhte hue `after:absolute after:-inset-1` hit-slop add karein (≥28px effective hit area) | Touch/trackpad par accidental tab close kam, targets comfortably click ho |
| **AX-07** | P2 | Accessibility | `accessibility.spec.ts:4, 65` | `WCAG_TAGS` mein `"wcag22aa"` add karein; Close-focus test ko naye primary-focus default par update karein | CI WCAG 2.2 target-size regressions bhi pakdega |
| **PF-03** | P1 | Performance / Flow | `main.tsx:180, 280–296`, `index.html:151–165` | `remote_set_auto_reconnect` IPC ko mount gate se hata kar background mein karein; `"npm run tauri dev"` strings ko end-user friendly text se badlein; fallback error box ko theme-aware karein | Cold startup faster; crash screen professional aur user-friendly lage |
| **PF-04** | P1 | Performance | `SearchView.tsx:195–211` `liveMessageHits` | Search ke liye `useDeferredValue(query)` + block lowercase text cache | Bade transcripts mein `Cmd+K` mein typing lag nahi karega |
| **IF-07** | P2 | Interaction | `WorkspaceLauncher.tsx:76–79,120`, `Sidebar.tsx:2442–2445` | Bare domains (`example.com`) ko instant URL result banayein (file search ka wait na kare); remote browser owner par URL drop ho to message/intent pass karein | URL type karne par turant result; click ke baad galat page nahi khulega |
| **IF-08** | P1 | Interaction / Navigation | `SessionPane.tsx:1066–1077` header | Header mein `⋯` session actions button add karein jo existing sidebar context menu reuse kare; project chip clickable banayein | Chat screen se hi Rename/Pin/Export/Archive mil sake (bina sidebar dhoondhe) |
| **IF-11** | P2 | Interaction | `RemoteDevicesPanel.tsx:135–155` | Inline revoke confirm par focus move karein, `type="button"` add karein, VD-01 ke baad proper danger button classes dein | Keyboard user ko confirm/cancel pata chale aur misclick na ho |
| **CS-04** | P2 | Consistency | `settingsPrimitives.tsx` `Row` & `Group` | `Row` label ko clickable `<label htmlFor>` banayein (toggle ke liye); `Group` `<section>` ko `aria-labelledby` dein; `NavRow` `aria-current="page"` | Settings row ka text click karne par toggle chale (user expectation ke mutabik) |
| **CS-07** | P2 | Consistency | Shortcut labels in tooltips/menus | Raw strings ki jagah `formatShortcutKeys` + live binding labels use karein | Mac par `⌘`, Windows par `Ctrl` consistent dikhe, overrides reflect hon |
| **CS-06** | P2 | Consistency | Empty states across views | Shared `<EmptyState>` primitive + `"Clear search"` action pattern | Har screen par consistent, actionable empty states |

---

## 3. Larger Changes (Effort: M / L — High-Leverage Investments)

Yeh woh changes hain jinme multi-day design + implementation + regression tests lagenge, par inka cumulative effect app ko "pro-grade desktop tool" feel dene mein sabse zyada hai.

| ID | Pri | Effort | Area | Screen / Component | Structural Change | Expected User Impact |
|---|---|---|---|---|---|---|
| **NV-01** | P0 | M | Navigation / Interaction | Command Palette (`FilePicker` commands mode) | Editor non-focused hone par bhi 40+ app commands available banayein (New session, Open project, Settings sections, Theme switch, Views, Zoom, Window actions); `when` context support karein | Industry-standard `Cmd+Shift+P` finally kaam karega — mouse kam chhoo na pade |
| **CS-01** | P1 | L | Consistency / Architecture | Palette, `SearchView` Actions, `MenuBar`, `APP_SHORTCUTS`, keybindings | Single typed `CommandRegistry` (`{ id, title, aliases, icon, shortcutCommand, when, run }`) jisse Palette, Search Actions, MenuBar aur Keybindings feed hon | Labels, shortcuts aur availability hamesha sync rahe; naya feature add karna 1-line registration |
| **IF-04** | P1 | M | Interaction / Trust | `ApprovalToasts` + notification prefs | In-app approval prompts ko OS notification mute se decouple karein; visible stack cap (3 cards + `"+N more approvals"` button); expandable command preview; keyboard shortcut `"Focus next approval"` | Muted project mein bhi agent stuck nahi rahega; multi-agent approvals screen na ghunt ke |
| **IF-02** | P1 | M | Interaction / A11y | `ShortcutEditor.tsx` + `settings.ts` validation | Bare Tab recording restart loop fix; conflict par `"Already used by X"` ke saath `"Reassign"` / `"Swap"` option; inline error/hint ko flow mein laakar `overflow-hidden` clipping se bachayein | Keyboard user shortcuts rebind kar paye bina mouse ke; conflicts handle hon, dead-end na bane |
| **IF-01** | P1 | M | Interaction Flow | Onboarding providers, project & theme steps | Providers list mein real Sign in action (existing `ProviderSignInDialog`/terminal flow open kare) + live re-probe on step entry; project-less Continue ko optional clear karein; single primary CTA path | First-run conversion aur "pehla session chala" success rate badhega |
| **IF-05** | P1 | M | Interaction / A11y | `FeatureTour.tsx` | `useDialogFocusScope` (trap + inert + focus restore) integrate karein; backdrop click par bhi consistent `markTourSeen`; anchors ko har step par dynamically resolve karein; copy count fix | Screen reader/keyboard users tour se bahar nahi bhaagenge; tour steps unreliable na rahein |
| **IF-06** | P1 | M | Interaction Flow | 8 `window.alert` + 7 `window.confirm` + mixed `plugin-dialog` sites | Ek shared in-app `ConfirmDialog` (safe button default focus, `text-danger-fg` danger variant) aur inline error banner with Retry + expandable technical details | Blocking OS popups na aayein; raw `"Error: ..."` stack strings user ko na dikhein |
| **IF-03** | P1 | M | Interaction / Dialogs | `Modal.tsx` | Topmost Escape stack (Popover pattern se copy), `dismissible` / `closeOnBackdrop` / `closeOnEscape` props, sensible `initialFocus` (form dialogs ka pehla input, alerts ka safe action — Close X nahi) | Nested dialogs predictable band hon; form data galti se discard na ho |
| **IF-09** | P1 | M | Interaction / Consistency | `EnvironmentPanel.tsx:1022, 1464` custom portals | Output viewer aur Add/Edit action dialog ko shared `Modal` par migrate karein (custom `window` capture Escape listeners delete) | Dono dialogs ko focus trap, inert background, Escape handling aur focus restore free mein mil jaye |
| **AX-01** | P1 | M | Accessibility / Visual | `text-content/35`–`/60` raw opacity classes — total 520 sites | Text ke liye `text-content-muted` (76%+ mix) par codemod, decorative-only icons ko `aria-hidden` keep karke alag rule; `--secondary-ink` se linked subtle text token; ESLint guard taaki sub-AA text opacities wapas na aayein | Appearance Contrast slider aur theme guarantee sab secondary text par apply ho; Light aur Dark dono AA pass |
| **AX-03** | P1 | M | Accessibility | `Sidebar` dock tablists (`:2317, :3502`), `PageTab`, `AutomationsView` tabs | Roving `tabIndex` (`0` selected, `-1` baaki), ArrowLeft/Right/Home/End keys, `aria-controls` -> valid `role="tabpanel"` (`id` match) | Tab strips WAI-ARIA pattern follow karein — Tab ek baar aaye aur Arrows se switch ho |
| **NV-05** | P1 | M | Navigation / Settings | `SettingsView.tsx:429` `key={section}`, search | Per-section filter/query state preserve karein; header `"Search settings"` aur page `"Search shortcuts"` ko scoped/combined experience banayein; `keybindings` description fill karein | Settings section badalne par user ki search/filter mehnat kho nahi jati |
| **NV-06** | P1 | M | Navigation / Shortcuts | Global shortcut help + F2 rename | `Cmd/Ctrl+/` (ya non-input state mein `?`) par live keybindings se bana shortcut cheat-sheet modal; F2 rename ko keybinding system mein register karein | Users ko shortcuts discover karne ke liye Settings yaad na rakhe pade |
| **NV-07** | P2 | M | Navigation (Win/Linux) | `MenuBar.tsx` | Edit menu (Undo/Copy/Paste), App menu (Settings, Updates, Quit) aur missing View entries add karein; WAI-ARIA `menubar` + ArrowLeft/Right + `aria-haspopup`/`aria-expanded` | Windows/Linux users ko Settings aur Edit commands menu mein milenge; keyboard menu bar chal sake |
| **LY-01** | P1 | M | Layout / Workspace dock | `Sidebar.tsx:2225–2422` dock bar | Tab par hamesha label + icon + compact diff chip (`Changes` + `+12` badge) aur `data-rail-tip` tooltip; `Plus` aur `MoreHorizontal` duplicate actions ko ek split `+` menu mein merge karein | Tabs ka meaning kabhi na khoye; tab bar clean aur predictable lage |
| **LY-02** | P1 | M | Layout / Responsive | `workspace.css:133–178` narrow rules | Narrow width par controls `display: none` karne ki jagah compact icon + `⋯` overflow popover mein move karein; context meter icon hamesha visible | Chhoti window / split pane mein context limit aur model controls na chhupein |
| **VD-07** | P2 | M | Visual / Glass | `theme-glass`, `settingsGlass.css`, modal/popover blur | Glass surfaces mein text token-driven rakhein (`#fafbf8` hardcode hataayein), nested `backdrop-filter` flatten karein, `prefers-reduced-transparency` support karein | Wallpaper ke upar text legible rahe; modal kholne par blur jhankaar/performance cost na badhe |
| **PF-05** | P2 | M | Performance / GPU | Frost/particle/gradient backgrounds + glass blur | Window blur/unfocus aur streaming ke waqt decorative rAF/canvas loops pause karein; nested blur layers reduce karein | Streaming aur multi-window use mein smooth scroll, kam fan/battery drain |
| **PF-06** | P2 | M | Performance / React | `useWorkspaceChrome.tsx:53`, `App.tsx` `Workspace`, `Sidebar.tsx` (5,823 lines) | Fine-grained store selectors (`useSyncExternalStore` pattern jo already `EmptySession` mein hai) + memoized row boundaries; large component split | Streaming token ya badge update par poora sidebar/titlebar tree re-render na ho |
| **IF-10** | P2 | M | Interaction / Board | `BoardView.tsx` cards & filters | Card context/status menu `"Move to <column>"` + `Alt+ArrowLeft/Right` cross-column move; native `<select>` styling align; clear-filters CTA | Mouse drag ke bina bhi board kaam kar sake keyboard aur screen reader user |
| **CS-02** | P1 | M | Consistency / Governance | Dialog inventory (Modal, custom portals, FeatureTour, native dialogs) | Single `Dialog` standard + lint guard: shared `Modal` ke bahar raw `role="dialog"` ya `window.alert/confirm` ban ho (whitelist exceptions ke saath) | Har naya dialog bina soche accessible banega; pattern drift rukega |

---

## 4. Baaki Backlog Items (Summary Coverage — Baaki Saare IDs)

Taaki report ka har item kisi summary table mein mile, yeh compact index baaki items ko cover karta hai:

| ID | Pri | Effort | Area | Ek-line Summary |
|---|---|---|---|---|
| **VD-07** | P2 | M | Visual | Liquid Glass legibility + nested blur (Larger table mein bhi hai) |
| **VD-11** | P2 | M | Visual | Duplicate/mismatched icons (`accounts`/`skills` both `Sparkles`, tour `changes: Archive`) aur monochrome accent hierarchy |
| **LY-03** | P2 | M | Layout | Environment card `pr-[312px]` sirf focused pane par lagta hai — split pane focus badalne par transcript width jump karta hai (1-word hotfix: `&& focused` hataayein) |
| **LY-07** | P2 | M | Layout | `TitleBar` tab `title` aur `aria-label` dono mein poori `tab.files` list (giant native tooltip + lambi screen-reader name); "All tabs" list menu nahi |
| **LY-08** | P2 | M | Layout | Density setting (`compact`/`roomy`) sirf 5 CSS selectors par kaam karti hai |
| **NV-08** | P2 | S | Navigation | `SettingsQuickMenu` 4 hardcoded themes list karta hai (custom theme library ignore), menu item focus sirf 5% bg tint, gear button extra click |
| **IF-05** | P1 | M | Interaction | FeatureTour focus/seen/anchor issues (Larger table mein covered) |
| **CS-03** | P2 | M | Consistency | Button primitive (`Button` variants/sizes) missing — ad-hoc `py-1`/`py-1.5`, `text-[11px]`/`text-ui`, hover opacity mixes |
| **CS-05** | P2 | M | Consistency | Theme resolution `index.html` inline script aur React `appearance.ts` mein alag hai (glass mode mein `activeThemeVars` skip) |
| **AX-06** | P2 | M | Accessibility | 784 native `title=` attributes — critical keyboard hints sirf hover tooltip mein (`BoardView` Alt+ArrowUp/Down) |
| **IF-07** | P2 | S | Interaction | Workspace launcher bare URL & remote URL drop (Quick Win table mein covered) |

---

## 5. Area-wise Detailed Findings

Har item mein user ke maange hue chaar fields clearly diye gaye hain:
- **Affected screen / component** (code location ke saath)
- **Current issue / gap** (verified evidence)
- **Proposed change** (concrete design + code direction)
- **User benefit / impact**

---

# Area 1 — Visual Design (Visual Aesthetics, Color, Typography, Surface Polish)

### VD-01 — Undefined Tailwind color classes ki wajah se danger/warning/success UI bina color render ho raha hai
**Priority:** P0 | **Effort:** S | **Quick Win #1**

- **Affected screen / component:**
  - Settings → Connections → Remote devices: `features/connections/ui/RemoteDevicesPanel.tsx:90,119,142,160`
  - Chat transcript AI visual blocks: `features/sessions/ui/InlineVisualBlocks.tsx:34,41,48,286,287`
  - Settings → MCP status pills: `features/settings/ui/ExternalMcpSettings.tsx:29–31,406`
  - Browser pane Changes badge & warning: `features/workspace/ui/BrowserPaneView.tsx:1053,1068`
  - Board Done column status dot: `features/board/ui/BoardView.tsx:54`
  - Connectors status indicator: `features/plugins/ui/ConnectorsPage.tsx:41`
  - Environment panel warning text: `features/environment/ui/EnvironmentPanel.tsx:1269`
  - Terminal dock label: `features/terminal/ui/DockTerminalPane.tsx:66`
- **Current issue / gap:**
  `@theme` (`styles/index.css:111–115, 143–144`) mein `--color-state-danger`, `--color-danger-fg`, `--color-warn-fg`, `--color-state-done`, `--color-state-waiting-fg` defined hain, lekin `--color-danger`, `--color-state-warning`, `--color-state-success`, `--color-label` defined **nahi** hain. Tailwind v4 in unknown color names ke liye koi CSS generate nahi karta.
  Built `desktop/dist/assets/*.css` (6 bundles) mein verify kiya gaya: `text-danger`, `bg-danger` (`/10`, `/15`, `/25`), `text-state-warning`, `bg-state-warning/10`, `border-state-warning/40`, `stroke-state-warning`, `ring-state-warning/25`, `text-state-success`, `bg-state-success` (`/10`), `ring-state-success/25` aur `text-label` — **sab ke 0 selectors hain**. Valid tokens (`text-danger-fg`, `text-warn-fg`, `leading-label`) maujood hain.
  Iska real UI impact:
  - `RemoteDevicesPanel`: Revoke error text aur **"Revoke access" danger confirm button** (`bg-danger/15 text-danger`) ka background transparent aur text default inherited color render hote hain — user ko danger action pehchanne ka koi visual signal nahi milta.
  - `InlineVisualBlocks`: Agent ke banaye `warning` callouts/badges mein text, border, background aur icon `stroke` sab unstyled — warning neutral text jaisa lagta hai.
  - `ExternalMcpSettings`: OAuth `waiting`/`paired`/`expired` status pills bina background, ring aur text color ke dikhte hain.
  - `BoardView.tsx:54`: `done: "bg-state-success"` ki wajah se `Done` column ka dot background hi render nahi karta (invisible).
  - `DockTerminalPane.tsx:66`: `text-label leading-label` mein `leading-label` to hai par `text-label` nahi — font-size parent se inherit hota hai, label sizing inconsistent.
- **Proposed change:**
  Do cheezein karein — turant class mapping fix, aur long-term guard:
  1. Exact replacements (Appendix B mein full mapping table hai):
     - `text-danger` → `text-danger-fg` (ya `text-state-danger` agar VD-03 ke baad AA-safe hai — text ke liye `text-danger-fg` safest hai)
     - `bg-danger/10` → `bg-state-danger/10`, `bg-danger/15` → `bg-state-danger/12`, `bg-danger/25` → `bg-state-danger/20` (`bg-state-danger` valid hai — built CSS mein maujood hai!)
     - `text-state-warning` (text) → `text-warn-fg` (dark AA pass hai, light mein VD-03 ke hisaab se `#92400e`)
     - `bg-state-warning/10` → `bg-state-working/10` (ya naya `--color-state-warning` token `@theme` mein alias kar dein `var(--color-state-working)` ko)
     - `border-state-warning/40` → `border-state-working/40` (ya alias token se)
     - `stroke-state-warning` → `stroke-state-working` (`stroke-state-danger` built CSS mein valid hai, `stroke-state-working` bhi `--color-state-working` se banta hai)
     - `bg-state-success` (Board dot fill) → `bg-state-done`; `bg-state-success/10` → `bg-state-done/10` (ya `bg-diff-add-fg/10` jaise existing pattern)
     - `text-state-success` → `text-diff-add-fg` (`InlineVisualBlocks.tsx:33` mein success text ke liye already `text-diff-add-fg` use ho raha hai — wahi consistent token!) aur `ring-state-success/25` → `ring-state-done/25`
     - `text-label` → `text-ui-sm` (ya `text-xs`)
     Alternative clean approach: `@theme` mein hi semantic aliases add kar dein (`--color-danger: var(--color-state-danger)`, `--color-state-success: var(--color-state-done)`, `--color-state-warning: var(--color-state-working)`) — par tab bhi `text-state-warning` text contrast ke liye AA-safe nahi hoga jab tak light foreground tokens separate na hon. Isliye **text ke liye `-fg` tokens** aur **fills ke liye base tokens** rakhna behtar hai.
  2. CI guard: ek chhota `scripts/verify-color-classes.mjs` (existing `verify-release-bundle.mjs` ki tarah `npm run build` ke end mein) jo TSX mein use hue `text-*`/`bg-*`/`border-*` color classes ko built CSS selectors se cross-check kare. Isse future mein koi bhi non-existent token silently ship nahi hoga.
- **User benefit / impact:**
  Errors, destructive revoke actions, OAuth warnings, browser warnings aur agent warning cards pehchanne mein turant clarity aati hai. Security-sensitive action (`Revoke access` remote device) pehli nazar mein hi red/danger lagega — safety aur polish dono ka P0 fix, aadhe din ka kaam.

---

### VD-02 — Global keyboard focus ring halka aur patla hai (1px, 2.13–2.16:1 contrast)
**Priority:** P1 | **Effort:** S | **Quick Win #2**

- **Affected screen / component:** Poore app mein sab keyboard focusable elements — global rule `styles/index.css:436–447`, `--color-ring` tokens `:74` (`#737373` dark) aur `:306` (`#697383` light).
- **Current issue / gap:**
  Global rule hai:
  ```css
  :is(button, a, summary, [role="button"], [role="tab"], [role="radio"], [role="option"]):focus-visible {
    outline: 1px solid color-mix(in srgb, var(--color-ring) 60%, transparent);
    outline-offset: 1px;
  }
  ```
  Contrast math (verified):
  - Dark base par: `#737373` at 60% blend = **2.16:1**.
  - Light surface `#e5e2da` par: `#697383` at 60% blend = **2.05:1** (light base par **2.13:1**).
  WCAG 2.2 SC 2.4.11 (Focus Appearance) ke liye indicator ko **≥3:1 contrast** aur **≥2px effective perimeter** chahiye — yeh dono fail hai. Saath hi:
  - Selector mein `input`, `textarea`, `select`, `[contenteditable]`, `[role="menuitem"]`, `[role="switch"]` (non-button role), `[role="combobox"]` shamil hi nahi hain — in par koi global focus-visible ring hi nahi lagta.
  - Kai components (`SettingsQuickMenu.tsx:27` — `focus-visible:outline-none` + `focus-visible:bg-selection`) is global rule ko override karke 5–7% background tint kar dete hain, jo sirf **1.09–1.18:1** contrast hai — keyboard focus practically invisible.
- **Proposed change:**
  1. Alag `--color-focus-ring` token banayein jo monochrome aesthetic ko bhi follow kare aur contrast bhi de:
     - Dark: `--color-focus-ring: #d4d4d4` (dark base par **10.1:1** — monochrome `#fcfcfc` accent family se milta hai, bright ring hue ki zaroorat nahi).
     - Light: `--color-focus-ring: #4b5563` (light surface par **5.84:1**, base par ~6.2:1). Optional soft outer glow/shadow ring ke liye `box-shadow` nahi, solid outline hi best hai (Windows high-contrast/WebKit mein reliable).
  2. Rule update:
     ```css
     :is(button, a, summary, input, select, textarea, [contenteditable="true"],
         [role="button"], [role="tab"], [role="radio"], [role="option"],
         [role="menuitem"], [role="menuitemradio"], [role="switch"], [role="combobox"]):focus-visible {
       outline: 2px solid var(--color-focus-ring);
       outline-offset: 2px;
     }
     ```
  3. `SettingsQuickMenu.tsx:27` aur aise `focus-visible:outline-none` overrides ko lint/manual review mein remove karein (jahan custom ring ho wahan apna 2px ring).
- **User benefit / impact:**
  Keyboard se navigate karne wale user (power users jinka yehi tool hai!) ko har key press par exact focused control dikhta hai. Contrast 2.1:1 se >5:1 par jaata hai aur text inputs/comboboxes pehli baar globally cover honge.

---

### VD-03 — Light theme mein status, link aur semantic text colors WCAG AA se neeche hain
**Priority:** P1 | **Effort:** S | **Quick Win #4**

- **Affected screen / component:** Light theme status badges, diff/status dots vs labels, links in markdown, mentions, rail attention indicator (`ProjectRail.tsx:1187`), Browser warnings, Inline visual blocks — tokens at `styles/index.css:300–358` (`:308` working `#d97706`, `:309` waiting `#f97316`, `:311` done `#10b981`, `:312` danger `#ef4444`, `:315` mention `#c74614`, `:326` link `#c74614`, `:346` warn-fg `#b45309`).
- **Current issue / gap:**
  Light theme mein vibrant dark-theme hex values ko directly `html.theme-light` mein daala gaya hai bina text-safe darkened variants ke. WCAG relative luminance se verified contrast (4.5:1 chahiye normal text ke liye):
  | Token | Hex | On light surface `#e5e2da` | On light rail `#e1dfd7` | Uses (approx, TSX non-test) | Status |
  |---|---|---:|---:|---:|---|
  | `text-state-done` | `#10b981` | **1.96:1** | **1.90:1** | 40 (`text-state-done` all themes) | Fail (bahut kam) |
  | `text-state-waiting` | `#f97316` | **2.17:1** | **2.10:1** | 47 (`text-state-waiting` prefix count) | Fail — `ProjectRail.tsx:1187` `"!"` `"Needs your attention"` isi par hai! |
  | `text-state-working` | `#d97706` | **2.46:1** | **2.39:1** | 20 | Fail |
  | `text-state-danger` | `#ef4444` | **2.91:1** | **2.82:1** | 231 total | Fail outside Settings |
  | `text-warn-fg` | `#b45309` | **3.88:1** | **3.76:1** | 12 | Fail (<4.5:1) |
  | `--link-color` / `--color-mention` | `#c74614` | **3.76:1** | **3.65:1** | Markdown links, `@mentions` | Fail |

  **Important nuance jo verify kiya:** `settings.css:21–23` mein `html.theme-light [data-app-settings] { --color-state-danger: var(--color-danger-fg); }` hai — isliye **sirf Settings ke andar** `text-state-danger` light par `#b91c1c` (~5.0:1) ban jaata hai. Settings ke bahar (`InlineVisualBlocks`, `EnvironmentPanel` custom areas agar outside, git/errors outside settings) `#ef4444` hi rehta hai. Codebase ke paas already `danger-fg` vs `state-danger`, `state-waiting-fg` vs `state-waiting` ka **right pattern** hai (fill/dot vibrant, text dark), par half-adopted hai — log galat wale token ko text par laga rahe hain.
- **Proposed change:**
  1. **Fill aur text tokens ko formally alag rakhein** aur codebase-wide convention banayein: status *text* ke liye sirf `text-*-fg` (`text-danger-fg`, `text-warn-fg`, `text-state-waiting-fg`, naya `text-state-done-fg`, `text-state-working-fg`); `state-*` base tokens sirf dots/bars/charts/icons-with-sufficient-contrast ke liye.
  2. `html.theme-light` mein in verified hex values ko set karein (sabke contrast ratio compute kiye gaye hain — **rail `#e1dfd7` par bhi ≥4.5:1**):
     - Danger text: `#b91c1c` → rail **4.85:1**, surface **5.00:1** (existing `danger-fg` reuse karein; `[data-app-settings]` wala special-case hack hatane se pehle global light `--color-state-danger` ko text usage se hata dein ya global override consistent karein).
     - Done text (`--color-state-done-fg` ya light `--color-state-done` text override): `#065f46` → rail **5.76:1**, surface **5.94:1** (dot fill ke liye vibrant `#10b981` hi rakhein agar alag token banayein).
     - Working text / warn-fg: `#92400e` → rail **5.31:1**, surface **5.48:1**.
     - Waiting text: existing `--color-state-waiting-fg: #9a3412` use karein (`text-state-waiting` ko text mein ban kar `text-state-waiting-fg` karein; `ProjectRail.tsx:1187` ka `!` ispe chala jaye + dark badge background bhi de sakte hain) — contrast **5.48:1** rail par.
     - `--link-color` aur `--color-mention` (light): `#a63a10` → rail **4.87:1**, surface **5.02:1** (brand orange hue bacha rehta hai, contrast double ke kareeb improve).
  3. `InlineVisualBlocks.tsx:33` mein success text already `text-diff-add-fg` (`#005f24` light — strong contrast) hai — wahi precedent follow karein.
- **User benefit / impact:**
  Light theme users (jo bright office environment mein ya accessibility need se light mode use karte hain) ke liye agent finished (green), working (amber), needs input (orange), error (red) aur links clearly legible honge — status meaning har screen par padha jayega, guess nahi karna padega.

---

### VD-04 — Active / selected state ka visual weight bahut halka hai (5–7% gray tint)
**Priority:** P1 | **Effort:** S (CSS-first pass) | **Quick Win**

- **Affected screen / component:** Workspace navigation rail (`RailAction.tsx:68–70`), Settings nav rows (`SettingsRail.tsx:103` — wahan `bg-content/10` hai, better), workspace dock tabs (`Sidebar.tsx:2257` `bg-selection`), `Segmented` & `PageTab` selected state (`bg-content/[.045]`, `Segmented.tsx:79`, `PageTab.tsx:24`), selection tokens `index.css:284–288` (dark) & `:328–332` (light).
- **Current issue / gap:**
  - `--selection-subtle-strength: 5%` (dark) / `4%` (light), `--selection-strength: 7%` (dark) / **`5%` (light)**.
  - Contrast of selected fill vs base background: dark **~1.18:1**, light **~1.09:1** (WCAG 1.4.11 non-text UI state contrast target 3:1 hai; active state indicator ke liye 1.09:1 visually undetectable hai — khaas kar light theme par).
  - `Segmented` aur `PageTab` selected pill `bg-content/[.045]` use karte hain — sirf ~4.5% tint aur `shadow-raised` — unselected buttons `text-content-muted` vs selected `text-content` se sirf halka text darkness farq dikhta hai (Light mein jo muted text pehle se 3.8:1 hai).
- **Proposed change:**
  1. Token strengths ko practical range mein laayein: `--selection-strength: 11%` (donor dono themes — light mein 11% ~1.32:1 fill contrast dega aur crisp lagega, background bhigadega nahi), `--selection-hover-strength: 12%` -> `14%` ya hover ko `10%` rakhein taaki selected aur hover distinct rahein (selected > hover strength rakhein: e.g. hover `8%`, selected `13%`).
  2. Non-color shape cue add karein (bina contrast law ke bharosa kiye):
     - Rail active row (`.rail-action[data-active]` ya `.rail-action[aria-current="page"]` / `[aria-pressed="true"]`): `box-shadow: inset 2px 0 0 var(--color-content)` (2px left indicator bar — monochrome aesthetic ke saath 100% match karta hai).
     - Workspace tabs: active tab par bottom/top 2px indicator line ya border (`border-content/40`) + `text-content font-medium`.
     - `Segmented` / `PageTab` selected pill: `bg-surface` (elevated card color — dark mein surface `#23272c` base se distinctly lighter hai; light mein `bg-background-base`/`#f5f3ef` warm lighter card par `shadow-raised` inset border ke saath) ya `bg-content/12` + `text-content font-medium`.
- **User benefit / impact:**
  User bina soche samajh jaata hai ki abhi kaunsa view, tab ya setting page open hai. Multi-tab aur multi-view workflows (Board, Tasks, Inbox, PRs, Settings) mein orientation ka sabse bada loss "kahan hoon main?" hota hai — yeh ek CSS token + small rule pass usko solve karta hai.

---

### VD-05 — 9px–10px default font-size tokens readability ko gira dete hain
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `styles/index.css:217–227` typography scale (`:221` `--app-font-size-ui-2xs: 10px`, `:223` `--app-font-size-ui-timestamp: 9px`, `:226` `--app-font-size-chat-meta: 9px`, `:227` `--app-font-size-chat-tiny: 9px`); hardcoded small sizes bhi: `BrowserPaneView.tsx:1053` (`text-[10px]`), `:1068` (`text-[10.5px]`), `ApprovalToasts.tsx:127` (`text-[11px]`), `TitleBar.tsx:1388` (`text-[11.5px]`).
- **Current issue / gap:**
  Timestamps, chat metadata aur tiny labels default **9px** par set hain. 9px text par:
  - Windows/Linux non-Retina monitors (1x DPI) aur WebKit subpixel rendering par strokes blur/crumble hote hain.
  - Inko padhne ke liye contrast bhi chahiye hota hai — par inhi elements par aksar `text-content/40` ya `text-content-muted` bhi laga hota hai (`BrowserPaneView.tsx:1068` `10.5px text-state-warning` Light mein 2.17:1!). Small size + low contrast = double readability penalty.
  - Hardcoded `text-[10px]` / `text-[10.5px]` jaise arbitrary px values design token scale ko bypass karte hain (user agar base font scale badle to yeh nahi badhenge).
- **Proposed change:**
  1. Minimum metadata floor **11px** set karein: `--app-font-size-ui-2xs: 11px`, `--app-font-size-ui-timestamp: 11px`, `--app-font-size-chat-meta: 11px`, `--app-font-size-chat-tiny: 11px`, line-height `1.35–1.4`. 10px sirf badges ke andar bold tabular digits (jaise `min-w-4` count pills) tak limited rakhein — sentences/labels ke liye nahi.
  2. Arbitrary `text-[10px]`, `text-[10.5px]` ko `text-ui-2xs` (`11px`) mein badlein. 11px text ke liye `letter-spacing: 0.01em` ya uppercase labels par `tracking-wide` (Settings group headings mein already `uppercase tracking-wide text-ui-xs` hai — wahi standardize karein).
  3. Low-vision / large text users ke liye Appearance settings ka link ya slider quick menu mein surface karein (existing zoom/scale settings jaati hain — `settings.ts:78` keywords mein `zoom scale` maujood hai; Settings quick menu se `"Display & font size"` deep-link `openSettings("appearance")` de sakte hain).
- **User benefit / impact:**
  Timestamps, model meta, diff labels aur status hints bina squint kiye padhne lagenge; 1x external monitors par (Windows/Linux desktop audience) text crisp rahega.

---

### VD-06 — Global `scrollbar-width: none` se poore app mein scrollbars invisible hain
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `styles/index.css:460–468`:
  ```css
  * { scrollbar-width: none; }
  ::-webkit-scrollbar { display: none; width: 0; height: 0; }
  ```
  Saath hi 15+ components apne scroll containers par `scrollbar-none` utility bhi lagate hain (`AgentTranscript.tsx`, `SessionPane.tsx`, `SettingsView` scroll area `index.css` aur `settings.css`, `ModelPicker.tsx`, `SessionReview.tsx`, `unifiedDiff.css`, `BrowserPaneView.tsx` etc.).
- **Current issue / gap:**
  - Har list, settings page, diff panel, code block aur transcript ka native scrollbar hidden hai.
  - Isse teen UX problems hoti hain: (a) user ko pata nahi chalta ki container **scrollable** hai (neeche more settings ya file diff lines hain ya nahi); (b) kitna lamba content hai aur abhi kahan hain — position sense zero; (c) mouse-wheel wale desktop users (non-trackpad users, Windows/Linux) scrollbar drag nahi kar sakte — horizontal code/table scroll karne ke liye Shift+wheel hi option reh jaata hai.
  - `--scroll-edge-fade-size: 1.5rem` (`index.css:228`) token hai par har scroll pane edge fade nahi dikhata (aur fade bhi position nahi batata).
- **Proposed change:**
  1. `* { scrollbar-width: none }` aur global `::-webkit-scrollbar { display: none }` hataayein. Default desktop app mein **thin auto-hiding scrollbar** rakhein — codebase mein already `.task-strip-scroll` (`index.css:470–478`) ka exact pattern hai:
     ```css
     * { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--color-content) 20%, transparent) transparent; }
     ::-webkit-scrollbar { width: 8px; height: 8px; }
     ::-webkit-scrollbar-track { background: transparent; }
     ::-webkit-scrollbar-thumb {
       background: color-mix(in srgb, var(--color-content) 18%, transparent);
       border-radius: 999px;
       border: 2px solid transparent;
       background-clip: padding-box;
     }
     ::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--color-content) 34%, transparent); }
     ::-webkit-scrollbar-thumb:active { background-color: color-mix(in srgb, var(--color-content) 45%, transparent); }
     ```
     (Overlay behavior WebKit/Tauri mein smooth rehta hai; opaque settings pages par `scrollbar-gutter: stable` optional.)
  2. `.scrollbar-none` aur `scrollbar-none` utility ko sirf horizontal tab strips / pill rails (TitleBar tabs, `Segmented`, dock strips — jahan tabs horizontal scroll hote hain aur overflow buttons hain) ke liye rehne dein. Vertical content scrollers (Settings body, transcript, file tree, MCP list, Modals) se `.scrollbar-none` hataayein.
- **User benefit / impact:**
  Settings pages aur long diffs/transcripts mein users ko turant pata chalega ki neeche aur content hai, kitna scroll karna hai, aur mouse se direct scroll kar payenge. Visual clutter bhi nahi badhega kyunki thumb halka aur padding-box inset rahega.

---

### VD-07 — Liquid Glass / backdrop blur surfaces mein legibility aur nested blur risk
**Priority:** P2 | **Effort:** M | **Larger change**

- **Affected screen / component:**
  - Boot default Glass theme: `index.html:36–37` (`theme-glass`) aur `:66–69` (`glass-body` default ON).
  - Glass blur tokens: `styles/index.css:4054` (`--glass-blur: blur(28px) saturate(105%)`), `:4230–4235` (`html.theme-glass :is(.popover-backdrop, .modal-surface)` par `backdrop-filter` + `--glass-ink` 92% bg), composer `--composer-glass-filter: blur(28px)` (`:2067–2085`), `styles/settingsGlass.css` (`backdrop-filter: blur(36px) saturate(70%)`).
  - Hardcoded glass landing text: `styles/index.css:4223–4227` (`color: #fafbf8` + `text-shadow`).
- **Current issue / gap:**
  1. **Hardcoded text color:** Glass landing text `color: #fafbf8` hardcode karta hai. Custom wallpaper (light pastel ya bright white photo) lagaya jaaye to pure white text + soft text-shadow padhna mushkil ho sakta hai; custom theme colors (`--color-content`) isse bypass hote hain.
  2. **Nested `backdrop-filter` stack:** Glass chrome ke andar `modal-surface` blur karta hai, modal ke andar khula `Popover` (menu/select) bhi apna backdrop blur/filter rakhta hai — ek saath 3–4 stacked blur passes (28px + 28px + 36px) render hote hain. Isse subtle "frosted-on-frosted" muddiness aati hai aur text contrast har layer ke saath unpredictable ho jaata hai (wallpaper + overlay color mix).
  3. **Reduced transparency support zero:** Poore `src/` mein `prefers-reduced-transparency` media query ka **ek bhi use nahi hai** — macOS ki native "Reduce transparency" accessibility setting (`System Settings → Accessibility → Display`) app mein respect nahi hoti.
- **Proposed change:**
  1. Glass surfaces par text color ko `var(--color-content)` / theme ink tokens par bind karein (`#fafbf8` hataayein); wallpaper-backed text ke liye background scrim/tint ka minimum opacity floor rakhein aur wallpaper luminance ke hisaab se light/dark glass-ink adapt karein (solid overlay ratio minimum bharosa de).
  2. Nested blur flatten karein: jab modal open ho to modal ke andar ke popovers/menus solid `var(--color-surface)` / opaque surface use karein (`backdrop-filter: none`), aur composer ko modal ke peeche blur stacking na kare (e.g. `.modal-open .composer-glass { backdrop-filter: none }` — body/root class Modal mount count se toggle karein, popoverEscapeScopes ke model par).
  3. CSS media query add karein:
     ```css
     @media (prefers-reduced-transparency: reduce) {
       .theme-glass, html.glass-body { --glass-blur: none; --composer-glass-filter: none; }
       /* opaque surface fallback tokens */
     }
     ```
     Aur Appearance settings mein explicit `"Reduce transparency"` toggle bhi dein (cross-link PF-05 performance win ke saath).
- **Proposed user benefit / impact:**
  Liquid Glass feature ka "premium" look bana rehta hai par har wallpaper aur har dialog stack par readable rehta hai; low-vision aur motion/transparency-sensitive users ke liye native OS accessibility setting respect hoti hai; GPU blur cost bhi girti hai.

---

### VD-08 — Settings Toggle switch ki off-state knob aur track contrast weak hai
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `features/settings/ui/settingsPrimitives.tsx:126–145` (`Toggle` shared switch primitive — poore Settings mein use hota hai).
- **Current issue / gap:**
  - Track `h-5 w-8` (20×32px), off state `bg-content/20`, knob hardcoded `bg-white` (`:142`), ON state `bg-accent` aur knob `bg-accent-foreground`.
  - Light theme contrast math (verified):
    - Off track (`bg-content/20` over `#e5e2da` → `#c0beb8`): **white knob vs track = 1.86:1**, aur **track vs surface = 1.43:1**. Track ki boundary bhi dheel hai, knob ki boundary bhi — OFF switch light background mein dhundhla rectangle jaisa lagta hai.
    - Dark theme: off track `bg-content/20` over `#23272c` = track vs surface **1.80:1**.
  - Switch button par koi apna `focus-visible:outline-*` class nahi hai — VD-02 wale weak global ring par dependent.
- **Proposed change:**
  1. Hardcoded `bg-white` hata kar theme-consistent high-contrast off knob use karein:
     - Off track: `bg-content/10` (halka track fill).
     - Off knob: `bg-content/65` — verified knob-vs-track contrast: **4.00:1 on light surface** (`#e5e2da`), **4.01:1 in dark theme** — dono ≥3:1 non-text contrast pass! (Agar 4.5+ chahiye to `bg-content/70`.)
     - ON track aur knob existing `bg-accent` / `bg-accent-foreground` rakhein — unka contrast strong hai (`#fcfcfc`/`#111111` dark, `#0d0d0d`/`#ffffff` light).
     - Transition `motion-safe:transition-[transform,background-color]` mein knob background transition bhi smooth rahega (ya track `bg-content/20` rakhein aur knob `bg-content/75` karein — 65% knob on 20% track: knob 65% over track surface vs track: computed ~3.5:1 — `bg-content/10` track cleanest hai).
  2. Size slightly badhakar `h-5.5 w-10` (22×40px) ya `h-6 w-10` (24×40px — WCAG 2.5.8 height 24px directly pass) karein aur explicit `focus-visible:outline-2 focus-visible:outline-[var(--color-focus-ring)]` dein (AX-05 cross-link).
- **User benefit / impact:**
  Settings switches ON aur OFF hain ye ek glance mein clear honge — Light aur Dark dono mein. Eye-strain kam hoga aur accessibility target size bhi pass karega.

---

### VD-09 — `role="alert"` error messages `text-content-muted` grey color mein likhe hue hain (10 call sites)
**Priority:** P1 | **Effort:** S | **Quick Win #12**

- **Affected screen / component (verified 10 exact lines):**
  - `app/shell/ProjectRail.tsx:1163` (`<div role="alert" ... text-xs text-content-muted>`) aur `:1169` (`missingErrors` `<p role="alert" ... text-ui-sm text-content-muted>`)
  - `features/environment/ui/EnvironmentPanel.tsx:814, 1050, 1405, 1909` (project actions / output / git environment errors — `:1909` `<li role="alert">`)
  - `features/inbox/ui/InboxPrChecks.tsx:554` (PR checks load error)
  - `features/inbox/ui/InboxView.tsx:1230`
  - `features/workspace/ui/BrowserPaneView.tsx:1284` (`text-[10.5px] text-content-muted` — 10.5px chhota grey error text!)
  - `features/sessions/ui/GeneratedImage.tsx:51` (image generation failure)
- **Current issue / gap:**
  `role="alert"` screen readers ko batata hai ki yeh **urgent error hai** (assertive live announcement) — par visually use **secondary hint/subtitle grey** (`text-content-muted`) de diya gaya hai. Result:
  - Sighted users ko error aaya ya normal helper text likha hua hai — pata hi nahi chalta (koi red color nahi, koi warning/error icon nahi).
  - Light theme mein `text-content-muted` contrast 3.7–4.15:1 hai — toh yeh 10px–13px errors padhna bhi mushkil hai (`BrowserPaneView` mein 10.5px grey text).
  - Screen reader users ko assertive error announce hota hai par sighted keyboard user ke liye koi visual anchor nahi jahan dekh kar samjhe kya fail hua.
- **Proposed change:**
  1. Chhota shared primitive `<InlineAlert tone="danger" ...>` banayein (ya directly 10 sites par classes update karein):
     - Wrapper: `flex items-start gap-1.5 rounded-md px-2 py-1.5 text-ui-sm text-danger-fg` (optional `bg-state-danger/8` subtle tint).
     - Leading icon: `CircleAlert` `size-3.5 shrink-0 mt-0.5` (accessible name parent se milta hai — icon `aria-hidden`).
     - Error color `text-danger-fg` (`#b91c1c` light = 5.0:1 surface / 4.85:1 rail; dark mein `--color-danger-fg` light salmon — dono themes AA pass).
  2. Lambi raw technical error strings ko short human summary + `<details>` disclosure mein dalein (`String(error)` ka `"Error: "` prefix strip karke — cross-link IF-06).
  3. `BrowserPaneView.tsx:1284` ka `text-[10.5px]` ko `text-ui-xs` (`11px`) ya `text-ui-sm` (`12px`) karein.
- **User benefit / impact:**
  Failed project load, broken PR checks, failed image generation aur environment command failures turant nazar mein aayenge — user ko pata chalega kya toota hai, bina screen reader ke bhi. Aur screen reader + sighted experience sync ho jayega.

---

### VD-10 — Modal geometry, radius scale, description truncation aur Close icon contrast
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `shared/ui/Modal.tsx` — `TOP` map (`:32–36`), panel shell (`:115`), description (`:135–141`), Close button (`:145–153`).
- **Current issue / gap:**
  1. **Size ke saath vertical jump:** `TOP` values `sm: "top-[22%]"`, `md: "top-[10%]"`, `lg: "top-[8%]"` — chhote modal screen ke neeche (22%) aur bade modal upar (8%) jaate hain. Agar koi flow ek modal size se dusre mein transition karta hai (jaise Search results → detail modal) to dialog aankh ke saamne jump karta hai. (`fitViewport` use karne par `top-1/2 -translate-y-1/2` centered hai — default inconsistent.)
  2. **Radius mismatch:** Modal outer shell `rounded-3xl` (24px radius, `:115`) hai — lekin andar ke settings cards `rounded-xl` (12px), inputs/buttons `rounded-md` (6px) aur custom modals `rounded-lg` (8px) hain. 24px corner radius ke andar header `pt-3` (12px) hai — tight content padding ke saath bahut round corner cartoonish laga sakta hai dense tool mein.
  3. **Description `truncate` (`:138`):** `aria-describedby` poora text screen reader ko padhata hai, par sighted user ko ek hi line mein `...` mein kat deta hai. Confirm dialogs mein description hi sabse important warning hoti hai (e.g. "Delete all history? This cannot be undone because…") — use katna risky hai.
  4. **Close icon `text-content/45` (`:150`):** X icon Light surface par sirf **~2.43:1** contrast par hai — WCAG 1.4.11 non-text icon contrast 3:1 ke liye fail. Hover par hi `text-content` hota hai.
- **Proposed change:**
  1. Default modal positioning ko consistent banayein: sab sizes ke liye `top-1/2 -translate-y-1/2` (centered, max height `max-h-[85dvh]`) ya fixed `top-[14vh]` (viewport-relative consistent) — `TOP` size-based vertical jump hata dein (`WIDTH` size-based rakhein, woh natural hai).
  2. Radius tokens standardize karein: Modal `rounded-2xl` (16px) ya `rounded-xl` (12px) rakhein taaki inner cards (`rounded-xl`) aur controls (`rounded-md`/`rounded-lg`) se clear parent-child radius hierarchy bane. Radius ko ek CSS var `--radius-modal` mein bind karein taaki theme/glass skin uniform rahe.
  3. Description `truncate` ko `line-clamp-2` (ya `leading-snug` wrap) karein — sighted users ko warning ka context bhi mile.
  4. Close button color `text-content/75` karein (Light par ~5:1+, Dark par high contrast — cross-check `text-content-muted` after AX-01 fix bhi ~5.2:1 deta hai, woh bhi option hai) aur `size-7` (28px) hit target retain karein.
- **User benefit / impact:**
  Dialogs solid, balanced aur desktop-native feel denge; confirm warnings poori padhengi; close control clearly visible hoga bina hover kiye.

---

### VD-11 — Duplicate / wrong icon metaphors aur monochrome accent hierarchy flattening
**Priority:** P2 | **Effort:** M (sensory design choices review ke saath) | **Backlog**

- **Affected screen / component:**
  - Settings rail icons: `app/shell/SettingsRail.tsx:26–43`
  - Feature tour glyphs: `app/onboarding/FeatureTour.tsx:22–28` (`SPOT_GLYPH`)
  - Primary accent tokens: `styles/index.css:72` (`--color-accent: #fcfcfc` dark), `:304` (`#0d0d0d` light) aur existing brand orange `--color-usage-accent` (`:75` `#f2612d` dark / `:307` `#c74614` light).
- **Current issue / gap:**
  1. **Duplicate icons in Settings rail:**
     - `accounts: Sparkles` (`:33`) aur `skills: Sparkles` (`:36`) — bilkul same icon. `Sparkles` ko aksar AI/skill magic ke liye rakhte hain, par Accounts ke liye bhi same hone se list scan karte waqt visually distinguish nahi karte.
     - `connections: Internet` (`:28`) aur `mcp: Globe` (`:35`) — dono globe-shaped icons (ek `Internet`, ek `Globe` — visually bahut similar outlines).
     - SettingsQuickMenu aur ProjectRail icons bhi overlap karte hain (jaise `FolderTree` `Cockpit` rail par aur `worktrees: FolderTree` Settings mein — cross-context acceptable, par Settings ke andar duplicates direct clutter hain).
  2. **Mismatched icons in Feature Tour:**
     - `SPOT_GLYPH` mein `changes: Archive` — "Review changes" ko **Archive box** icon se represent karna galat metaphor hai (Archive is already "Archive session" action ka icon — `SettingsRail.tsx:41` `archive: Archive`!). Isse user soch sakta hai changes archive karne wala spot hai.
     - `browser: Bot` — "Built-in browser" ko **robot** icon se represent karna confusing hai jab app mein "Agents" ke liye `Bot` icon (`SettingsRail.tsx:32` `providers: Bot`) use ho raha hai.
  3. **Pure monochrome accent competition:** `--color-accent` pure white (`#fcfcfc`) dark aur pure near-black (`#0d0d0d`) light hai. Isse primary CTA buttons, unread badges (`RailAction.tsx:76` `bg-accent`), switch ON state (`bg-accent`), aur accent borders sab **pure solid black/white blocks** bante hain. User-accent (`html.has-user-accent`) set hone par `--color-accent` badal jaata hai (`index.css` end mein `html.has-user-accent { --color-accent: var(--user-accent-color); }`), isliye focus rings aur selected outlines jo `outline-accent` use karte hain unka contrast bhi user tint par depend karta hai (for example, light yellow accent choose karne par `--color-focus-ring` alag rakhna better hai — VD-02 mein isliye `--color-focus-ring` separate token suggest kiya).
- **Proposed change:**
  1. `SettingsRail.tsx` icon map ko distinct metaphors dein:
     - `accounts` → `User` / `Users` / `CircleUser` (jo `shared/ui/icons` mein available ho — check karke)
     - `skills` → `Sparkles` (Sparkles yahin reh sakta hai kyunki Skills = prompt/agent magic instructions) ya `Wand`
     - `mcp` → `Plug` / `Blocks` / `Puzzle` (MCP = tool plug-in protocol, globe se behtar — globe network/remote ke liye reserve rahe `connections: Internet` ke saath!)
  2. `FeatureTour.tsx` `SPOT_GLYPH` fix karein: `changes: FileDiff` (`EmptySession.tsx:7` mein already imported `FileDiff` hai — wahi icon Review changes ke liye use hota hai) aur `browser: Globe` ya `AppWindow` (AppWindow `SettingsRail.tsx` mein `browser` ke liye already use hota hai — `SettingsRail.tsx:42` `browser: AppWindow` — **bilkul same icon reuse karein**, cross-surface consistency bhi banegi!).
  3. Monochrome brand aesthetic rakhein (woh VibeGrid ki pehchan hai), lekin `--color-focus-ring` aur semantic fg tokens ko user hue tint se isolate karein (VD-02). Unread badges ke liye primary CTA se visual hierarchy alag karein — jaise unread dot solid accent, par count pill `bg-content/15 text-content` neutral chip — taaki har badge primary button jitna heavy na lage.
- **User benefit / impact:**
  Icons chhoti cheez hain par peripheral vision mein navigation ko 2x fast karte hain — distinct icons se users Settings aur Tour mein bina padhe section dhoondh sakte hain. Wrong metaphors (`Archive` for changes) remove hone se destructive misinterpretation ka risk bhi kam hota hai.

---

---

# Area 2 — Layout (Screen Composition, Panels, Density, Responsive Behavior)

### LY-01 — Workspace dock tabs ka text label gayab ho jaata hai aur tab bar overloaded hai
**Priority:** P1 | **Effort:** M | **Larger change (kaafi hissa S hotfix bhi hai)**

- **Affected screen / component:** Session sidebar → Workspace dock bar & tabs: `app/shell/Sidebar.tsx:2225–2422` (specifically tab render `:2245–2283`, `Plus` vs `MoreHorizontal` buttons around `:2312–2422`, `addPanelMenuItems` `:2287–2304`, narrow `.return-to-chat` rule `styles/workspace.css:133–178`).
- **Current issue / gap:**
  1. **"Changes" tab sirf `+N −M` ban jaata hai:**
     - `Sidebar.tsx:2260–2262`: icon sirf tab banao jab `visibleTabs.length <= 2` — 3 ya zyada dock tabs hone par saare tab icons hide ho jaate hain.
     - `:2263–2269`: `isChangesTab && hasChangeStats` par label `<span>{TAB_LABELS[itemId]}</span>` replace ho jaata hai `<DiffStat additions deletions />` se.
     - Result: 3+ tabs khule hon aur git changes hon, to Changes tab mein **na icon hai, na `"Changes"` text — sirf `+12 −3` likha aata hai**. Screen reader ke liye `aria-label` hai (`:2250` `changesLabel`), par **sighted user ke liye na text label hai na `title` attribute (`:2245–2258` mein `title` nahi hai)**. Naya user dekh kar confuse hoga ki yeh kis cheez ka tab hai.
     - Irony: codebase mein `data-rail-tip`, `data-rail-tip-additions`, `data-rail-tip-deletions` wala rich tooltip (`RailTooltip.tsx`) **already bana hua hai** aur `Sidebar.tsx:3715–3720` mein use ho raha hai — par workspace dock tabs wale component (`:2225–2285`) ke liye `useRailTooltip` mounted hi nahi hai (`Sidebar.tsx:3418` doosre sub-component mein hai).
  2. **Do overlapping "new" buttons paas-paas:** `Plus` (`label="New workspace tab"`, click par `newTab=true` set karke launcher dikhata hai) ke bilkul bagal mein `MoreHorizontal` (`label="Add panel"`, menu kholta hai jisme wahi panels hain aur already open panels `disabled` hain — `:2287–2292`). User confuse hota hai: naya tab add karne ke liye `+` dabaye ya `⋯`?
  3. **Crowded right-side cluster:** Worktree switcher, maximize, `.return-to-chat` (`"Back to chat"` full text button jo `<800px` par dikhta hai) aur session sidebar toggle icon (`:2405–2422`) sab ek `h-9` bar mein pack hain. Close button `size-5` (20px) `absolute right-0.5` par hai jabki tab button `pr-6` (`:2256`) deta hai — close target bhi 20px hai aur hover text ke upar aa sakta hai narrow tab par.
- **Proposed change:**
  1. Tab label kabhi poora replace na karein: `"Changes"` text hamesha rakhein (ya compact `Changes` + chhota inline `+12` chip — `−N` zero ya tooltip mein) aur icon policy ko consistent rakhein (sab tabs ka icon dikhao jab tak 4 se zyada na ho, ya saare bina icon label-only rakho — partial icon hiding confusing hai).
  2. Dock tab container par `useRailTooltip()` connect karein (existing hook + Popover) aur har tab button par:
     `data-rail-tip={TAB_LABELS[itemId]}` aur Changes par `data-rail-tip-additions={changeAdditions}` `data-rail-tip-deletions={changeDeletions}` add karein. Isse hover aur keyboard focus dono par full label + diff stats milta hai bina native OS tooltip delay ke.
  3. `Plus` aur `MoreHorizontal` ko merge karein: ek single split/overflow button — primary `+` click current launcher kholega, adjacent `▾` chevron "New tab… / Open panel" menu dega (menu mein already-open items par checkmark ✓ dikhayein taaki user ko "Open" action clearly samajh aaye). Ya `MoreHorizontal` ko sirf "More actions" ke liye rakhein (Close others, Maximize, Reorder) aur panel opening `+` pe dein.
  4. `<800px` par `.return-to-chat` full text button ko compact icon button (`ArrowLeft` / `MessageSquare`) + `data-rail-tip="Back to chat"` mein badlein.
- **User benefit / impact:**
  Users kabhi "yeh `+12 −3` wala tab kya hai?" nahi sochenge; hover par instant label + diff stats milta hai; tab bar mein ek clear add-tab mental model banta hai; chhoti window par bhi dock bar clutter-free rehta hai.

---

### LY-02 — Narrow window par context window meter aur model controls `display: none` ho jaate hain
**Priority:** P1 | **Effort:** M | **Larger change**

- **Affected screen / component:** Composer toolbar aur dock responsive rules — `styles/workspace.css:133–178`; context compact control `.context-window__compact` (`:287–312`).
- **Current issue / gap:**
  - `<800px` container width par dock body `position: absolute` overlay ban jaata hai aur `.return-to-chat` text button aata hai.
  - `<360px` par `.composer-meter` aur model picker ke non-label spans hide kar diye jaate hain (`display: none` style hiding pattern — items remove ho jaate hain, kisi overflow menu mein move nahi hote).
  - Isse worst timing par context awareness chhooti hai: narrow split-pane windows ya mobile-like narrow side window mein session lamba chalta hai aur **context window limit khatam hone wali hoti hai, par meter screen se hi gayab hai**. Context meter compact hota hai par compact button `.context-window__compact` (`:287–312`) hover/focus par opacity reveal hota hai aur sirf **20×20px (`size-5`)** target hai.
  - Narrow composer mein icon-only controls ka discoverability depend karta hai sirf native `title` tooltip par (Composer.tsx mein `title={label}` pattern — keyboard/touch par instant nahi milta).
- **Proposed change:**
  1. **Context meter ko kabhi poora hide na karein:** width kam hone par uska text (`"72% of context"`) chhupayein par compact **ring/progress icon** hamesha visible rakhein (accessible name `aria-label="Context window 72% used — Open context details"`). Click par existing context details/inspector (`ContextInspector.tsx` / context popover) khule — usmein `"Compact context"` action button clearly visible rahe (hover-only chhota button ki dependency khatam).
  2. Narrow composer toolbar ke liye standard **overflow `⋯` menu pattern** banayein: `< 480px` par secondary controls (prompt enhance options, dictation settings, attach extra modes) ek `MoreHorizontal` popover menu mein jayein — items `display: none` hone ki jagah menu items ban kar milte hain. Model picker ka full label screen par chhota ho sakta hai par model icon + dropdown chevron clickable rahe.
  3. `.context-window__compact` ka hit target `after:-inset-1` hit-slop ke saath ≥28px karein (AX-05 pattern).
- **User benefit / impact:**
  Split-screen workflow (`SessionPane` splits) aur chhoti laptop screens par agent context limit khatam hone se pehle user ko warning milti rahegi — bina guess kiye. Chhota composer saaf bhi dikhega aur features gayab bhi nahi honge.

---

### LY-03 — Environment card ka `pr-[312px]` sirf focused pane par lagta hai — focus badalne par layout jump karta hai
**Priority:** P2 | **Effort:** M | **Larger/Medium (jitter ka 1-word S hotfix hai)**

- **Affected screen / component:** `features/sessions/ui/SessionPane.tsx` — Environment card width class (`:1094`) aur floating panel wrapper (`data-environment-card` block: `absolute right-0 top-0 z-30 flex h-full w-[312px] flex-col items-end p-3` with inner `w-72` card).
- **Current issue / gap:**
  Line 1094:
  `environmentOpen && focused && !agent ? " pr-[312px]" : ""`
  Yahan `focused` prop is pane ka focus state hai. Iske do side effects hain:
  1. **Split-pane focus switching par reflow jitter:** Jab Environment panel khula hai aur user do open split panes ke beech click karke focus badalta hai, to pane A se `pr-[312px]` hat jaata hai aur pane B par lag jaata hai. **Dono transcripts ki width badal jaati hai, text/code dobara wrap hota hai aur scroll position visually shift hoti hai** — sirf input focus badalne par poora chat re-wrap hona bahut distracting hai.
  2. **Fixed 312px reserved gutter:** Reserved width 312px hai jabki andar ka card `w-72` (288px) + `p-3` (12px padding) hai. Panel ko narrow window mein open karne par transcript column 312px chhod deta hai (e.g. 800px pane par transcript sirf ~488px ka, bina visible divider ke), aur floating card `z-30` right side par chipka rehta hai.
  3. Panel `SessionPane` level par render hota hai — multi-pane setup mein user soch sakta hai ki panel kis session ke environment se juda hai (jo `focused` hai, par panel khud visually pane boundary se bahar `absolute right-0` pe baitha hai).
- **Proposed change:**
  1. **Turant hotfix (1 shabd):** `&& focused` hata kar condition `environmentOpen && !agent` karein (aur render panel `focused` par conditional hai toh width reservation bhi sirf us single instance ke container par consistent rakhein — panel aur padding dono same condition pe sync hon). Agar Environment panel poore workspace ka ek global panel hai to `pr` ko workspace pane container par lagayein, individual `SessionPane` par nahi.
  2. Medium-term: EnvironmentPanel ko floating absolute card + ad-hoc padding ki jagah **docked flex side-panel** banayein (user-resizable divider ke saath, min 260px / max 420px, aur `< 900px` window par overlay drawer with click-outside dismiss). Isse transcript reflow deterministic hoga aur panel se koi overlap nahi hoga.
- **User benefit / impact:**
  Split panes ke beech click karne par text dobara wrap nahi hoga aur aankhein focus nahi khoengi — coding agent output read karna kaafi smooth lagega. Environment panel kholne ka space allocation bhi predictable hoga.

---

### LY-04 — Settings mein hamesha 28px khaali band aur non-clickable rows par hover highlight
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `features/settings/ui/SettingsView.tsx:412–414`, `styles/settings.css:29–37`, `features/settings/ui/settingsPrimitives.tsx:92–110`.
- **Current issue / gap:**
  1. **Permanent 28px empty band:** `SettingsView.tsx:412` mein hamesha `<div className="settings-save-status flex h-7 shrink-0 justify-end px-4">{saveStatus}</div>` render hota hai. `App.tsx` (`SettingsView` props) `saveStatus` tab pass karta hai jab `persistence.status !== "saved"` — yaani jab sab save ho chuka hai (normal state), `saveStatus` `null` hai aur screen par header aur page ke beech **28px ki completely blank stripe** dikhti hai jo uselessly space khaati hai aur visual rhythm todti hai. (`settings.css:29–31` sirf inner `[role="status"]` background reset karta hai, outer div ko `:empty` se hide nahi karta.)
  2. **Fake interactive affordance:** `settings.css:33–37` mein `.settings-row:hover` sabhi rows par grey background highlight (`color-mix(content 3%)`) daal deta hai. Lekin `Row` (`settingsPrimitives.tsx:92`) ek plain `<div>` hai aur label bhi `<div>` (`:100`) — row par click handler nahi hai, `Toggle` label se associated nahi hai. User poori row hover karke highlight dekhta hai, click karta hai — aur kuch nahi hota (sirf right side ka chhota control click hota hai).
- **Proposed change:**
  1. `.settings-save-status` band ko `min-h` reserve karna band karke absolute header slot mein move karein (header right side mein `saveStatus` pill — jaise `PersistenceStatus` chip already bana hua hai), ya container par `empty:hidden` laga dein (`className="settings-save-status flex h-7 ... empty:hidden"` — zero-JS 1-class CSS fix, `saveStatus` null hone par `:empty` match hoga agar whitespace text node na ho — JSX mein `{" "}` nahi hai toh `empty:hidden` kaam karega, aur safe rahe to `{saveStatus ? <div ...>{saveStatus}</div> : null}` conditional render karein). Conditional render sabse clean hai — band hi render na ho.
  2. `.settings-row:hover` highlight ko sirf tab apply karein jab row genuinely interactive ho (jaise `.settings-row:has([role="switch"])` par label clickable bana dein — CS-04 ke saath milkar — warna hover highlight hata dein). Simple rule: `.settings-row:hover` rule delete karein aur clickable rows ke liye alag `.settings-row-clickable:hover` class dein.
- **User benefit / impact:**
  Settings pages thode aur clean lagenge (28px dead band bach jayega) aur user ko galat visual affordance nahi milega ki "har row click hoti hai". Trust aur polish dono improve hote hain.

---

### LY-05 — Session header height aur border split vs normal mode mein mismatch hai
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `features/sessions/ui/SessionPane.tsx:1066–1077` (normal session header), `features/sessions/ui/SplitPaneHeader.tsx` (split header root class `flex h-9 ... border-b border-stroke px-2`), aur surrounding chrome headers (`SettingsView.tsx:403` `h-9`, `BoardView.tsx:170` `h-9`).
- **Current issue / gap:**
  - Normal non-split session header: `h-10` (**40px**), `px-4`, **no bottom border**.
  - Split pane session header (`SplitPaneHeader`): `h-9` (**36px**), `px-2`, **`border-b border-stroke`** (plus drag grip handle).
  - Surrounding app chrome (Settings header, Board header, workspace dock bar `Sidebar.tsx:2312` `h-9`) standard **36px (`h-9`)** par hai.
  - Result: user jab session ko split karta hai ya normal single session se split view mein jaata hai, to transcript ka top edge **4px vertically jump** karta hai aur pane separator lines inconsistent dikhti hain.
- **Proposed change:**
  Dono headers ko ek shared primitive (`shared/ui/PaneHeader.tsx` already maujood hai — usko reuse ya update karein) par laayein:
  - Height `h-9` (36px) everywhere (ya consciously `h-10` everywhere — par baaki app chrome `h-9` hai isliye `h-9` align better karega).
  - `border-b border-stroke` dono par same, consistent `px-3` horizontal rhythm.
  - Normal header bhi `data-split-header` se alag visual token set use karein par outer box metrics (`h-9`, border, background) identical hon.
- **User benefit / impact:**
  Split/un-split karne par content position stable rahegi (zero layout jump), aur app ka chrome ek unified grid system follow karne lagega.

---

### LY-06 — Compact `RailAction` mein badge aur icon overlap, icon off-center hai
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `app/shell/RailAction.tsx:67–98` (`RailAction` primitive — compact `w-8` aur non-compact `w-full` dono modes).
- **Current issue / gap:**
  - Compact mode container: `h-8 w-8 items-center justify-center` (32×32px centered flex box, `:67`).
  - Badge (`:73–80`): `absolute left-1 top-1/2` aur `min-w-4 ... px-1` — matlab badge x=4px se start hota hai aur kam-se-kam 16px chaura hai (`99+` par ~26px chaura -> x=4 se x≈30 tak!).
  - Icon (`:81–83`): `size-4` (16px wide) aur badge hone par `ml-4` (16px left margin). 32px wide flex container mein 16px icon + 16px margin-left ko center karte hue `justify-center` usko right taraf dhakel deta hai — **icon x≈16 se x=32 (bilkul right edge) tak aa jaata hai**, jabki badge x=4 se x≈20+ tak hai.
  - Result: compact icon strip mein unread badge (`bg-accent` solid black/white pill) aur icon **overlap karte hain** ya ek dusre se chipke dikhte hain, aur icon center se hatta hua lagta hai.
  - Non-compact mode mein bhi unread count left side absolute `left-1` par hai aur icon ko `ml-4` se push karta hai — left-aligned icon rail ki alignment column bigadti hai (kisi row mein icon x=8 par hai, badge wali row mein icon x=24 par!).
- **Proposed change:**
  1. **Compact mode:** Icon ko hamesha exact center rakhein — `ml-4` completely hata dein (`icon` class sirf `size-4 shrink-0`, no conditional margin). Count badge ko corner pip banayein: `absolute -right-0.5 -top-0.5` (ya `right-0 top-0`) chhota rounded badge `min-w-3.5 h-3.5 text-[9px]` with `ring-2 ring-background-base` (solid 2px ring background cutout deta hai taaki badge icon ke kone par baith kar bhi icon legible rahe). Better: compact strip mein numeric badge ki jagah sirf **unread dot** (`size-2 bg-accent` top-right corner — `dot` prop already exists!) dikhao aur exact count tooltip (`data-rail-tip="PRs — 3 unread"`) mein do. `99+` corner pill ke liye `min-w-4` chhota tabhi rakhein jab `dot` false ho.
  2. **Non-compact mode:** Badge ko left absolute position se hata kar **normal flex flow mein right side** (`ml-auto`, icon ke baad text label ke right end par) rakhein — jaise modern Slack/Linear/Discord sidebar items. Left icon column (`px-2` → icon at fixed x=8) hamesha align rahegi.
- **User benefit / impact:**
  Compact 48px icon strip mein icons aligned aur readable dikhenge, unread counts icon ko nahi chupayenge, aur expanded rail mein icons ki left edge line hamesha seedhi rahegi. Visual polish ka instant farq.

---

### LY-07 — TitleBar tab ka poora file-list tooltip `aria-label` mein bhi ja raha hai; searchable "All tabs" list nahi
**Priority:** P2 | **Effort:** M | **Backlog** *(tooltip + `aria-label` split akela S quick win hai)*

- **Affected screen / component:** `app/shell/TitleBar.tsx` — `tabCopy` tooltip builder (`:235–249`: `tooltipParts.push(...tab.more)`, `tab.files.join(", ")`, `join(" · ")`), tab `<button>` par `title={accessibleTooltip}` aur `aria-label={accessibleTooltip}` (`tabCopy(tab)` destructure ke baad wala block, ~`:470–520` — close button `size-5` bhi yahin hai), overflow controls (`TabStripChevron` — `"Scroll tabs left"`/`"Scroll tabs right"` `aria-label` ke saath maujood hain, aur `activeTabRef.current?.scrollIntoView({ inline: "nearest", block: "nearest" })` + `syncTabOverflow` ResizeObserver bhi already implemented hain — yeh achhe existing behaviors hain, inko dobara banane ki zaroorat nahi); `--tab-min-width: 9rem` (`index.css:231`).
- **Current issue / gap:**
  1. **Ek hi unbounded string visual tooltip aur accessible name dono hai:** `accessibleTooltip` = `project · conversation · ...(tab.more) · file1, file2, … (tab.files.join(", ")) · Unsaved changes`. Yeh string ek hi saath `title={accessibleTooltip}` aur `aria-label={accessibleTooltip}` ko de rahi hai:
     - **Visual UX:** 15–30 files wale tab par hover karne par OS native tooltip ek bahut lamba comma-joined paragraph dikhata hai jo wrap hokar screen ka bada hissa aur surrounding titlebar controls cover karta hai.
     - **Screen reader UX (aur zyada important):** `aria-label` button ke visible text (`headline` + `meta`) ko **override** kar deta hai. Matlab screen reader user jab bhi is tab par focus kare (ya Arrow/Tab se guzre), use poori 30-file list aur saare `tab.more` items sunne padte hain — har tab focus par 10–20 second ka speech! Concise tab name (`headline` + `meta` + `"Unsaved changes"` + `"Response complete"`) hi accessible name hona chahiye.
  2. **Specific tab dhoondhne ka direct list menu nahi:** Strip mein Back/Forward *history* chevrons aur left/right *scroll* chevrons (`TabStripChevron`) hain, par **saare open tabs ki searchable list** ("All tabs" `▾` menu — VS Code `Ctrl+Tab` / tab-list dropdown pattern) nahi hai. `--tab-min-width: 9rem` (144px) ke saath 12–20 tabs khulne par user ko specific tab tak pahunchne ke liye blind horizontal scrolling karni padti hai (`scrollbar-none` strip). Active tab auto-scroll ho jaata hai, par non-active target tab dhoondhna slow hai.
  3. **Close button chhota pointer target:** Tab close button `size-5` (20×20px) hai (`absolute right-1 ... group-hover:opacity-100 group-focus-within:opacity-100` — keyboard `focus-within` par reveal hona achha hai, false positive nahi hai). 20×20px target mouse/trackpad par miss hone par poora tab select ho jaata hai.
- **Proposed change:**
  1. **Accessible name ko visual tooltip se alag karein (immediate S quick win):**
     - `aria-label` ke liye concise string banayein: `` `${headline}${meta ? `, ${meta}` : ""}${tab.dirty ? ", unsaved changes" : ""}${hasDone ? ", response complete" : ""}` `` — isme `tab.files` ki list ya saare `tab.more` items na hon.
     - Native `title` ko bounded rakhein: `` `${headline} — ${tab.files.length} open files\n` + tab.files.slice(0, 4).join("\n") + (tab.files.length > 4 ? `\n… +${tab.files.length - 4} more` : "") `` (newline-separated max 4–5 lines), ya `AX-06` wala shared custom `<Tooltip>` (`role="tooltip"`) jisme `aria-describedby` se detail juda ho aur accessible name clean rahe.
  2. **Searchable "All tabs" dropdown:** Jab `tabStripOverflow(...)` true ho (ya hamesha right end par), ek `▾` button (`aria-label="All open tabs"`, `aria-haspopup="menu"`/`"dialog"`, `aria-expanded`) dikhayein jo existing `Popover` mein open tabs ki list + filter input + active/dirty indicator + per-row close de (keyboard ArrowUp/Down navigation ke saath — `CommandPalette` ya `ModelPicker` ke `CompactPopover` pattern ko reuse karein). Isse overflow chevrons ki jagah nahi, unke saath complement hoga.
  3. **Close target hit-area:** Close button ko visually `size-5` rakhte hue `after:-inset-1` (pseudo-element hit-slop → 28×28px clickable area) dein, aur tab strip par overflow edge fade (`--scroll-edge-fade-size` token already defined hai) lagayein taaki cut tab visually "aur tabs bacha hain" signal de (chevron ke alawa ambient affordance).
- **User benefit / impact:**
  Screen reader users ko har tab focus par poori file-list sunne se bacha milta hai, sighted users ko compact readable tooltip milta hai, aur 10–20 open tabs ke beech koi bhi specific tab 2 clicks ya 1 search mein mil jaata hai.

---

### LY-08 — Density setting (`Compact` / `Roomy`) sirf 5 CSS selectors ko affect karti hai
**Priority:** P2 | **Effort:** M | **Backlog**

- **Affected screen / component:** `styles/workspace.css:4–26` density rules aur `features/settings/ui/pages/appearance.tsx` Density `Segmented` (`Compact` / `Standard` / `Roomy` options — `updateWorkspaceStyle({ density })` sets `root.dataset.density`).
- **Current issue / gap:**
  `--row-adjust` (`-4px` compact, `0` standard, `+4px` roomy) sirf in 5 selectors ko milta hai:
  `.project-reorder-item`, `.rail-action`, `.recent-chat-row > button:first-child`, `.settings-row`, `.chat-response`.
  Baaki app mein heights hardcoded Tailwind classes mein hain:
  - Workspace tabs: `h-7` (`Sidebar.tsx:2256`)
  - `RailAction` (override CSS wins here): `h-8` (`RailAction.tsx:67`)
  - `SettingsRail` NavRow: `min-h-9` (`SettingsRail.tsx:101`)
  - `Segmented` options: `py-1` (`Segmented.tsx:77`), `PageTab`: `h-6.5` (`PageTab.tsx:22`)
  - Settings `Toggle`: `h-5` (`settingsPrimitives.tsx:136`), `Button` sizes (`h-8` etc.), ModelPicker rows, Tasks/Board cards.
  User jab Settings mein "Density: Compact" ya "Roomy" choose karta hai to tab bars, buttons, tabs aur half lists koi size change nahi karte — setting toota hua ya incomplete feel deti hai.
- **Proposed change:**
  1. Selector-list patch ki jagah **density scale tokens** define karein `workspace.css` `:root` aur `[data-density="..."]` mein:
     `--control-h-xs` (24/28px), `--control-h-sm` (26/30px), `--control-h-md` (30/36px), `--list-row-h` (32/40px).
     `html[data-density="compact"]` par inko `-4px` adjust karein, `roomy` par `+4px`.
  2. Shared primitives (`Segmented`, `PageTab`, `PaneHeader`, future `Button` primitive — CS-03) ko hardcoded `h-8`/`h-6.5` ki jagah in tokens (`h-[var(--control-h-md)]` ya Tailwind `@theme` `--spacing-*` custom properties) se bind karein. Pure CSS override list mat badhao — shared component tokens badlo.
  3. Minimum touch/accessibility floor guard: compact density mein row heights `max(calc(...), 1.65em)` check already hai (`:15`) — usko rakhein aur hit-slop (AX-05) se clickable area maintain rakhein.
- **Proposed user benefit / impact:**
  Jo users Compact/Standard/Roomy setting badalte hain unhe poore workspace (tabs, segmented controls, headers, lists) mein consistent spacing milti hai — setting ka vaada screen par dikhta hai.

---

# Area 3 — Navigation (Views, Search, Command Palette, Rail, Menus)

### NV-01 — Command Palette (`Cmd/Ctrl+Shift+P`) non-editor screen par sirf `"Reload VibeGrid"` dikhata hai
**Priority:** P0 | **Effort:** M | **Larger change (highest impact)**

- **Affected screen / component:**
  - Shortcut binding: `features/settings/model/appShortcuts.ts:20` (`["App: Command Palette", "p", true]` — `Cmd/Ctrl+Shift+P`), dispatch in `app/hooks/useWorkspaceChrome.tsx:276–277` → `a.onOpenCommandPalette`.
  - Palette UI: `features/files/ui/FilePicker.tsx:225–265` (`catalog` builder `:226`, `"Reload VibeGrid"` push `:258–264`).
  - Editor-only commands: `features/files/model/editorPalette.ts:96–109`.
  - Handler: `app/App.tsx:1063–1065` `onRunAction={(id) => { if (id === "reload") actions.current.onReload(); }}`.
- **Current issue / gap:**
  Har desktop developer `Cmd+Shift+P` (VS Code convention) se app ke har action ko run karta hai. VibeGrid mein:
  1. `FilePicker.tsx:226–227` mein hai: `const catalog = editor ? editorPaletteCommands.map(...) : []` — matlab **jab editor focused/open state mein nahi hai, `catalog` empty start hota hai**!
  2. `editorPaletteCommands` (`editorPalette.ts:96–109`) mein bhi sirf **7 editor-specific commands** hain: Save File, Go to Line, Go to Symbol in File/Workspace, Show Problems, Find/Replace in File, Fold All, Unfold All. (Editor hi focused hai to `Cmd+P` ya direct editor shortcut bhi available hai — Palette ki value context actions mein hai.)
  3. Uske baad sirf ek item push hota hai (`:258–264`): `"Reload VibeGrid"`. Aur `App.tsx:1063–1065` `onRunAction` sirf `"reload"` id ko handle karta hai — **baaki har editor command ko `FilePicker` internally handle karta hai ya callback, par app actions ka koi execution handler hi wired nahi hai**.
  Net result: Chat screen (app ka primary screen!) par user `Cmd+Shift+P` dabata hai -> Palette khulta hai jisme **sirf `"Reload VibeGrid"`** likha hai. User ko lagega feature adhoora ya broken hai — aur `"Reload VibeGrid"` hi ek aisi cheez hai jo accidentally chalane par poora renderer reload ho jaata hai (unsaved transient UI state reset). Dangerous sole command hona best choice nahi hai.
- **Proposed change:**
  1. Command Palette ko `FilePicker` ke commands-mode special-case se nikaal kar proper command surface banayein (ya `FilePicker` mein `commands` prop mein app commands inject karein — short-term S/M bridge, phir CS-01 registry).
  2. Default app commands list (editor focused ho ya na ho — hamesha available):
     - **Session / Project:** `"Session: New"`, `"App: Open Project"` (`"Open project…"`), `"Terminal: New"`, `"Import conversations…"`, `"Session: Archive"`, `"Session: Export thread…"`
     - **Views / Navigation:** Go to Cockpit, PRs/Inbox, Board, Tasks, Notes, Agents, Connectors, Automations, Usage & Analytics, Settings, Toggle Sidebar, Toggle Session Sidebar, Toggle Terminal Dock, Switch Model (`App: Switch Model` — MenuBar mein `⌘.` hai!)
     - **Appearance:** Toggle Theme (Light / Dark / Liquid Glass), Theme Library / Appearance settings, Zoom In, Zoom Out, Reset Zoom
     - **Mode:** `App: Toggle Vibe` (Mono/Vibe mode — `Cmd+I` wala action jo keybindings mein hidden-ish hai)
     - **Help / Maintenance:** `"Open keyboard shortcuts"` (Keybindings settings deep link), `"Check for updates…"` — aur `"Reload VibeGrid"` **sabse neeche, clearly secondary/destructive group mein** (ideally confirmation ya clear warning subtitle `"Restarts the app window"` ke saath).
  3. `onRunAction` mein action ID dispatcher wire karein — existing handlers (`actions.current` / `useWorkspaceActions` outputs jaise `onOpenSearch`, `onOpenInbox`, `onOpenBoard`, `onOpenTasks`, `onOpenSettings`, `onNew`, `onToggleSidebar`, `openSettings(section)` — sab already exist karte hain `useWorkspaceActions.tsx:1896` return object mein!) reuse karein. Koi naya business logic likhne ki zaroorat nahi — sirf mapping.
  4. `when` clause filter lagayein: editor commands (`editorPaletteCommands`) tab dikhein jab editor context available ho, lekin app commands kabhi filter out na hon.
- **User benefit / impact:**
  `Cmd+Shift+P` se keyboard power users poore app ko bina mouse ke drive kar payenge — sessions, views, themes, settings, models sab searchable. Yeh ek single change hai jo app ke poora interaction flow ko 10x accessible bana sakta hai.

---

### NV-02 — Search (`Cmd+K`) ka title, placeholder, scopes aur actions aapas mein mismatch karte hain
**Priority:** P1 | **Effort:** S (labels + keywords) / M (full fuzzy) — yahan S pass focus | **Quick Win**

- **Affected screen / component:** `features/search` ya search view component `SearchView.tsx` (exact path: grep ke mutabik `SearchView.tsx` — `SCOPES` `:96–102`, `liveMessageHits` `:195–211`, `actions` `:412–434`, filter `:439`, Modal `title` `:502`, placeholder `:531`, scope buttons `:624–632`) aur rail label `app/shell/ProjectRail.tsx:1138`.
- **Current issue / gap:**
  1. **Identity mismatch:** Rail par label `"Search sessions"` (`ProjectRail.tsx:1138`), Modal `title="Search sessions"` (`:502`), lekin placeholder `"Search VibeGrid"` (`:531`) aur scope buttons `All, Sessions, Actions, Files, Projects` (`:96–102`) hain. Modal title kehti hai "sessions", andar Files/Projects/Actions tabs dikh rahe hain — pehli baar kholne wale user ko doubt hota hai ki Files search kahan hai (`Cmd+P` Go to File, `Cmd+Shift+F` Find in Files, `Cmd+K` Search — teen alag search entry points).
  2. **Actions scope practically khaali:** `actions` (`:412–434`) mein sirf **2 actions** hain: `"New session"` aur `"Open folder"`. `"Open folder"` label MenuBar ke `"Open Project…"` (`MenuBar.tsx:291`), FilePicker ya Onboarding ke project vocabulary se match nahi karta.
  3. **Matching engine weak:** `:439` filter simple `.toLowerCase().includes()` hai — keywords, fuzzy subsequence, ya synonyms nahi. Iska result: Actions scope mein `"terminal"`, `"settings"`, `"theme"`, `"sidebar"` type karne par kuch nahi milta; `"Open folder"` dhoondhne ke liye `"project"` type karne par bhi action nahi milta kyunki label mein word `"project"` hai hi nahi!
  4. `Files` scope ke empty state mein contextual guidance kam — agar koi project open nahi hai to generic "No results" dikhta hai.
  (Positive note: scope buttons `role="group"` mein `aria-pressed` use karte hain `:624–632` — accessible toggle state hai.)
- **Proposed change:**
  1. **Title & vocabulary unify:** Rail label aur Modal title ko `"Search"` (ya `"Search VibeGrid"`) karein — placeholder se match. `"Open folder"` ko **`"Open project…"`** karein (`MenuBar.tsx` se match). `APP_VIEW_LABELS` aur `MenuBar` ke nouns (NV-04) yahin bhi use karein.
  2. **Actions list expand + keywords:** Minimum useful app actions jodein: New session, New terminal, Open project…, Open settings, Search settings (direct Settings search focus), Switch model…, Toggle sidebar, Toggle theme, Open keyboard shortcuts — har action par `keywords: string[]` field (e.g. `"Open project…"` → `["folder", "repo", "repository", "workspace", "add project"]`, `"Open settings"` → `["preferences", "theme", "appearance", "keybindings"]`).
  3. **Matching improve:** `.toLowerCase().includes()` ke saath subsequence match (characters in order — jaise `"oppr"` → `"Open project"`) + keyword match support karein. Chhota pure function 20 lines ka hai; result scoring mein prefix match ko rank upar rakhein (existing `rankProjectFiles` pattern `WorkspaceLauncher.tsx:106` already file ranking karta hai — usko dekhein).
  4. Scope-specific empty state (CS-06 `<EmptyState>` primitive se): `Files` scope outside local project par message + primary button `"Open project to search files"` jo directly `onOpenProject` call kare. Live message search mein `useDeferredValue` (PF-04).
- **User benefit / impact:**
  `Cmd+K` se users actual kaam dhoondh sakte hain apni vocabulary mein (`"folder"`, `"project"`, `"theme"`, `"terminal"`) — bina exact label yaad kiye. Three overlapping search boxes (`Cmd+K`, `Cmd+P`, `Cmd+Shift+F`) ka farq clear hota hai.

---

### NV-03 — Primary navigation mein `Chat | Bot` switch ka `Bot` side sirf `"Coming soon"` dead-end hai
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `app/shell/ProjectRail.tsx:1093–1124` — `Workspace mode` switch (`Chat` | `Bot` with `aria-pressed`), aur Bot branch content `:1115–1123`.
- **Current issue / gap:**
  - Primary left rail mein top par `Workspace mode` switch hai: `Chat` aur `Bot` do buttons `aria-pressed` ke saath.
  - `Bot` select karne par poori rail body mein sirf static label `"Bot teammates"` aur `"Coming soon"` render hota hai — na koi actionable item, na existing Vibes/Agents link, na settings link, kuch nahi.
  - Isse do problems hoti hain:
    1. **Wasted prime navigation slot + broken trust:** Top-level mode switch jaisi sabse badi control user ko lagega app ka main paradigm hai. Click karte hi "Coming soon" dekhna user ko disappoint karta hai aur mode switch feature ko unreliable banata hai (user dobara us mode par nahi click karega, aur "Chat" switch par wapas aane ke baad bhi doubtful rehta hai).
    2. **Concept collision:** App mein pehle se `Vibes` / `Agents` concepts hain (`ProjectRail.tsx:1036` `"CLI Agent"`, `AgentsView` `<h1>Agents</h1>`). `Chat | Bot` labels in Vibes/Agents se alag shabdon mein hain — user confuse hota hai ki "Bot" aur "Agents" aur "Vibes" mein kya farq hai?
    3. **ARIA pattern mixing:** Buttons styled like tabs (`border-b` indicator etc. — yahan `Workspace mode` `aria-pressed` hai) — mutually exclusive mode select ke liye `Segmented` (`role="radiogroup"`, Arrow keys) ya proper tabs pattern behtar hai (cross-link AX-03).
- **Proposed change:**
  1. **Short-term recommended (S):** Jab tak Bot teammates ready nahi hain, `Chat | Bot` switcher ko primary rail se hata dein — default view Chat rahe. Agar internal testers ke liye feature-flag chahiye to `localStorage` / dev flag (`vibegrid.botTeammatesPreview`) ke peeche chhupayein (jaise `CANVAS_INCLUDED` pattern).
  2. **Alternative agar preview intentionally public hai:** Switch ko `Segmented` (`role="radiogroup"`, options `label: "Chat"` aur `label: "Bot (soon)"` — ya `preview` slot mein chhota `Soon` badge) banao, aur `Bot` body mein dead text ki jagah clear explanation + action dikhayo: `"Bot teammates abhi build ho rahe hain. Tab tak aap existing agents ke saath multi-agent workflows use kar sakte hain."` + buttons `Open Agents` aur `Open Vibes` jo existing views kholen. Isse dead-end ek meaningful redirect ban jaata hai.
  3. Agar Chat/Bot switch rehta hai to `aria-pressed` ki jagah `role="tablist"` (with `tabpanel`) ya `Segmented` `radiogroup` pattern use karein — dono alag buttons independent toggle nahi hain.
- **User benefit / impact:**
  Primary navigation mein koi bhi click disappointing "Coming soon" wall par khatam nahi hota. App ka concept model (Chat sessions vs Agents/Vibes) clear rehta hai aur user bharosa rakhta hai ki har main control kaam karta hai.

---

### NV-04 — Ek hi feature/action ke 3–4 alag naam har surface par (`PRs` vs `Inbox`, `CLI Agent` vs `Agents`, `Mono` vs `Vibe`)
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `features/workspace/model/appViewTabs.ts` (`APP_VIEW_LABELS`)
  - `app/shell/ProjectRail.tsx:1036` (`CLI Agent`), `:1138` (`Search sessions`), `:1145–1153` (`By project` / `Recent`)
  - `features/fleet/ui/AgentsView.tsx:142` (`<h1>Agents</h1>`)
  - `app/shell/MenuBar.tsx:362` (`label: "PRs"`, `shortcut("App: Inbox", ...)`), `:321–334` (`"Close Pane"`, `"Close Other Tabs"`, `"Close All Tabs"`)
  - `features/settings/model/settings.ts:1543` (`App: Toggle Mono` label), `:84`, `:1747–1757` (`validateKeybindingShortcut` conflict string), `:1921–1935` (`filterKeybindings` special-case)
  - `features/settings/ui/pages/keybindings.tsx:105` (`command === "App: Toggle Mono" ? "App: Toggle Vibe" : command`)
- **Current issue / gap:**
  1. **`Inbox` vs `PRs` content mismatch bhi hai:** Rail aur MenuBar label `"PRs"` hai, par settings section `inbox` label `"Inbox"` (`settings.ts:142`) aur internal command `App: Inbox` hai. Inbox mein sirf PRs nahi — notification categories mein `pullRequests` ke saath `issues` (`notificationPreferences.ts:2–3`), settings keywords mein `linear jira` (`settings.ts:146`), aur code mein `linkedWorkItem` (Linear/issues) maujood hai. Non-PR items aane par `"PRs"` naam misleading hai.
  2. **Verified broken Keybindings search consequence:** Keybindings page par filter (`settings.ts:1927–1933`) `row.command` string match karta hai. Row ka command `"App: Inbox"` hai — **user MenuBar mein `"PRs"` dekhta hai aur Keybindings search mein `"PRs"` type karta hai -> result `"No matching shortcuts"` aata hai** (`keybindings.tsx:196`)! Wahi problem `"CLI Agent"` search mein (command `"App: Agents"` / view) aur `"Mono"` vs `"Vibe"` mein bhi — `"Vibe"` ke liye developers ne `settings.ts:1930–1931` aur `keybindings.tsx:105` mein **hardcoded `if (command === "App: Toggle Mono")` special-case** lagaya hua hai. Hardcoded per-label special-case scale nahi karta aur already leak ho raha hai: conflict error message `Already used by ${owner}` (`settings.ts:1747–1757`) raw internal command string `${owner}` print karta hai — to user ko dikhta hai `"Error: Already used by App: Toggle Mono"` jab screen par row `"App: Toggle Vibe"` ke naam se likhi hai!
  3. **`Agents` vs `CLI Agent`:** Narrow rail label `"CLI Agent"` (`ProjectRail.tsx:1036`) vs `AgentsView` heading `"Agents"` aur `APP_VIEW_LABELS` `"Agents"`.
  4. **`Close Pane` vs `Tab`:** File menu mein `id: "close_tab"` label `"Close Pane"` hai par next items `"Close Other Tabs"`, `"Close All Tabs"` hain (`MenuBar.tsx:321–334`). Dock tabs ko kuch jagah "workspace tab", kuch "panel", kuch "pane" kaha gaya hai.
- **Proposed change:**
  1. **Canonical product nouns doc/table banao (`features/workspace/model/appViewTabs.ts` expand karke single `FEATURE_LABELS` source):**
     - Inbox feature: label **`"Inbox"`** everywhere (rail, MenuBar, tab title — ya agar PR-focused view intentionally hai to content scope match kare; recommended `"Inbox"` kyunki issues/tasks bhi aate hain). Shortcut command label ko `App: Inbox` rehne dein aur alias add karein.
     - Agents view: **`"Agents"`** everywhere (`ProjectRail.tsx:1036` `"CLI Agent"` → `"Agents"`). Underlying harness sub-mode (CLI) tooltip ya subtitle mein aa sakta hai.
     - Close menu items: `"Close Tab"` (ya `"Close Workspace Tab"` — teeno mein `"Tab"` noun consistent, `id` mapping preserved rakhein taaki existing commands na tootein).
  2. **`filterKeybindings` aur conflict messages mein label/alias system:**
     - `KeybindingRow` mein `label` (display string) aur `keywords`/`aliases` field add karein; `filterKeybindings` ko `row.label`, `row.aliases` aur `row.keys` par search karwao — hardcoded `row.command === "App: Toggle Mono"` special-case delete karke data mein `aliases: ["vibe", "mono", "app: toggle vibe"]` daal do.
     - Command labels ke liye shared `displayCommandName(command)` helper banayein (`"App: Toggle Mono"` → `"App: Toggle Vibe"`, future renames ke liye map) — aur `validateKeybindingShortcut` conflict message mein raw `owner` ki jagah `displayCommandName(owner)` print karein. Isse `"Already used by App: Toggle Vibe"` dikhega — UI row label se match karega!
- **User benefit / impact:**
  User jo naam menu mein dekhta hai wahi naam Keybindings search mein type kar sakta hai aur wahi naam conflict message mein padhta hai. App English copy ka confidence aur polish badhta hai (specially non-native English speakers ke liye ek naam baar-baar repeat hona clarity deta hai).

---

### NV-05 — Settings section badalne par local state reset hoti hai, double search confusing hai, aur narrow-rail gear extra click leta hai
**Priority:** P1 | **Effort:** M | **Larger change (chhote sub-fixes S ke)**

- **Affected screen / component:**
  - Section switching: `features/settings/ui/SettingsView.tsx:428–441` (`<div key={section}>` aur `{pages[section]}` sirf active page render karta hai), `onSelectSettingsSection` `app/hooks/useWorkspaceActions.tsx:1549–1552` (`startTransition` nahi hai).
  - Local page state example: `features/settings/ui/pages/keybindings.tsx:115–124` (`const [query, setQuery] = useState("")` component local state hai).
  - Two search inputs: Header `SettingsSearch` (`SettingsView.tsx:500–513`, placeholder `"Search settings"`) vs Keybindings body filter (`keybindings.tsx:182–193`, placeholder `"Search shortcuts"`, `aria-label="Filter keybindings"`).
  - Empty Keybindings description: `features/settings/model/settings.ts:81–85` (`description: ""` — baaki saare sections ke descriptions non-empty hain `:57–163`).
  - Narrow-rail settings menu: `app/shell/SettingsQuickMenu.tsx:96–104` (gear icon button).
- **Current issue / gap:**
  1. **State loss on tab switch:** Settings rail mein `Providers` ya `Keybindings` open karke user search/filter type karta hai, ek minute `Appearance` dekhne jaata hai aur wapas aata hai — `<div key={section}>` aur sirf `{pages[section]}` mount hone ki wajah se purana page **unmount** ho jaata hai aur `query`/local form filters **reset** ho jaate hain. (Scroll position bhi top par chala jaata hai — section switch par scroll-top natural hai, par unsaved local form inputs ya filter text kho jaana frustrating hai.)
  2. **Double search confusion:** Keybindings page par upar header mein `"Search settings"` box aur turant neeche page mein `"Search shortcuts"` box — do input boxes ek screen par. Agar user Keybindings page par hai aur upar header wale box mein `"shortcut"` ya `"zoom"` type karta hai, to wo Keybindings ke andar shortcuts filter nahi karta — Settings sections dropdown kholta hai (`general` keywords mein `"zoom"` hai `settings.ts:78`) aur page jump karwa deta hai!
  3. **Missing subtitle visual rhythm:** `keybindings` `description: ""` (`settings.ts:84`) — `PageHeader` (`settingsPrimitives.tsx:20`) `description` falsy hone par `<p>` render hi nahi karta. Har doosre section mein subtitle hai, Keybindings mein title ke neeche directly border aata hai — visual rhythm break.
  4. **Gear icon = extra click:** Narrow rail mein gear (`SettingsQuickMenu.tsx:96–104`) standard convention hai "Settings kholne ke liye gear". Par click karne par Settings nahi khulti — ek dropdown khulta hai jisme user ko `"All settings"` (ya specific item) dobara click karna padta hai. Extra step har baar.
  (Cross-reference NV-08: isi `SettingsQuickMenu` ki theme list aur focus styles mein bhi issues hain — wahan detail hai taaki yahan repeat na ho.)
- **Proposed change:**
  1. Per-section transient UI state (filter query, sort, active sub-tab) ko component local `useState` se nikaal kar `SettingsView` level par ek small map (`useRef<Record<section, PageUiState>>` ya state store) mein persist karein — unmount ke baad wapas aane par restore ho. Unsaved text inputs (form fields) jo auto-save nahi hote unhe to save/unmount guard chahiye (Hook/MCP forms mein check karein — dirty state ho to section switch par inline `"Discard unsaved changes?"` confirm — cross-link IF-06, native `window.confirm` nahi).
  2. **Search unification:** Settings header `SettingsSearch` ko **scope-aware** banayein ya Keybindings page ke filter ko header search se link karein:
     - Option A (best UX): Header `SettingsSearch` results dropdown mein top par do groups dikhayein — `"Shortcuts matching '…'"` (current section Keybindings ho toh inline ya click to filter) aur `"Settings pages & options"`. Simpler alternative: Keybindings body search ko hata kar header `SettingsSearch` ka query agar current section Keybindings hai to direct shortcut rows bhi filter kare (dropdown mein `"Filter this page"` toggle default on jab user page ke input ko focus kare). Simplest low-risk option: Keybindings body ke filter input ko hi primary rakho aur header search ke placeholder ko `"Search settings sections & options"` karo — lekin do boxes hain tab bhi. Recommended: **ek hi search input** — jab active section `keybindings` ho, header `SettingsSearch` `mode="shortcuts"` mein chala jaaye aur shortcut rows filter kare (with a scope chip `"Shortcuts"` in input prefix — remove chip click par global settings search). Isse user confusion zero hoga.
  3. `keybindings` description add karein (English, style matching others): `"Click a shortcut to record a new key combination, or reset to defaults."` — abhi `keybindings.tsx:179–180` mein yahi line body mein `<p>` mein hai — isko `PageHeader` description mein le jao aur body `<p>` hata do (duplicate copy bhi hat jayega aur subtitle gap bhi bhar jayega!).
  4. Narrow-rail gear click ko directly `onOpenSettings()` (All settings / last section) par point karein. Appearance quick switch chahiye toh gear ke bagal mein alag small palette icon ya quick menu right-click pe rakho — default primary click Settings open kare.
- **User benefit / impact:**
  Settings mein ghoomte waqt aadhi typing ki hui search/filter mehnat nahi jaati; ek hi predictable search se users shortcuts aur settings dono dhoondh sakte hain; gear icon convention ke mutabik behave karta hai.

---

### NV-06 — Main app mein keyboard shortcut cheat sheet nahi hai, aur kuch shortcuts hardcoded/unremappable hain
**Priority:** P1 | **Effort:** M | **Larger change**

- **Affected screen / component:**
  - `features/settings/model/appShortcuts.ts:13–30` (`APP_SHORTCUTS` list), `appShortcuts.ts:48–60` resolver.
  - F2 hardcode: `app/shell/Sidebar.tsx:1522` (`{ kind: "item", id: "rename", label: "Rename", shortcut: "F2" }`) aur `:3869–3871`, `:3920–3922` (`event.key === "F2"` direct check).
  - Comparison (positive): `MenuBar.tsx:260` `shortcut("Session: New", `${MOD}N`)` custom keybindings ko read karta hai; Canvas mein `?` help hai (`features/canvas/ui/editor/CanvasToolbar.tsx:463` `"Keyboard shortcuts (?)"` — par Canvas dev-only hai release build mein!).
  - Existing helper: `shared/ui/formatShortcutKeys.ts` (formatting utility already maujood).
- **Current issue / gap:**
  1. **No cheat-sheet in main app:** `?` shortcut help sirf Canvas editor mein hai — main workspace, composer, diffs, sidebar mein `?` dabaane par koi shortcut reference nahi khulta (aur composer input mein `?` type hota hai toh conflict avoid karne ke liye global `Cmd/Ctrl+/` safest hai). Users ko Settings → Keybindings page kholna padta hai (jo app context se bahar le jaata hai).
  2. **F2 bypasses keybinding system:** Rename session F2 hai — context menu string `"F2"` hardcoded (`:1522`) aur keydown listener `event.key === "F2"` hardcoded. Isliye:
     - F2 **Keybindings settings page par appear nahi hota** (wahan list `currentKeybindings()` se banti hai — user usko dekh nahi sakta, disable nahi kar sakta, ya kisi aur key se rebind nahi kar sakta — jaise keyboard laptop mein `Fn+F2` media key pe hota hai!).
     - Context menu mein bhi hardcoded `"F2"` string hai — user override system mein kuch bhi kare to label nahi badlega.
  3. **View shortcuts uneven:** `APP_SHORTCUTS` mein Inbox (`Cmd+Shift+I`), Notes (`Cmd+Shift+O`) hain, par Board, Tasks, Agents, Automations, Usage ke liye koi default shortcut nahi hai — aur unhe Keybindings page mein customize bhi nahi kiya ja sakta jab tak command registry mein na hon (`currentKeybindings()` list check karein).
  4. Context menus mein hardcoded vs live shortcut labels mix: Sidebar kuch places par shortcut strings hardcode karti hai — user overrides kare to menu galat shortcut dikhata hai (functional mismatch + trust loss).
- **Proposed change:**
  1. **Global shortcut cheat-sheet modal:** `Cmd/Ctrl+/` (recommended — text inputs mein normal typing conflict zero) aur optional non-input context mein `?` par ek `Modal` khulne de jo `currentKeybindings()` (user overrides + disabled states ke saath live data — jaise `keybindings.tsx:117–123` mein already subscribe hota hai) aur `formatShortcutKeys` (platform symbols `⌘ ⇧ ⌥ ↵`) se searchable reference render kare. Top par chhota search input + section groups (`App`, `Session`, `Composer`, `Tabs`, `Editor`). Har item ke baad chhota `"Rebind"` link jo `openSettings("keybindings")` deep-link kare.
  2. **F2 (aur similar hardcoded actions) ko keybindings registry mein daalein:** Command `"Session: Rename"` (default `F2`) register karein, `Sidebar.tsx` keydown aur context menu label dono `keybindingPressed("Session: Rename", event)` aur `shortcutLabel("Session: Rename")` se read karein (exact pattern `MenuBar.tsx:260` already use karta hai). Sidebar ke baaki hardcoded `shortcut:` strings audit karke live resolver se connect karein.
  3. High-value views (Board, Tasks, Agents, Automations) ko keybinding commands mein add karein — default shortcut optional (`default: null` allowed — Keybindings page par list toh honge hi aur user assign kar payega bina default conflict kiye).
- **User benefit / impact:**
  Laptop users (jahan F-keys media keys hain) aur keyboard-first users shortcuts customize kar sakte hain; har menu item user ka actual remapped shortcut dikhata hai; `Cmd+/` se kisi bhi screen par bina context chhode reference khul jaata hai.

---

### NV-07 — Windows/Linux `MenuBar` menus adhure hain (Settings aur Edit gayab) aur menubar keyboard/ARIA semantics missing hain
**Priority:** P2 | **Effort:** M | **Larger change**

- **Affected screen / component:** `app/shell/MenuBar.tsx` — `getMenuItems` (`:255–427`), `MENUS` array (`:434–438`), top-level trigger buttons (`:449–473`), `ExplorerMenu` dropdown (`:476–485`).
- **Current issue / gap:**
  1. **Settings kahin bhi MenuBar mein nahi hai:** File menu items (`:255–342`): New Session/Tab/Terminal/Window, Autosave, Open Project, Import Conversations, Search, Go to File, Find in Files, Close Pane, Close Other Tabs, Close All Tabs, Check for Updates — **Settings item nahi hai**. View menu (`:343–410`): Toggle Sidebar, Toggle Session Sidebar, PRs, Notes, Library, Toggle Terminal, Switch Model, Toggle Changes, Zoom — **Settings nahi hai**! Terminal menu bhi nahi. Users Windows/Linux par `Ctrl+,` yaad na kare toh menus se Settings tak pahunch hi nahi sakte.
  2. **Sirf 3 top-level menus (`File`, `View`, `Terminal`):** `Edit` menu nahi (Undo, Redo, Cut, Copy, Paste — text editing discoverability aur accessibility ke liye Windows/Linux desktop convention). App-level items (`Check for Updates…` currently File ke sabse bottom mein `:338`) alag App menu mein neeche nahi — convention ke hisaab se Windows apps mein File mein chalta hai, par Settings File ke bottom mein rehna bhi standard hai (VS Code File → Preferences mein daalta hai).
  3. **View menu incomplete:** `APP_VIEW_LABELS` mein views hain (`Cockpit`, `Board`, `Tasks`, `Agents`/`CLI Agent`, `Connectors`, `Automations`, `Usage & Analytics`) — MenuBar View mein inme se **ek bhi nahi hai** (sirf PRs aur Notes hain).
  4. **ARIA & keyboard menubar behavior missing:**
     - Container `<div>` (`:441–445`) mein `role="menubar"` nahi hai.
     - Top-level buttons (`:449–472`) mein **`aria-haspopup="menu"` aur `aria-expanded` nahi hai** — screen reader ko pata hi nahi chalta ki yeh menu kholte hain aur kaunsa open hai (`isActive` sirf background color `bg-selection-hover` se dikhaya hai — hover state jaisa hi).
     - Top-level buttons par `onKeyDown` nahi hai — **ArrowLeft / ArrowRight** se `File` → `View` → `Terminal` move nahi kiya ja sakta, Alt mnemonics (`Alt+F`, `Alt+V`) nahi kaam karte. `onMouseEnter` par menu switch hota hai (`:460–464` — mouse hover par switch hota hai par keyboard Arrow keys par nahi).
     - Dropdown label lowercase `${activeMenu} menu` (`:481` -> `"file menu"`, `"view menu"`) — capitalization inconsistent.
- **Proposed change:**
  1. Menu structure complete karein:
     - File ke bottom mein `"Settings…"` (`shortcut("App: Settings", `${MOD},`)` — `Cmd/Ctrl+,` `appShortcuts.ts:23` mein already default hai!).
     - `Edit` menu jodein (`Undo`, `Redo`, separator, `Cut`, `Copy`, `Paste`, `Select All` — `document.execCommand` fallback ya focused editor/`input` native command pass-through; Tauri native menu integration agar already hai to usko sync karein).
     - `View` mein baaki views add karein (Board, Tasks, Agents, Automations, Usage & Analytics, Connectors — `APP_VIEW_LABELS` se labels draw karein taaki naming drift na ho — NV-04).
  2. Menubar semantics & keyboard implement karein:
     - Root container `role="menubar"` `aria-label="Application menu"`.
     - Triggers `role="menuitem"` (ya `<button role="menuitem">`), `aria-haspopup="menu"`, `aria-expanded={isActive}`, `aria-controls={activeMenu ? menuId : undefined}`.
     - Roving tabindex: active/last trigger `tabIndex={0}`, baaki `-1`. `onKeyDown` on bar: `ArrowRight`/`ArrowLeft` move focus + open next menu if one is already open; `Home`/`End` first/last; `ArrowDown`/`Enter`/`Space` open menu and focus first item (`ExplorerMenu` already first item focus karta hai — verify, `accessibility.spec.ts:119` menu open par `first` focused assert karta hai — toh `ExplorerMenu` focus behavior already achha hai!). Alt mnemonics `aria-keyshortcuts` + label underline (`File` → `F` underline on Alt press, minimal polish).
     - Dropdown `ariaLabel={`${label} menu`}` (title-case label use karein `File menu`).
- **User benefit / impact:**
  Windows aur Linux desktop users (jo non-Mac menu bar use karte hain) ko standard desktop app ka menu experience milega — Settings, Edit aur saare views discoverable honge, screen reader aur keyboard-only users menu bar ko aaraam se chala payenge.

---

### NV-08 — `SettingsQuickMenu` (narrow rail quick menu) hardcoded themes, weak focus aur extra-click gear dikhata hai
**Priority:** P2 | **Effort:** S (theme list + focus classes) / M (full menu semantics) — S pass | **Backlog**

- **Affected screen / component:** `app/shell/SettingsQuickMenu.tsx` — `THEMES` (`:21–26`), `ITEM` class string (`:27`), keyboard handler `onKeyDown` (`:70` area), gear trigger (`:96–104` — NV-05 ke click behavior ke saath mila lo, yahan keyboard/theme details hain).
- **Current issue / gap:**
  1. **Hardcoded 4 themes only:** `THEMES` sirf `System`, `Light`, `Dark`, `Liquid Glass` list karta hai. Working tree mein custom theme library / `useActiveTheme` active hai (`SettingsView.tsx` imports `useActiveTheme` from `../../themes/library`) aur `appearance.tsx` mein custom theme system maujood hai. User koi custom theme apply kare aur phir narrow-rail quick menu khol kar dekh to usme uski active custom theme **dikhti hi nahi** — current active indicator galat show hoga (koi radio checked na ho ya System checked lage).
  2. **Keyboard focus invisible-ish:** `ITEM` (`:27`) class mein `focus-visible:bg-selection focus-visible:outline-none` hai — global focus ring explicitly remove karke sirf `--color-selection` background deta hai jo Light mein `5%` (`1.09:1` contrast) aur Dark mein `7%` (`1.18:1`) hai. Menu arrow keys se item switch karne par user ko dekhne mein mushkil hota hai ki highlight kis par hai (specially selection indicator 5% hone par).
  3. **Roving menu keyboard selector:** `onKeyDown` (`:70`) menuitems query karta hai (`[role="menuitem"]`) — submenu/theme radio items (`menuitemradio`) par alag handling hai (`:70` area mein `appearanceTrigger` check). Menu open hone par initial focus aur ArrowLeft/Right submenu return cleanly kaam karna chahiye — `CompactPopover`/`Popover` pattern use karke standardize karna safe hai (project mein `CompactPopover` already shared hai).
- **Proposed change:**
  1. Theme radio list ko hardcoded array ki jagah theme model selector se derive karein (same source jo Appearance page use karta hai — `useAppearanceSettings` / theme library `useActiveTheme`), aur custom active theme ho to usko list mein current checked item ke roop mein include karein (`{ value: customId, label: activeCustomTheme.name }`).
  2. `ITEM` focus class mein `focus-visible:outline-none` hataayein aur global 2px focus ring (VD-02 ke baad high contrast) lage, ya `focus-visible:bg-content/12 focus-visible:text-content focus-visible:outline-2 focus-visible:outline-[var(--color-focus-ring)]` do — background tint + solid ring dono se focus clearly visible rahe.
  3. Keyboard navigation: root menu ArrowDown/ArrowUp roving focus (existing), ArrowRight submenu open + first radio focus, submenu par ArrowLeft submenu close + trigger focus, Escape sirf topmost layer close (`Popover` already ye karta hai — custom overrides mein `event.defaultPrevented` respect karein).
- **User benefit / impact:**
  Quick theme switcher hamesha current actual theme dikhata hai (custom themes bhi), aur keyboard users menu items navigate karte waqt highlight clearly dekh payenge.

---

# Area 4 — Interaction Flow (Dialogs, Approvals, Onboarding, Forms, Error Recovery)

### IF-01 — Onboarding Providers aur Project steps dead-end hain; copy aur swatches mein bugs hain
**Priority:** P1 | **Effort:** M (Part A S hotfixes ke saath) | **Larger change**

- **Affected screen / component:** `app/onboarding/OnboardingDialog.tsx` — `STATUS_PROVIDERS` (`:55–58`), mount-only probe (`:90–111`), Providers step UI (`:152–166`), Project step (`:168–183`), Theme step swatches (`:185–211`, swatch `:192`), `"Four spots"` copy (`:47`), `"Show me around"` button (`:214–222`) vs Continue (`:242–248`).
- **Current issue / gap:**
  1. **Provider status read-only hai — sign-in ka raasta nahi:**
     - `STATUS_PROVIDERS` mein sirf **Claude Code aur Codex** hain — jabki app providers mein aur bhi harness support karti hai (`settings.ts:102` keywords `"claude codex gemini cli"`, Settings → Providers mein multiple CLIs). Onboarding sirf 2 providers dikhata hai aur baki ke baare mein kuch nahi batata (baki supported CLI users sochte hain app unhe support nahi karti!).
     - Step par user ko sirf status strings milte hain: `"Signed in"`, `"Signed out"`, `"Check in Settings"`, fallback `"Sign in from Settings"` — **koi button, link ya action nahi hai** ki click karke Settings khule ya Sign in shuru ho!
     - Auth probe sirf mount `useEffect` (`:90–111`, deps `[]`) par **ek hi baar** chalta hai. Agar user another window/terminal mein `claude login` kare aur wapas aaye, toh status stale `"Signed out"` hi dikhta rahega — **Recheck button nahi hai**.
     - Continue button (`:242–248`) auth state ke bawajood enabled hai — user flow finish karta hai aur empty chat khol kar prompt bhejta hai, aur wahan pehli baar error milta hai ki provider authenticated nahi hai! First-run ka sabse critical moment (first prompt success) yahin fail hota hai.
  2. **Project step (`:168–183`):** `"Add project"` button aur count text hai, par `projectCount === 0` par bhi Continue enabled hai aur koi explanation nahi ki project ke bina kya hota hai (general chat possible hai — `EmptySession` mein `generalActions` hain `Make a plan`, `Explain code`, `Draft a spec` — isko bolna chahiye: `"You can start without a project for general chat, or add a folder for codebase work"` — abhi user ko lagta hai project mandatory hai ya confused rehta hai).
  3. **Copy bug:** Onboarding tour step text kehta hai `"Four spots explain..."` (`:47`), par `featureTour.ts` `TOUR_SPOTS` mein **5** spots hain (`rail`, `composer`, `changes`, `browser`, `inbox` — `useState`/`resolveTourSteps` anchors filter karta hai, toh kuch din 3, kuch din 5 bhi dikh sakte hain — lekin hardcoded `"Four"` kabhi match nahi karta jab 5 hon!).
  4. **Theme swatches missing state semantics:** Theme option buttons `data-selected` attribute use karte hain (`:192`), lekin `aria-pressed` ya `role="radio"` + `aria-checked` nahi — screen reader ko pata nahi chalta kaunsa theme swatch selected hai! Aur `THEME_SEEDS` sirf `hue`/`saturation` tint apply karte hain (`:116–121` — `applyThemeTint` + save hue/sat), jabki default theme `theme-glass` hai (`index.html:37`) — Glass theme ke upar hue tint ka effect visual swatch jitna crisp nahi aata (swatch mein solid colors dikhate hain, apply tint hota hai).
  5. **Competing CTAs on same step:** Tour step par `"Show me around"` (`:214–222`) aur `"Continue"` (`:242–248`) dono dikhte hain. `startTourFromOnboarding` (`useWorkspaceCore.tsx:284–288`) onboarding complete karke tour kholta hai, par user ke liye dono buttons ka outcome clear nahi — kya Continue tour ke bina app kholta hai? Primary/secondary hierarchy clear honi chahiye (ek primary button).
  6. Low contrast helper text: `:160` aur `:177` `text-content/45` (12px text — Light theme par **2.43:1**, Dark par **3.96:1** — dono AA fail).
- **Proposed change:**
  1. **Providers step actionable banayein:**
     - Har provider row mein right side actual action button dein: signed out → `"Sign in"` (existing provider sign-in flow reuse karein — `App.tsx` imports `ProviderSignInDialog` aur `SignInTerminalDialog` already maujood hain; ya simple link `"Open provider settings"` jo onboarding ko minimize/temporary close karke `openSettings("providers")` kholkar sign-in ke baad onboarding resume kare — onboarding state persist hota hai `resetTourSeen`/onboarding flags ke through, verify karke `onOpenProviderSettings` prop add karein).
     - Top right mein `"Recheck"` button + provider step par `useEffect` re-run whenever step becomes active (user Providers settings se wapas aaye to fresh status check ho). Status probe ke dauran `"Checking…"` indicator dikhayein.
     - Ek row `"Other CLI agents"` add karein: `"Gemini and other supported CLIs can be set up in Providers settings"` + link — user ko pata rahe options kya hain.
     - Agar koi provider sign-in nahi hai to Continue par clear subtitle do: `"Continue — sign in later in Settings"` (honest expectation setting!) aur next empty session screen par provider setup hint card dikhayein.
  2. **Project step copy & choice clear:** Continue button label ya subtitle dynamic karein: `projectCount === 0` par secondary text `"Continue without a project (general chat)"`, primary CTA `"Add project folder"` prominent rakhein. Zero-project block mat karein kyunki general chat supported hai (`SessionPane.tsx:1144` `EmptySession` `onGeneralChat` / `generalActions` isko confirm karta hai) — bas user ko choice clearly dikhao.
  3. **Copy & a11y quick fixes (S — Day 1):**
     - `"Four spots"` → dynamic count: `` `${TOUR_SPOTS.length} short tips explain...` `` (ya static `"A quick tour explains..."` bina count liye — best! Count kabhi hardcode na ho).
     - Swatch buttons par `aria-pressed={selected}` (ya `role="radio"` + `role="radiogroup"` on container) add karein.
     - Helper text `text-content/45` → `text-content-muted` (non-glass ~5.2:1+).
  4. **Single clear CTA path:** Tour step par primary button `"Show me around"` aur secondary link `"Skip tour and start"` (`onClose`/`completeOnboarding` call kare) — do equally-weighted buttons na hon. Theme swatches preview ko actual selected theme preset ke match karayein (Glass preview card dikhakar Glass tint, ya swatches ke liye clear mini-preview box jo exact selected hue/sat + background dikhaye).
- **Proposed user benefit / impact:**
  Naye users pehle 2 minute ke andar working, authenticated session start kar payenge bina terminal ya settings ko guess kiye — app ka activation funnel directly improve hoga. Screen reader users swatch selection aur tour structure clearly samajh sakte hain.

---

### IF-02 — `ShortcutEditor` mein Tab recording loop keyboard trap hai, conflicts ka koi resolution raasta nahi, aur error popover clip hoti hai
**Priority:** P1 | **Effort:** M | **Larger change**

- **Affected screen / component:**
  - `features/settings/ui/ShortcutEditor.tsx` — bare Tab handler (`:78–81`), general recording key swallow (`:82–83`), `String(reason)` error formatting (`:55`), dynamic width (`:150`), `onFocus`/`onClick` recording start (`:160–161`), absolute recording hint & error (`:183–198`).
  - Conflict throw: `features/settings/model/settings.ts:1747–1757` (`validateKeybindingShortcut`).
  - Clipping containers: `Group` card `overflow-hidden` (`settingsPrimitives.tsx:68`) aur Keybindings grid card `overflow-hidden rounded-xl` (`keybindings.tsx:202`).
- **Current issue / gap:**
  1. **Keyboard trap loop (P1 a11y blocker):**
     - Recording state mein jab user `Tab` dabata hai (bina modifier ke — `e.key === "Tab"`): `:78–81` handler sirf `setRecording(false); return;` karta hai — **`event.preventDefault()` nahi karta**.
     - Browser focus next shortcut input par move karta hai. Keybindings grid (`keybindings.tsx:203`) mein **saare inputs ek hi grid mein side-by-side hain** — agla focusable element **almost always agla `ShortcutEditor` input hi hai**!
     - Us input par `onFocus={beginRecording}` (`:161`) hai — turant **next input bhi recording mode mein chala jaata hai**!
     - Ab `:82–83` user ke agle keys par `event.preventDefault(); event.stopImmediatePropagation();` chala deta hai — user Tab dabaye to phir next input recording mein! **Keyboard-only user Tab press karte-karte saare shortcuts automatically overwrite/re-record karta hua ghoomta hai aur normal page Tab navigation wapas nahi paa sakta** (Esc hi bachata hai, aur wo shortcut cancel karke bhi focus trap zanjeer mein hai). Worse: recording input global shortcut handler ko temporarily mute kar raha hai (`data-shortcut-recorder-active` `useWorkspaceChrome.tsx:58` guard exists — jo streaming/close shortcuts ko block karta hai while recording).
  2. **Conflict dead-end + bad error text:**
     - `validateKeybindingShortcut` cross-command conflict par directly `throw new Error(\`Already used by ${owner}\`)` karta hai (`settings.ts:1747–1757`) — koi **"Reassign anyway"** ya **"Unbind existing command and apply"** option nahi.
     - UI `:55` `String(reason)` use karta hai — JavaScript mein `String(new Error("Already used by X"))` produce karta hai **`"Error: Already used by X"`** (`"Error: "` prefix double/redundant dikhta hai).
     - `${owner}` raw command id hai — to user ko `"Error: Already used by App: Toggle Mono"` dikhta hai jab row UI label `"App: Toggle Vibe"` hai (NV-04 cross-link).
  3. **Clipped feedback:** Recording hint aur `<p role="alert">` error dono `absolute top-full ... text-ui-2xs` / `whitespace-nowrap` hain (`:183–198`). Parent cards `overflow-hidden` hain (`settingsPrimitives.tsx:68`, `keybindings.tsx:202`). Result: grid ke bottom row ya right edge column ka error bubble **card border par kat jaata hai (clipped)** — aur `whitespace-nowrap` long error `"Already used by App: Toggle Vibe"` ko horizontal clip karta hai, jisse user poora message hi nahi padh pata!
  4. **Layout shift while recording:** Input width `calc(length ch + 18px)` (`:150`) dynamically shortcut text length ke saath badalti hai — key press karte hi grid cell ka content jump karta hai aur saamne ka icon (`resetVisible` button) left-right shift karta hai.
- **Proposed change:**
  1. **Tab behavior fix (recording contract):**
     - Bare `Tab` (no modifiers, or explicitly any Tab press in recording) ko **cancel recording (without assigning)** aur **input focus recording mode mein na chhore ya next normal control par jane de**:
       - Sabse clean: recording input `readOnly` hata kar normal button/combobox banaayein? Minimal change: recording start sirf `onClick` (mouse) aur explicit `Enter`/`Space` keypress par karein — **`onFocus` par auto-start recording hata dein (`:161` remove)**! Tab se koi bhi input focus mein aaye to wo recording mein na jaye; user dekh kar `"Press Enter to record"` hint padh kar Enter dabaye to record shuru ho. Isse keyboard navigation har shortcut ke paas ruk kar pass aaraam se Tab kar sakta hai.
     - Agar recording active ho aur user bare `Tab` dabaye to `event.preventDefault()` karke `setRecording(false)` karein (focus usi input par rahe) — taaki koi naya shortcut accidentally na record ho aur next input chain reaction na shuru ho. `Escape` recording cancel karein.
  2. **Conflict handling UX:** `onSave` flow mein structured conflict return karein (`{ ok: false, conflictWith: ownerCommand }` ya custom typed error class `KeybindingConflictError` jisme `ownerCommand` ho) taaki UI mein:
     - Clean message: `` `"Already used by ${displayCommandName(owner)}."` `` (no `"Error: "` prefix, human label).
     - Inline actions next to message (inside card flow, popover nahi!): buttons **`Reassign`** (existing command se unbind karke naye par assign kare — `saveKeybindingTransaction` mein atomic override add kare jo purane command ko `disabled: true` ya unassigned kare — backend/transaction layer `keybindings_set_overrides` already overrides map leta hai, to dono overrides ek saath save ho sakte hain) aur **`Cancel`**. Optional `"Swap keys"` agar target command ka old shortcut bhi user ke purane shortcut ko de.
  3. **Inline non-clipped feedback:** Recording status aur error ko `absolute top-full` overlay se hata kar input ke neeche normal document flow mein `<p>` mein render karein (ya tooltip `Popover` portal mein jo card `overflow-hidden` se bahar nikle — `Popover` already portal karta hai aur `InDialog`/anchor positioning handle karta hai!). Normal flow mein card height smoothly badhe (fixed height slot `min-h-4` de sakte hain taaki shift na ho — zero layout jump, zero clipping). Error text par `whitespace-normal` aur `leading-snug` rakhein. Raw `String(reason)` ki jagah `reason instanceof Error ? reason.message : String(reason)` use karein (sabse pehle message clean karein — aur project mein `providerFailureDetail` pattern jaisa clean message extractor reuse kar sakte hain).
  4. **Stable input width:** Input width fixed rakhein (`w-28` ya `min-w-28`) — uske andar text scroll/truncate ho jaye during recording (`→` symbol + modifier icons compact dikhein) taaki width type karte waqt na badle.
- **User benefit / impact:**
  Keyboard-only users aur laptop users shortcut customize kar sakte hain bina loop mein phanse; conflicting shortcut ko ek click mein replace kar sakte hain; error message poora aur readable dikhta hai bina kate hue. Feature jo settings ka sabse frustrating form hai, woh dependable ban jaata hai.

---

### IF-03 — Stacked dialogs par Escape galat layer ko band karta hai (aur mixed custom dialogs par double-close hota hai); default focus Close X par hai
**Priority:** P1 | **Effort:** M overall (Part A — topmost Escape stack + dismiss props — Effort **S**) | **Quick Win (Part A) + Larger (Part B)**

- **Affected screen / component:** `shared/ui/Modal.tsx` — `Props` (`:38–48`), focus scope `initialFocus` (`:68–72`), Escape `window` capture listener (`:78–94`), Close button (`:144–154`), backdrop `onMouseDown` (`Modal.tsx` outer backdrop), aur test `tests/browser/accessibility.spec.ts:65` (`await expect(close).toBeFocused()`). Cross-component Escape conflict: `features/environment/ui/EnvironmentPanel.tsx:1011–1019` (`OutputDialog` custom Escape listener).
- **Current issue / gap:**
  1. **Wrong-layer Escape (two stacked `Modal`s) — verified event order:**
     - Har mounted `ModalPanel` `window` par `keydown` listener **capture phase (`true`)** mein lagata hai (`:92`). DOM spec ke mutabik ek hi target (`window`) aur same phase par listeners **registration (mount) order** mein fire hote hain — `event.stopPropagation()` (`:89`) same target ke baaki listeners ko **nahi rokta** (`stopImmediatePropagation()` hi rokta hai).
     - Parent modal pehle mount hua → parent ka listener pehle chala → wo `event.defaultPrevented` false payega, `event.preventDefault()` (`:88`) call karke **`parent.onClose()` execute kar lega**.
     - Uske baad child (top) modal ka listener chalega, par `:82` `event.defaultPrevented` abhi `true` hai isliye return kar jaata hai.
     - **Result:** User jis modal ko dekh raha hai (sabse upar wala) use close karna chahta hai Escape se, par **peeche wala parent modal band ho jaata hai aur upar wala modal khula reh jaata hai** (ab wo orphan dialog kisi aur background ke upar tairta hai). Parent ka unsaved form bhi band ho sakta hai.
  2. **Double-close with custom Escape handlers (`OutputDialog`):**
     - `EnvironmentPanel.tsx:1012–1016` (`OutputDialog`) ka window capture listener **`event.defaultPrevented` check hi nahi karta** — har Escape par `preventDefault(); stopPropagation(); onClose();` chala deta hai.
     - Agar `Modal` pehle mount hua aur uske upar (ya uske saath) `OutputDialog` khula ho: `Modal` ka listener pehle chal kar `Modal` close karega aur `preventDefault()` karega, phir `OutputDialog` ka listener chalega jo `defaultPrevented` ignore karke **`OutputDialog` ka `onClose()` bhi call kar dega — ek Escape par do dialogs close!**
     - `FeatureTour.tsx:98–106` aur `SettingsView.tsx:280–289` bubble-phase listeners hain (capture ke baad chalte hain aur `defaultPrevented` respect karte hain — unhe yahan koi dikkat nahi hai; yeh claim sirf capture listeners ke liye hai).
     - Comparison: `Popover.tsx:94–120` already `popoverEscapeScopes` stack maintain karta hai aur topmost layer par `preventDefault()` karta hai — `Modal` aur custom dialogs is shared mechanism ka use nahi karte. `Modal` ka open Popover check (`[data-dialog-popover]` `:84–85`) achha hai — open Popover hote waqt Modal Escape ignore karta hai; wahi respect Popovers ke baad bhi topmost Modal stack ke liye chahiye.
  2. **Default initial focus = Close (X) button:** `Modal.tsx:69` `initialFocus: minimalHeader || hideClose ? undefined : closeRef` — default mein modal khulne par **Close X button focus hota hai**! Screen reader user ko modal open hote hi pehla announcement `"Dialog title, Close button"` milta hai — form ka pehla field ya primary action nahi. Forms mein user tab karke close se aage aata hai. `accessibility.spec.ts:65` is exact behavior ko test mein assert karta hai — isliye jaan-boojh kar design kiya gaya tha, par user experience ke hisaab se form modals mein suboptimal hai (examples jahan `initialFocus` explicitly pass kiya hai jaise `SearchView` input focus deta hai woh sahi hain — dikkat wahan hai jahan caller prop pass nahi karta aur header close pehle element hai).
  3. **No dismiss guard props:** `Props` (`:38–48`) mein `closeOnEscape`, `closeOnBackdrop` ya `dismissible` prop nahi hai — har Modal par backdrop `onMouseDown` (`onClose` directly) aur Escape always `onClose` bulata hai. Unsaved form dialog kholne par user thoda sa modal ke bahar click kar de toh modal bina poochhe band — form data gaya. Callers ko manually track karna padta hai (aur `Modal.close.test.ts` ka matlab: agar caller `onClose` mein confirm dialog kholke return karta hai toh panel nahi hat-ta — par backdrop mousedown par confirm kholna awkward hai).
- **Proposed change:**
  1. **Part A (S — topmost stack + dismiss props):**
     - Module-level `const modalStack: symbol[] = []` rakhein (jaise `popoverEscapeScopes` pattern): `ModalPanel` mount par `useEffect` mein `id` push kare, unmount par remove kare.
     - Escape handler mein check karein:
       ```ts
       if (modalStack[modalStack.length - 1] !== id) return; // sirf sabse upar wala modal
       if (props.dismissible === false || props.closeOnEscape === false) return;
       ```
       (Stack entry ko panel element ref se bhi map kar sakte hain taaki React StrictMode double-effect mount clean rahe — push/cleanup symmetrical rakhein.) Popover open hone par `event.defaultPrevented` + `[data-dialog-popover]` check already hai — use rakhein, aur nested custom dialogs (EnvironmentPanel ke window capture Escape listeners — IF-09 — unhe bhi Modal migrate karna ya isi stack mein register karna chahiye).
     - Props add karein: `closeOnBackdrop?: boolean` (default `true` ya conservative `false` for forms — `fitViewport`/forms ke liye `false` pass karein), `dismissible?: boolean` (false par Close button hide ya disabled + Escape/backdrop disabled), `onRequestClose?: (reason: "escape" | "backdrop" | "button") => void` optional (dirty forms reason dekh kar confirm kar sakte hain).
  2. **Part B (M — initial focus policy):**
     - Default `initialFocus` ko `closeRef` se badal kar `undefined` karein aur `useDialogFocusScope` fallback ko smart banayein: pehle panel ke andar `[data-autofocus]` ya `input:not([type="hidden"]), textarea, select` dhoondhe; na mile toh `[data-primary-action]` ya pehla non-close focusable (`panel.querySelector('[data-modal-body] button, ...')`) dhoondhe; last fallback Close button.
     - Isse form dialogs ka pehla input (search input, name input) auto-focus hoga aur confirm dialogs ka primary/safe action focus hoga — Close X fallback rahega. Confirmation/destructive dialogs ke liye recommend: **Cancel (safe) button pe default focus** rakhein (Enter accidental press se delete na ho — Enter kisi button par trigger hota hai!). Confirm dialogs par `initialFocus` explicitly Cancel button ref dein.
     - `accessibility.spec.ts:65–85` test ko update karein: assert karein ki modal ke andar `first` (ya dialog `input`) focused hai aur Close par Tab loop sahi kaam karta hai (Shift+Tab loop abhi close se last element par jaata hai — us assertion ko bhi naye initial target ke hisaab se adjust karein; test logic abhi Close ke around Shift+Tab loop check karta hai `:78–85`).
- **User benefit / impact:**
  Nested confirmation dialogs safe ho jaayenge — ek Escape dabane se peeche ka form kaam band nahi hoga. Forms jaldi fill honge kyunki cursor sidha pehle field mein aayega. Unsaved work accidental backdrop click se nahi khoyega.

---

### IF-04 — Approval Toasts notification mute se juda hua hai, stack unbounded hai, aur keyboard se approve karna mushkil hai
**Priority:** P1 | **Effort:** M | **Larger change (multi-agent trust ke liye critical)**

- **Affected screen / component:**
  - `features/sessions/ui/ApprovalToasts.tsx` — filter `:66–74`, container `:38–54`, card `:92–134`.
  - Notification rule: `features/notifications/model/notificationPreferences.ts:29–44` (`getProjectNotificationRule`) aur `:134–144` (`allowsProjectNotification`), category labels `:1–7` (`agentInput: "Agent approvals and questions"`), UI copy `ProjectNotificationSettings.tsx` (`title="Project notifications"`, `description="Mute pauses notifications without changing your choices."`).
- **Current issue / gap:**
  1. **Muting notifications in-app approval prompts ko bhi chhupa deta hai (trust bug):**
     - `ProjectNotificationSettings` user ko kehti hai: *"Mute pauses notifications without changing your choices"* aur category toggle label `"Agent approvals and questions"`. User naturally samajhta hai yeh **OS push notifications / sound banners** ke liye hai.
     - Par `ApprovalToasts.tsx:66–74` mein: agar `!allowsProjectNotification({ category: "agentInput", occurredAt })` hai to component **`return null` kar deta hai — in-app floating Allow/Deny card hi screen se hata deta hai!**
     - `notificationPreferences.ts:36–37` mein `enabled` false hota hai jab `preference.mutedUntil === null` (indefinite mute — `isProjectMuted` `:150` `mutedUntil === null` ko muted treat karta hai) ya `disabled.includes("agentInput")` ho.
     - **Real consequence:** User ne kisi background project ki notifications mute ki (taaki OS banners na aayein). Wo project ab doosri screen mein chala raha hai. Agent permission maangta hai (`Bash` ya `Edit` approval) -> **na OS notification aati hai, na in-app toast dikhta hai** (sirf `ProjectRail` mein `!` chhota indicator dikhta hai agar project expand/visible hai — `ProjectRail.tsx:1187`). User ghanto app use karta rehta hai aur wo agent permission par silently stuck rehta hai! Mute se feedback loop band ho jaata hai.
  2. **Unbounded vertical stack covering workspace:**
     - Container (`:42`): `fixed right-3 flex w-[min(360px,calc(100vw-24px))] flex-col gap-2` with `top: topOffset` aur `zIndex: LAYER.toast` — **`max-h` ya `overflow-y-auto` nahi hai, koi max visible count ya collapse nahi hai**.
     - Multi-agent / parallel session workflows (Fleet, Automations, multiple background chats) mein agar 5–8 sessions ek saath approval maangein, to cards stack hoti jaati hai neeche tak aur **poora right side transcript/composer area cover kar deti hai** (screen height overflow kar ke off-screen chali bhi jaye gi, aur scroll bhi nahi kar sakte kyunki wrapper scrollable nahi hai!).
  3. **Approve blind — truncated command, no scope/diff preview:**
     - Toast body `label` ko `line-clamp-3` (`:112`) se 3 lines par kaat deta hai. Agar approval `bash` command hai to `rm -rf ...` ke peeche ka path ya `curl ... | sh` jaisa critical hissa 3 lines mein cut ho sakta hai — user bina padhe `"Allow"` button dabata hai (`:121`).
     - Buttons sirf `Allow` aur `Deny` hain — koi `"Always allow for session"`, koi `"View diff"` inline expand, koi scope info nahi (inline session card mein ye options ho sakte hain — par toast par decision force hota hai).
  4. **Keyboard inaccessibility & ARIA misuse:**
     - Toasts `createPortal(..., document.body)` mein render hote hain — DOM ke sabse end mein. User composer input mein type kar raha hai aur approval toast aata hai -> Allow/Deny button tak pahunchne ke liye **maus kuchna padta hai ya Tab dabate-dabate poora page tab-order traverse karna padta hai** (50+ tab stops!). Approval hoti hi typing mein interruption hai aur mouse grab karna padta hai.
     - Card `<article role="status">` (`:95`) ke andar focusable `<button>` elements rakhe hain aur bahar `aria-live="polite"` wrapper (`:40`) hai. ARIA mein `status` live region non-interactive status messages ke liye hai — interactive buttons ko live region ke andar rakhne par screen readers controls ke labels ko announcement mein ghooma phira kar padhte hain aur state changes repeat announce hote hain. `Deny` button chhota hai: `py-1 text-[11px]` (`:127` — ~22px height, 24px min target se neeche, `text-content/70` low emphasis jabki allow `primary-action` bright hai — good hierarchy, par Deny size chhota).
  (Positive note: toast header button `onClick={openSession}` (`:97–100`) session ko focus karta hai — jahan inline approval details available hain, wahan le jaata hai.)
- **Proposed change:**
  1. **Decouple OS notifications from in-app actionable prompts (P1 must-fix):**
     - `ApprovalToasts` ka visibility filter hata dein ya badal kar sirf **explicit in-app preference** se control karein — default mein **pending approval toast hamesha dikhe jab tak approval pending ho aur us session/view par user nahi hai** (agar user us session mein hai toh inline card hi kaafi hai — toast redundancy avoid karein, par muted category ki wajah se kabhi chhupayein nahi!).
     - Settings copy clear karein: Project notifications toggles ke description mein likhein `"Only affects system banners and sounds. Pending approval prompts still appear in the app."` — user ko trust milta hai ki mute karna agent ko silently block nahi karega.
  2. **Bounded, collapsible stack with grouping:**
     - Visible cards ko **max 3** tak limit karein (pehle woh jo abhi focused nahi hain + oldest pending approval priority). Bache hue approvals ke liye container ke bottom mein ek summary bar button: **`"4 more approvals waiting — Review all"`** (click par popover/list ya `Inbox` approvals filter kholega).
     - Wrapper ko `max-h-[calc(100dvh-80px)] overflow-y-auto` dein aur right side composer ko block karne ke liye stack ko top-right compact position par collapse state mein hold karein. Ek session se multiple parallel requests hon to session header group karein (`Session title · 3 requests`) taaki 5 cards ki jagah 1 group card bane.
  3. **Better decision context in toast:**
     - `line-clamp-3` par chhota expand toggle (`Show command` / `Details` chevron) jisse user toast hi badal kar command ko monospace block mein (`font-mono text-xs overflow-x-auto`) padh sake — bina session switch kiye.
     - Inline session approval component mein jo decision types support hote hain (`ApprovalDecision` — currently `"allow"` aur `"deny"` pass hote hain `:121,128`), check karein kaunse extra scopes supported hain (`"allow_session"`/`"always"` agar type allow karta hai to toast mein bhi secondary `"Allow for session"` option de sakte hain — agar nahi to sirf Allow/Deny rakhein par preview improve karein; type ko bina check kiye naya string union force na karein).
     - Buttons heights align karein (`min-h-7` / `h-8` — `Deny` ko `h-8 text-ui-xs` ya `h-7` with hit-slop dein, `type="button"` already hai `:119,126` good).
  4. **Keyboard approval flow & clean ARIA:**
     - Ek configurable app command add karein: **`"Approvals: Focus next pending request"`** (suggest default `Cmd/Ctrl+Shift+.` — `Cmd+.` model picker hai `MenuBar.tsx:389`, `Cmd+Shift+K` / `Cmd+J` terminal hai — conflict check karke choose karein, default off bhi chalega agar settings mein assignable ho). Press karte hi sabse top approval toast (ya pending approval card) ke primary button par focus chala jaye — user `Enter` ya `Space` se Allow kare aur Tab se Deny. Toast close/focus hone par focus composer wapas restore kare (via `useDialogFocusScope` non-modal mode ya manual previous element save).
     - ARIA cleanup: `aria-live="polite"` region ko sirf non-interactive text summary rakhein (`<div className="sr-only" role="status">Approval needed in {title}</div>`) aur visual cards group ko `<section aria-label="Pending approvals" role="region">` mein rakhein — cards par `role="status"` hataayein (ya sirf text span ko status rakhein, buttons bahar). Isse screen reader user ko clean announce hota hai aur Tab order clear rahta hai.
- **User benefit / impact:**
  Background projects ko mute karna safe ho jaayega — agent kabhi silently permission par atka nahi rahega. Multi-agent runs mein screen clean rahegi, dangerous commands approve karne se pehle poori padhi jayengi, aur keyboard users mouse uthaye bina seconds mein approve/deny kar payenge.

---

### IF-05 — `FeatureTour` overlay modal focus trap nahi karta, seen-state inconsistent hai, aur steps open tabs par depend karte hain
**Priority:** P1 | **Effort:** M | **Larger change**

- **Affected screen / component:**
  - `app/onboarding/FeatureTour.tsx` — `SPOT_GLYPH` (`:22–28`, icon issue VD-11 mein covered), initial steps resolution `useState` (`:46–51`), Escape listener (`:98–106`), backdrop click (`:132–156`, specifically `:142`), card `role="dialog"` (`:159–160`), `"Skip tour"` (`:127–130`).
  - Tour spots model: `app/onboarding/model/featureTour.ts` (`TOUR_SPOTS` — 5 spots, `resolveTourSteps`), state wiring `app/hooks/useWorkspaceCore.tsx:272` (`tourOpen` initial `false` hai — tour boot par auto-open nahi hota, yeh intentional aur sahi behavior hai).
  - Anchors: `app/shell/Sidebar.tsx:2232–2238` (`data-tour="changes"` aur `"browser"` sirf tab tab exist karte hain jab woh dock tabs `visibleTabs` mein open hon).
- **Current issue / gap:**
  1. **Modal-like scrim, non-modal behavior:**
     - Overlay `fixed inset-0` with `zIndex: LAYER.dialog` hai (`:132`) aur card par `role="dialog" aria-label="Feature tour"` hai (`:159–160`) — lekin **`aria-modal="true"` nahi, `useDialogFocusScope` use hi nahi karta, focus trap nahi, initial focus card par nahi jaata, aur band hone par opener focus restore nahi hota**.
     - Result: keyboard user `Tab` dabata hai to focus tour card ke buttons ke baad **scrim ke peeche ke asli app controls (sidebar buttons, tabs, composer, links) par chala jaata hai** — user andhkar/scrim ke peeche focus kho deta hai (screen reader bhi `aria-modal` na hone se background tree normal padhta rehta hai). Screen readers ko bhi pata nahi ki background inert hai.
     - Back / Next buttons keyboard `ArrowLeft` / `ArrowRight` keys se control nahi hote (sirf Tab + Enter ya mouse click — carousel/tour convention Arrow keys expect hoti hai).
  2. **Inconsistent dismissal / seen-state logic:**
     - Code mein teen alag close paths teen alag seen-state behavior rakhte hain: `"Next"` (`next()` `:121–125`) sirf current `spot.id` par `markTourSeen` karta hai; `"Skip tour"` (`skip()` `:127–130`) saare `anchored` items par `markTourSeen` karta hai; lekin scrim/backdrop click (`:142` `onClick={onClose}`) aur Escape (`:98–106` mein `onClose()`) **dono bina `markTourSeen` kiye seedha `onClose` call karte hain**.
     - Agar user scrim/backdrop par click karke ya Escape se tour band karta hai to seen flag update nahi hota — agle baar jab user tour manually start kare toh "first unseen spot" resolution (`resolveTourSteps`) use unexpectedly purane step se resume karti hai jabki user ne tour "close/skip" hi kiya tha.
  3. **Anchor resolution race / availability coupling:**
     - Steps `useState(() => resolveTourSteps(..., (id) => anchorRect(id) !== null))` (`:46–51`) mein **sirf mount par ek baar** resolve hote hain.
     - `data-tour="changes"` aur `data-tour="browser"` anchors `Sidebar.tsx:2232–2238` mein dock tabs ke DOM nodes par hain — aur wo DOM nodes tabhi exist karte hain jab **Changes / Browser tab already workspace mein open ho**! Agar user ne fresh start par sirf terminal/chat tabs khule hain toh tour ko those spots milte hi nahi (silently skipped); agar user tour ke dauran browser tab khol bhi de toh steps list mount par freeze hai isliye tour steps update nahi hote. Tour ka content is baat par depend karta hai ki user ne tour shuru karne se pehle kaunse dock tabs khol ke rakhe the — user ne nahi socha hoga!
  4. **Escape double-dismiss (`:98–106`):** Escape listener window bubble phase par hai aur `event.preventDefault(); onClose();` chalata hai — par shuru mein **`if (event.defaultPrevented) return;` check hi nahi hai** (comparison: `Modal.tsx:82` yeh check karta hai). Result: agar tour ke upar koi `Popover` ya modal khula hai aur woh Escape par `preventDefault()` karke sirf apne aap ko band karta hai, to bhi tour ka window listener chalega aur **popover ke saath tour bhi band ho jayega**.
- **Proposed change:**
  1. **Focus & modal isolation:** Tour overlay par shared `useDialogFocusScope({ trap: true, inert: true })` attach karein (wahi hook `Modal` use karta hai — focus trap, background `inert`, aur close par opener restore built-in milta hai). Root card `role="dialog" aria-modal="true" aria-labelledby={titleId}` dein, mount par card heading/first button (`Next`) focus karein (specifically Next button ya card container `tabIndex={-1}` — Next button focus better hai taaki Enter se aage badhe). `ArrowLeft` → Back, `ArrowRight` → Next key handler card par add karein (`input` focus mein nahi).
  2. **Consistent seen state & Escape handling:** Backdrop click aur Escape dono ek hi explicit dismiss handler (`handleDismiss`) call karein jo tour ko seen mark karke `onClose()` kare (ya agar design decision hai ki backdrop click = pause/resume hai, to state explicitly save karke agle launch par `"Resume tour? Step 3 of 5"` choice dikhayein — simplest predictable behavior yeh hai ki koi bhi close action = dismiss & mark seen, aur restart hamesha `"Restart tour"` se fresh start kare). Escape handler mein `if (event.defaultPrevented) return;` check ke saath `event.preventDefault(); event.stopPropagation(); handleDismiss();` rakhein — exact wahi pattern jo `Modal.tsx:82–89` use karta hai — taaki popover/menu ka Escape tour ko na band kare.
  3. **Dynamic step resolution & guaranteed core anchors:**
     - Steps ko sirf mount par `useState` mein freeze na karein — current `stepIndex` aur tour-visible state par `resolveTourSteps` re-run karein (memoized by current tab ids/open dock tabs state) taaki tour ke dauran tab kholne par available steps reflect hon.
     - Behtar UX: Tour spot `"changes"` aur `"browser"` ko explain karte waqt agar anchor DOM mein nahi hai to step ko **skip karne ki jagah** tour ko temporarily preview state mein le jaakar anchor dikhayein ya card ko **non-anchored center card** mein fallback render karein (`anchorRect(id)` null ho toh bhi spot explain ho with clear label — ya `data-tour` anchor dock launcher / permanent view entry par rakhein jo hamesha DOM mein ho!). Centered fallback card simplest aur reliable hai: tour se step kabhi chhupayein nahi (users ko pata chale ki Review Changes aur Browser exist karte hain).
  4. Copy `"Four spots"` fix (IF-01 mein bhi covered) aur `SPOT_GLYPH` icons fix (VD-11 — `changes: FileDiff`, `browser: AppWindow`).
- **User benefit / impact:**
  Product tour naya user le kar ghumata hai bina keyboard/screen reader user ko background mein khoyenge, har promised feature spot reliably cover karta hai, aur user ke band karne ke baad tour state predictable rehti hai.

---

### IF-06 — Native `window.alert` / `window.confirm`, Tauri `plugin-dialog` aur inline confirms mix hain; raw error strings dikhti hain
**Priority:** P1 | **Effort:** M | **Larger change**

- **Affected screen / component (verified counts — non-test code):**
  - **`window.alert` — 8 call sites:**
    - `app/shell/Sidebar.tsx:602` (`"Connect this project's machine to change its sessions."`), `:613` (`` `Could not update this session.\n\n${String(error)}` ``), `:619` (`"Connect this project's machine to delete its sessions."`), `:638` (`Could not delete this session... ${String(error)}`)
    - `features/vibes/ui/VibeProjectCommit.tsx:114` (`window.alert(error instanceof Error ? error.message : String(error))`)
    - `features/source-control/ui/GitChangesPanel.tsx:216`, `:660` (git errors — `window.alert(...)`)
    - `features/source-control/ui/SwitchBranchDialog.tsx:87` (`window.alert(err instanceof Error ? err.message : String(err))`)
  - **`window.confirm` — 7 call sites:**
    - `app/shell/Sidebar.tsx:623` (session delete confirm)
    - `app/hooks/useWorkspaceSessions.tsx:262` (session delete/remove confirm — **isi file mein line 8 par `import { ask, message } from "@tauri-apps/plugin-dialog"` bhi hai**! Same file mein kabhi native plugin `ask` aur kabhi JS `window.confirm`!)
    - `features/settings/ui/pages/general.tsx:449`
    - `features/artifacts/ui/ArtifactPanel.tsx:47` (`` `Delete “${artifact.title}”?` ``)
    - `features/files/ui/FileTree.tsx:599`
    - `features/automations/ui/AutomationsView.tsx:370` (`Delete “...” and its run history?`) aur `:420` (`"Discard unsaved changes?"`)
  - **`@tauri-apps/plugin-dialog` `ask` / `message` mixed usage:** `App.tsx:11` (`message` at `:1193` error alert), `app/hooks/useWorkspaceCore.tsx:16`, `useWorkspaceFiles.tsx:7`, `useWorkspaceLifecycle.tsx:22`, `useWorkspaceTabs.tsx:11`, `useSessionReminders.ts:4` etc. — kuch `ask` aur kuch `window.confirm` aur kuch custom `Modal` (`SessionRemovalDialog` `App.tsx:1071`!).
- **Current issue / gap:**
  1. **Three different dialog looks for the SAME kind of decision:**
     - Kuch sessions delete confirm `window.confirm` se hota hai (WebView ka JS confirm — plain OS-webview styling, block JS event loop, no focus trap control, WebKit par styling/customization kuch nahi).
     - Kuch confirmations `plugin-dialog` `ask` se hote hain (native macOS/Windows GTK sheet — bilkul alag visual weight, icon aur button order — macOS native sheets mein default button right-most hota hai, custom VibeGrid Modal mein alag layout).
     - Kuch `SessionRemovalDialog` (`App.tsx:1071`) custom rich `Modal` use karta hai (options checkboxes ke saath — jaise unused worktree delete choice). Matlab **ek "Delete session" action ek jagah `window.confirm` aur doosri jagah rich `SessionRemovalDialog` kholta hai** — flow inconsistent hai.
  2. **Blocking error alerts:** Git commit fail ya branch switch fail hone par `window.alert` — poora app freeze/modal block hota hai jab tak user `"OK"` click na kare. Error sirf transient message hai — uske liye inline banner jahan error hua (`GitChangesPanel` ke andar) aur Retry button dena 10x behtar hai. `window.alert` band karne ke baad user error text copy bhi nahi kar sakta (aur `String(error)` mein kabhi `"Error: "` prefix aur lamba stack/internal code aata hai).
  3. **Test automation friction:** Playwright tests mein native `window.confirm`/`window.alert` dialogs ko alag handle karna padta hai (`page.on('dialog')`), jabki React `Modal` ke tests already `getByRole("dialog")` se kaam karte hain — consistency tests ko bhi aasaan banati hai. (Note: Tauri macOS WKWebView mein custom `WKUIDelegate` handlers ke bina `window.confirm` behavior WebKit version par depend karta hai — humne `src-tauri` mein `WKUIDelegate`/`runJavaScriptConfirm` grep kiya toh koi custom handler nahi mila — packaged app mein JS dialogs ka behavior platform-specific ho sakta hai; Tauri `plugin-dialog` `ask` OS-level reliable hai, par visual inconsistency phir bhi rehti hai.)
- **Proposed change:**
  1. **Single in-app `ConfirmDialog` component** (`shared/ui/ConfirmDialog.tsx`) jo `Modal` (`size="sm"`) par built ho:
     - Props: `title`, `body: ReactNode`, `confirmLabel` (specific verb — `"Delete session"`, `"Revoke access"`, `"Discard changes"` — generic `"OK"` nahi), `cancelLabel = "Cancel"`, `tone?: "default" | "danger"`, `initialFocus` = **Cancel button ref by default for `tone="danger"`** (safe default — Enter accidental press par delete na ho), `onConfirm`, `onCancel`.
     - Danger confirm button: `bg-state-danger` (ya `bg-danger-fg` text-safe filled button `bg-[#b91c1c]` light / solid accent) with `text-white` aur contrast-verified background; simple outline style chahe to `text-danger-fg border-state-danger/40 bg-state-danger/8`. Button heights sab `h-8` same.
  2. Migrate all 7 `window.confirm` sites:
     - Session delete confirm → existing `SessionRemovalDialog` (`App.tsx:1071`) ko hi reuse karein jahan applicable (Sidebar `Sidebar.tsx:623` aur `useWorkspaceSessions.tsx:262` dono same dialog use karein — experience ek ho jayega!).
     - Baaki (Artifact delete, Automations delete, discard unsaved changes, FileTree, general.tsx) → `ConfirmDialog` ya promise-based `useConfirmDialog()` hook (hook returns `Promise<boolean>` — caller code structure `if (!await confirm(...)) return;` jaisa clean rahega, sirf `await` lagega — migration bahut aasaan!).
  3. Migrate 8 `window.alert` sites:
     - In-context errors (GitChangesPanel, SwitchBranchDialog, VibeProjectCommit, Sidebar session update) ko inline `<InlineAlert>` (VD-09 pattern — `role="alert"`, `text-danger-fg`, `CircleAlert` icon, expandable details `<details>` technical error string, dismiss `X` button aur `"Retry"` button jahan sensible ho) par convert karein.
     - Precondition messages (`Sidebar.tsx:602,619` `"Connect this project's machine to delete its sessions."`) inline non-blocking toast/banner + action button `"Open connections settings"` de sakte hain (contextual help!). `App.tsx:1193` `message(String(error))` bhi inline toast/surface error mein dekha jaye.
  4. String cleanup helper: `cleanErrorMessage(err: unknown): string` — `err instanceof Error ? err.message : String(err)`, strip leading `"Error: "` ya `"Error "` prefix, collapse multi-newline, technical detail ko separate `detail` field mein `<details>` ke liye rakhein. (`providerFailureDetail()` pattern `usePromptEnhance.ts` mein already waisa hi user-facing message extraction karta hai — wahi approach generalize karein.)
  5. Lint guard (CS-02 cross-link): `no-restricted-syntax` ESLint rule ya simple script check for `window.alert` / `window.confirm` in `src/**` (excluding `ConfirmDialog` internals and tests) taaki naye dialogs is pattern mein na ghusein.
- **User benefit / impact:**
  Poori app mein delete, discard aur error dialogs ek jaisa look, focus behavior aur button order follow karte hain. Users unexpected OS popups se nahi ghirenge; errors inline dekh kar turant Retry ya details copy kar sakte hain; destructive action accidentally Enter se nahi chalta.

---

### IF-07 — Workspace Launcher bare domain par file search ka wait karta hai, aur remote browser URL silently drop hoti hai
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `app/shell/WorkspaceLauncher.tsx` — `explicitUrl` (`:76–78`), `search` (`:79`), URL result push condition (`:120`), `onPage` prop callback.
  - `app/shell/Sidebar.tsx:2442–2445` — `onPage` callback: `if (!remoteBrowserOwner) setPageRequest({ url }); openTab("browser");`.
- **Current issue / gap:**
  1. **Bare domain URL delay + wrong intent guess:**
     - `explicitUrl` sirf tab true hai jab input `http(s)://...` se shuru ho ya `localhost`/`127.0.0.1` ho (`:76–78`).
     - `search` (`:79`) true hai jab `cwd && query && !/^https?:\/\//i.test(query)` — yaani user `example.com` ya `github.com/org/repo` type kare toh `search = true` ho jaata hai.
     - Phir `:120` condition: `if (url && (explicitUrl || !search || files || failed))` — URL result tab tak list mein push nahi hota jab tak project files load/search complete na ho (`files` set ho ya `failed`)! Bade project mein `loadProjectFiles(cwd)` (`:91`) hazaaron files fetch karta hai — is dauran URL result list mein nahi dikhta, aur user jaldi Enter dabaye toh top result project file match hota hai (agar query se file match mila) — **URL ke bajaye koi file khul jaati hai**!
  2. **Remote browser URL silently dropped:**
     - `Sidebar.tsx:2442–2445`: agar `remoteBrowserOwner` truthy hai (browser pane remote/another session se owned hai), to `setPageRequest({ url })` **skip kar diya jaata hai**, aur turant `openTab("browser")` call ho jaata hai.
     - User launcher mein URL type karke `"Open page"` chunta hai → Browser tab khulta hai **par requested URL load nahi hoti** — koi error message, koi toast nahi! User sochta hai "URL load nahi hui ya galat page khula".
- **Proposed change:**
  1. **Bare domain detection & instant URL result:**
     - Bare domain regex jodein: `/^[a-z0-9]([a-z0-9-]*\.)+[a-z]{2,}(:\d+)?([/?#][^\s]*)?$/i` (jaise `example.com`, `localhost:3000/foo`, `github.com/owner/repo`). Match ho toh `url` ko `https://` prefix ke saath resolve karein (`pageUrl` helper mein ya call site par) aur use **`explicitUrl` jaisa instant treat karein** — `search` mein bare-domain ke liye bhi file search optional rakhein par URL result ko **hamesha top result (index 0)** aur turant render karein bina `files` wait kiye (`if (url && isUrlIntent)` bina `files || failed` condition ke — file results neeche add karein taaki user ko dono mil sakein, lekin URL top par!).
     - `onKeyDown` Enter handling mein bhi ensure karein active index default 0 ho aur top result yeh URL hi ho — phir Enter dabate hi sahi page khulega.
  2. **Remote browser URL handling fix:**
     - `remoteBrowserOwner` case mein `pageRequest` drop karne ki jagah explicit remote navigation channel use karein (browser bridge session-aware navigate command agar hai) ya agar is session mein page open karna support nahi hai toh clear feedback do — `onPage` ke failure branch mein inline launcher error message dikhayein (`"Browser pane kisi aur session par attached hai — pehle us session ka browser detach karein"` + button `"Open in external browser"` jo `open` shell opener se `https://...` system browser mein khole!). Default safe action: external system browser mein URL open kar dein (user intent URL khulna hai) + chhota message `"Opened in system browser"`.
- **User benefit / impact:**
  URL type karke Enter dabane par turant sahi website khulti hai — file search ke wait ya galat file selection ka risk nahi. Remote session wala edge case mein user action karta hai aur kuch hota hai (silently ignore nahi hota).

---

### IF-08 — Normal chat session header static breadcrumb hai — koi actions menu, model chip ya project link nahi
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `features/sessions/ui/SessionPane.tsx:1066–1077` — non-split non-empty session header:
    ```tsx
    <div className="flex h-10 shrink-0 items-center gap-2 px-4 text-[13px] text-content-muted">
      <FolderOpen className="size-4 shrink-0" />
      <span className="max-w-[40%] truncate" title={session.cwd}>{projectName(session.cwd)}</span>
      <ChevronRight className="size-3 shrink-0" />
      <span className="truncate text-content/85">{title}</span>
    </div>
    ```
  - Comparison: `features/sessions/ui/SplitPaneHeader.tsx` (split header mein `modelName`, `modeLabel` (`RUNTIME_MODE_LABEL`), `cwdName`, `version`, drag handle aur close button hai) aur Sidebar session context menu (`Sidebar.tsx:1522–1587` — `Rename` (F2), `Export thread…`, pin/archive etc. rich menu already built hai).
- **Current issue / gap:**
  1. **Looks like a clickable breadcrumb, isn't one:** `FolderOpen` icon + `projectName` + `ChevronRight` (`>`) + title — yeh standard breadcrumb navigation layout hai (jaise Finder/VS Code breadcrumbs jahan project par click karne se folder open/switch hota hai). Par yeh poora static `<div>` hai — project name par click karne se kuch nahi hota, title par click se kuch nahi hota. User baar-baar click karke sochta hai "responsive nahi hai".
  2. **No session actions on the session screen:** Jab user active session dekh raha hai aur us session ko rename, pin, export, archive ya handoff karna chahta hai, to usko sidebar mein jakar us session ki row dhoondhni padti hai aur right-click ya hover menu kholo — wahan already-open/active session kisi project folder ke andar collapsed ho to dhoondhna aur bhi mushkil! `SessionPane` ko rename/archive/export callbacks props mein already mil rahe hain (`onArchiveSession` `:1123`, `onDeleteSession` `:1128` LinkedWorkItem notice ke liye use ho rahe hain — parent callbacks already connected hain!).
  3. **Context info missing vs split mode:** Split mode mein (`SplitPaneHeader`) model name, runtime mode (Plan/Ask/Agent etc.), cwd aur version dikhte hain; normal mode mein sirf folder + title hai — active session kaunse model/mode par chal raha hai uski info sirf composer ke neeche chhote model picker mein hai. Branch/worktree (`session.worktreeCwd` prop maujood hai `:1120` area mein `worktree={Boolean(session.worktreeCwd)}`) header mein nahi dikhta — user worktree session aur main checkout session mein confuse ho sakta hai.
- **Proposed change:**
  1. Header ko proper interactive breadcrumb + actions bar banayein (height LY-05 ke hisaab se `h-9` standard):
     - Project chip: `<button>` with hover bg (`rounded px-1.5 py-0.5 hover:bg-content/8`), click par project switcher/open in files ya folder reveal action (jo existing `onOpenProject`/`onGoToFile` prop hai wahi reuse karein — `onOpenLandingProject` / `onOpenProject` callback check karke wire karein). `title={session.cwd}` aur `data-rail-tip` rakhein.
     - Title text: inline rename ya title ke paas small `ChevronDown`/`MoreHorizontal` button (`aria-label="Session actions"`).
     - Right side (`ml-auto flex items-center gap-1`):
       - Compact **model + runtime mode chip** (`resolveModel` label + `RUNTIME_MODE_LABEL[session.runtimeMode]` — `SplitPaneHeader.tsx` mein exact same `resolveModel(harness, model).name` aur `RUNTIME_MODE_LABEL` logic already likha hai — wahi shared helper se draw karein!) aur agar `session.worktreeCwd` hai toh small `GitBranch` icon + worktree name chip.
       - `MoreHorizontal` icon button (`size-7` hit target — a11y pass) jo **Sidebar ke existing session context menu items ko hi reuse kare** (`ExplorerMenu` — jo MenuBar aur context menus already use karta hai). Menu items: Rename (`Session: Rename` shortcut label), Pin/Unpin, Archive, Export thread…, Open diff/Review, Reveal in sidebar (optional), Delete… (`ConfirmDialog` cross-link).
  2. Split aur normal dono headers mein metadata consistency laayein — `SplitPaneHeader` ka detail string helper extract karke dono jagah use karein (duplication bhi kam hogi).
- **Proposed user benefit / impact:**
  Users active session par kisi bhi common action ko 1 click mein karenge — sidebar mein scrolling/right-click nahi karna padega. Breadcrumb cheez sach mein breadcrumb jaisi behave karegi, aur normal aur split mode dono mein same model/worktree context dikhega.

---

### IF-09 — `EnvironmentPanel` ke custom dialogs `Modal` ki safety features bypass karte hain (no focus trap, raw Escape listeners)
**Priority:** P1 | **Effort:** M (1–2 din — mechanical migration) | **Larger change**

- **Affected screen / component:**
  - `features/environment/ui/EnvironmentPanel.tsx`:
    - Output viewer dialog (`createPortal` `:1022` — root `fixed inset-0` `zIndex: LAYER.dialog`, scrim `bg-black/30` `:1025`, panel `role="dialog" aria-modal="true"` `:1029–1033` `rounded-lg top-[8%] w-[min(720px,...)]`).
    - Add/Edit action dialog (`createPortal` `:1464` — scrim `:1467`, panel `role="dialog" aria-modal="true"` `:1471–1475` `rounded-lg top-[24%] w-[min(460px,...)]`).
    - Custom Escape listener `:1015–1020` (`window.addEventListener("keydown", onKey, true)` with `event.stopPropagation(); onClose()`).
    - Form inputs `focus:outline-none` zero focus indicator (`:1494` Name input, `:1508` Command textarea, aur `:1675, 1711, 1868` — ye focus wala hissa AX-02 mein bhi QW ke roop mein hai).
    - Icon picker `role="radiogroup"` + `role="radio"` buttons (`:1513–1526` area) — no roving tabindex / Arrow keys (cross-link AX-03).
- **Current issue / gap:**
  1. **`aria-modal="true"` bina modal behavior ke:** Dono panels declare karte hain `aria-modal="true"` (jo screen readers ko bolta hai "background content modal ke waqt available nahi hai"), lekin code mein `useDialogFocusScope` hai hi nahi (grep verified: EnvironmentPanel mein `useDialogFocusScope` occurrences 0):
     - **Focus trap nahi:** `Tab` press karne par focus dialog ke last button ke baad **scrim ke peeche ke app elements par chala jaata hai** — keyboard focus screen par dikhta hi nahi (background dark overlay ke neeche).
     - **Background `inert` nahi:** Background buttons clickable/keyboard-focusable hote hain (scrim div mouse clicks block kar deta hai `onMouseDown={onClose}` par, par keyboard Tab background elements tak jaata hai).
     - **Focus restore nahi:** Dialog close hone par focus kisi arbitrary place (body par) chala jaata hai — opener button (`Add action` button) par wapas nahi aata.
  2. **Escape double-close:** `:1018` window capture Escape listener `event.stopPropagation(); onClose()` karta hai — agar EnvironmentPanel ke andar khula ek aur dialog (Output viewer ke upar doosra confirm) hai toh `stopPropagation` same node par doosre capture listeners ko nahi rokta — `Modal` wala exact double-close issue yahan bhi hai. `useDialogFocusScope` `Popover` scopes handle karta hai par ye custom handlers bypass kar rahe hain.
  3. **Visual divergence:** `Modal` `rounded-3xl` hai, yahan `rounded-lg` (8px) aur `top-[8%]` / `top-[24%]` arbitrary positions hain, scrim `bg-black/30` hai vs `Modal` ka `SurfaceBackdrop` — teen alag dialog skins ek app mein (CS-02 table mein compare).
  4. **Radiogroup keyboard missing:** Icon picker `role="radiogroup"` mein 7+ icon buttons sab default `tabIndex={0}` (har icon pe alag Tab stop!) aur ArrowLeft/Right keys kaam nahi karti — ARIA radio pattern ke mutabik sirf selected radio tab stop hona chahiye aur Arrow keys se move hona chahiye (`Segmented.tsx` mein already sahi implementation hai!).
- **Proposed change:**
  1. Dono custom portal dialogs ko **shared `<Modal>` component se replace karein**:
     - `<Modal title={artifact?.title ?? "Output"} onClose={onClose} size="lg">…</Modal>` (Output viewer) aur `<Modal title={initial ? "Edit action" : "Add action"} onClose={onClose} size="sm">…</Modal>` (Add action).
     - Purana `createPortal` wrapper, `fixed inset-0` div, custom scrim `div`, `window.addEventListener("keydown")` Escape effect — sab delete ho jayega (~60–80 lines of duplicated fragile code hat jayega!).
     - `Modal` automatically de dega: focus trap, background `inert`, opener focus restore, Escape handling (Part A IF-03 topmost stack ke saath aur bhi solid), consistent `SurfaceBackdrop` aur radius.
     - Modal body max height `Modal` ke internal scroll container (`overflow-y-auto` `Modal.tsx:158` mein already hai) mein handle hogi — Output viewer ka `max-h-[80vh]` internal `<div>` ko `flex min-h-0` structure mein adjust karein.
     - Close button label customize karna ho to `Modal` `Close` default deta hai — fine. Form submit: Add action ka Save button ko `Modal` ke children mein `primary-action` button rakhein, aur dirty form close guard ke liye `onClose` mein `if (dirty) confirmDiscard()` (IF-06 `ConfirmDialog` se — `window.confirm` nahi).
  2. Icon picker radiogroup: ya toh existing **`Segmented`** (`preview={(id) => <Icon/>}` prop support karta hai `Segmented.tsx:83` — `preview` slot already banaya hua hai icon-only options ke liye!) use karein, ya `Segmented.tsx:46–75` jaisa roving tabindex + ArrowLeft/Right/Up/Down + Home/End pattern implement karein aur non-selected buttons par `tabIndex={-1}` lagayein. Har radio button ka accessible name `aria-label` mein meaningful naam ho (`Action icon ${id}` ki jagah human-readable icon name map — jaise `"Terminal"`, `"Globe"`, `"Rocket"`, taaki screen reader user ko icon samajh aaye bina guess kiye!).
  3. `focus:outline-none` inputs ko shared input focus class dein (AX-02 QW mein exact change diya hai — is migration mein saath kar dein).
- **User benefit / impact:**
  Environment features mein khulne wale dialogs ab poore app ke baaki dialogs jaisa predictable keyboard experience denge — Tab trap karega, Escape sahi layer close karega, band hone par focus wapas button par aayega. Maintenance code bhi kam ho jayega (5 ad-hoc modal layers ka bojh kam).

---

### IF-10 — BoardView cards ka cross-column keyboard move nahi hai, status `<select>` native style clash karta hai
**Priority:** P2 | **Effort:** M | **Backlog**

- **Affected screen / component:** `features/board/ui/BoardView.tsx` — status filter `<select>` (`:207–217`), `aria-live` announcement (`:219` — positive!), column/cards render (`:220–290`), `BoardCardView` drag/keyboard reorder (`:352` area — `draggable`, `aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"`, `title="Alt + Up or Down to reorder within this column"`), Done dot `bg-state-success` (`:54` — VD-01 mein covered).
- **Current issue / gap:**
  1. **Keyboard reorder only within one column:** Card keyboard shortcut `Alt+ArrowUp` / `Alt+ArrowDown` hai — `title` khud kehti hai `"Alt + Up or Down to reorder within this column"`. Lekin board ka maksad status/column ke beech cards move karna hai (`BOARD_COLUMN_ORDER` columns — Backlog/In progress/Review/Done jaisi `BOARD_COLUMN_LABELS`) — **keyboard user kisi card ko ek column se doosri column mein move nahi kar sakta!**
     - Mouse user HTML5 drag-and-drop (`onDragStart`/`onDrop`) use kar sakta hai — par HTML5 native drag-and-drop keyboard se accessible nahi hota aur touch/trackpad par bhi flaky feel hota hai.
     - Card par `"Move to column"` context menu ya status dropdown bhi nahi hai (grep mein `Move to` nahi mila — cards click par session open hote hain).
     - Iska matlab keyboard-only ya screen reader user Board ka primary action (card ka status badalna) poori tarah perform nahi kar sakta.
     (Positive: screen reader announcements ke liye `<p className="sr-only" aria-live="polite">{announcement}</p>` already hai `:219` — move actions implement karne par isko announce karna ready hai.)
  2. **Native `<select>` styling & popup inconsistency:** Status filter (`:207–217`) plain `<select>` hai `h-8 rounded-md border border-stroke bg-background-base px-2 text-xs` ke saath. Rest of app custom `Popover`/`SearchableSelect` menus use karta hai — native select dropdown OS styling mein khulta hai (dark glass themes par OS light/dark menu contrast kabhi mismatch karta hai, aur density/sizing baaki filters se alag dikhta hai). Note: native `<select>` keyboard aur screen-reader accessible hai — usko kharab nahi karna, sirf appearance align karna ya accessible custom select se replace karna hai.
  3. **Filtered empty states passive text hain:** `:232` `"No chats match these filters"` (`text-content/40` — Light mein 2.17:1 contrast!) aur `:278` `"No matching cards"` — dono ke saath **koi `"Clear filters"` button nahi hai**. User ko upar jaakar search input manually clear karna padta hai aur status dropdown ko `"All statuses"` par manually wapas lana padta hai — 2 alag controls reset karne hote hain.
  4. Column filter `<select>` + `mode` segmented + search `h-8` row par `h-9` header border ke saath alignment check karein (`:170` header `h-9`, search/filter row mein controls `h-8` with tight container — fine, par clear-all button na hone se narrow width par filter cleanup tedious hai).
- **Proposed change:**
  1. **Cross-column move keyboard + menu support:**
     - `BoardCardView` key handler extend karein: `Alt+ArrowLeft` / `Alt+ArrowRight` se card ko previous/next column (`BOARD_COLUMN_ORDER` mein neighbor column key) mein move karein — same `moveCard`/column-move action jo drop handler use karta hai wahi call karein, aur `aria-keyshortcuts` update karein (`"Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"`) + `announcement` state mein text push karein (e.g. `` `Moved ${card.title} to ${BOARD_COLUMN_LABELS[nextColumn]}` `` — existing `aria-live` region announce karega!).
     - `title` / `data-rail-tip` text update karein: `"Alt + Arrow keys to reorder or move columns"` — aur saath mein ek small card `⋯` menu (ya `onContextMenu` context menu) mein `"Move to"` submenu dein with all `BOARD_COLUMN_ORDER` labels (`role="menuitemradio"` checked current column) — mouse, keyboard aur screen reader teeno ke liye clear action.
  2. **Filter reset CTA:** Filtered-empty state mein `<EmptyState>` (CS-06) pattern use karein: title `"No matching cards"`, action button `"Clear search and filters"` jo `setQuery("")` aur `setStatus("all")` dono ek saath reset kare (aur focus search input par wapas laaye!). Empty text color `text-content/40` hata kar `text-content-muted` karein.
  3. `<select>` styling align karein: `bg-surface` / `color-scheme` ensure karein (`html` par `color-scheme: dark`/`light` already hai `index.css:296,357` — OS select dropdown theme follow karta hai), appearance slightly polish karein (`appearance-none` + custom `ChevronDown` icon wrapper agar consistent look chahiye — par `appearance-none` karte waqt focus-visible outline aur chevron affordance clearly rahe). Ya existing `SearchableSelect` (sirf 4–6 statuses ke liye `SearchableSelect` overkill — simple styled native select better hai accessibility ke liye). Native select hi retain karna safest recommendation hai — bas clear-filters action jodein.
- **Proposed user benefit / impact:**
  Board ab sirf mouse-drag tool nahi rahega — keyboard users aur assistive tech users bhi cards ko status columns mein move kar sakte hain aur screen reader confirmation sunenge. Filters set karke galat result aane par ek click mein reset kar sakte hain.

---

### IF-11 — `RemoteDevicesPanel` inline revoke confirmation mein focus management aur button semantics gaps
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `features/connections/ui/RemoteDevicesPanel.tsx:117–156` (Revoke button `:118`, inline confirm container `:134–140` `role="group"`, confirm `"Revoke access"` button `:141–143`, `"Cancel"` button `:149`).
- **Current issue / gap:**
  (Iska sabse bada color bug VD-01 mein covered hai — `text-danger`/`bg-danger` classes missing hain. Yahan **interaction/focus** gaps hain jo VD-01 fix ke baad bhi reh jaayenge:)
  1. **Focus reveal par move nahi hota:** User `"Revoke"` button click karta hai → `setConfirming(device.id)` set hota hai → neeche (list ke baad) ek alag confirm section render hota hai (`{confirmingDevice ? <div ...>}`). User ka keyboard focus **purane Revoke button par hi reh jaata hai** — aur device list mein alag-alag rows ke Revoke buttons hain; agar list lamba hai to confirm box scroll viewport ke bahar render ho sakta hai. Screen reader user ko kuch announce nahi hota (confirm container `role="group"` hai — `role="group"` live region nahi hai, aur focus bhi andar nahi gaya). Keyboard user ko manually aage Tab karna padta hai shayad baaki saare devices ke Revoke buttons cross karke!
  2. **Generic group semantics:** Destructive irreversible action (`Revoke` remote device access) ke liye confirmation `role="group"` hai — screen readers ko modal/dialog alert context nahi milta. Best pattern ya toh proper `Modal`/`ConfirmDialog` (focus trap + focus move) hai ya `Popover` anchored directly to us device row ke Revoke button par (user jis button par click kiya usi ke bagal mein confirm bubble khule — focus automatically andar aaye!).
  3. **Missing `type="button"`:** Teenon `<button>` (`:118`, `:141`, `:149`) par `type="button"` attribute nahi hai — default `type="submit"` hota hai. Abhi outer form nahi hai par future mein component ko `<form>` mein wrap kiya gaya to in teeno par click/Enter form submit trigger kar dega (form reset/navigation risk).
  4. **Disabled state feedback:** `revoking` state mein buttons `disabled:opacity-40` hain — jab revoke chal raha ho toh confirm button text change nahi hota (`"Revoke access"` hi rehta hai, koi `"Revoking…"` text ya spinner nahi — user double-click ya repeat click try kar sakta hai aur process ho raha hai ya nahi pata nahi chalta).
- **Proposed change:**
  1. Inline confirm ko **anchored confirm popover** ya shared **`ConfirmDialog`** (`Modal size="sm"`) bana dein — recommended `ConfirmDialog` reuse karein: `title="Revoke device access?"`, `body={revocationWarning(confirmingDevice)}`, `confirmLabel={revoking ? "Revoking…" : "Revoke access"}`, `tone="danger"`. Click par dialog khulega aur focus automatically Cancel/Confirm par jayega, Escape cancel karega aur close par wapas us device ke Revoke button par focus restore karega — saare problems (scroll, tab order, role, group semantics, announce) ek shot mein solve!
  2. Inline rakhe to bhi minimum fix: confirm container par `role="alertdialog"` + `aria-label` + `aria-describedby`, open par `useEffect` mein Cancel button `ref.current?.focus()` (safe action), aur list items ke Revoke buttons par `aria-expanded={confirming === device.id}` + `aria-controls={confirmBoxId}`.
  3. Saare `<button>` par `type="button"` explicitly add karein.
  4. Confirm button label mein pending feedback: `{revoking ? "Revoking…" : "Revoke access"}` aur `aria-busy={revoking}` confirm container par.
- **User benefit / impact:**
  Remote device revoke karna jo security-critical hai woh keyboard aur screen-reader users ke liye bhi crystal-clear aur safe hoga — focus sahi jagah aayega, user ko processing feedback milega, aur accidental dismissal ya double-submit risk kam hoga.

---

---

# Area 5 — Accessibility (Contrast, Focus, ARIA, Targets, Screen Readers)

*Pehle context (positive):* App mein WCAG-oriented culture hai — `Modal` focus trap + `inert` + opener restore hai, `accessibility.spec.ts` mein workspace aur Settings ke liye real focus restore assertions hain (`accessibility.spec.ts:255–278` — `Cmd/Ctrl+,` kholne par Settings search focus hoti hai, background `[inert]` hota hai, Escape par opener restore hota hai — yeh achha kaam hai!), aur `@axe-core/playwright` dev dependency hai. Neeche wale items is strong base ko bahar ke custom components aur light theme colors tak extend karte hain.

### AX-01 — 520 `text-content/35`–`/60` hardcoded opacity classes text contrast aur Contrast slider dono ko bypass karti hain
**Priority:** P1 | **Effort:** M (codemod + visual QA; worst classes ki S pass bhi possible) | **Larger change**

- **Affected screen / component:** Poore TSX codebase mein raw opacity text classes — exact non-test occurrence counts (`grep` verified):
  - `text-content/35`: **29** occurrences
  - `text-content/40`: **106** occurrences (jaise `BoardView.tsx:232` filtered empty message, `Modal` Close button area, `EnvironmentPanel`)
  - `text-content/45`: **114** occurrences (jaise `OnboardingDialog.tsx:160,177` 12px helper text, `Modal.tsx:150` Close button icon, `SettingsView.tsx:523` search clear button)
  - `text-content/50`: **100** occurrences (jaise `DockTerminalPane` area, hint text)
  - `text-content/55`: **55** occurrences (jaise `Sidebar.tsx:2279` workspace tab close X icon `text-content/55`)
  - `text-content/60`: **116** occurrences (jaise `RemoteDevicesPanel.tsx:138` confirm warning body text `text-content/60`)
  - **Kul: 520 occurrences** (text labels, hints, helper copy, timestamps, icons).
- **Current issue / gap:**
  Verified contrast ratios (WCAG relative luminance, foreground `content` alpha-blended over background):
  | Class | Dark base contrast | Light surface `#e5e2da` | Light rail `#e1dfd7` | WCAG 4.5:1 text |
  |---|---:|---:|---:|---|
  | `text-content/35` | **2.90:1** | **1.95:1** | **1.94:1** | Dono themes Fail |
  | `text-content/40` | **3.40:1** | **2.17:1** | **2.16:1** | Dono themes Fail |
  | `text-content/45` | **3.96:1** | **2.43:1** | **2.42:1** | Dono themes Fail |
  | `text-content/50` | **4.59:1** (barely pass) | **2.74:1** | **2.71:1** | Light Fail |
  | `text-content/55` | **5.30:1** (pass) | **3.09:1** | **3.06:1** | Light Fail |
  | `text-content/60` | **6.07:1** (pass) | **3.51:1** | **3.47:1** | Light Fail |

  **Sabse important mechanism-level discovery:**
  - Appearance → Workspace mein **`Contrast` slider** hai (`appearance.tsx:193–204` — label `"Contrast"`, description `"Strengthen secondary text and dividers."`, `min={0} max={100}`, default `contrast: 0`).
  - Ye slider `workspaceStyle.ts:66` mein `--secondary-ink` set karta hai (`76 + contrast * 0.18 + "%"`, default **76%**, range **76%–94%**), aur `index.css:588` (`html:not(.theme-glass)`) mein `--color-content-muted` ko `color-mix(in srgb, var(--color-content) var(--secondary-ink, 76%), var(--color-background-base))` se banata hai.
  - Non-glass theme par `text-content-muted` is wajah se default mein bhi **5.07–5.67:1** light surfaces par hai (rail par 5.07:1, surface par 5.22:1) — **toh `text-content-muted` pass hai**, aur slider badhane par aur strong hota hai!
  - **Lekin** `text-content/35`–`/60` Tailwind opacity utilities directly `--color-content` ko blend karti hain — unme `--secondary-ink` variable kisi bhi roop mein use nahi hota. Matlab low-vision user agar Appearance mein **Contrast slider 100% tak chadha de**, tab bhi **yeh 520 text elements ek pixel ka contrast nahi badhenge** — unka `/40` hamesha 2.17:1 hi rahega Light theme mein!
- **Proposed change:**
  1. **Codemod raw text opacities → semantic tokens:**
     - Primary fix: sab `text-content/35`, `/40`, `/45` ko `text-content-muted` se replace karein (5.2:1+ light, 6.2:1+ dark — turant pass, aur Contrast slider se control hone lage).
     - `text-content/50`, `/55`, `/60` text elements ko bhi `text-content-muted` par le aayein. Agar design ko do distinct secondary tones chahiye (primary muted vs faint caption), toh ek naya token `--color-content-subtle` banayein jisme `--secondary-subtle-ink` default `80%` ho aur `html` style `calc` ya `color-mix` mein `--secondary-ink` se linked rahe (slider max par dono badhein) — aur `html.theme-light` par bhi `--color-background-base` blend use karein taaki ratio fixed rahe (Light `#e5e2da` surface par `content` 80% mix = **~6:1** — plenty of headroom; 74% mix ~5.1:1). Recommend single unified `text-content-muted` for all informational text (simplest, guaranteed AA, user slider controlled), aur `text-content/60` sirf temporary disabled hint? Disabled state ke liye `disabled:opacity-40` allowed hai WCAG 1.4.3 inactive components exception mein — lekin active informative text par opacity scaling mat karein.
  2. **Icon buttons ke `text-content/45` / `/55` bhi fix karein:** Decorative non-button icons jo state convey nahi karte unhe `aria-hidden` karein; interactive icons (Close buttons `Modal.tsx:150`, `SettingsView.tsx:523`, tab close `Sidebar.tsx:2279`) ko `text-content-muted` ya `text-content/75` (75% light contrast **5.25:1**) dein taaki WCAG 1.4.11 3:1 non-text contrast easily clear ho.
  3. **Prevent regression:** Tailwind v4 mein custom lint rule (ESLint `no-restricted-syntax` string-literal pattern match ya stylelint) `text-content/(35|40|45|50|55)` ko ban karein codebase mein. Optional bonus: project mein Canvas tests ka `readableContrast` approach (`readableContrast.test.ts`) already hai — ek `tokenContrast.test.ts` unit test likhein jo dono light aur dark theme tokens (aur `--secondary-ink` min default 76%) ke foreground/background pairs ke WCAG ratios compute karke `< 4.5` par fail ho.
- **User benefit / impact:**
  Secondary text — timestamps, hints, descriptions, close icons — dono themes mein comfortably padha jayega; low-vision users ke liye Appearance ka Contrast slider sach mein **poori app ke secondary text** par kaam karega (abhi 520 elements use ignore karte hain).

---

### AX-02 — Kuch inputs/textarea par `focus:outline-none` hai aur koi replacement focus style nahi (keyboard focus invisible)
**Priority:** P1 | **Effort:** S | **Quick Win #5**

- **Affected screen / component (verified bare `focus:outline-none` without replacement focus ring/border):**
  - `features/environment/ui/EnvironmentPanel.tsx` — Name input (`:1494` `focus:outline-none` only, border static `border-stroke`), Command textarea (`:1508` same), aur `:1675`, `:1711`, `:1868` (teen aur inputs/textareas with `focus:outline-none` and no `focus:` ring/border class).
  - `features/workspace/ui/BrowserPaneView.tsx:1270` — input `focus:outline-none` (`className="... border border-stroke bg-transparent ... focus:outline-none"` — koi `focus:` style baad mein nahi).
  - `features/sessions/ui/InlineVisualBlocks.tsx:592` — interactive block input `focus:outline-none` without replacement.
  - Weak border-only focus indicator (zero outline): `features/settings/ui/pages/keybindings.tsx:182` wrapper `focus-within:border-content/30` aur `:191` inner input `outline-none`.
- **Current issue / gap:**
  1. Global `:focus-visible` rule (`index.css:436–444`) mein `input` aur `textarea` shamil hi nahi hain (`button, a, summary, [role="button"], [role="tab"], [role="radio"], [role="option"]` hi hain). To agar koi input `focus:outline-none` lagata hai aur apna `focus:` style nahi deta, toh **keyboard Tab se focus aane par screen par koi bhi visual change nahi hota** — na border badalta hai, na outline aata hai, na glow! User Tab dabakar type karna shuru karta hai toh pata nahi chalta kis field mein likh raha hai.
  2. `keybindings.tsx:182` mein `focus-within:border-content/30` hai — contrast compute kiya gaya:
     - Dark base par: **2.46:1** (weak, `<3:1`).
     - Light surface `#e5e2da` par: **`content/30` border sirf 1.75:1** — border highlight dekhna mushkil hai aur WCAG 2.4.11 (3:1 focus indicator contrast) fail hai.
  3. Codebase-wide context: TSX mein `outline-none` (non-test) **251 occurrences** hai — humne sabko broken claim nahi kiya kyunki bahut se `focus-visible:ring-*` ya `focus-visible:outline-*` ke saath intentionally use kiye hain (jaise `FeedbackDialog.tsx:268` `focus:outline-none focus:ring-2 focus:ring-ring` — achha hai). Problem sirf wahan hai jahan `focus:outline-none` ke baad **koi `focus:`/`focus-visible:` visual replacement nahi** hai (upar 7 exact bare sites + 1 weak site verified hain).
- **Proposed change:**
  1. Upar diye 7 bare sites mein `focus:outline-none` ko **`focus-visible:border-[var(--color-focus-ring)]` + global focus ring** (ya simply `focus:outline-none` **hata dein** taaki browser default/VD-02 global rule kaam kare — par default outline jab global rule `input` ko cover karega toh 2px solid high contrast outline aayega) se replace karein:
     - Cleanest: in 7 class strings se `focus:outline-none` delete karein aur VD-02 global rule mein `input, textarea, select` shamil kar dein — har input ko automatically 2px focus outline mil jayega. Kisi input par inner container ke andar ring overlap lagta hai toh uspar `focus-visible:outline-2 focus-visible:outline-[var(--color-focus-ring)] focus-visible:-outline-offset-2` use karein (inset ring).
  2. `keybindings.tsx:182` label wrapper mein `focus-within:border-content/30` ki jagah `focus-within:border-[var(--color-focus-ring)]` dein (ya `focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-focus-ring)]`).
  3. Prevent regressions: shared `.field-input` CSS class banayein (border, radius, bg, text size aur `focus-visible` ring ek jagah) aur search/form inputs uspar migrate karein (CS-03 button/input primitives ke saath).
- **User benefit / impact:**
  Text inputs, command textareas aur inline editors mein keyboard focus hamesha clearly visible hoga — form fill karte waqt bina guess kiye pata chalega cursor kahan hai. CI/test mein keyboard Tab sequence check karke easily verify ho sakta hai.

---

### AX-03 — Tabs aur radiogroups mein ARIA keyboard contract adhoora hai (roving tabindex, Arrow keys, tabpanel linkage)
**Priority:** P1 | **Effort:** M | **Larger change (chhote sub-parts S hain)**

- **Affected screen / component:**
  - `app/shell/Sidebar.tsx`: `role="tablist"` at `:2317` aur `:3502`, `role="tab"` buttons at `:2247` aur `:2330` — verified `grep` mein **poore `Sidebar.tsx` mein `role="tabpanel"` ki 0 occurrences hain**.
  - `shared/ui/PageTab.tsx:15–26` — `role="tab"`, `aria-selected`, `aria-controls` hai, par **`tabIndex` prop accept/pass hi nahi karta**.
    - Caller `features/usage/ui/UsageView.tsx:748–764`: parent `role="tablist"` par `onKeyDown={handleTabKeys}` (`:349–367` Arrow/Home/End + `.focus()` + `selectTab` karta hai — achha hai), panel `role="tabpanel"` (`:766–771` `id={panelId(tab)}`, `aria-labelledby` hai — achha hai), lekin `PageTab` ke andar `tabIndex` set nahi hai isliye **saare tabs ki default `tabIndex = 0`** hai — Tab key har tab par ruk-ruk ke guzregi!
    - Caller `features/automations/ui/AutomationsView.tsx:1119–1138`: `role="tablist"` hai, par **`onKeyDown` (ArrowLeft/Right) nahi hai** aur `PageTab` par `tabIndex` nahi hai. Panel `:1147` `id={tabPanelId}` `role="tabpanel"` hai aur dynamic `aria-labelledby` (`:1149–1153` — `showingHistory` ke hisaab se sahi tab id) deta hai — linkage achha hai, bas keyboard control missing hai.
  - `features/environment/ui/EnvironmentPanel.tsx:1513–1526` — Icon picker `role="radiogroup"` aur buttons `role="radio" aria-checked` — roving `tabIndex` nahi, Arrow keys nahi (saare radios Tab order mein hain).
- **Current issue / gap:**
  WAI-ARIA Authoring Practices (APG) ke hisaab se:
  - Tablist mein **sirf selected tab `tabIndex={0}`** hota hai aur baaki tabs `tabIndex={-1}` — tab strip ko Tab karke cross karne mein 1 Tab press lagna chahiye (roving focus), aur `ArrowLeft`/`ArrowRight` se tabs ke beech move karna chahiye.
  - Abhi:
    - Sidebar ke dono tablists (`:2317`, `:3502`) mein `role="tab"` hai par `tabIndex` roving nahi hai (saare tabs individually Tab stops hain), ArrowLeft/Right handler nahi hai, `aria-controls` nahi hai, aur koi `role="tabpanel"` element nahi hai. Isse screen reader ko structure misleading lagta hai: SR kehta hai `"tab, selected, 1 of 4"` — user ArrowRight dabata hai expect karta hai next tab select ho, par kuch nahi hota (focus nahi move karta, panel relation bhi nahi hai).
    - `PageTab` (`AutomationsView` aur partly `UsageView`) mein roving tabindex missing hai — har tab ek extra Tab stop hai.
    - Icon picker radiogroup mein 7–10 Tab stops aur no arrow navigation — `Segmented.tsx` (`:46` `tabIndex` roving + `:47–75` Arrow/Home/End) already sahi contract implement karta hai, par icon picker usko use nahi karta.
- **Proposed change:**
  1. `shared/ui/PageTab.tsx` mein roving tabindex add karein:
     `tabIndex={selected ? 0 : -1}` directly `PageTab` button par set karein (ek line — `UsageView` aur `AutomationsView` dono mein turant Tab-stop count fix ho jayega!). `PageTab` props mein optional `onKeyDown` pass-through bhi add karein agar caller per-tab handle kare.
  2. `AutomationsView.tsx` tablist (`:1120`) par `UsageView.tsx:349–367` jaisa `onKeyDown` handler add karein — best: shared hook `useTabListKeyboard` ya `PageTab` parent helper banayein jo ArrowLeft/ArrowRight/Home/End handle kare aur `aria-orientation` support de, taaki har screen alag logic na likhe.
  3. `Sidebar.tsx` dock tablists (`:2317`, `:3502`) — decide karein kya ye real tabs hain ya view-switch buttons:
     - Agar real tabs hain (content pane badalte hain — yes, `openTab`/`onTabPick` panel content badalta hai): `tabIndex={active ? 0 : -1}` add karein, tablist `onKeyDown` mein ArrowLeft/ArrowRight (order `tabOrder` ke mutabik), Home/End add karein, `aria-controls={panelDomId(itemId)}` dein, aur corresponding rendered workspace panel wrapper ko `role="tabpanel" id={panelDomId(itemId)} aria-labelledby={`workspace-tab-${itemId}`}` dein (`id={`workspace-tab-${itemId}`}` already `:2248` par hai — good!). Multi-tab dock mein non-active panels hidden hain ya unmount — agar inactive panel DOM mein hai to `aria-labelledby` matching tab id se ho, aur agar single content region reuse hota hai to `aria-controls` usi single `tabpanel` id ko point kare aur `tabpanel` ka `aria-labelledby` active tab id par update ho (jaise `AutomationsView.tsx:1147–1154` already karti hai — wahi pattern valid hai!).
     - Agar Sidebar tabs ko keyboard accessible tab banane se pehle minimal route chahiye: `role="tablist"`/`role="tab"` hata kar `<nav aria-label="Workspace panels">` mein buttons with `aria-pressed` ya `aria-current="page"` karein — koi false ARIA promise nahi hoga. (Recommended full tabs pattern hai kyunki visual tabs hain.)
  4. `EnvironmentPanel` icon picker ko `Segmented` (`preview` render prop ke saath — `Segmented.tsx:18,83` `preview?: (value) => ReactNode` already exists!) ya `Segmented` ke roving pattern se implement karein + meaningful human icon labels.
- **User benefit / impact:**
  Keyboard aur screen-reader users tab strips ko standard desktop tab behavior mein navigate kar sakte hain (Tab to enter bar, Arrows to switch tabs, Tab to jump into panel). Unnecessary Tab stops kam honge aur ARIA roles unke promised behavior se match karenge.

---

### AX-04 — Combobox `aria-activedescendant`, non-compact rail active state, aur generic elements par `aria-label` gaps
**Priority:** P1 | **Effort:** S | **Quick Win #6**

- **Affected screen / component:**
  1. `features/settings/ui/SettingsView.tsx` `SettingsSearch` — input `role="combobox"` (`:500–513`), options `<button role="option">` (`:550–555`).
  2. `app/shell/RailAction.tsx` — `aria-pressed` (`:37`), `aria-label` (`:66`), badge/dot `aria-hidden` (`:75`, `:92`).
  3. `app/shell/ProjectRail.tsx:1187` — attention badge `<span className="text-state-waiting" aria-label="Needs your attention">!</span>`.
  4. `app/shell/SettingsRail.tsx:56–59` — Settings nav wrapper `<div ref={lockOverscroll} aria-label="Settings" ...>` aur `NavRow` `aria-current` (`:100`).
- **Current issue / gap:**
  1. **`SettingsSearch` combobox (`role="combobox"`):** Input par `aria-expanded={open}` aur `aria-controls={listId}` hai, lekin **`aria-autocomplete="list"` aur `aria-activedescendant` nahi hai**. Options (`:551–554`) `<button role="option" aria-selected={index === active}>` hain par unpar **`id` attribute bhi nahi hai** (sirf React `key` hai — DOM id nahi!). Keyboard user ArrowDown dabata hai — input par `active` state badal kar background highlight (`bg-selection`, jo woh bhi 5–7% halka hai — VD-04!) badalta hai, par DOM focus input mein hi rehta hai aur `aria-activedescendant` na hone ki wajah se **screen reader ko pata hi nahi chalta ki kaunsa option highlight hua** — user ArrowDown karke aankh band karke Enter dabata hai guess par! (`accessibility.spec.ts:265` is combobox ko test karta hai — focus & role verify karta hai, `aria-activedescendant` nahi.)
     Minor code detail: `results.length === 0` par ArrowDown `setActive(Math.min(-1, index + 1))` → `-1` (`:482`) deta hai — `go(results[active])` undefined par safe return karta hai (`:473`), crash nahi hota, par `active` ko `results.length ? clamp(...) : 0` se clamp rakhna clean hai.
  2. **`RailAction` non-compact active state programmatic nahi hai (`:37`):** `aria-pressed={compact ? active : undefined}` — expanded (non-compact) sidebar mein active view button par na `aria-pressed` hai, na `aria-current` — sirf visual `bg-selection text-content` (`:69`) hai jo selection strength 5% ki wajah se bahut weak bhi hai (VD-04). Screen reader user expanded rail mein tab karke saare views sunta hai par **ek mein bhi nahi bata sakta ki abhi kaunsa view active/open hai**.
     Aur badge/dot dono `aria-hidden` hain (`:75`, `:92`) aur `aria-label` (`:66`) sirf `${label} ${shortcut}` hai — isliye `badge` (jaise `PRs` par 5 unseen) aur `dot` (unseen indicator) ki information screen reader ko kabhi nahi milti.
  3. **`ProjectRail.tsx:1187` `aria-label` on generic `<span>`:** `<span className="..." aria-label="Needs your attention">!</span>` — ARIA spec ke mutabik generic `<span>` (implicit `role="generic"`) par `aria-label` prohibited/ignored hota hai jab tak role na ho. Screen readers aksar sirf `"!"` (exclamation mark) padhte hain `"Needs your attention"` nahi — aur `text-state-waiting` icon/text color light theme mein 2.17:1 hai (VD-03). (Sahi pattern: accessible name ko parent button ke `aria-label` mein merge karna ya `<span className="sr-only">Needs your attention</span>` + `aria-hidden` `!` icon.)
  4. **`SettingsRail.tsx:58` `aria-label="Settings"` on plain `<div>`:** Landmark role na hone par label ignore hota hai — screen reader rotor landmarks mein "Settings navigation" nahi aata. `NavRow` `aria-current="true"` (`:100`) valid hai par `aria-current="page"` navigation ke liye zyada specific hai.
- **Proposed change:**
  1. `SettingsSearch` fix (10 lines):
     - Input par `aria-autocomplete="list"` aur `aria-activedescendant={open && results[active] ? `${listId}-opt-${active}` : undefined}` add karein.
     - Option buttons par `id={`${listId}-opt-${index}`}` add karein.
     - Active option background (`bg-selection` 5–7%) ko improve karein (`bg-content/12` ya VD-04 updated selection token) taaki sighted user ke liye bhi highlighted row clear rahe.
     - `onKeyDown` mein Escape ko allow karein (`Popover` `onDismiss` already handle karta hai `SettingsView.tsx:536` — ensure input's own handler `Escape` ko preventDefault karke Popover tak na roke; abhi `onKeyDown` (`:479–494`) sirf ArrowDown/Up/Enter handle karta hai — Escape pass-through hota hai, good!).
  2. `RailAction` fix:
     - `aria-current={!compact && active ? "page" : undefined}` aur `aria-pressed={compact ? active : undefined}` (ya consistent `aria-pressed={active}` everywhere for view-switch toggle buttons — dono valid, bas non-compact mein bhi state announce hon).
     - Accessible label mein badge/dot state include karein:
       `` const countSuffix = badge ? `, ${badge} unread` : dot ? ", new activity" : ""; ``
       aur `aria-label={`${ariaLabel ?? (shortcut ? `${label} ${shortcut}` : label)}${countSuffix}`}` (note `ariaLabel` explicit pass kiya ho toh usme bhi count jodein). Badge/dot `aria-hidden` rakhein taaki double announce na ho (text already `aria-label` mein hai — clean ARIA!).
  3. `ProjectRail.tsx:1187` `!` span fix: parent session button ka `aria-label` ya accessible content mein `"Needs attention"` include karein (best: `<span aria-hidden="true" className="text-state-waiting-fg">!</span><span className="sr-only">Needs your attention</span>` — `sr-only` text generic span mein reliably padha jaata hai bina `aria-label` ke, aur `aria-hidden` pe `!` se double announce nahi hota). Color ko `text-state-waiting` se `text-state-waiting-fg` karein (light par 5.64:1 — AA pass!).
  4. `SettingsRail.tsx:56` `<div aria-label="Settings">` ko `<nav aria-label="Settings">` (closing `</nav>`) mein badlein aur `NavRow` `aria-current={active ? "page" : undefined}` karein.
- **User benefit / impact:**
  Screen reader users settings search mein Arrow keys chala kar har highlighted setting ka naam sunenge, expanded sidebar mein pata chalega kaunsa view open hai, aur unread counts / "needs attention" indicators sirf visual symbols nahi rahenge.

---

### AX-05 — Chhote hit targets (16px–22px) WCAG 2.2 SC 2.5.8 aur accidental-click risk mein aate hain
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - Settings `Toggle` switch: `settingsPrimitives.tsx:136` `h-5 w-8` (**20×32px** — height 20px < 24px).
  - Workspace dock tab close button: `Sidebar.tsx:2279` `size-5` (**20×20px**) — tab button ke bilkul andar `absolute right-0.5` (`h-7` tab) aur hamesha visible (opacity hover condition nahi hai `:2279` — `className="absolute ... size-5 ... text-content/55"` no `opacity-0`!). Tab click aur close click ek dusre se chipke hain.
  - Settings search clear button: `SettingsView.tsx:523` `size-4` (**16×16px**) — input ke andar right side par.
  - Context window compact button: `styles/workspace.css:287–312` `.context-window__compact` — `size-5` (**20×20px**), opacity reveal hover/focus par (focus reveal hai — positive — par target chhota hai).
  - ApprovalToast Deny button: `ApprovalToasts.tsx:127` `py-1 text-[11px]` (`11px * 1.4` line-height + `8px` vertical padding ≈ **23.4px height**, horizontal `px-2.5` `flex-1` wide hai — width pass, height borderline).
- **Current issue / gap:**
  WCAG 2.2 AA **SC 2.5.8 (Target Size — Minimum)** rule kehta hai target minimum **24×24 CSS px** ho (ya spacing exception: 24px diameter circle bana kar adjacent targets overlap na karein). In chhote desktop buttons mein:
  - `size-4` (16px) clear button input ke andar hai — miss-click par user input mein click karke cursor position badal sakta hai.
  - Tab close `20px` hamesha visible hai tab click target ke andar — touchpad/trackpad users (khaas kar Windows precision touchpad par) jab tab switch karne jaate hain to accidental close hit kar sakte hain (`20px` close button tab ke text ke upar absolute hai, `pr-6` padding sirf 24px reserve karta hai — text long hokar `pr-6` tak aaya toh X icon ke neeche padta hai!).
  - `Toggle` height 20px — row height 48px hai par clickable sirf switch box hai (label click nahi hota — CS-04 — mil kar label click bhi enabled karna target size ko effectively poori row bana deta hai).
- **Proposed change:**
  1. **Hit-slop technique (visual design badle bina click area bada karein):** Chhote icon buttons par outer relative wrapper ya button ke `after` pseudo-element se clickable area expand karein:
     ```css
     /* Example utility class .hit-target */
     .hit-target { position: relative; }
     .hit-target::after { content: ""; position: absolute; inset: -4px; }
     ```
     20px button par `inset: -4px` se effective clickable box **28×28px** ho jaata hai (16px clear button par `inset: -6px` se 28×28px) — visual icon 16px hi rahega, spacing/grid kuch shift nahi hoga, par click target comfortably pass karega. (Caution: pseudo-element overlap na ho adjacent targets ke — 24px spacing check karein, tab close aur tab label dono ke target mix na hon — tab close ko tab se slightly alag `right-0.5` keep karke minimum 4px gap aur clear hit boundary rakhein.)
  2. `Toggle` size ko `h-6 w-10` (24×40px — knob `size-4` top-0.5 left-0.5 se `top-1 left-1` / `translate-x-4` adjust karein) kar dein aur CS-04 ke `label htmlFor` se label bhi clickable hoga — target area double+ ho jayega.
  3. Tab close buttons ko hover-reveal + focus-visible-reveal pattern de sakte hain (`opacity-100` focus-within/hover, active tab par hamesha visible — `TitleBar.tsx` mein already `group-focus-within:opacity-100` pattern hai — wahi consistent rakhein, par `TitleBar` active/inactive behavior ko dekhein) — ya inki clickable separation clear rakhein. Hamesha visible rakhna bhi theek hai agar hit target clean 24px aur separation ho.
  4. `ApprovalToasts` `Deny` button `py-1` → `h-7 py-0` (`28px` height, `text-ui-xs` 11–12px) — Allow button ke saath height bhi match karega (abhi Allow `chat-action-button` vs Deny ad-hoc height mein alag bhi ho sakta hai — CS-03 cross-link).
- **User benefit / impact:**
  Mouse/trackpad users ke accidental tab close aur misclicks kam honge; WCAG 2.2 AA target-size criteria bhi comfortably meet honge bina dense layout ko bada kiye.

---

### AX-06 — 784 native `title=` tooltips — critical keyboard hints sirf hover tooltip mein hain
**Priority:** P2 | **Effort:** M (priority icon buttons par rollout; top 20 surfaces S/M) | **Backlog**

- **Affected screen / component:** Poore `desktop/src` TSX mein `title=` attributes — **784 occurrences** (grep count). Specific important example: `BoardView.tsx:354` `title={draggable ? "Alt + Up or Down to reorder within this column" : undefined}` (sighted keyboard user ko card reorder shortcut sirf isi `title` se pata chalta hai). Other examples: `TitleBar.tsx:235–249` unbounded tab file-list tooltip jo `aria-label` mein bhi chala jaata hai (`LY-07` mein detail hai), icon buttons with `title={label}` in `Composer.tsx` (`title={title ?? label}`).
- **Current issue / gap:**
  Native `title` attribute tooltips desktop apps mein poor UX dene wale sabse common reason hain:
  1. **Slow delay:** OS/WebKit native tooltip ~1–1.5 second hover delay ke baad aata hai — power user icon hover karta hai aur tooltip se pehle hi click kar deta hai (specially icon-only buttons jahan label screen par hai hi nahi — narrow rail buttons toh `RailTooltip` use karte hain, achha hai, par baaki icon buttons `title` use karte hain).
  2. **Keyboard focus par reliable nahi:** Kai browsers/WebKit mein keyboard Tab se focus aane par `title` tooltip show nahi hota (ya Tab turant next par chala jaane par aata hi nahi). Isliye `BoardView` ka `Alt+ArrowUp/Down` hint keyboard-only users tak practically kabhi nahi pahunchta — `aria-keyshortcuts` attribute hai par usko normal sighted user kabhi nahi padhta.
  3. **Styling & content limits:** Native tooltip OS default cream/dark box mein aata hai — app ke design tokens, rounded cards, shortcut keycaps (`⌘ K`) render nahi kar sakta, lambi lines wrap/format poorly hote hain.
- **Proposed change:**
  1. **`RailTooltip` (`app/shell/RailTooltip.tsx`) pattern ko generalize karein:** Codebase mein already achha custom tooltip hook hai (`useRailTooltip`) — hover (`onPointerOver`) aur keyboard focus (`onFocus` + `:focus-visible` match `:78–84` — perfect! keyboard-only tooltip dikhata hai, mouse click focus par nahi dikhata — smart UX!) dono handle karta hai, `Popover` `role="tooltip"` use karta hai, `aria-expanded="true"` par hide karta hai (dropdown khule toh tooltip bahar na chipke — `:53`!).
     - Isko ek general `<Tooltip>` wrapper ya `useAppTooltip()` hook mein extract karein jo `detail` (shortcut string, formatted via `formatShortcutKeys`) support kare aur har pane/surface ke liye mount ho sake.
  2. Priority rollout — jahan `title` information bhi carry karta hai (action label se alag):
     - `BoardView` cards (`title="Alt + Up or Down..."`) → visible hint ya custom tooltip + context menu label (`Reorder` section hint) — critical shortcut info sirf tooltip mein na chhorein, ke liye card context menu mein `Move up` / `Move down` / `Move to column` items with shortcut labels dein (`role="menuitem"` + right-aligned shortcut text — context menu khulne par keyboard hints bhi dikh jayenge!).
     - `Composer` icon-only toolbar buttons aur dock toolbar buttons → shared tooltip with label + shortcut (`data-tip` + `data-tip-shortcut`) aur `title` hataayein (double tooltip — native + custom — kabhi ek saath na aaye!).
  3. Decorative text duplicates par `title` hata dein (jaise non-truncated span ka `title={label}` sirf duplicate hai — koi value add nahi karta).
- **User benefit / impact:**
  Icon-only buttons turant aur readable labels dikhayenge (hover aur keyboard Tab dono par), keyboard shortcuts discover hon aur native OS tooltip visual aesthetic ko todne nahi lagega.

---

### AX-07 — Accessibility test coverage mein WCAG 2.2 tags, non-fixture overlays aur token math missing hain
**Priority:** P2 | **Effort:** S (tags + unit test) / M (extra flows) | **Quick Win (tags part S)**

- **Affected screen / component:** `desktop/tests/browser/accessibility.spec.ts` — `WCAG_TAGS` (`:4`), `visual-primitives` focus test (`:47–91`, specifically `:65` `await expect(close).toBeFocused()`), workspace/Settings fixture test (`:243–293`), `package.json` `@axe-core/playwright`.
- **Current issue / gap:**
  1. **WCAG 2.2 tags missing:** `WCAG_TAGS` (`:4`) sirf `["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]` hai — `"wcag22a"` aur **`"wcag22aa"` nahi hain** (aur `"best-practice"` bhi nahi — woh optional, par `wcag22aa` AA standard hai). Iski wajah se axe ke WCAG 2.2 rules (jaise `target-size` SC 2.5.8 — `AX-05` ke 16px/20px targets!) automated scan mein check hi nahi hote.
  2. **Light theme test simulation narrow hai:** Light theme test (`:285–291`) sirf `document.documentElement.classList.add("theme-light")` karta hai (aur line 44 mein bhi same). Issues:
     - Agar page par `theme-glass` bhi class mein hai to dono classes saath rehti hain (`html:not(.theme-glass)` rules skip ho jate hain — solid light theme ki real token cascade test nahi hoti).
     - Real users ke **custom accent colors (`html.has-user-accent` / `--user-accent-color`)** aur **custom theme variables (`vibegrid.activeThemeVars` → `style.setProperty`)** kabhi scan nahi hote — jabki user accent badalne se text/bg contrast sabse zyada tootta hai.
  3. **Covered aur uncovered surfaces:** Fixture tests `visual-primitives.html` aur `workspace-performance.html` (Settings ke saath — positive, good coverage for Modal/Menu/Popover!) cover karte hain, lekin yeh real interactive states aur components scan mein nahi aate:
     - `OnboardingDialog` aur `FeatureTour` (jahan `aria-pressed` missing swatches aur untrapped `role="dialog"` hain — `FeatureTour` scrim open karke axe chalayein toh dialog-focus/inert issues dikhenge, swatch `aria-pressed` manual check karna padega kyunki axe missing `aria-pressed` ko nahi pakadta).
     - `EnvironmentPanel` ke hand-rolled `OutputDialog` (`role="dialog" aria-modal="true"` bina focus trap — axe `aria-modal` ke andar background inert check karta hai kuch cases mein, par focus trap keyboard test hi pakadta hai).
     - `ApprovalToasts` interactive buttons inside `role="status"` (`role="status"` children presentational? ARIA spec `status` role `childrenPresentational: false` hai — toh axe rule fail nahi karega, par live-region with buttons practice weak hai — manual review item).
     - **Missing-class UI bugs (`VD-01`)** axe contrast rule nahi pakadega kyunki inherited text color contrast pass karta hai — iske liye CSS selector check (Appendix B guard) chahiye, sirf axe nahi.
  4. **Test locked to weak initial focus:** `accessibility.spec.ts:65` `await expect(close).toBeFocused()` enforce karta hai ki `Modal` hamesha Close X button pe focus kare (IF-03 Part B isko update karega).
- **Proposed change:**
  1. `WCAG_TAGS` mein `"wcag2aaa"` optional, minimum **`"wcag22a"`, `"wcag22aa"`** add karein (`["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]`) — aur `target-size` rule specially verify karein (axe `target-size` ko kuch contexts mein experimental tag hota hai toh `rules: { "target-size": { enabled: true } }` bhi pass kar sakte hain `AxeBuilder.withRules("target-size")` separate test mein taaki known legacy size targets pe pehle report nikle aur phir enforce ho).
  2. Light theme test ko real switch function se run karein: `theme-glass` class remove karein jab `theme-light` add karein (ya real `applyThemePreference("light")` helper call karein — `appearance.ts:410` mein already `applyThemePreference` function hai jo `theme-light` aur `theme-glass` toggle karta hai — use import karein fixture mein ya page evaluate mein!). Saath hi ek extra pass jisme `document.documentElement.classList.add("has-user-accent"); style.setProperty("--user-accent-color", "#f2612d")` set karke aur custom theme vars inject karke run karein (target ≥2 non-default accent cases).
  3. `accessibility.spec.ts` mein 3 focused keyboard tests jodein (Playwright — axe nahi, direct behavior assertions jo `accessibility.spec.ts` already style mein likhta hai — jaise lines 66–90 Tab order assertions):
     - **Modal stacked Escape:** Parent Modal kholo, uske andar child Modal kholo, Escape press karo → assert child close hua aur **parent abhi bhi visible hai**; phir Escape press karo → parent close. (IF-03 regression lock — yehi test aaj fail hoga kyunki parent close hota hai!)
     - **ShortcutEditor Tab loop test:** First shortcut input focus, `Enter` se recording start, `Tab` press → assert second input recording state mein **nahi** aaya aur focus predictable hai (`ShortcutEditor` IF-02 fix lock).
     - **FeatureTour trap test:** Tour open karke 15 baar `Tab` press karo → assert `document.activeElement` har baar tour card ke andar hai (`closest('[role="dialog"]') !== null`).
  4. Unit test `styles/__tests__/tokenContrast.test.ts` (Vitest): dark aur light tokens ke hex/math values compute karke assert kare:
     - light `state-*` text tokens vs light base/surface/rail ≥ 4.5
     - `content-muted` (default `--secondary-ink = 76%`) vs base/surface/rail ≥ 4.5
     - focus ring token vs base/surface ≥ 4.5.
     Pure math test — 2ms run hota hai aur har PR par contrast regressions rokta hai.
- **User benefit / impact:**
  Jo accessibility bugs humne manually code mein pakde (Escape wrong layer, Tab loop, 2.1:1 focus ring, 20px targets) unka automated regression net ban jaayega — agle release mein wapas aaye toh CI hi rok dega. User ko har update mein consistently accessible app milta hai.

---

### AX-08 — Inactive icons par `text-content-muted` + `opacity-70` double dimming — Light theme mein sirf 2.46:1 contrast
**Priority:** P1 | **Effort:** S | **Quick Win #3**

- **Affected screen / component:**
  - `app/shell/SettingsRail.tsx:104` (button inactive state `text-content-muted`) + `:107–108` (`<Icon className={... ${active ? "opacity-90" : "opacity-70"}} />`).
  - `app/shell/RailAction.tsx:70` (inactive button `text-content-muted`) + `:82` (`<Icon className={\`size-4 shrink-0 opacity-70 ${badge != null ? "ml-4" : ""}\`} ...>`).
  - (Similar pattern check: `SettingsRail` icon opacity + text muted, aur other nav items where parent text color muted hai aur child icon ko alag `opacity-*` di hai — grep `opacity-70` inside `Icon` className across TSX to find ~10–20 similar spots.)
- **Current issue / gap:**
  Opacity HTML elements mein **multiply** hoti hai (child ka opacity parent ke rendered result par apply hota hai — parent text color already semi-transparent mix hai, phir uske upar `opacity-70` alpha multiply karta hai).
  Verified contrast math on Light surface `#e5e2da`:
  - Button text color `text-content-muted` (non-glass `--secondary-ink` 76% mix — white/gray ~`rgb(92,91,90)`):
    - `opacity-70` icon effective contrast = **2.46:1**!
    - `opacity-90` active icon effective contrast = **3.38:1** (just passes 3:1 non-text threshold).
  - Dark theme mein wahi inactive icon contrast ~**3.80:1** hai — jo pass hai. Yaani **sirf Light theme mein inactive icons 2.46:1 ke dhundhle outlines ban jaate hain** — WCAG 1.4.11 non-text UI component 3:1 target se bhi neeche.
  - Aur `RailAction.tsx:82` mein `opacity-70` **active button par bhi laga hai** (`className` mein conditional `active` nahi hai — icon hamesha `opacity-70`!) — active `RailAction` parent text `text-content` hai isliye active icon better contrast deta hai, par inactive `text-content-muted` + `opacity-70` phir 2.46:1. Matlab user icon se view dhoondhta hai toh inactive icons hi sabse mushkil se dikhayi dete hain!
- **Proposed change:**
  1. Child `Icon` par `opacity-70` / `opacity-90` classes hata dein — icon `currentColor` inherit kare (`opacity` bina lagaye) aur hierarchy **sirf color token se** control karein:
     - Inactive row: parent `text-content-muted` (non-glass ~5.2:1 on light — icon bhi ~5.2:1 paaye ga, non-text 3:1 se bahut upar!).
     - Active row: parent `text-content` (~13:1 — icon sharp dark/bright ho jayega). Active/inactive farq ab bhi clear hai (5.2:1 vs 13:1 contrast + VD-04 selection background/indicator bar).
  2. Agar icon intentionally text se thoda halka chahiye toh max `opacity-85` / `opacity-90` use karein (`opacity-70` kabhi nahi), aur `RailAction.tsx:82` mein `ml-4` ko LY-06 ke fix mein hata dein.
- **User benefit / impact:**
  Light theme users ke liye sidebar aur Settings rail ke icons crisp aur clearly visible ho jayenge — icon recognition speed badhegi aur inactive icons andhere/grey blur nahi dikhenge. Fix 2 files ki 2 class strings hai (10 minute ka kaam).

---

# Area 6 — Performance (Perceived Speed, Loading, Crash Resilience, GPU & Render Cost)

*Note (honesty):* Yeh performance items static code analysis par based hain — har ek mein code pattern exact diya hai. Magnitude measure karne ke liye har item ke end mein "Verify kaise karein" ya roadmap section mein profiling method diya gaya hai. Fake benchmark numbers claim nahi kiye gaye.

### PF-01 — Cold lazy surfaces `null` (blank) render karte hain — koi spinner/skeleton nahi; Settings section switch transition mein nahi hai
**Priority:** P1 | **Effort:** S | **Quick Win #9**

- **Affected screen / component:**
  - `shared/ui/lazySurface.tsx` — `ReadySurface` (`:38–60`, specifically `return <Suspense fallback={null}>{Component ? <Component {...props}/> : null}</Suspense>` at `:55–59`), `LazySurface` (`:61–63` — `suspense: false` par raw `<Surface {...props}/>` `React.lazy` without local Suspense).
  - `app/workspaceSurfaces.tsx` — Search, Settings, Inbox, Notes, Automations, Agents, Tasks, Board, Usage (aur release-gated Canvas/CanvasRuntime) sab `lazySurface(..., { suspense: false })` use karte hain.
  - `features/settings/ui/SettingsView.tsx` — 16 lazy settings pages (`:31–91` — default `lazySurface` → `suspense: true` → `ReadySurface`), render `{pages[section]}` (`:439`).
  - `app/hooks/useWorkspaceActions.tsx` — `onSelectSettingsSection` (`:1549–1552`):
    ```ts
    const onSelectSettingsSection = useCallback((section: SettingsSectionId) => {
      setSettingsSection(section);
      saveSettingsSection(section);
    }, []);
    ```
    (Comparison: `openSettings` at `:1454` aur doosre view openers `:790–1315` `startTransition` use karte hain — inconsistency!)
  - Root boundary: `app/App.tsx` — `<Suspense fallback={null}><Workspace .../></Suspense>` (root Suspense ka fallback bhi `null` hai).
- **Current issue / gap:**
  1. **`ReadySurface` cold-load par intentionally `null` dikhata hai:** `ReadySurface` mein `Component` tab milta hai jab `useEffect` ke andar `preload()` resolve hota hai (`:42–53`). Uske pehle tak `Component` `undefined` hai aur return JSX `{Component ? <Component/> : null}` **`null` render karta hai** — Suspense fallback tak activate hi nahi hota kyunki `<Component>` render hi nahi hua! Matlab jab user Settings ka koi naya section click karta hai jiska JS chunk abhi download/load nahi hua:
     - Purana page turant unmount hota hai (`{pages[section]}` badal gaya).
     - `PageHeader` (title + subtitle) render hota hai, aur uske neeche **poora content area blank `null` rehta hai** jab tak dynamic `import()` resolve na ho.
     - Koi spinner nahi, koi skeleton nahi, koi `"Loading…"` text nahi — user ko lagta hai page khali hai ya app hang ho gaya (slow disk / large MCP/Providers settings chunk par half-second to second tak).
  2. **`suspense: false` surfaces root Suspense par depend karte hain:** `LazySurface` (`lazySurface.tsx:62`) `suspense: false` par raw `<Surface>` (`React.lazy`) deta hai bina local `<Suspense>` wrapper ke. Cold open karte waqt agar handler `startTransition` mein wrap nahi hai to React root `<Suspense fallback={null}>` tak suspend hota hai — **`fallback={null}` ki wajah se poori app window blank ho sakti hai**! `useWorkspaceActions` ke 11 `startTransition` callers achhe hain, par har open path guaranteed transition mein hai ye assumption risky hai — fallback `null` hona hi problem hai.
  3. Settings page cold body par `settings-page-enter` animation (`SettingsView.tsx:434`) hoti hai — user ko header aata dikhta hai aur body 100–300ms baad pop-in hoti hai bina placeholder ke — perceived jank badhta hai.
- **Proposed change:**
  1. `lazySurface` API mein `fallback` option support karein (default sensible spinner):
     ```ts
     export function lazySurface<Props extends object>(
       load: () => Promise<{ default: ComponentType<Props> }>,
       { suspense = true, fallback = <SurfaceLoadingFallback /> }: { suspense?: boolean; fallback?: ReactNode } = {},
     )
     ```
     - `ReadySurface` mein: `<Suspense fallback={fallback}>{Component ? <Component {...props} /> : fallback}</Suspense>` — jab tak `Component` undefined hai tab `fallback` dikhaya jaye (`null` ki jagah)!
     - `LazySurface` (`suspense: false`) mein bhi `<Suspense fallback={fallback}><Surface {...props} /></Suspense>` wrap karein — har lazy surface apne boundary ke andar locally load ho, root blank na ho.
  2. `<SurfaceLoadingFallback>` component banayein — do variants:
     - Inline panel/page loader: centered `LoaderCircle` (`motion-safe:animate-spin` with `motion-reduce:animate-none`) + visually hidden ya subtle text `"Loading…"` with `role="status" aria-label="Loading view"` — minimum height `min-h-40` taaki container collapse na ho. Better: Settings ke liye skeleton rows (3 grey `Shimmer` bars — `shared/ui/Shimmer.tsx` already maujood hai `ls shared/ui` mein!) jo settings form rows jaisi shape rakhein — perceived load time spinner se bhi kam lagta hai.
     - Full view loader: existing top chrome/titlebar/sidebar ko preserve karein — root `App.tsx` `<Suspense fallback={null}>` ko `<Suspense fallback={<AppShellFallback />}>` karein jo background aur sidebar silhouette dikhaye (page white-flash na kare).
  3. `onSelectSettingsSection` (`useWorkspaceActions.tsx:1549–1552`) mein state update ko `startTransition` mein wrap karein (`startTransition(() => setSettingsSection(section))`, aur `saveSettingsSection(section)` localStorage write ko synchronous rakhein ya `useEffect` subscription se — localStorage write synchronous cheap hai, `setSettingsSection` transition mein):
     `import { startTransition } from "react"` — file mein already imported hai (`useWorkspaceActions.tsx:12`)! Sirf `startTransition(() => setSettingsSection(section))` likhna hai.
- **User benefit / impact:**
  Settings aur lazy views kholne par screen kabhi khaali white/dark rectangle nahi banegi — turant visual feedback milta hai ki page load ho raha hai. Section switches smooth aur responsive feel karenge.

---

### PF-02 — Kisi bhi lazy surface ke fail hone par poora app crash screen aata hai; production mein error details log/report nahi hoti
**Priority:** P1 | **Effort:** S | **Quick Win #8**

- **Affected screen / component:**
  - `shared/ui/lazySurface.tsx` — error state `:43` (`useState<{ value: unknown } | null>(null)`), `preload().catch` → `setError` (`:47–49`), `if (error) throw error.value` (`:54`).
  - `shared/ui/AppErrorBoundary.tsx` — `componentDidCatch` (`:20–25`), UI (`:30–52`).
  - `features/telemetry/telemetry.ts:267–269` — `trackRendererFailure`.
- **Current issue / gap:**
  1. **Local boundary missing → blast radius = poora app:** `ReadySurface` preload fail hone par error state throw karta hai (`:54`) aur `LazySurface` mein koi error boundary wrapper nahi hai. `SettingsView` mein 16 lazy pages hain aur `App.tsx` mein top-level `AppErrorBoundary` hai — beech mein per-surface error boundary nahi. Result: sirf **ek** settings page ya search view ka JS chunk fail ho (network blip dev remote window mein, disk read hiccup, partial update, ya render bug us ek page mein), toh exception upar `AppErrorBoundary` tak jaati hai aur **poora workspace unmount** ho kar `"VibeGrid stopped unexpectedly"` screen ban jaata hai. Uske saath user ke saare open in-memory UI states (jo local component state mein hain) reset ho jaate hain.
  2. **Retry mechanism already bana hai par use nahi ho raha:** `lazySurface.tsx:31–33` mein:
     ```ts
     .catch((error: unknown) => {
       pending = undefined;
       throw error;
     });
     ```
     Yeh `pending = undefined` isliye karta hai taaki **next `preload()` call dobara `load()` try kare** (retry possible hai!). Par UI mein sirf `"Reload"` button hai jo `location.reload()` (`AppErrorBoundary.tsx:45`) call karta hai — poora app browser reload! In-memory unsaved drafts/transient view state chala jaata hai jabki sirf ek button click se retry ho sakta tha.
  3. **Production mein error info blind hai:**
     - `AppErrorBoundary.tsx:22–24`:
       ```ts
       if (import.meta.env.DEV)
         console.error("VibeGrid render failed", error, info);
       else console.error("VibeGrid renderer stopped unexpectedly");
       ```
       Production branch mein **`error` aur `info` console par pass hi nahi kiye jaate** — user agar DevTools khol kar console dekhne ko bole toh wahan sirf generic string dikhegi, error message ya component stack nahi!
     - `trackRendererFailure()` (`telemetry.ts:267–269`) sirf `safeTrack("app_crash", { errorCode: "react_render" })` bhejta hai — **no error message, no stack, no component stack, no route/surface info**! Telemetry dashboard mein `app_crash` counter badhta dikhega par developer ko kabhi pata hi nahi chalega kaunsa component crash hua aur kyun. (`crash_report.rs` Tauri side alag Rust crash reporting kar sakta hai — par JS React render exception ka info yahan drop ho raha hai.)
  4. Error screen UX bare-bones hai: heading `"VibeGrid stopped unexpectedly"`, text `"Reload VibeGrid to continue."`, sirf ek `Reload` button (`:35–49`) — koi `"Copy diagnostics"`, koi `"Try again"` (without full reload), koi `"Restart app"` (Tauri process relaunch — renderer reload stuck native webview mein agar issue native state se hai) nahi hai.
- **Proposed change:**
  1. `lazySurface` mein internal **`SurfaceErrorBoundary`** (`class` component) add karein jo `<ReadySurface>` aur `<Suspense>` dono ko wrap kare:
     - State: `{ error: Error | null }`. `getDerivedStateFromError` set error; `componentDidCatch` real error ko `console.error("[lazy-surface]", label, error, info.componentStack)` se log kare (dev aur prod dono mein — console log mein PII sensitive paths check karke sanitized message log karein, par error message + stack developer ke liye zaroori hai).
     - Fallback UI (inline surface ke andar — poora app replace na ho!): compact card `"Couldn't load this panel"` + short sanitized message + buttons **`Try again`** aur **`Reload window`** (secondary link).
     - `Try again` click par `setState({ error: null, retryKey: k + 1 })` aur `preload()` dobara call karein (`pending` already reset hai `:32` toh fresh load hoga!) — aur child `Component` ko `key={retryKey}` dekar remount karein. Isse error hua section akele reload hota hai, baaki app aur unsaved state bilkul untouched!
  2. Root `AppErrorBoundary` bhi improve karein:
     - `componentDidCatch` mein production mein bhi error object log karein (`console.error("VibeGrid render failed", error, info?.componentStack)` — crash reporting opt-in pipeline mein agar error details bhejni hain to sanitized error name/code + component stack top frame bhejein, PII scrub karke — `telemetry.ts` `safeTrack` queue mein `errorCode` ke saath error name hash/short code add karein).
     - UI par add karein: **`"Copy diagnostics"`** button (Clipboard write of error message + `info.componentStack` + app version + surface context — existing `copy_text_to_clipboard` Tauri native command jo project mein hai usko use karein jab `isTauri()`, fallback `navigator.clipboard.writeText` — memory mein project convention verified hai!). Button click par `"Copied"` label feedback dein (`aria-live` polite).
     - Secondary button **`"Restart app"`** (`location.reload()` vs Tauri `relaunch` plugin agar configured hai) rakhein aur primary button reload rakhein.
- **User benefit / impact:**
  Ek chhote settings page ya panel ke load fail hone par poora app band/reload nahi hota — user `"Try again"` dabakar turant kaam jaari rakhta hai aur unsaved state bacha rehta hai. Developers ko real production crashes ki diagnostics milengi — crash fix karna guesswork se evidence-based ban jayega.

---

### PF-03 — Startup paint non-UI IPC aur provider binary initialization par block hota hai; error screens developer commands dikhati hain
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `app` entry `main.tsx` — boot promise `Promise.all` (`:280–296`), `applySavedRemoteAutoReconnect` (`:180–183` → `remote_set_auto_reconnect` IPC), watchdog (`:222–234` — 15s), error string (`:156` `"Quit VibeGrid completely and run npm run tauri dev again."`).
  - `desktop/index.html` — splash screen markup (`:114–140`), fallback error box styles & text (`:151–165`, specifically hardcoded `#1a1a1a` background, `#ff6b6b` red monospace text, aur `"restart npm run tauri dev"` instruction at `:157`).
- **Current issue / gap:**
  1. **First React render non-essential work ke peeche rukta hai:** `main.tsx` (`:280–296`) React mount ko `Promise.all` ke complete hone tak block karta hai jisme `homeDir`, `initializeProviderBinaryPaths`, `applySavedRemoteAutoReconnect` aur `loadBootWorkspace` jaise tasks hain:
     - `applySavedRemoteAutoReconnect` (`:180–183`) ek IPC invoke (`remote_set_auto_reconnect`) hai jo Rust backend ko batata hai ki auto-reconnect flag chalu karna hai. Yeh **pure background configuration** hai — iske complete hone ka React UI tree render karna direct logically required nahi hai. User ke computer par remote reconnect slow ho (network timeout) to UI first paint delay ho sakta hai.
     - `initializeProviderBinaryPaths` provider binary paths discover karta hai — initial boot workspace render ke liye pehla frame chahiye; path discovery baaki ho sakti hai ya race kiya ja sakta hai jahan strictly zaroori hai wahin await karein (verify dependencies: agar initial session list render ko provider binary path chahiye toh usko rakhein, par `remote_set_auto_reconnect` ko toh mount ke baad `queueMicrotask`/`void` fire-and-forget karna bilkul safe hai — failure par `.catch` log + non-blocking retry).
  2. **Splash feedback zero:** Splash (`index.html:114–140`) opaque background par ek static 72px logo hai (`pointer-events: none`), koi progress stage text nahi (`"Loading workspace…"`, `"Connecting to local services…"`) aur koi spinner/progress bar nahi. 15s tak user bina bataye bhi dekhta rahe toh sochta hai app hang ho gaya. Watchdog (`:222–234`) tabhi kuch karta hai jab 15 second ho jayein.
  3. **Developer-only instructions end-users ko:** Production packaged app (`.app` / `.exe` installed user) ke error dialogs mein likha hai `"Quit VibeGrid completely and run npm run tauri dev again."` (`main.tsx:156`) aur `"restart npm run tauri dev"` (`index.html:157`)! End user ke paas source checkout aur `npm` nahi hota — packaged app ka user `npm run tauri dev` kaise chalaye? Yeh internal developer strings production error path mein leak ho gayi hain (`import.meta.env.DEV` se condition nahi hai — verify karke likha gaya hai raw string).
  4. **Hardcoded dark error box on light theme:** `index.html:151–165` fallback box inline styles mein hardcoded `#1a1a1a` dark background aur `#ff6b6b` red monospace text hai — Light theme user ko crash screen par harsh dark popup dikhta hai (aur `#ff6b6b` on `#1a1a1a` contrast ~5.8:1 pass hai par theme se mismatch karta hai).
- **Proposed change:**
  1. `applySavedRemoteAutoReconnect()` ko boot-blocking `Promise.all` se hata kar mount ke baad non-blocking call banayein:
     `void applySavedRemoteAutoReconnect().catch((err) => console.warn("Remote auto-reconnect init failed", err));` — UI mount nahi rukega. Boot `Promise.all` mein sirf wahi rakhein jinke bina first screen render hi nahi kar sakta (`homeDir` aur minimal `loadBootWorkspace` — aur `loadBootWorkspace` ko bhi stale-while-revalidate pattern de sakte hain agar cached boot snapshot ho).
  2. Splash par tiny subtle status text add karein (theme-aware color via CSS variable — `index.html` boot script already `theme-light`/`theme-glass` set karta hai isliye `var(--color-content-muted)` ya safe light/dark adaptive class use ho sakta hai): `"Loading workspace…"` aur 4s/8s par message update karein (`"Still loading — starting background services…"`), 15s watchdog ko rakhein. Reduced motion par spinner animation off (`prefers-reduced-motion`).
  3. Error strings environment-aware banayein:
     - Production user-facing copy: `"VibeGrid needs to restart to finish loading. Please quit VibeGrid completely and open it again."` + button `"Restart VibeGrid"` (Tauri process relaunch if available) aur `"Copy diagnostics"` button.
     - Developer hint (`npm run tauri dev`) sirf tab dikhao jab `import.meta.env.DEV` true ho — dev build mein extra help helpful hai, prod mein nahi.
     - Error box colors CSS custom properties se lein (`background: var(--color-background-base, #1a1a1a); color: var(--color-content, #fafafa);`) aur danger accent `var(--color-danger-fg, #ff6b6b)` — light/dark dono mein theme match hoga.
- **Proposed user benefit / impact:**
  App open hote hi UI jaldi paint hota hai (remote reconnect IPC slow ho toh bhi user splash na dekhe); user ko pata chalta hai app load ho raha hai hang nahi hua; aur agar crash ho bhi jaye toh end user ko actionable "Restart app" milta hai `"npm run tauri dev"` nahi.

---

### PF-04 — `Cmd+K` Search har keystroke par live session messages ko synchronously scan karta hai
**Priority:** P1 | **Effort:** S | **Quick Win**

- **Affected screen / component:** `SearchView.tsx` — `liveMessageHits` memo (`:195–211`) aur controlled input `query` state.
- **Current issue / gap:**
  `liveMessageHits` ek `useMemo` mein compute hota hai jo `query` aur live sessions ke message blocks par depend karta hai (`:195–211` area). Controlled input mein user jab type karta hai, to React har keystroke par synchronous render mein yeh computation chalaata hai (agar deps mein `query` hai) — poora live transcript blocks array traverse karke matching check karta hai.
  - Agar user ke paas multiple active sessions hain jinme thousands of blocks (long agent transcripts with tool outputs) hain, toh **har key press par main thread block hota hai** before input paint — user ko input mein typing delay (keystroke lag / "mushy keyboard") mehsoos hoti hai.
  - Search modal tab bar aur input React tree mein hai — isi component ke state mein synchronous heavy filter chalna input responsiveness ko directly affect karta hai. (Cross-check: har block ka lowercase conversion agar loop ke andar `.toLowerCase()` se baar-baar hota hai to allocation bhi har keystroke par hoti hai — search helpers check karke memoize karna best hai.)
- **Proposed change:**
  1. React 19 built-in **`useDeferredValue`** use karein:
     ```ts
     const deferredQuery = useDeferredValue(query);
     const isStale = deferredQuery !== query;
     // liveMessageHits useMemo deps mein deferredQuery pass karein
     ```
     Isse input ka `query` turant update hota hai (typing buttery smooth — input controlled value `query` par chalta hai, search result `deferredQuery` par) aur React heavy search render ko non-urgent transition mein chalata hai jise typing interrupts kar sakta hai. `isStale` true hone par results list par subtle `opacity-60` transition do taaki user ko pata rahe results update ho rahe hain (bina jank ke).
  2. Precompute/memoize searchable text per block (outside query loop):
     - `Map<blockId, { blockRef, textLower }>` cache rakhein (WeakMap block object → lowercase string — GC friendly aur block reference immutable update hote hi fresh compute hota hai!). Search loop mein sirf `.includes(needle)` chalayein, har block ka `.toLowerCase()` + string concatenation har keystroke par na karein.
     - Per session early-exit result limit (e.g. top 20–30 hits per session enough for dropdown list — `results.slice(0, N)` ke baad bhi loop na chalaye agar loop early break nahi karta — `if (sessionHits.length >= 30) break;`).
  3. `SettingsSearch` aur `filterKeybindings` chhote indexes (hundreds of items) par hain — unhe `useDeferredValue` ki zaroorat nahi, focus sirf heavy `liveMessageHits` par rakhein.
- **User benefit / impact:**
  Long-running coding sessions mein `Cmd+K` search khol kar fast typing karne par characters drop/lag nahi honge — palette response instant lagega bina search result accuracy khoye.

---

### PF-05 — Multiple stacked backdrop-blur aur continuous background effects GPU repaint cost badhate hain (especially streaming ke waqt)
**Priority:** P2 | **Effort:** M | **Larger change**

- **Affected screen / component:**
  - Glass blur CSS: `styles/index.css:4054` (`--glass-blur: blur(28px) saturate(105%)`), `:4230–4235` (modal/popover `backdrop-filter`), composer `--composer-glass-filter: blur(28px)` (`:2067–2085`), `styles/settingsGlass.css` (`blur(36px) saturate(70%)` on settings `::before`).
  - Continuous background / atmospheric components:
    - `EmptySession.tsx:128` — `{visible && composerFrost ? <LandingWinterAtmosphere /> : null}` (`ComposerFrostEffect.tsx`)
    - `SessionPane.tsx:1056–1058` — `GradientBlurBackground` (`globalBackgroundEffect === "gradient-blur"` par render hota hai), plus `.chat-pane-background::before` fade masks (`index.css` — `chat-pane-background` rules jinke `prefers-reduced-motion` transitions bhi hain).
    - `ParticleText.tsx` — canvas/DOM particle effect (`reducedMotion()` check `:reducedMotion` function hai — reduced motion respect karta hai, positive!).
    - `AstraWelcome` / `OpusWelcome` model welcome animations (`SessionPane.tsx:1059–1065`) — model-specific welcome overlays.
- **Current issue / gap:**
  1. `backdrop-filter: blur(28px)` / `blur(36px)` ka CPU/GPU cost static screen par bhi hota hai, par **jab blur ke neeche content continuously badal raha ho** (streaming agent markdown text, typing cursor, loading spinner, animated background), toh compositor **har frame background re-sample karke blur pass dobara chalata hai** — aur agar uske upar doosra `backdrop-filter` bhi hai (modal over glass over blurred composer) toh multiple blur passes ek hi frame mein stack hote hain. External 4K/5K Retina monitor par devicePixelRatio 2x hone se pixels 4x hote hain — GPU fill-rate bottleneck hota hai (fan speed, battery drain, scroll/stream stutter).
  2. Decorative atmospheric layers (`LandingWinterAtmosphere`, `GradientBlurBackground`, particles) `visible` prop se gate hain (`EmptySession.tsx:128` `visible && composerFrost`) — achhi cheez hai ki off-screen session mein band hota hai — par jab user window ko background/minimize nahi par **alag app par focus de de** (user doosre editor mein code dekh raha hai aur VibeGrid screen par khula pada hai background monitor par), toh atmospheric animation/blur chalta rahega kya? Code mein `prefers-reduced-motion` respect hai (`index.html`/`workspaceStyle` `motion: "reduced"` bhi hai — positive!), lekin **`document.hasFocus()` ya Tauri window blur par decorative animation pause** ka evidence nahi mila (verify runtime behavior before adding aggressive pause; a safe subset is pause when document hidden — `visibilitychange`).
  3. `prefers-reduced-transparency` media query support zero hai (`VD-07` cross-link) — transparency reduce karne se blur compositing cost bhi bachti hai.
- **Proposed change:**
  1. **Single blur plane per visual region:** Ek rule enforce karein — modals/popovers jo already blurred glass surface ke andar khul rahe hain unpar `backdrop-filter: none` + solid opaque surface background karein (VD-07 ke nested blur flatten ke saath same implementation). Composer jo modal ke peeche hai uska blur modal open hone par pause/simplify kar sakte hain (`html:has(.modal-surface)` selector modern WebKit mein supported hai — `.theme-glass:has(.modal-surface) .composer-glass { backdrop-filter: none; }` — pure CSS, JS modal count state ki zaroorat nahi!).
  2. Pause decorative animations when not visible or user inactive:
     - `document.visibilityState !== "visible"` hone par (`visibilitychange` listener ek shared `useWindowVisible()` hook mein — reuse across `LandingWinterAtmosphere`, `ParticleText`, `GradientBlurBackground` canvas loops) rAF loops/canvas animation stop karein aur `IntersectionObserver` se offscreen decorative elements bhi pause hon (already `visible` prop hai — `IntersectionObserver` extra safety hai split panes mein).
     - CSS `animation-play-state: paused` inactive windows (`html[data-window-focused="false"] *` mein broad selector mat lagayein — targeted classes `.landing-winter-canvas, .gradient-blur-background` par lagayein taaki UI spinners jaise status indicators freeze na hon).
  3. Performance / Reduce transparency toggle + media query (VD-07 ke saath): Appearance → Workspace mein `Reduce transparency / lighter effects` option (ya existing `Motion` row `appearance.tsx:206` `"Motion"` — uske bagal mein `Visual effects` row `Full` / `Reduced` ya OS setting follow) dein jo `--glass-blur: none` aur atmospheric effects disable kare.
- **Proposed user benefit / impact:**
  Long agent runs mein transcript streaming aur scrolling smoother rahega (especially integrated GPU laptops aur 4K external monitors par), laptop battery aur fan noise kam honge — aur reduced transparency wale users ke OS preferences respect honge.

---

### PF-06 — Workspace-wide state fan-out aur monolithic components mein broad re-render risk
**Priority:** P2 | **Effort:** M (targeted memoization pass; full architecture refactor L) | **Larger change**

- **Affected screen / component:**
  - `app/hooks/useWorkspaceChrome.tsx:53` — single line par `input` object se **~230 properties destructure** ki gayi hain (`sessions`, `turns`, `inbox`, `tasks`, `board`, `tabs`, `files`, `terminal`, `mono`, `modals`, `settings` sab kuch). `useWorkspaceChrome` output spread hota hai `Workspace` / `App.tsx` render tree mein.
  - `app/App.tsx` `Workspace(...)` component — dozens of `useWorkspace*` hooks ke outputs consume karta hai aur bade JSX tree (`TitleBar`, `ProjectRail`, `Sidebar`, `SessionPane` group, lazy views, modals) render karta hai.
  - `app/shell/Sidebar.tsx` — **5,823 lines** (single file, multiple internal components; `grep -c 'memo(' Sidebar.tsx` = **sirf 2 `memo(` occurrences** pure file mein!), `app/shell/TitleBar.tsx` — **1,466 lines**.
  - State subscription pattern positive precedent: `EmptySession.tsx:111` aur `lazySurface.tsx:42` mein `useSyncExternalStore(subscribe, snapshot)` fine-grained external store subscriptions already use ho rahi hain.
- **Current issue / gap:**
  Static React architecture analysis (Profiler measurement se confirm karna recommended hai — magnitude iska measured nahi hai):
  - Central `Workspace` component agar workspace-level state (jaise `sessions` array reference, `sidebarHistory`, `inboxUnseen` polling, `boardCards`, or `activeSession` ticks) badalne par re-render hota hai, toh jo bhi children `React.memo` se wrapped nahi hain wo bhi re-render honge.
  - `Sidebar.tsx` (5,823 lines) mein `memo(` sirf **2 baar** aata hai — iska matlab internal row/list components mostly plain function components hain jo parent Sidebar re-render par baar-baar re-render hote hain agar unke props (`style`, inline arrow callbacks, arrays) har render par naye references le kar aate hain.
  - Streaming agent output ke dauran har token ya batch update session state mein aata hai; agar session list metadata (`updatedAt`, preview snippet, status badge) har update par nayi array/object reference banati hai aur sidebar poori list re-render karti hai, toh stream speed jitni fast ho list utni baar re-render hogi.
  - `AppViewSurface.tsx` (`:11–20`) inactive views ke liye `hidden` CSS + `inert` rakhta hai (aur `App.tsx` mein zyada views `{viewOpen ? ... : null}` conditionally unmount hote hain — ye achha hai, closed views mounted nahi rehte!). Magar open background sessions ke `PooledTranscript` pools mein transcripts mounted rehte hain (continuity ke liye intentional — positive), jinka render cost tab badhta hai jab parent props churn karein.
- **Proposed change:**
  1. **Pehle measure karein (1–2 hours profiling):** React DevTools Profiler ("Record why each component rendered") mein:
     - Ek long agent response stream karte waqt record karein — dekhein `Sidebar` ke kaunse sub-trees har commit mein render ho rahe hain aur unka self render time kitna hai.
     - Search typing, composer typing aur context meter tick — in teen high-frequency actions ke dauran flame graph dekhein. Jo component stream tick par render hua jiska output visual unchanged hai usko target karein.
  2. Targeted memo boundaries & stable callbacks (low-risk, high-return):
     - Sidebar session/project rows ko dedicated `memo()` wrapped leaf component banaayein jinke props primitives/stable hon (row title, status enum, numeric badge count — avoid passing inline `onClick={() => onSelect(s.id)}` naye closures har render par; `id` pass karke child ke andar `useCallback` ya stable handler ref pattern use karein).
     - `useMemo` for derived row arrays (`sidebarHistory`, `visibleRows`) with narrow dependencies; `startTransition` non-urgent list updates (already session switches mein use hota hai — badge updates non-urgent rakhein).
  3. Selector-based state subscriptions (structural direction — `useSyncExternalStore` already used in project):
     - External store snapshots mein fine-grained selectors adopt karein taaki Sidebar sirf session **metadata** (`id`, `title`, `status`, `unreadCount`, `lastUpdatedBucket` — jaise minute-level bucket ya status change, har streaming token nahi!) subscribe kare, raw streaming block array se nahi. Transcript component apna token stream subscribe kare aur `Sidebar` usko prop-drill na kare.
  4. `Sidebar.tsx` modular split (maintainability bhi): 5,823-line file ko `SessionList`, `ProjectTree`, `WorkspaceDock` (tabs + launcher — jo `Sidebar.tsx:2225–2422` mein hai), `RailNav` modules mein split karein — chhote modules ke saath `React.memo` boundary naturally clean banti hai aur bundle HMR/TypeScript check time bhi improve hota hai.
- **User benefit / impact:**
  Streaming ke dauran UI chrome (sidebar hover, tab switch, menu open, composer typing) responsive rahega — main thread par unnecessary React reconciliation kam hogi. Code maintain karna bhi aasaan hoga (5,800-line single file mein koi bhi change risk hota hai).

---

# Area 7 — Consistency (Patterns, Components, Copy, Architecture Drift)

### CS-01 — Command/action sources 5 jagah alag-alag hain — label aur shortcut drift isi liye aata hai
**Priority:** P1 | **Effort:** L (unification; NV-01 pehla M step hai) | **Larger structural change**

- **Affected screen / component:** Paanch alag jagah action definitions:
  1. `features/files/model/editorPalette.ts:96–109` + `features/files/ui/FilePicker.tsx:225–265` (Command Palette `>` catalog + `"Reload VibeGrid"`)
  2. `SearchView.tsx:412–434` (`actions` array — sirf 2 actions: New session, Open folder — labels aur keywords yahan separately hardcoded)
  3. `app/shell/MenuBar.tsx:255–427` (`getMenuItems` — File/View/Terminal menus — labels yahan hardcoded `"PRs"` vs `shortcut("App: Inbox", ...)` command name alag!)
  4. `features/settings/model/appShortcuts.ts:13–30` (`APP_SHORTCUTS` — sirf ~15 commands handle karta hai global shortcut resolver mein) aur `features/settings/model/settings.ts` `currentKeybindings()` / `SETTINGS_SECTIONS` (keybinding commands aur labels — `"App: Toggle Mono"` vs `"App: Toggle Vibe"` special-case yahin).
  5. Sidebar context menus (`Sidebar.tsx:1522` `shortcut: "F2"` hardcoded) aur `MenuBar` `shortcut()` resolver (custom overrides read karta hai).
- **Current issue / gap:**
  Kyunki action ka metadata (title, label, keywords, icon, shortcut, availability condition, execution handler) 5 alag jagah separately likha gaya hai, woh inevitable drift kar gaya hai — yeh report mein baar-baar jo concrete examples mile unka root cause yahi hai:
  - `"Open folder"` (`SearchView`) vs `"Open Project…"` (`MenuBar.tsx:291`) vs `"Add project"` (`OnboardingDialog`) — teen jagah teen labels ek action ke liye.
  - MenuBar mein item label `"PRs"` hai par shortcut lookup `"App: Inbox"` karta hai — Keybindings settings mein label/command `"App: Inbox"` hai -> search mismatch (`NV-04`).
  - `App: Toggle Mono` vs `"App: Toggle Vibe"` — rename kiya gaya par code mein replace nahi kiya, har consumer ko `if` patch lagana pada (`keybindings.tsx:105`, `settings.ts:1930`) — aur conflict error phir bhi `"App: Toggle Mono"` dikha raha hai!
  - `Cmd+Shift+P` Palette mein actions hain hi nahi (sirf editor commands + Reload) jabki `APP_SHORTCUTS` aur MenuBar mein dozens actions maujood hain — teen surfaces par teen alag capability sets.
  - Shortcut labels context menu mein `"F2"` hardcoded (`Sidebar.tsx:1522`) jabki MenuBar mein `shortcut()` live resolver hai — user kisi action ko rebind kare to kuch menus sahi, kuch purana shortcut dikhayenge.
- **Proposed change:**
  1. Ek single typed `CommandRegistry` module banayein (e.g. `features/commands/model/commands.ts`) — har action ka ek canonical record:
     ```ts
     export interface AppCommand {
       id: string;                    // canonical command id, e.g. "app.openProject"
       title: string;                 // display title, e.g. "Open project…"
       category: "Session" | "View" | "Appearance" | "File" | "Terminal" | "Settings" | "Help";
       aliases?: string[];            // search synonyms: ["folder", "repo"], ["PRs"] etc.
       icon?: IconComponent;
       keybindingCommand?: string;    // optional link to existing keybindings system (migration-friendly!)
       when?: "always" | "editorFocused" | "inProject" | "hasActiveSession";
       run: (ctx: CommandContext) => void | Promise<void>;
     }
     ```
  2. Har consumer isi registry ko read kare:
     - **Command Palette** (NV-01): `registry.all().filter(cmd => matchesWhen(cmd.when, ctx))` render kare — full catalog!
     - **Search `Actions` scope** (`SearchView`): same filtered registry list (top 8 popular ranked) — alag 2-item hardcoded list delete ho jaye.
     - **MenuBar**: menu items mein sirf `commandId` + `menuGroup` rakhein (label/title, `shortcut` aur icon registry se aaye — MenuBar ka `checked` state `isChecked` callback registry record par support karein `Autosave` jaisi toggles ke liye).
     - **Keybindings settings**: `currentKeybindings()` registry ki `keybindingCommand` ids ko reference kare; `filterKeybindings` `title` + `aliases` par match kare — saare `Toggle Mono` special-cases delete ho jayein (`aliases: ["vibe", "mono"]` data mein ho aur legacy command id migration ek baar karein).
     - **Context menus**: `shortcut` field ki jagah `commandId` pass karein — menu builder `formatShortcutKeys` se live binding render kare.
  3. Legacy compatibility: existing `keybindings_set_overrides` Rust command aur localStorage overrides string keys (`"App: Toggle Mono"` etc.) ke saath break na karein — `keybindingCommand` field mein purani id rakhein, display title naye label map se aaye (data migration baad mein ek controlled pass mein karein). Isse registry layer safely introduce ho sakti hai bina persisted user shortcuts tode.
- **User benefit / impact:**
  "Yeh command kahan hai aur iska shortcut kya hai?" — har screen (Menu, Search, Palette, Keybindings, Context menu, Tooltip) ka jawab hamesha same hoga. Naya feature banane par developer ko ek entry add karni hai aur woh turant Palette, Search, Menus aur Keybindings mein aa jaata hai.

---

### CS-02 — Dialog mechanisms 5 tarah ke hain — radius, scrim, top position, focus trap aur Escape rules sab alag
**Priority:** P1 | **Effort:** M (consolidation after IF-03/IF-05/IF-06/IF-09) | **Larger change**

- **Affected screen / component:** Dialog inventory across `desktop/src`:

| Dialog mechanism | Example file:line | Radius / surface | Scrim | Position | Focus trap / inert / restore | Escape handling | Backdrop close |
|---|---|---|---|---|---|---|---|
| Shared `Modal` | `shared/ui/Modal.tsx:101–155` | `rounded-3xl`, `SurfaceBackdrop` | `Modal` backdrop / `SurfaceBackdrop` | `top-[22%]` (sm), `top-[10%]` (md), `top-[8%]` (lg) ya `top-1/2` (`fitViewport`) | **Yes** (`useDialogFocusScope` `trap:true, inert:true`, restore); default focus **Close X** | window **capture**, checks `defaultPrevented`, no topmost stack | `onMouseDown` → `onClose` (always on) |
| Custom portal dialogs (`EnvironmentPanel`) | `EnvironmentPanel.tsx:1022–1034` (Output) & `:1464–1475` (Add/Edit) | `rounded-lg`, `bg-background-base shadow-xl` | `bg-black/30` | `top-[8%]` (Output) / `top-[24%]` (Add action) | **No trap, no inert, no restore** (`aria-modal="true"` only); autofocus ref in form | window **capture**, no `defaultPrevented` check → double-close risk | `onMouseDown={onClose}` |
| `FeatureTour` overlay | `FeatureTour.tsx:132–160` | custom card (`role="dialog"`, no `aria-modal`) | full-screen overlay (scrim) | anchored to `anchorRect` | **No trap, no inert, no focus move/restore** | window bubble Escape | backdrop click → `onClose` (no `markTourSeen`) |
| JS native webview dialogs | 8× `window.alert`, 7× `window.confirm` (IF-06 list) | OS WebView default dialog | OS modal block | OS centered | Browser native modal loop (blocks JS) | Browser default | Not applicable |
| Tauri `plugin-dialog` `ask` / `message` | `App.tsx:11`, `useWorkspaceSessions.tsx:8` etc. | Native OS dialog/sheet | Native OS modal | OS centered | OS native | OS native | OS native |
- **Current issue / gap:**
  Ek hi app ke andar **paanch** dialog mechanisms hain jinme ek "Are you sure?" ya "Enter details" jaisa simple interaction bhi alag visual aur keyboard behavior deta hai:
  - `top` position 8%, 10%, 22%, 24% — har dialog screen par kisi aur jagah khulta hai (users ki aankh har baar nayi jagah dhundhti hai).
  - Radius 24px (`rounded-3xl`) vs 8px (`rounded-lg`) vs native OS 10px — inconsistent shape language.
  - Jab tak caller sach mein shared `Modal` use kare tabhi focus trap, inert aur restore milte hain — custom portals aur FeatureTour un safety guarantees ko skip kar dete hain par `aria-modal` likh dete hain (jo users ke liye jhoota promise hai).
- **Proposed change:**
  1. **Policy table clear karein — sirf 2 dialog mechanisms allowed:**
     - **App-owned dialogs** (forms, confirms, info, tours) → sirf `shared/ui/Modal` (aur iske upar `ConfirmDialog` wrapper — IF-06) use karein. Radical `size` top offsets ko `top-1/2 -translate-y-1/2` (ya uniform `top-[14vh]`) par consistent karein, `rounded-2xl` standardize karein, aur IF-03 ke `closeOnBackdrop` / `dismissible` props add karein taaki forms unsaved changes se protected rahein.
     - **OS-native dialogs** (`plugin-dialog` `open`/`save` file pickers, system permission prompts, installer/OS alerts) → sirf file/folder picker (`open`, `save`) aur jab genuinely OS-level confirmation chahiye wahan `ask`/`message`. Routine app errors aur delete confirms in-app `Modal`/`ConfirmDialog` par chalein — consistent styling, copyable text, non-blocking options.
     - `FeatureTour` non-blocking coachmark card ban sakta hai (`role="dialog"` bina `aria-modal` sirf jab background genuinely interactive ho — par scrim lagaya hai isliye modal hai; ya scrim hata kar non-modal tooltip-card banaayein jahan background interactive ho!). Agar scrim hai toh `Modal`/focus-scope use karein.
  2. Governance lint rule: `no-restricted-syntax` ESLint selector se ban karein:
     - `CallExpression[callee.object.name="window"][callee.property.name=/^(alert|confirm)$/]` (aur bare `alert(`/`confirm(` identifiers)
     - Raw JSX elements with `role="dialog"` jinke imports mein `shared/ui/Modal` na ho (`EnvironmentPanel` ko allowlist mein tab tak rakhein jab tak migrate na ho, phir allowlist zero karein).
- **User benefit / impact:**
  Har dialog khulne par user ko ek hi aisa familiar behavior milta hai — same Escape, same focus movement, same position, same button order, same scrim. Muscle memory develop hoti hai aur keyboard mistakes bahut kam hoti hain.

---

### CS-03 — Shared `Button` primitive nahi hai — ad-hoc button classes se size, height aur hover mix hote hain
**Priority:** P2 | **Effort:** M (primitive + high-traffic surfaces migration) | **Backlog**

- **Affected screen / component:** `shared/ui/` mein `SecondaryButton.tsx` maujood hai par ek full `Button` primitive (`primary`/`secondary`/`ghost`/`danger` variants) nahi hai (`ls desktop/src/shared/ui/` verified — `SecondaryButton.tsx` hai, `Button.tsx` nahi). Ad-hoc classes:
  - `ApprovalToasts.tsx:120` `className="primary-action chat-action-button flex-1"` vs `:127` Deny `className="flex-1 rounded-md bg-content/10 px-2.5 py-1 text-[11px] font-medium text-content/70 hover:bg-content/20"` (Do alag style systems: ek `primary-action chat-action-button`, doosra raw Tailwind `py-1 text-[11px] text-content/70` — `text-content/70` light mein 4.57:1 barely pass on surface, par height/typography mismatch).
  - `RemoteDevicesPanel.tsx:119,142,150`: `rounded-lg px-2 py-1 text-[12px]` (Revoke), `rounded-lg bg-danger/15 px-3 py-1.5 text-[12px]` (Revoke access), `px-3 py-1.5 text-[12px]` (Cancel — bare text button without bg hover class!).
  - `Modal.tsx:150` Close `grid size-7 place-items-center rounded-md ... hover:bg-content/6` vs `EnvironmentPanel.tsx:1043` Close `grid size-6 ... rounded ... hover:bg-content/8` (`rounded-md` vs `rounded`, `size-7` vs `size-6`, hover `bg-content/6` vs `bg-content/8`).
  - Hover opacity values scattered: `hover:bg-content/5`, `hover:bg-content/6`, `hover:bg-content/8`, `hover:bg-content/10`, `hover:bg-content/15`, `hover:bg-content/20` — 6 alag hover strengths ek visual family mein!
- **Current issue / gap:**
  Button heights, paddings, font sizes, radius aur hover fills per developer per file alag likhe ja rahe hain. Isse do cheezein hoti hain:
  1. Ek hi screen ya dialog mein side-by-side buttons ke heights/alignments alag lag sakte hain (jaise ApprovalToast Allow vs Deny — Allow custom CSS class `chat-action-button` ka height define karti hai aur Deny `py-1 text-[11px]` approximates karta hai — exact match ki guarantee nahi!).
  2. Focus ring, `type="button"` default, `disabled` styling aur target size har button mein repeat karne padte hain — isliye miss hote hain (`RemoteDevicesPanel` buttons mein `type="button"` miss hua, focus classes kuch buttons mein nahi hain).
- **Proposed change:**
  1. `shared/ui/Button.tsx` mein ek chhota variant-based primitive banayein (`class-variance-authority` dependency nahi chahiye — simple template object map sufficient hai):
     - Variants: `primary` (existing `.primary-action` look), `secondary` (`border border-stroke bg-surface hover:bg-content/8 text-content`), `ghost` (`hover:bg-content/8 text-content-muted hover:text-content`), `danger` (`text-danger-fg border border-state-danger/30 bg-state-danger/10 hover:bg-state-danger/20` ya filled solid danger).
     - Sizes: `sm` (`h-7 px-2.5 text-ui-xs` — 28px height), `md` (`h-8 px-3 text-ui-sm` — 32px height), `icon` (`size-7` — 28px square with `grid place-items-center`).
     - Defaults built-in: `type = "button"` (prop allow override), `disabled` → `disabled:cursor-not-allowed disabled:opacity-40`, base classes include `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]` — aur **`.focus:outline-none` class omit karein** taaki global focus ring override na ho.
  2. Standardize hover neutral fill token (e.g. `--hover-fill: color-mix(in srgb, var(--color-content) 8%, transparent)`) — `hover:bg-content/6` aur `hover:bg-content/8` ki alag-alag micro-variations ek `hover:bg-surface-hi` ya `var(--hover-fill)` pe le aayein.
  3. Top 5 surfaces par adopt karein: `ApprovalToasts`, `RemoteDevicesPanel`, `Modal` header close (`icon` variant), `EnvironmentPanel` dialogs (Modal migration IF-09 ke saath), `Settings` inline action rows. Baaki codebase gradually migrate hoga.
- **User benefit / impact:**
  Buttons har jagah consistent height, alignment, hover feedback aur focus ring ke saath dikhenge; developer velocity badhegi (sahi accessible button likhna default option ban jayega) aur `type` / target size mistakes kam hongi.

---

### CS-04 — Settings `Row` label clickable nahi hai jabki hover highlight karta hai; `Group` landmark unlabelled hai; nav `aria-current` inconsistent
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `features/settings/ui/settingsPrimitives.tsx` — `Group` `<section>` (`:48–55`) aur `h2` (`:55`), `Row` label (`:99–105` — `<div className="text-ui font-medium text-content">{label}</div>`).
  - `styles/settings.css:33–37` (`.settings-row:hover` — LY-04 se related).
  - `app/shell/SettingsRail.tsx:100` (`aria-current={active ? "true" : undefined}`), `app/shell/ProjectRail.tsx:1145–1153` (`By project`/`Recent` browse toggle `aria-pressed` styled as underline tabs).
- **Current issue / gap:**
  1. **Label association & click expectation:** `Row` mein label ek plain `<div>` hai, aur controls ko `id` diya ja sakta hai (`settingDomId(id)` row wrapper `<div>` par lagaya gaya hai `:93` — matlab `id` row div par hai, input par nahi! Agar koi `<label htmlFor={settingDomId(id)}>` banaye toh woh row div par point karega, input par nahi — subtle bug trap!). Users desktop settings apps (macOS System Settings, VS Code settings) mein aadat ke hisaab se toggle row ke label text par click karke switch toggle karte hain. Yahan `Toggle` `aria-label={label}` hai (accessible name toh hai — achha!) par click target sirf chhota switch box hai.
  2. **`Group` `<section>` accessible name nahi hai:** `<section>` (`:48`) par `aria-labelledby` ya `aria-label` nahi hai — uske andar `<h2>{title}</h2>` hai par `<section>` ka `id` nahi hai jisse `<h2>` se link kiya jaye (`section` ke paas `id={settingDomId(id)}` hai when `id` prop given hai — par `id` prop optional hai `id?: string`, aur `h2` ka `id` nahi hai). Isliye unlabelled `<section>` landmark ban kar ARIA landmarks list mein naam ke bina aata hai ya generic section treat hota hai.
  3. **Navigation state semantics teen variants:** `SettingsRail` `aria-current="true"`, `RailAction` non-compact mein `aria-pressed`/`aria-current` kuch nahi (AX-04), `ProjectRail` `"By project"` / `"Recent"` underline tab-looking buttons `aria-pressed` use karte hain (`:1145–1153`) — visually tabs (bottom border indicator), semantically toggle buttons.
- **Proposed change:**
  1. `Row` API mein controlled association add karein:
     - `Row` `controlId` prop ya `labelHtmlFor` accept kare; label render kare `<label htmlFor={controlId} className="... cursor-pointer">` jab `controlId` diya ho (jaise `Toggle` ke liye `Toggle` mein `id={id}` prop add karein — `settingDomId(id)` row div se hata kar directly control button/input par lagayein aur row par `data-setting-id` ya `settingAnchorId` rakhein — dhyan rahe: `SettingsSearch` `onReveal(result.section, result.settingId)` anchor scroll ke liye `settingDomId(id)` element id use karta hai! Isliye **row element ka existing `id` mat badlein** — search reveal aur scroll tests usi `id` par depend karte hain. Iske bajaye: label `<label htmlFor={controlDomId}>` mein control ka naya distinct `id` point kare, jaise `${settingDomId(id)}-control` — row `id` untouched rahega aur label-click bhi kaam karega! Safe aur backward compatible).
     - `Toggle` component mein optional `id?: string` prop add karein (pass to `<button id={id}>`), aur `Row` control wrapper mein auto-id ya caller se pass karein (`controlId` explicit prop simplest hai).
     - Non-label clickability: Toggle rows mein poori row click par toggle chala sakte hain (`onClick` row par, target button ko ignore karke double-toggle na ho — careful double-toggle bug! Simplest safe: **sirf label `<label htmlFor>` clickable rakhein**, poori row div par synthetic click mat lagayein — double-toggle avoid hota hai aur semantics native HTML rahti hai).
  2. `Group` `<h2>` ko `id={`${domId}-title`}` dein (jab `title` string ho) aur `<section>` par `aria-labelledby={...}` dein (ya `aria-label={typeof title === "string" ? title : undefined}` when `id` nahi hai) — har settings group named landmark ban jayega, screen reader rotor se group jump hoga.
  3. Nav active state standardize karein: navigation items ke liye `aria-current="page"` (`SettingsRail.tsx:100` aur `ProjectRail` rail items) use karein; mutually exclusive filter/browse mode switches ke liye `aria-pressed` theek hai par agar `role="tab"` banana hai toh full tabs pattern (AX-03) karein — `"By project"` / `"Recent"` jaise filters ke liye `Segmented` (`role="radiogroup"`) ya `aria-pressed` consistent rakhein (in button tabs par `Segmented` use karna sabse consistent hoga).
- **User benefit / impact:**
  Settings mein label par click karke switch badalne ki natural expectation poori hoti hai (click area bhi bad jata hai — AX-05 ke saath synergy!). Screen reader users Settings ke groups aur current page clearly navigate kar sakte hain.

---

### CS-05 — Theme resolution logic `index.html` inline script aur React `appearance.ts` mein duplicate aur alag hai
**Priority:** P2 | **Effort:** M | **Backlog**

- **Affected screen / component:**
  - `desktop/index.html:34–69` — inline pre-React boot script:
    ```js
    var scheme = localStorage.getItem("vibegrid.colorScheme");
    var resolvedMode = null;
    if (scheme !== "light" && scheme !== "dark" && scheme !== "system") {
      root.classList.add("theme-glass");
    } else { ... resolvedMode = scheme; if (scheme === "light") root.classList.add("theme-light"); }
    if (resolvedMode) {
      // reads vibegrid.activeThemeVars and applies root.style.setProperty(...)
    }
    var bodyGlass = localStorage.getItem("vibegrid.bodyGlass");
    if (bodyGlass == null || bodyGlass === "1" || bodyGlass === "true") root.classList.add("glass-body");
    ```
  - `features/settings/model/appearance.ts:396–416` — `resolveColorScheme` (`value === "glass"` → returns `"dark"`), `applyThemePreference` (`theme-light` toggle when `next === "light"`, `theme-glass` toggle when `value === "glass"`).
  - `SettingsView.tsx` mein `useActiveTheme` (`features/themes/library`) — working tree custom theme system.
- **Current issue / gap:**
  1. **Two implementations of theme resolution:**
     - Inline `index.html` script khud decide karta hai ki scheme invalid/unset ho to `theme-glass` lagega (`:36–37`), aur `system` resolve karke `resolvedMode` set karta hai.
     - React `appearance.ts:398` `resolveColorScheme("glass")` returns `"dark"` — to React model `glass` ko dark mode resolve karta hai jabki `index.html` `theme-glass` pe `resolvedMode = null` rakhta hai.
     - Iska direct result `index.html:49–65` mein hai: `vibegrid.activeThemeVars` (custom theme palettes per light/dark mode) **sirf `if (resolvedMode)` ke andar** apply hote hain — jab `theme-glass` active hai (`resolvedMode === null`), custom theme vars boot paint par apply **nahi** hote! Agar React `ThemeHost`/theme library baad mein apply karta hai toh pehle paint par variables skip ho kar baad mein apply honge — custom theme user ko first frame pe default colors flash honge (`flash of wrong theme` risk). Aur agar glass ke andar bhi user ka saved custom theme base exist karta hai toh boot aur runtime mismatch.
  2. **`glass-body` default condition duplicated:** `index.html:67` `bodyGlass == null || bodyGlass === "1" || bodyGlass === "true"` — string `"1"` aur `"true"` dono check — alag storage format versions ka legacy handling inline script mein hardcoded hai jo `appearance.ts`/`bodyGlass` model mein bhi duplicated hoga (drift risk).
  3. Inline script aur React logic sync rakhna mushkil hai — har naya theme property (`glassOpacity`, custom vars, activeThemeVars) add karne par developer ko `index.html` ke vanilla JS string mein bhi manually add karna padta hai aur bhool jaane par sirf first-paint flash aata hai (catch karna mushkil bug).
- **Proposed change:**
  1. Theme boot snapshot ka single source of truth banayein: React settings save karte waqt ek pre-resolved `vibegrid.bootThemeSnapshot` JSON localStorage key mein likhe (theme class list `["theme-glass"]` ya `["theme-light"]` ya `[]`, resolved mode `"dark"`/`"light"`, aur apply karne wale CSS custom properties map + `--glass-blur` / body-glass classes).
  2. `index.html` inline script ko dumb applier banaayein (10 lines): sirf saved snapshot JSON parse kare aur `root.classList.add(...snapshot.classes)` + `Object.entries(snapshot.vars).forEach(([k,v]) => root.style.setProperty(k,v))` chala de — koi `if/else` scheme business logic inline script mein na ho!
  3. Saved theme ke class set mein `theme-glass` aur `theme-light` mutually exclusive hon (appearance.ts mein `toggle("theme-light", next === "light" && !isGlass)` ensure karein — `appearance.ts:413` abhi `next === "light"` karta hai aur glass ke liye `next` `"dark"` hai isliye safe hai, bas test mein lock karein). Isse theme flash aur glass/light conflict dono eliminate honge.
- **User benefit / impact:**
  Custom theme ya Light/Glass theme choose karne wale users ko app open hote hi pehle frame se apna hi theme dikhega — default white/dark flash nahi aayega. Theme engine ke future updates mein boot aur runtime sync rahenge.

---

### CS-06 — Empty aur filtered-empty states ka koi shared pattern nahi — copy, color aur reset actions inconsistent hain
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `shared/ui/` mein **`EmptyState` component maujood nahi hai** (`ls shared/ui/` verified — `HeroBand.tsx`, `Shimmer.tsx` hain, `EmptyState.tsx` ya `Skeleton.tsx` nahi).
  - `features/board/ui/BoardView.tsx` — teen alag empty messages ek hi file mein:
    - `:221–226` (`No chats in this project`) — `text-[12px] text-content-muted`, center div (`data-board-empty`)
    - `:231–235` (`No chats match these filters` / `Nothing needs you right now`) — `text-[12px] text-content/40` (**Light theme 2.17:1 contrast!**) `data-board-empty` — `mode === "attention"` branch
    - `:278` area (`No cards yet` / `No matching cards`) — column empty text
  - Other examples: `keybindings.tsx:195–198` `<p className="py-8 text-center text-ui-sm text-content-muted">No matching shortcuts</p>` (no clear-query button), `SettingsView.tsx:546–550` `<p className="px-2 py-1.5 text-[12px] text-content-muted">No matching settings</p>`, `DiscussionEmpty` (`SessionPane.tsx:1141`).
- **Current issue / gap:**
  - Same screen (`BoardView`) par `"No chats in this project"` ke liye `text-content-muted` hai aur `"No chats match these filters"` ke liye `text-content/40` — galat hierarchy! Logically filter-empty state user ko *action* lene ka signal hai jabki zero-data state informational hai, par code ulta faint color (`/40` — lowest contrast!) filtered-empty state ko de raha hai.
  - Filtered-empty states (`"No chats match these filters"`, `"No matching cards"`, `"No matching shortcuts"`) mein **koi `"Clear search"` / `"Reset filters"` action button nahi hai** — user ko khud manually upar ja kar search box clear karna aur dropdowns reset karne padte hain. Modern UX standard (Linear, Notion, VS Code) mein filtered empty state par ek primary ghost button hota hai `"Clear filters"`.
  - Visual structure bhi inconsistent: kuch `py-8` text-only, kuch full `flex-1 items-center justify-center` box, kuch icon ke bina plain line — users ko blank screen aur broken loading mein farq karne mein confusion hota hai (especially jab `PF-01` lazy blank body bhi `null` render karta hai — blank settings page aur "no items" screen dono jaisi dikhti hain!).
- **Proposed change:**
  1. `shared/ui/EmptyState.tsx` banayein (30-line clean component):
     ```tsx
     export function EmptyState({
       icon: Icon, title, body, actionLabel, onAction, compact = false,
     }: { ... }) {
       return (
         <div className={`flex flex-col items-center justify-center gap-2 text-center ${compact ? "py-8 px-4" : "flex-1 min-h-40 p-8"}`}>
           {Icon ? <Icon aria-hidden className="size-5 text-content-muted" /> : null}
           <p className="text-ui font-medium text-content">{title}</p>
           {body ? <p className="max-w-sm text-ui-sm text-content-muted">{body}</p> : null}
           {actionLabel && onAction ? (
             <button type="button" onClick={onAction} className="secondary-button mt-1">
               {actionLabel}
             </button>
           ) : null}
         </div>
       );
     }
     ```
     Sabhi text colors AA tokens (`text-content` / `text-content-muted` — `text-content/40` kabhi use na karein). `secondary-button` ya naya `Button` (CS-03) class reuse karein — proper focus ring aur button height ke saath.
  2. Adopt karein in priority spots (S pass — kuch ghante ka kaam):
     - `BoardView` teeno empty spots (`:225`, `:232–234`, `:278`): filtered cases mein `title="No matching chats"`, `actionLabel="Clear filters"`, `onAction={() => { setQuery(""); setStatus("all"); }}`. Zero-data `"No chats in this project"` mein action optional (if `onNewSession` available ho to `"New chat"`, warna bina button body text).
     - `KeybindingsPage` (`keybindings.tsx:195–198`): `query` non-empty hone par `<EmptyState compact title="No matching shortcuts" actionLabel="Clear search" onAction={() => setQuery("")} />` — button click par search input par focus wapas (`inputRef.current?.focus()`).
     - `SettingsSearch` dropdown `"No matching settings"` (`:548`): input already query ke saath open hai isliye `compact` row `"No matching settings for '…'"` chhota rakhein — or `Clear search` mini button de sakte hain agar keyboard accessible ho (combobox popup mein extra button tab order disturb kare — combobox mein Escape to clear hint text de sakte hain: `"No matching settings — Esc to clear"`).
  3. Standard copy pattern document karein (1 line design note): Zero state = `"No <items> yet"` + positive next step CTA; Filtered state = `"No <items> match your filters"` + `"Clear filters"` button. Two patterns hamesha alag rahenge.
- **User benefit / impact:**
  Users kabhi empty screen ko broken/loading state nahi samjhenge, aur filters galti se set hone par ek click mein wapas results dekh payenge. Faint unreadable (`/40`) empty text bhi chala jayega.

---

### CS-07 — Shortcut labels aur key hints mein formatting inconsistency (`"F2"` raw string, `"Alt + Up or Down"` words, vs `formatShortcutKeys`)
**Priority:** P2 | **Effort:** S | **Quick Win**

- **Affected screen / component:**
  - `shared/ui/formatShortcutKeys.ts` — platform-aware shortcut formatting helper already maujood.
  - `MenuBar.tsx` — `shortcut("Session: New", `${MOD}N`)` live resolver use karta hai (positive reference — shortcut strings yahan custom keybindings se bante hain).
  - `Sidebar.tsx:1522` — `{ kind: "item", id: "rename", label: "Rename", shortcut: "F2" }` raw hardcoded string.
  - `BoardView.tsx:354` — `title="Alt + Up or Down to reorder within this column"` word-based key hint (`Up`, `Down` words instead of arrows / formatted keys), `RailAction.tsx:66,99` — `shortcut` prop ko `aria-label` mein `label` ke saath jodta hai (`${label} ${shortcut}`) aur render bhi karta hai (`:99–100` `{shortcut ? <>...</>}`).
- **Current issue / gap:**
  Shortcut text dikhane ke alag tareeke mix ho rahe hain:
  - `formatShortcutKeys.ts` bana hua hai par sab menus usko call nahi karte — raw strings jaise `"F2"`, `"Alt + Up"`, `"Alt + Down"` ya hardcoded `"⌘"` / `"Ctrl"` likh diye jaate hain. Cross-platform (`IS_MAC` vs Windows/Linux) aur user-remapped keybindings ke liye raw strings galat hint dikhate hain (e.g. Windows user ko agar koi string `⌘` ya hardcoded `Ctrl` dekh le).
  - `RailAction` `aria-label` mein `${label} ${shortcut}` jaisa raw string jodta hai — agar `shortcut` string `"⌘⇧P"` hai to screen reader `"⌘⇧P"` ko awkwardly padhta hai (symbols ke naam bina words ke) — screen-reader friendly label aur visual keycap label alag hone chahiye (visual `⌘ ⇧ P`, spoken `"Command Shift P"` ya clear words).
- **Proposed change:**
  1. Har menu/tooltip shortcut hint ko `formatShortcutKeys(...)` (ya uska alias) aur live keybinding lookup se pass karein — raw `"F2"` hardcode ki jagah `keybindingLabel("Session: Rename")` resolver se laayein (F2 ko keybinding registry mein register karne ka recommendation NV-06 mein hai; tab tak minimum `IS_MAC` / platform-neutral formatting consistent karein).
  2. `BoardView` tooltip copy ko clear & platform-consistent banayein: `Alt + ↑` / `Alt + ↓` visual symbols ya formatted keys (`formatShortcutKeys("Alt+ArrowUp")` — format output consistent ho) — aur saath `data-rail-tip` ya visible context menu hint (AX-06).
  3. Screen reader key names ke liye helper (`formatShortcutAriaLabel` — symbols map kare `⌘` → `"Command"`, `⇧` → `"Shift"`, `⌥` → `"Option"`, `Ctrl` → `"Control"`, `↵` → `"Enter"`) — taaki `aria-label` mein glyph symbols ke bajaye readable words jayein.
- **User benefit / impact:**
  Shortcut hints har jagah platform ke hisaab se (`⌘` Mac par, `Ctrl` Windows/Linux par) aur user ke remapped keys ke mutabik consistent dikhenge; screen reader users shortcut key names sahi sunenge.

---

## 6. Prioritized Implementation Roadmap (3 Waves)

### Wave 1 — Pehle 3–5 din (Quick Wins sweep — high trust, kam risk)
Ye items almost sab `S` effort hain aur koi architecture risk nahi lete. Ek PR per small group banayein taaki review aasaan rahe:
1. **Token & Class Hygiene Pack (Day 1):**
   - `VD-01`: 11 broken Tailwind classes fix (`text-danger-fg`, `text-warn-fg`, `bg-state-done`, `bg-state-danger` etc. — Appendix B exact table) + build script class guard.
   - `VD-02`: Global focus ring 2px + `--color-focus-ring` token + inputs/selects/menuitems coverage.
   - `AX-02`: 7 bare `focus:outline-none` sites + `keybindings.tsx:182` weak focus border fix.
   - `AX-08`: Inactive icon `opacity-70` double dimming hataayein (`SettingsRail`, `RailAction`).
   - `VD-03`: Light theme semantic text tokens (`-fg` convention, verified hexes Appendix A).
2. **Accessibility Attributes & Targets Pack (Day 1–2):**
   - `AX-04`: `SettingsSearch` `aria-activedescendant`/`id`/`aria-autocomplete`, `RailAction` `aria-current`/count in `aria-label`, `ProjectRail` `!` `sr-only` + `text-state-waiting-fg`, `SettingsNav` `<nav>` + `aria-current="page"`.
   - `AX-05`: Hit-slop `.hit-target` / `Toggle` size fix.
   - `CS-04` + `LY-04`: Settings `Row` label clickable (`htmlFor` with new control id, row anchor id untouched), `Group` `aria-labelledby`, empty 28px save band & row hover cleanup.
   - `AX-07` (phase 1): `WCAG_TAGS` mein `wcag22aa` + `tokenContrast.test.ts` math unit test.
3. **Survival & Performance Pack (Day 2–3):**
   - `PF-02`: `lazySurface` internal retryable error boundary + `"Copy diagnostics"` button + production `error` logging.
   - `PF-01`: `lazySurface` `fallback` UI (spinner/skeleton instead of `null`) + `startTransition` in `onSelectSettingsSection`.
   - `PF-03`: Boot `Promise.all` se `remote_set_auto_reconnect` non-blocking karein; remove `"npm run tauri dev"` from prod strings; theme-aware error box.
   - `PF-04`: `SearchView` `useDeferredValue` + lowercase block cache.
4. **Dialog Safety & Quick Flow Pack (Day 3–5):**
   - `IF-03` Part A: Topmost Modal Escape stack + `EnvironmentPanel` custom Escape listener `defaultPrevented` respect (best: Modal stack hook shared karein) + `closeOnBackdrop`/`dismissible` props.
   - `VD-04` (tokens), `VD-05` (9px→11px), `VD-06` (thin scrollbars default), `VD-08` (Toggle off knob), `VD-09` (`role="alert"` muted grey → danger), `VD-10` (Modal description `line-clamp-2` + Close icon contrast).
   - `NV-03` (Bot dead-end hataayein), `NV-04` (`Inbox`/`Agents`/`Tab` labels + keybinding alias search), `NV-02` (Search title/labels/keywords S part), `IF-07` (URL launcher fix), `IF-08` (Session header `⋯` menu), `IF-11` (Revoke confirm `ConfirmDialog` + `type="button"`), `CS-06` (`EmptyState` + Clear filters), `CS-07` (shortcut formatting).

### Wave 2 — Agle 2–4 hafte (High-impact UX flows — M effort)
1. **Command & Navigation backbone:** `NV-01` (Command Palette full app commands) → phir `CS-01` shuru (`CommandRegistry` foundation jisse MenuBar aur Search Actions bhi gradually feed hon). Saath `NV-06` (`Cmd+/` cheat sheet + F2 keybinding registration) aur `NV-05` (Settings section state persistence + unified search scope).
2. **Approvals & Onboarding trust:** `IF-04` (ApprovalToasts mute decouple, max 3 stack + "+N more", command preview, keyboard focus shortcut, ARIA split) aur `IF-01` (Onboarding Sign in / Recheck actions, project choice clarity, swatch ARIA — S bits pehle hi wave 1 mein aa chuke honge).
3. **Dialog consolidation:** `IF-06` (replace 8 `window.alert` + 7 `window.confirm` with `ConfirmDialog` & inline `InlineAlert`s + `cleanErrorMessage`), `IF-09` (EnvironmentPanel dialogs → `Modal`), `IF-03` Part B (`initialFocus` policy + `accessibility.spec.ts` update), `IF-05` (FeatureTour `useDialogFocusScope` + seen state + dynamic/fallback anchors), `CS-02` (lint guard).
4. **A11y keyboard & visual structure:** `AX-01` (520 raw opacity classes codemod), `AX-03` (`PageTab` roving tabindex + `AutomationsView` Arrow keys + `Sidebar` tablist/tabpanel contract + icon picker `Segmented`), `LY-01` (dock tabs label retention + merge `+` buttons), `LY-02` (narrow overflow menu instead of hiding meter), `NV-07` (MenuBar Edit/App/Settings + ARIA menubar keyboard), `CS-03` (`Button` primitive).

### Wave 3 — Longer-term polish & structural scale (M/L)
- `LY-03` (EnvironmentPanel docked resizable panel — pehle `&& focused` hotfix karein), `LY-07` (TitleBar concise `aria-label` vs bounded tooltip split + searchable "All tabs" menu; concise `aria-label` + bounded `title` split Wave 1 S-fix mein bhi kar sakte hain), `LY-08` (density tokens across primitives), `VD-07` (Glass nested blur + `prefers-reduced-transparency` + custom wallpaper ink guard), `VD-11` (icon metaphors & accent hierarchy polish), `PF-05` (GPU blur & background animation pausing), `PF-06` (React Profiler-driven memoization & selector store split — Sidebar modularization), `AX-06` (general `<Tooltip>` from `RailTooltip` replacing high-value native `title=`), `IF-10` (Board cross-column keyboard move & status menu), `CS-05` (boot theme snapshot unification).

---

## 7. Verification & Measurement Plan (Kaam Karne Ke Baad Kaise Pakka Karein)

1. **Static checks (existing project commands — `desktop/` se):**
   - `npm run typecheck` (project convention memory ke mutabik `desktop/` mein `npm run typecheck` hai; build script `tsc --noEmit && vite build && node scripts/verify-release-bundle.mjs` bhi hai — `npm run build` chalakar release build mein `CANVAS_INCLUDED` false hone par bhi koi error na aaye verify karein).
   - Targeted Vitest tests for changed modules (`Modal.close.test.ts`, `Modal.focus.test.ts`, `lazySurface.test.ts`, `ShortcutEditor` / `keybindings` tests, `SettingsView.test.ts`, `ApprovalToasts.test.ts`, `notificationPreferences` / `ProjectNotificationSettings` tests).
2. **New unit tests jo is audit ke specific bugs lock karein:**
   - `tokenContrast.test.ts`: dark & light semantic `-fg` tokens, focus ring (`#d4d4d4` dark, `#4b5563` light), muted text (76% mix) aur toggle off knob (`bg-content/65`) ratios — assert `>= 4.5` (text) aur `>= 3` (non-text) against computed base/surface/rail colors. Math deterministic hai — CSS compute style mock karne ki zaroorat nahi (pure luminance function directly hex values par).
   - Tailwind class token guard (`scripts/verify-color-classes.mjs`): build output `dist/assets/*.css` mein TSX static color class strings cross-check (ya `@theme` `--color-*` keys + default palette set check).
3. **Playwright browser tests (`tests/browser/` — port config existing):**
   - `accessibility.spec.ts` extended tags (`wcag22aa`) run: `npx playwright test tests/browser/accessibility.spec.ts`.
   - Naye regression tests: stacked Modal Escape (topmost closes, parent stays), `ShortcutEditor` Tab behavior, FeatureTour Tab loop containment, EnvironmentPanel dialogs focus restore, `ApprovalToasts` visible when project notifications muted (important test — `notificationPreferences` mock with `mutedUntil: null` and assert Allow button still rendered!).
4. **Performance profiling (PF-01, PF-05, PF-06 measure karne ke liye):**
   - React DevTools Profiler: 5-second streaming response record karo — before vs after `Sidebar` render commit count & ms compare karo.
   - Chrome/WebKit Performance trace (`Rendering` → FPS / GPU track): Liquid Glass mode mein modal open + streaming text + `LandingWinterAtmosphere` on vs `prefers-reduced-transparency: reduce` emulate karke frame time compare karo.
   - Cold startup timing: `performance.mark("boot:start")` in `index.html` aur `performance.mark("react:mounted")` in `main.tsx` ke baad measure karo ki non-blocking remote IPC se first paint kitne ms improve hua.

---

# Appendix A — Verified Contrast Reference & Ready-to-Use Token Values

### A.1 Default palette token contrast (verified WCAG sRGB relative luminance)
Dark base computed from `--theme-dark-lightness: 9%` + `--canvas-tint: 214 36%` (`index.css:249, 290`) ≈ `rgb(21, 23, 25)`; Light base `91.5%` lightness (`index.css:301`) ≈ `rgb(238, 235, 229)`; Light surface `#e5e2da` (`:321`), rail `#e1dfd7` (`:318`), editor `#f1eee7` (`:320`).

| Token | Value | Dark contrast | Light contrast (surface / base) | Note |
|---|---|---:|---:|---|
| `--color-content-muted` (non-glass, 76% `--secondary-ink`) | mix(content, base, 76%) | ~7.5:1 | **5.22 / 5.67:1** (rail 5.07) | Pass AA; slider `--secondary-ink` control karta hai |
| `text-content/40` | raw 40% content | 3.40:1 | **2.17 / 2.24:1** | 106 uses — fail |
| `text-content/45` | raw 45% content | 3.96:1 | **2.43 / 2.51:1** | 114 uses — fail |
| `text-content/50` | raw 50% content | 4.59:1 | **2.74 / 2.83:1** | 100 uses — Light fail |
| `text-content/60` | raw 60% content | 6.07:1 | **3.51 / 3.63:1** | 116 uses — Light fail |
| `text-state-done` (light) | `#10b981` | (dark passes) | **1.96 / 2.13:1** | Fail — use `#065f46` for text |
| `text-state-working` (light) | `#d97706` | (dark passes) | **2.46 / 2.67:1** | Fail — use `#92400e` for text |
| `text-state-waiting` (light) | `#f97316` | (dark passes) | **2.17 / 2.35:1** | Fail — use `state-waiting-fg` `#9a3412` |
| `text-state-danger` (light, outside settings) | `#ef4444` | (dark passes) | **2.91 / 3.16:1** | Fail outside `[data-app-settings]` |
| `--link-color` (light) | `#c74614` | — | **3.76 / 4.09:1** | Fail — darken to `#a63a10` |
| Global focus ring (`--color-ring` 60%) | `#737373` (D) / `#697383` (L) at 60% | **2.16:1** | **2.05 / 2.13:1** | 1px width — fail both |

### A.2 Recommended token values (already math-verified)
| Purpose | Value | Verified contrast | Why |
|---|---|---:|---|
| `--color-focus-ring` (dark) | `#d4d4d4` | **10.1:1** on dark base | Matches monochrome aesthetic, WCAG 2.4.11 far exceed |
| `--color-focus-ring` (light) | `#4b5563` | **5.84:1** on light surface | Neutral dark slate, no hue clash with custom accent tints |
| Light done text (`--color-state-done-fg` / text override) | `#065f46` | **5.94:1** surface, **5.76:1** rail | Emerald-800 keeps green hue, AA pass everywhere |
| Light working / warn text (`--color-warn-fg`) | `#92400e` | **5.48:1** surface, **5.31:1** rail | Amber-800 keeps warm hue, AA pass |
| Light waiting text (reuse `--color-state-waiting-fg`) | `#9a3412` | **5.64:1** surface, **5.48:1** rail | Already in `@theme` light block (`index.css:310`) — zero new color! |
| Light danger text (`--color-danger-fg`) | `#b91c1c` | **5.00:1** surface, **4.85:1** rail | Already in light theme (`:345`) — standardize on `text-danger-fg` |
| Light link & mention (`--link-color`, `--color-mention`) | `#a63a10` | **5.02:1** surface, **4.87:1** rail | Darker brand orange (`#c74614` hue preserved) |
| Toggle off knob (with `bg-content/10` off track) | `bg-content/65` | **4.0:1** knob-vs-track (both themes) | `bg-white` hardcode hata kar theme-aware knob |

---

# Appendix B — Broken Tailwind Classes Complete Mapping (Verified 0 Selectors in Built CSS)

Tailwind v4 sirf wahi color utilities generate karta hai jinka `--color-<name>` `@theme` mein defined ho (ya default Tailwind palette ho). Neeche diye gaye har class ko maine built `desktop/dist/assets/*.css` mein verify kiya — **0 selectors** — aur token definition check bhi kiya.

| Missing class | Replacement (verified valid token) | Affected file(s) & lines | Visible symptom aaj |
|---|---|---|---|
| `text-danger` | `text-danger-fg` | `RemoteDevicesPanel.tsx:90, 119, 142, 160` | Error text (`role="alert"`) aur Revoke button plain default text color |
| `bg-danger/10` (`hover:bg-danger/10`) | `bg-state-danger/10` (`hover:bg-state-danger/10`) | `RemoteDevicesPanel.tsx:119` | Revoke button hover background missing |
| `bg-danger/15` | `bg-state-danger/15` | `RemoteDevicesPanel.tsx:142` | "Revoke access" confirm button background transparent |
| `bg-danger/25` (`hover:bg-danger/25`) | `bg-state-danger/25` (`hover:bg-state-danger/25`) | `RemoteDevicesPanel.tsx:142` | Danger button hover background missing |
| `text-state-warning` | `text-warn-fg` (VD-03 ke baad light `#92400e`) | `InlineVisualBlocks.tsx:34, 286`, `ExternalMcpSettings.tsx:29, 31`, `BrowserPaneView.tsx:1053, 1068`, `EnvironmentPanel.tsx:1269` | Warning callouts, chart series label, MCP waiting/expired pill text, browser warnings plain text color |
| `bg-state-warning/10` | `bg-state-working/10` | `InlineVisualBlocks.tsx:48`, `ExternalMcpSettings.tsx:29, 31`, `BrowserPaneView.tsx:1053` | Warning pill/badge/callout ka amber tint background missing |
| `border-state-warning/40` | `border-state-working/40` | `InlineVisualBlocks.tsx:41` | Warning callout border warning rang ke bajaye default/missing |
| `stroke-state-warning` | `stroke-state-working` (not in current `dist` only because unused — `--color-state-working` defined hai isliye Tailwind generate karega) | `InlineVisualBlocks.tsx:287` | Inline SVG icon/graph stroke warning color nahi le raha |
| `bg-state-warning` | `bg-state-working` (`bg-state-working` verified in built CSS) | `ConnectorsPage.tsx:41` | Connector "attention" status dot/indicator color missing |
| `text-state-success` | `text-diff-add-fg` (project mein success text ke liye already used `InlineVisualBlocks.tsx:33` — `text-diff-add-fg` verified in built CSS) | `ExternalMcpSettings.tsx:30, 31, 406` | MCP "paired" success pill text aur success text green nahi |
| `bg-state-success/10` | `bg-diff-add-fg/10` (`InlineVisualBlocks.tsx:47` mein already in use & verified) | `ExternalMcpSettings.tsx:30` | Paired status pill green background missing |
| `ring-state-success/25` | `ring-state-done/25` (base token `--color-state-done` defined — Tailwind v4 generates `/25` opacity on build) | `ExternalMcpSettings.tsx:30` | Success pill ring color missing |
| `bg-state-success` | `bg-state-done` (`bg-state-done` verified in built CSS) | `BoardView.tsx:54`, `ConnectorsPage.tsx:41` | Board Done dot aur Connector OK indicator transparent/invisible! |
| `text-label` | `text-ui-sm` (ya `text-xs`) | `DockTerminalPane.tsx:66` (`text-label leading-label` — `leading-label` valid hai, `text-label` missing) | Label font-size parent se inherit hota hai (wrong size) |

**CI Guard suggestion (exact, false-positive free algorithm):**
`vite build` Tailwind ko saare source files scan karke static classes emit karta hai. Isliye `npm run build` ke baad chalne wala script (`verify-release-bundle.mjs` ke saath):
1. Saare `src/**/*.tsx` (non-test) files se quoted string tokens extract karein jo `^(text|bg|border|stroke|fill|ring|outline)-[a-z][a-z0-9-]*(/.*)?$` match karein, prefix variants (`hover:`, `focus-visible:` etc.) strip karke aur common non-color utility names (`text-left`, `text-xs`, `text-ui*`, `bg-cover`, `border-collapse`, `ring-1`, `outline-none` etc.) exclude karke.
2. Har candidate ke base color name ko extract karein (`/` se pehle ka part, e.g. `danger` ya `state-warning`) aur check karein ki `src/styles/index.css` (aur baaki `@theme` blocks) mein `--color-<base>:` defined hai — ya woh known default palette family (`red-600`, `amber-400` etc., ya `black`/`white`/`transparent`/`current`) hai.
3. Ya simpler: directly check karein ki candidate class (`/` ko `\/` karke) built `dist/assets/*.css` mein selector boundary ke saath present hai — kyunki classes TSX mein likhe hue hain toh valid hone par Tailwind unhe emit karega hi (dynamic template literals `` `text-${x}` `` ko ban kar static maps use karein — codebase abhi mostly `TONE_TEXT` jaise static maps use karta hai).
Isse `VD-01` jaisa P0 bug future mein kabhi silently release build tak nahi pahunchega.

---

**Report samapt.** Total **59 detailed items** across 7 required areas — sab current codebase evidence, file:line references aur computed contrast/build checks par based hain. Sabse pehle **Section 2.1 Top 12 Quick Wins** aur **VD-01** utha kar shuru karna best ROI rahega.


