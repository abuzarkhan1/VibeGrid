# Stitch Design Canvas — Polish Breakdown aur VibeGrid ke liye Actionable Playbook

> Research date: 19 Dec 2026 · Scope: Google Stitch (Google Labs) ka AI-native design canvas, uska visual polish, aur VibeGrid Design Canvas par apply karne layak concrete techniques.
> Note: Stitch ka live canvas Google login ke peeche hai, isliye ye analysis official Stitch blog (18 Mar 2026), official product visuals/screenshots, Stitch DESIGN.md docs, Material 3 Expressive guidelines aur public reviews par based hai. Jahan values "observed" hain wahan official visuals se estimate ki gayi hain; jahan "recommended" likha hai woh aapke canvas ke liye suggested target values hain.

---

## 1. TL;DR — Stitch polished kyun lagta hai?

Stitch ka canvas "premium / tactile" isliye feel hota hai kyunki woh **ek saath 6 cheezein** consistently karta hai:

1. **Canvas shaant hai, chrome floating hai** — near-black dot-grid surface + halka ambient aurora glow; panels/toolbars canvas ke upar floating rounded cards ki tarah hain, na ki heavy sidebars.
2. **Depth shadow se nahi, lightness + hairline border + soft glow se aati hai** — dark UI me elevation = surface lightness + 1px translucent border + soft outer shadow + focus par accent glow.
3. **Typography me clear 3-tier hierarchy hai** — bade light-weight display text (prompt input), chhote medium-weight labels, aur muted secondary text; sab kuch ek hi font family (Google Sans / Google Sans Text) se.
4. **Spacing strict 4/8px grid par hai** — cards me 16–24px padding, rows me 8–12px gap, icon-label gap 8px, pill height ~32–36px; koi "random" 5px/7px nahi.
5. **Har component ke saare states defined hain** — default, hover, active/pressed, selected, focus-visible, disabled, loading; state layers white/black alpha se bante hain, alag-alag colors se nahi.
6. **Motion chhota, spring-based aur purposeful hai** — hover lift, press scale, panel slide, shape/colour morph, zoom-to-fit; 120–260ms ke beech, `prefers-reduced-motion` respected.

Aur in sab ke peeche ek **design-system discipline** hai: Stitch apne aap ko tokens + rules (DESIGN.md) se bind karta hai — isliye generated screens aur tool UI dono consistent rehte hain.

---

## 2. Research Snapshot — Stitch kya hai (2026)

- **Kya hai:** Google Labs ka AI-native software design canvas. Pehle "text-to-UI" tool tha (May 2025, Google I/O); **18 March 2026** ko "vibe design" update aaya aur ise full AI design workspace bana diya gaya. (Source: Google Blog, "Introducing 'vibe design' with Stitch".)
- **Core capabilities (official):**
  - **AI-native infinite canvas** — images, text, code sab canvas par context ke roop me drag kar sakte ho; multiple directions parallel explore kar sakte ho.
  - **Design Agent + Agent Manager** — agent poore project ke context ko reason karta hai; Agent Manager multiple parallel ideas/tasks ko organise karta hai.
  - **Voice capabilities** — canvas se baat karo: "give me three different menu options", "show me this screen in different color palettes"; real-time critique aur updates.
  - **Instant interactive prototypes** — screens ko "Stitch" karke Play dabao; click par logical next screens auto-generate hote hain; share link / QR.
  - **Design systems + DESIGN.md** — kisi bhi URL se design system extract karo; agent-friendly `DESIGN.md` import/export karo; ek design system edit karne par related screens update ho jaate hain.
  - **MCP server, SDK, Skills, exports** — AI Studio / Antigravity jaise dev tools me handoff.
