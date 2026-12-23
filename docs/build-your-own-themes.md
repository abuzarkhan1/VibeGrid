# VibeGrid Desktop · Build your own themes

**Product recommendation** — `/theme` se ek reusable theme banao. **Generation successful hote hi Settings → Appearance → My Themes mein auto-save karo**, chahe user preview close kar de. **Apply** ek click mein poori app update kare. **Share** sirf user ke kehne par ho.

## 1. User ko kya milega?

Developer apne mood board, screenshot ya ek sentence se workspace personalize kar sakega. Ek hi theme mein Light aur Dark variants, readable code colors aur Home aur Chat ke liye alag animated wallpapers milenge. Har setting manually tune karne ki zarurat kam hogi.

**Example** — `/theme Monsoon Studio, muted teal, paper-light mornings, ink-dark nights. Home pe halki baarish, Chat ke edges par slow ripples.`

| Step | User experience |
|---|---|
| Start | Composer mein `/theme` ya Appearance mein **Create theme** dono same editor kholen. Inline prompt prefill ho. Screenshot paste/drop karo, ya mood board ke liye multiple images add karo. |
| Refine | Swatches mein preferred accent pin karo. Mood board mein primary reference choose karo. Inputs aur intended provider dekh kar **Generate** dabao. |
| Generate | “Reading colors” → “Building variants” → “Checking contrast”. Cancel available ho. Failure par inputs preserve hon aur **Retry** mile. Fake percentage avoid karo. |
| Preview | Ek working preview mein Light/Dark aur Home/Chat/Code switch karo. Sample conversation, selected text, code comments, error aur diff dekho. **Saved to My Themes** tabhi dikhe jab local write successful ho. |
| Apply | **Apply** se app live switch ho. System mode current OS variant choose kare. **Undo** previous appearance restore kare. Preview close karne par active theme unchanged rahe. |
| Reuse | Appearance se dobara apply, edit, duplicate, rename, export aur delete kar sako. Existing theme edit karte waqt **Save changes** ya **Save as new** do. |

## 2. Research se kya adopt karein?