- **Official visuals me kya dikhta hai (observed):**
  - Dark charcoal/near-black canvas with a **fine dot grid**; frames ke peeche subtle blue/teal/violet **radial glows**.
  - **Floating prompt bar:** bada rounded rectangle (~24–28px radius), translucent dark fill, 1px cyan/teal border + soft outer glow (focus state), andar bada light-weight placeholder ("Apply this design system to the whole site."), neeche row me thin-stroke icons (`+`, sliders) aur right me pill controls (model logo + chevron, "3.1 Pro" with sparkle).
  - **Vertical floating toolbar:** capsule shape, hairline dividers, stacked line icons (add, select, hand, palette, frame/folder).
  - **Preview / Edit pill pair:** active vs muted state clearly differentiated.
  - **Design System card:** header with back chevron + title + pencil; `Theme` / `Design.md` tabs with underline indicator; `Light` / `Dark` segmented control with sun/moon icons; token tiles — colour swatches with hex labels, `Display / Aa`, `Body / Aa`, `Label / Aa` type specimens, `Primary button` / `Secondary button` states, bar/slider variants.
  - **Status chips:** "Built today" (check icon), typing dots `•••`, "Listening..." voice capsule with muted-mic / dropdown / stop controls.
  - **Play overlay:** large frosted/blurred circular backdrop with a crisp play glyph — ek "hero moment".

---

## 3. Stitch ka Polish — 8 Pillars (detail me)

### Pillar 1 — Canvas Surface: shaant base, halka atmosphere
**Observed:** near-black (#0B0C0E–#121316 type) surface, low-contrast dot grid (dots ~1px, spacing ~24px, ~6–8% white opacity), aur frames ke peeche soft colour glows jo content ko spotlight karte hain bina distract kiye.

**Kyun kaam karta hai:** canvas "infinite" lagta hai, frames pop karte hain, aur aankhein content par jaati hain (chrome par nahi).

**Aapke canvas ke liye:**
- Dot grid ko CSS `radial-gradient` se banao (image asset nahi):
  ```css
  --canvas-bg: #0b0c0e;
  --canvas-dot: rgba(255, 255, 255, 0.07);
  .canvas-surface {
    background-color: var(--canvas-bg);
    background-image: radial-gradient(circle, var(--canvas-dot) 1px, transparent 1px);
    background-size: 24px 24px;
  }
  ```
- Grid ko zoom ke saath scale karo (canvas zoom ke saath `background-size = 24 * zoom`), aur zoom < 0.5 par dots ko fade ya band karo (moire se bachne ke liye).
- Ambient glow: 2–3 large blurred radial gradients (`radial-gradient(60% 50% at 30% 20%, rgba(80,110,255,.10), transparent 70%)`) canvas ke peeche; light theme me inhe bahut halka rakho.
- Light theme ke liye alag tokens: `--canvas-bg: #f6f6f4`, dots `rgba(0,0,0,.08)`.

### Pillar 2 — Floating Chrome: card recipe
**Observed:** panels/toolbars/prompt bar sab floating rounded cards hain — bada radius (16–28px), translucent fill, 1px hairline border, soft shadow, aur focus/active par accent border + glow.

**Card recipe (dark):**
```css
--surface-1: #141518;           /* panels */
--surface-2: #1b1c20;           /* hover / raised */
--surface-glass: rgba(22, 23, 27, 0.72);
--stroke-subtle: rgba(255, 255, 255, 0.08);
--stroke-strong: rgba(255, 255, 255, 0.14);
--accent: #6ea8ff;

.canvas-panel {
  background: var(--surface-glass);
  border: 1px solid var(--stroke-subtle);
  border-radius: 20px;
  backdrop-filter: blur(16px) saturate(1.2);
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.05) inset,  /* inner top highlight */
    0 12px 32px rgba(0, 0, 0, 0.35),          /* ambient */
    0 2px 6px rgba(0, 0, 0, 0.25);            /* contact */
}
```
- **Focus state** (jaise Stitch ka prompt bar): `border-color: color-mix(in srgb, var(--accent) 70%, transparent); box-shadow: 0 0 0 1px color-mix(...), 0 0 28px color-mix(in srgb, var(--accent) 22%, transparent), ...` — glow ke liye blur bada rakho (20–32px), opacity kam (15–25%).
- **Prompt bar:** placeholder 20–24px light (300–400) weight; bottom row me icons 16–18px, 1.5–1.75px stroke; submit button white filled circle (dark icon) — primary action sabse zyada contrast par.
- **Vertical toolbar:** capsule (radius = full), items 36–40px, icon 18–20px, group ke beech hairline divider (`1px` white 8%), selected tool = accent-tinted fill + accent icon.
- **Panels me padding:** 12–16px; sections ke beech 16–24px; header aur body ke beech 8–12px.

### Pillar 3 — Typography: 3 tiers, ek family, tight scale
**Observed:** Google Sans / Google Sans Text; bada display text light weight me, labels medium weight me, secondary text muted grey; buttons/chips me 12–13px medium.

**Recommended scale (canvas tool UI):**
| Role | Size / line-height | Weight | Colour |
|---|---|---|---|
| Prompt / empty-state display | 22–28 / 1.25 | 400 (light feel) | text-content |
| Panel title | 14–15 / 1.3 | 600 | text-content |
| Body / row label | 12.5–13 / 1.4 | 500 | text-content |
| Meta / secondary | 11–12 / 1.35 | 400–500 | text-content-muted |
| Section eyebrow / badge | 10–11 / 1.2, tracking 0.06em, uppercase | 600 | text-content-muted |

**Rules:**
- Sirf 2 weights kaafi hain (400/500 + 600) — har jagah 700 use mat karo.
- Numbers (zoom %, dimensions, coordinates) me `font-variant-numeric: tabular-nums` — layout jump band.
- Text contrast: muted text bhi WCAG AA (4.5:1) — aapke repo me `readableContrast.test.ts` already `text-content/N` (N<=59) ban karta hai, isliye muted ke liye dedicated token use karo.
- Truncation: single-line ellipsis + tooltip; multi-line me `line-clamp` + title attribute.

### Pillar 4 — Colour: dark neutral base + ek accent + semantic states
**Observed:** almost-neutral dark surfaces, ek cool accent (blue/cyan/violet), colour sirf token swatches, selection aur focus me; semantic states (success/check chip, recording/voice) ke liye limited hues.

**Token structure (DESIGN.md style):**
```yaml
colors:
  bg: "#0b0c0e"
  surface: { 1: "#141518", 2: "#1b1c20", 3: "#23242a" }
  border: { subtle: "rgba(255,255,255,0.08)", strong: "rgba(255,255,255,0.14)" }
  text: { primary: "#f2f3f5", secondary: "#a3a6ae", muted: "#7d818a" }
  accent: "#6ea8ff"
  accent-soft: "rgba(110,168,255,0.14)"
  danger: "#ff6b6b"
```
- **Elevation via lightness:** dark mode me surface-1 → surface-2 → surface-3 har step ~4–6% lighter; shadow sirf depth ke liye, separation ke liye nahi.
- **Selected state:** `background: accent-soft; border-color: accent; color: text-primary` — accent ko bade areas me mat bharo.
- **Light theme:** same role tokens, alag values; shadows ko lighter rakho, borders `rgba(0,0,0,0.08–0.12)`.
- **Canvas frames ke andar:** user ka content hai, usse mat tint karo; selection chrome accent use kare, content nahi.

### Pillar 5 — Spacing & density: 4px grid, 8px rhythm
**Recommended:**
- Base unit 4px; steps: `4, 8, 12, 16, 24, 32, 48, 64`.
- Card/panel padding: 12–16px (compact), 20–24px (prompt bar / dialogs).
- List rows: height 32–36px, horizontal padding 8–10px, icon-label gap 8px, row gap 2–4px.
- Buttons: height 32px (sm) / 36px (md), padding-x 12–16px, icon-gap 6–8px.
- Touch targets ≥ 32px (desktop), ≥ 44px (touch).
- Group related controls: gap 8px; unrelated groups: 16–24px + optional divider.
- Canvas chrome margins: screen edge se 12–16px; floating toolbar bottom-center ya left edge se 16px; zoom HUD bottom-right 12–16px.

### Pillar 6 — Shadows, borders, glow: layered elevation
**Recommended elevation scale (dark):**
| Level | Use | Shadow |
|---|---|---|
| 0 | canvas, inline rows | none |
| 1 | chips, toolbar buttons | `0 1px 2px rgba(0,0,0,.25)` |
| 2 | floating toolbars, HUD | `0 2px 6px rgba(0,0,0,.25), 0 8px 24px rgba(0,0,0,.28)` |
| 3 | panels, popovers, prompt bar | `0 1px 0 rgba(255,255,255,.05) inset, 0 12px 32px rgba(0,0,0,.35), 0 2px 6px rgba(0,0,0,.25)` |
| 4 | modals / play overlay | `0 24px 64px rgba(0,0,0,.45)` + backdrop blur |

**Artboard/frame shadow (canvas par):**
```css
.canvas-frame {
  border-radius: 12px;
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.06) inset,
    0 2px 8px rgba(0, 0, 0, 0.28),
    0 16px 40px rgba(0, 0, 0, 0.32);
}
.canvas-frame[data-selected="true"] {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
```
- Hover par shadow ko thoda "lift" karo (translateY -1px + shadow level +1) — 120–160ms.
- Border ko pure black/white mat karo; translucent white/black use karo taaki har surface par natural lage.

### Pillar 7 — Component states: state layers, not new colours
**State layer recipe (Material 3 style):**
| State | Overlay |
|---|---|
| hover | white 6–8% (dark) / black 5–6% (light) |
| pressed / active | white 12–14% / black 10% |
| selected | accent 14–18% fill + accent border |
| focus-visible | 2px accent ring + 2px offset (ya accent border + glow) |
| disabled | text/icon 38–45% opacity, no shadow, `cursor: not-allowed` |
| loading | skeleton shimmer ya spinner; button width fix rakho |

- **Icon buttons:** 28–32px hit area, radius 8–10px, icon 16–18px, hover state layer, tooltip mandatory, `aria-label` mandatory.
- **Status chips:** pill radius, 24–28px height, 12px medium text, leading dot/icon; success = check, live = pulsing dot (respect reduced motion), warning = amber.
- **Tabs (Theme / Design.md):** active tab = text primary + 2px accent underline; inactive = muted; hover = state layer; keyboard focus ring.

### Pillar 8 — Micro-interactions & motion: spring-based, chhota aur crisp
**M3 Expressive motion physics:** do spring families — **spatial** (position/size/scale, thoda overshoot allowed) aur **effects** (colour/opacity, no overshoot). Fast, snappy, natural.

**Recommended motion tokens:**
```css
--dur-1: 120ms;  /* hover, press */
--dur-2: 180ms;  /* popovers, tooltips, chip state */
--dur-3: 240ms;  /* panels, sidebars */
--dur-4: 320ms;  /* zoom-to-fit, frame focus */
--ease-out: cubic-bezier(0.22, 1, 0.36, 1);
--spring-spatial: linear(0, 0.35 15%, 0.85 35%, 1.05 50%, 1.02 65%, 1 85%);
```
(ya JS me `requestAnimationFrame` + spring, ya Web Animations API.)

**Micro-interaction checklist (canvas-specific):**
- **Hover frame:** shadow lift + outline hint (1px white 10%) — 120ms; pointer-events ke saath rAF-throttled.
- **Select frame:** 2px accent outline + 8 handles (white fill, 1px accent ring) + dimension badge (tabular numerals) — fade/scale-in 120ms.
- **Press handle:** scale 0.96 + cursor change; drag ke waqt badge me live W×H, snap guides 1px accent dashed.
- **Tool switch:** selected tool pill me background colour morph 180ms; icon colour effects spring.
- **Panel open/close:** translateX/Y 8px + opacity, 240ms `--ease-out`; backdrop click se band.
- **Zoom-to-fit / zoom buttons:** smooth animated zoom (320ms) — instant jump nahi; `+`/`-` step 10–25%.
- **Frame insert:** 0.96 → 1 scale + opacity, 180ms; existing content reflow na ho.
- **Comments pin:** pop-in spring; resolved par check draw ya fade; count badge bump.
- **Save / export state:** button label → spinner → check ("Saved" / "Exported") 1.2s ke liye, phir revert.
- **Voice/prompt listening (agar add karo):** subtle pulsing ring around mic, waveform bars; reduced motion me static dot.
- **Toast:** slide-up 8px + fade, 180ms; auto-dismiss 3–4s; hover par pause.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce) { * { animation-duration: 1ms !important; transition-duration: 1ms !important; } }` — ya sirf transforms/opacity transitions rakho, springs off.

**Performance rules (aapke canvas conventions ke saath aligned):**
- Pointer move par React state commit mat karo — direct DOM/rAF updates (aapka existing rule).
- `will-change: transform` sirf active drag/animation ke waqt.
- Shadows aur `backdrop-filter` ko bade moving elements par avoid karo (jank); static chrome par hi rakho.
- 60fps target: drag/zoom me layout reads (`getBoundingClientRect`) batch karo ya cached values use karo.

---

## 4. Design-System Principles (Stitch / DESIGN.md / M3 Expressive)

### 4.1 DESIGN.md ka two-layer model
Stitch ka `DESIGN.md` do layers me hai:
1. **Token layer (YAML front matter)** — machine-readable facts: `colors`, `typography` (fontFamily + scale), `spacing` (unit + scale), `rounded`, `elevation`, `components` (with `{colors.tertiary}` jaise references).
2. **Prose layer (8 fixed sections)** — intent aur rules:
   1. Overview
   2. Colors
   3. Typography
   4. Layout & Spacing
   5. Elevation & Depth
   6. Shapes
   7. Components
   8. Do's and Don'ts

**Aapke liye takeaway:** apne canvas ke tokens ko ek jagah define karo (CSS variables / Tailwind theme) aur unke saath **usage rules** likho — "accent sirf selection/focus/CTA ke liye", "muted text AA pass kare", "surface elevation lightness se". Isse aapke AI features (design agent, prompt-enhance, code export) bhi consistent output denge.

### 4.2 M3 Expressive ke 7 tactics (Stitch ke DNA me hain)
1. **Variety of shapes** — mixed corner radii se visual interest/tension.
2. **Rich & nuanced colours** — primary/secondary/tertiary roles se hierarchy.
3. **Typography se attention guide karo** — emphasized styles, heavier weight, size jump.
4. **Content ko containers me group karo** — important content ko space + brightest surface.
5. **Fluid & natural motion** — springs, shape morph, surface effects.
6. **Component flexibility** — context ke hisaab se layout adapt karo.
7. **1–2 hero moments** — bahut zyada nahi; jaise Stitch ka frosted Play overlay ya glowing prompt bar.

Research backing: 46 studies, 18,000+ participants; expressive designs me users key UI elements **up to 4x faster** spot karte hain.

---

## 5. VibeGrid Design Canvas ke liye Concrete Action Plan

### Step 0 — Baseline audit (1–2 ghante)
- 3 screenshots lo (light + dark): empty canvas, editing (frame selected + inspector open), presenting (comments/export). Har ek par ye check karo:
  - Kya canvas surface aur chrome ke beech clear depth hierarchy hai?
  - Kya har interactive element ke hover/focus/selected/disabled states hain?
  - Kya koi bhi text contrast fail kar raha hai?
  - Kya shadows/borders consistent scale follow karte hain?

### Step 1 — Tokens pehle (workspace.css)
Aapke existing semantic tokens (`bg-surface`, `border-stroke`, `text-content`, `text-content-muted`, `text-accent`, `bg-state-danger`, `--canvas-backdrop`) ke upar ye canvas-specific tokens add karo:
```css
:root {
  /* Canvas surfaces */
  --canvas-bg: #0b0c0e;
  --canvas-dot: rgba(255, 255, 255, 0.07);
  --canvas-panel: rgba(22, 23, 27, 0.78);
  --canvas-panel-solid: #141518;
  --canvas-raised: #1b1c20;

  /* Lines & depth */
  --canvas-border: rgba(255, 255, 255, 0.08);
  --canvas-border-strong: rgba(255, 255, 255, 0.14);
  --canvas-shadow-1: 0 1px 2px rgba(0, 0, 0, 0.25);
  --canvas-shadow-2: 0 2px 6px rgba(0, 0, 0, 0.25), 0 8px 24px rgba(0, 0, 0, 0.28);
  --canvas-shadow-3: 0 1px 0 rgba(255, 255, 255, 0.05) inset,
    0 12px 32px rgba(0, 0, 0, 0.35), 0 2px 6px rgba(0, 0, 0, 0.25);
  --canvas-glow: 0 0 0 1px color-mix(in srgb, var(--accent) 65%, transparent),
    0 0 28px color-mix(in srgb, var(--accent) 22%, transparent);

  /* Shape & space */
  --radius-chip: 999px;
  --radius-control: 10px;
  --radius-panel: 20px;
  --radius-prompt: 24px;
  --space-1: 4px; --space-2: 8px; --space-3: 12px;
  --space-4: 16px; --space-6: 24px; --space-8: 32px;

  /* Motion */
  --dur-fast: 120ms;
  --dur-med: 180ms;
  --dur-slow: 240ms;
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
```
Light theme me sirf values override karo — component code same rahega. Existing `readableContrast.test.ts` ko naye tokens ke liye extend karo taaki koi bhi muted token AA se neeche na jaaye.

### Step 2 — Canvas surface upgrade
- Dot-grid background + zoom-synced `background-size` + zoom < 0.5 par dots fade.
- 2 soft ambient radial glows (light theme me 0.04–0.06 opacity).
- Frame artboard shadow recipe (Pillar 6) + hover lift.
- Ensure canvas background `--canvas-backdrop` ke saath consistent ho (comments/search overlays ke liye).

### Step 3 — Floating chrome recipes
- **Toolbar:** capsule (radius-full), `padding: 6px`, 36px buttons, 8px gap, hairline dividers, selected tool accent-tinted; bottom-center ya left edge se 16px; `--canvas-shadow-2` + border.
- **Zoom HUD:** bottom-right pill, `- 100% +` + fit button; tabular numerals; zoom % click par menu (already aapke paas zoom options menu hai — usko pill me wrap karo).
- **Inspector / side panel:** floating card (radius 20px, margin 12px, glass fill) ya docked panel with 1px border — dono me padding 12–16px, section gap 20–24px, labels 11px muted, fields 32px height.
- **Prompt / command bar (composer):** agar canvas me prompt bar hai to Stitch-style: radius 24px, glass fill, focus par accent border + glow, placeholder 18–20px light, bottom row me icon buttons (16px) + primary pill button; `aria-label` + tooltips mandatory.

### Step 4 — Selection chrome (tactile feel ka 50%)
- 2px accent outline + 2px offset; corner handles 8px white square/circle with 1px accent ring; rotate handle separate (aapke paas rotation already hai).
- Selection ke saath **dimension badge** (W×H, tabular numerals) — selected frame ke neeche center me, pill, 11px medium, `--canvas-shadow-1`.
- **Snap guides:** 1px dashed accent, alignment par 120ms me appear/disappear; snap hone par handle/badge me halka pulse.
- **Hover (unselected):** 1px white 12% outline + shadow lift, 120ms.
- **Multi-select:** Shift+click (aapke paas already hai) — multiple outlines ek hi accent me, bounding box ke liye dashed outline.

### Step 5 — States & accessibility pass
- Har icon button: default/hover/active/focus-visible/disabled + tooltip + `aria-label`; focus ring `:focus-visible` par 2px accent + 2px offset.
- State layers ke liye ek utility class banao (`state-layer` pseudo-element with `currentColor`/white alpha) taaki colours duplicate na hon.
- Disabled state me pointer events band + `aria-disabled`, opacity 40–45%.
- Keyboard focus order canvas chrome me logical rakho; Esc se selection clear / panel close.
- Colour fields me displayed value accessible name me (aapka existing rule).

### Step 6 — Micro-interactions (priority order)
1. Frame hover lift + select outline/handles/badge.
2. Zoom-to-fit aur zoom buttons smooth animate (320ms).
3. Panel open/close slide+fade (240ms) — backdrop click close.
4. Tool switch pill morph (180ms).
5. Comment pin pop + resolve fade.
6. Toast/save feedback (spinner → check).
7. Voice/listening state (agar AI prompt bar me voice add karte ho) — pulsing ring, reduced motion safe.
- Sab interactions `prefers-reduced-motion: reduce` me instant ya opacity-only ho jaayein; `@media` block global rakho aur tests me verify karo.

### Step 7 — Design-system panel (Stitch jaisa "Design System" card)
Aapke canvas me ek "Design system / Theme" panel add karo (agar nahi hai):
- Header: back chevron + title + edit (pencil) icon button.
- Tabs: `Theme` | `Design.md` — active tab 2px accent underline.
- Theme tab: `Mode` segmented control (Light / Dark with sun/moon icons), colour swatch grid (hex labels, click-to-copy), type scale tiles (`Display / Aa`, `Body / Aa`, `Label / Aa`), component state tiles (primary/secondary button, input, chip).
- `Design.md` tab: token/rule document preview + copy/export button; import se tokens apply ho aur frames update hon.
- Edit → Apply: frames/tokens update, undo history me ek entry; success toast.

### Step 8 — Hero moment (sirf 1–2)
Stitch ka frosted Play overlay ya glowing prompt bar ek "hero moment" hai. Aapke canvas ke liye options:
- **Present / Play mode:** frosted backdrop + crisp play/close control, 240–320ms scale+fade; reduced motion me instant.
- **Export dialog:** subtle glass card + accent focus on primary action.
- **Empty canvas:** ek hi calm illustration/type moment + 3 quick-start actions — clutter nahi.

### Step 9 — Verification
- `npm run typecheck` + targeted vitest (tokens/contrast, motion helpers).
- Playwright screenshots (chromium + webkit, light + dark): empty canvas, selected frame, inspector open, export dialog, reduced-motion run.
- Contrast test (`readableContrast.test.ts`) naye tokens ke saath green.
- Manual: keyboard-only walkthrough, 60fps drag/zoom check, `prefers-reduced-motion` on.

---

## 6. Priority Matrix

| Priority | Item | Impact | Effort |
|---|---|---|---|
| **P0** | Tokens (surface/border/shadow/radius/motion) + contrast check | High | S |
| **P0** | Frame selection chrome: outline + handles + dimension badge + hover lift | High | M |
| **P0** | Icon button state layers + focus-visible + tooltips | High | S |
| **P1** | Floating chrome recipe (toolbar capsule, zoom HUD pill, glass panels) | High | M |
| **P1** | Dot-grid + ambient glow + zoom sync | Medium | S |
| **P1** | Motion pass: zoom-to-fit, panel slide, tool switch, toasts + reduced motion | High | M |
| **P1** | Design system panel (Theme / Design.md tabs, token tiles, Light/Dark) | Medium | L |
| **P2** | Prompt/command bar with focus glow + voice/listening state | Medium | M |
| **P2** | Hero moment (Present/Play overlay, export dialog) | Medium | S |
| **P2** | Comments pin micro-interactions + snap guide pulse | Medium | S |

---

## 7. Anti-patterns (kya avoid karna hai)

- Har jagah accent colour bharna — accent ko selection/focus/CTA tak seemit rakho.
- Dark mode me pure black background + pure white text (harsh); near-black + off-white use karo.
- Har card par bhaari drop shadow — depth ke liye lightness + hairline border kaafi hai.
- Alag-alag durations/easings har component me — motion tokens use karo.
- Shadows/borders ko animated properties ki tarah transition karna (jank) — transform/opacity par focus karo.
- `backdrop-filter` har moving element par — sirf static floating chrome par.
- Reduced motion ko bhoolna — har animation ke saath test karo.
- Random spacing (5px, 7px, 13px) — 4/8px scale se chipko.

---

## 8. Sources

- Google Blog — "Introducing 'vibe design' with Stitch" (18 Mar 2026): https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/
- Stitch product + docs: https://stitch.withgoogle.com/ · https://stitch.withgoogle.com/docs/design-md/overview/
- Stitch official visuals (hero + canvas/prompt bar/voice/play screenshots from the Google blog assets).
- Material 3 Expressive — "Start building with Material 3 Expressive" (13 May 2025, updated Dec 2026): https://m3.material.io/blog/building-with-m3-expressive
- DESIGN.md format breakdown (token YAML + 8 prose sections, CLI lint/diff/export): CSDN deep-dive, https://blog.csdn.net/wenxin77wx/article/details/162349149
- Feature/review coverage: CSDN Stitch deep-dive (https://blog.csdn.net/weixin_45092204/article/details/159312782), Zhihu five-upgrades analysis (https://zhuanlan.zhihu.com/p/2018611653256716383).