| Reference | VibeGrid ke liye decision |
|---|---|
| [Google Antigravity custom themes](https://antigravity.google/docs/themes/) | Sabse close precedent. `/theme` se paired palettes, syntax aur Home/Chat wallpapers package hote hain. Appearance mein preset milta hai. VibeGrid mein isi discovery flow ko built-in theme library se implement karo. |
| [Raycast Theme Studio](https://manual.raycast.com/themes) | Live preview aur JSON/URL sharing useful hain. V1 mein portable file do. Hosted links ka decision baad mein lo. |
| [Zed themes](https://zed.dev/docs/themes) | Light/Dark pair aur system mode independent rakho. OS switch par user ka chosen theme preserve ho. |
| [Material Color Utilities](https://github.com/material-foundation/material-color-utilities/blob/main/dev_guide/extracting_colors.md) | Image pixels ko representative colors mein group karke candidates rank karo. Screenshot ka sabse common color aksar background hota hai, isliye accent separately select karo. |
| [Shiki dual themes](https://shiki.style/guide/dual-themes) | Ek hi code block mein dono variants ke token colors CSS variables se switch kar sakte hain. |

## 3. Settings → Appearance ko permanent home banao

Current [Appearance UI](../desktop/src/features/settings/ui/pages/appearance.tsx) mein System, Dark, Light aur Glass already hain. Inke neeche **My Themes** section add karo. Har card par naam, paired light/dark swatches, static wallpaper thumbnail aur active theme par checkmark ho. Actions mein **Create**, **Import** aur per-card **•••** menu ho. Built-in **Default** hamesha reachable rahe.

- **Saved aur active alag states hain.** Generation aur confirmed import same library mein entry banayen. Naya card sab open windows mein turant dikhe aur restart ke baad bhi rahe. `saveTheme` identical design (`sameTheme`, jo id/revision/seed ignore karta hai) ke liye existing entry reuse karta hai, isliye wahi design dobara generate/save karne par duplicate card nahi banta; alag design naya card banata hai.
- **Mode aur theme alag rakho.** `vibegrid.activeTheme` existing [scheme preference](../desktop/src/features/settings/model/appearance.ts) ke saath store karo. Glass ek special preset hai; custom apply karte waqt effective mode dikhao, last non-Glass mode (`vibegrid.lastSolidMode`) use karo aur Undo mein Glass bhi restore karo.
- **Overrides predictable hon.** Accessibility settings sabse upar. Wallpaper priority: mono/vibe chat background, phir explicit project wallpaper, phir active theme ka wallpaper, phir global chat background ya built-in InkField. Custom theme active ho toh theme ke resolved tokens (`--color-accent`, `--color-ring`, etc.) hi accent/tint control karte hain; user ki accent setting preserve rehti hai aur Default/Glass par wapas apply hoti hai. Theme edits Theme Studio mein uski saved revision (**Save changes**) ya nayi copy (**Save as new**) mein save hote hain. Active theme delete karne par Default restore aur accent settings wapas ho jati hain.

## 4. Inputs se validated theme tak

1. **Command routing.** [Composer](../desktop/src/features/sessions/ui/Composer.tsx) mein built-in command (`THEME_COMMAND` in [command.ts](../desktop/src/features/themes/command.ts)) register hota hai. `themePrompt()` exact leading `/theme` ko `completeSubmit` mein agent submission se pehle detect karta hai aur `useInlineTheme().start()` ko deta hai; quoted text, code snippets aur `/themes` trigger nahi karte. Screenshot normal chat history mein accidentally nahi jata.
2. **Input processing.** Images locally decode, resize aur sample karo. Mood board mein har image ko equal starting weight do. Prompt se mood, accent aur motion preferences structured fields mein nikalo. Default provider request mein prompt aur swatches hi bhejo. Raw image understanding optional consent ke baad ho. Offline image-only flow local extraction aur presets se kaam kare.
3. **Generation.** Model sirf constrained design choices suggest kare. App deterministic rules se semantic colors, syntax aur animation parameters banaye. Unsupported values reject karo. Weak contrast auto-repair karo. Repair fail ho toh safe fallback dikhao.
4. **Storage.** Tauri app-data mein SQLite library `themes/library.sqlite3` hoti hai ([theme_library.rs](../desktop/src-tauri/src/theme_library.rs)): WAL mode, `themes(id, revision, body, seq)` table, expected-revision check ke saath `change_theme`, aur change par `theme-library-changed` event. Browser fallback localStorage `vibegrid.myThemes` use karta hai. Har write se pehle body `parseTheme` se validate hoti hai. Theme scratch dir (`themes/scratch`) generated previews ke liye alag rehti hai.
5. **Apply.** Preview aur live UI same renderer use karein. Validated revision preload karo, previous state snapshot lo, phir CSS tokens, syntax aur wallpapers ek saath switch karo. Failed apply par snapshot restore karo. Restart par missing/corrupt theme Default par safely fall back kare.

**Proposed portable format** — V1 mein ek data-only `.vibegrid-theme.json` file kaafi hai.

| Field | Kya store hoga |
|---|---|
| `schemaVersion`, `id`, `revision`, `seed`, `name` | Compatibility, identity, edit tracking aur deterministic wallpaper seed |
| `accent`, `base`, `secondary` | Source design colors jinse dono variants derive hote hain |
| `variants.light`, `variants.dark` | Resolved UI colors (`bg`, `surface`, `raised`, `text`, `muted`, `accent`, `selection`, `onAccent`, `danger`, `success`, `warning`, `foreground`) aur `syntax` roles (`keyword`, `callable`, `type`, `string`, `number`, `comment`, `property`, `tag`, `meta`, `invalid`) |
| `wallpapers.home`, `wallpapers.chat` | Built-in `effect` (`dots`, `rain`, `ascii`, `none`) aur bounded `speed`, `density`, `opacity` (0–100) |

`parseTheme` foreign fields, invalid values, unknown `schemaVersion`, aur 64 KiB se badi files reject karta hai.

**Share flow** — Export → recipient Appearance mein Import kare → `parseTheme` validation aur Theme Studio preview → **Add to My Themes** ya **Add & Apply**. Import par theme file ka `id` identity/path ke liye trust nahi hota: `saveTheme` identical existing content (`sameTheme`, id/revision/seed ignore) ho toh wahi library entry reuse karta hai, warna naya local UUID aur revision 1 assign karta hai. Isliye changed content naya card banta hai. Unknown major version clear error deta hai. Original screenshot, prompt, metadata, private paths aur project overrides export se exclude hote hain. Arbitrary HTML, scripts, CSS, remote URLs aur executable plugins accept nahi hote. Input size aur decoded pixel limits enforce hote hain. [OWASP file handling guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

## 5. Palette aur code readability

Dono modes ko shared color family se independently derive karo. Background, surface, text, secondary text, border, accent, on-accent, focus, selection aur status colors ke named roles rakho. Light palette invert karne se contrast unpredictable ho sakta hai.

**Monsoon Studio ka calculated example** — flat background par WCAG relative luminance se nikale gaye contrast ratios.

| Mode | Background | Body text | Accent text |
|---|---|---|---|
| Light | `#F4FBFA` | `#142B35` · 14.04:1 | `#00685F` · 6.37:1 |
| Dark | `#101C22` | `#DFEFEE` · 14.63:1 | `#67DFCE` · 10.75:1 |

Wahi dark accent light background par sirf **1.54:1** deta hai. Normal text aur code ke liye 4.5:1, large text aur meaningful control boundaries ke liye 3:1 minimum target rakho. Actual composited backgrounds aur selection states par bhi check karo. [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) aur [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

**Syntax implementation** — [CodeMirror editor](../desktop/src/features/files/editor/editorLanguage.ts) ke existing `--syntax-*` roles aur [Shiki chat plugin](../desktop/src/features/files/editor/codeHighlightPlugin.ts) ke liye ek shared palette rakho. Keyword, callable, type, string, number, comment, tag, property, meta aur invalid roles map karo. [Shiki cache](../desktop/src/features/files/editor/codeHighlightEngine.ts) theme names use karta hai. Name mein ID, revision aur mode include karo. Edit par stale results invalidate karo. Diff ke colorblind aur high-contrast overrides preserve karo.

## 6. Animated wallpapers

[SessionPane](../desktop/src/features/sessions/ui/SessionPane.tsx) mein [InkFieldBackground](../desktop/src/features/sessions/ui/InkFieldBackground.tsx) abhi eligible empty sessions mein render hota hai. Home ko empty/new thread aur Chat ko active conversation maan kar separate render slots do.

- **Home** par expressive ASCII, ink ya rain. **Chat** par slow edge motion aur stable reading surface. Code blocks, composer aur messages ke peeche contrast consistent rakho.
- V1 mein app-owned effects aur bounded parameters use karo. Shared theme same seed se offline render ho. User Home aur Chat animation independently pause/off kar sake.
- [Workspace motion preference](../desktop/src/features/settings/model/workspaceStyle.ts) aur OS reduced motion par static frame. Hidden window ya inactive pane mein animation loop stop karo. Streaming ke waqt frame drops hon toh density reduce karo. [MDN Page Visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) aur [WCAG motion controls](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)

## 7. Delivery plan aur launch gates

| Phase | Deliverable | Risk aur pass condition |
|---|---|---|
| 1 · Foundation | Theme schema, My Themes, preview, Apply/Undo | Restart, multi-window aur OS mode switch par saved/active state correct rahe. Failed save par false success na aaye. |
| 2 · Generation | Prompt, mood board, screenshot, dual palettes aur syntax | Light/Dark mein code, selection aur diff readable rahen. Consent ke bina image upload zero ho. |
| 3 · Motion aur sharing | Dono wallpapers, export/import, accessibility controls | Second machine par offline import kaam kare. Invalid file active theme ko change na kare. Reduced motion mein animation loop zero ho. |

**Suggested performance gates** — Preloaded theme apply ka p95 200 ms se kam rakho. Active Chat mein animation on/off ke saath long transcript scrolling aur streaming benchmark karo. Baseline ke comparison mein p95 frame time 10% se zyada degrade ho toh static fallback use karo. Ye proposed targets hain, measured results nahi.

**Open decisions** — Kya V1 mein hosted share links zaroori hain ya file sharing enough hai? Kya existing Glass ke saath custom colors mix karne hain? Kya generation selected AI provider use kare ya dedicated service? Suggested defaults hain file sharing, separate Glass preset aur existing provider with explicit image consent.

## Desktop implementation

- Local chat mein `/theme ocean rain` likho aur Enter dabao. Sirf `/theme` select karne par cursor composer mein hi rehta hai. Result wahin preview karo aur **Apply** dabao. Manual controls ke liye **Edit** ya **Settings → Appearance → My Themes → Create theme** kholo. Prompt ke saath chhe PNG, JPEG ya WebP images tak add kar sakte ho. Har image ki limit 10 MB aur 24 megapixels hai.
- **AI** selected provider ko prompt aur extracted colors bhejta hai. Original images device par rehti hain. **Local** bina AI ke keywords aur swatches se theme banata hai.
- **Generate** ke baad dono palettes, syntax colors aur wallpaper settings app data ke `themes/library.sqlite3` mein save hote hain. **Apply** se theme active hoti hai. **Undo** previous selection restore karta hai. Glass alag preset hai aur project-specific wallpaper ko priority milti hai.
- **Share** se portable `.vibegrid-theme.json` file milti hai. Ismein source images aur prompt fields include nahi hote. Recipient **Import** se preview dekh kar **Add & apply** kar sakta hai. Hosted link ya account sync ki zarurat nahi hai.
- Regression checks ke liye `desktop/` mein `npm test -- src/features/themes`, `npx playwright test tests/browser/custom-themes.spec.ts` aur `cargo test --manifest-path src-tauri/Cargo.toml --lib theme_library` chalao.
