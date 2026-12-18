import { useWorkspaceStyle } from "../../settings/model/workspaceStyle";
import { ARRIVAL_SECONDS, AsciiField } from "../model/asciiField";
import {
  AsciiShaderRenderer,
  REVEAL_SECONDS,
  type AsciiClearZone,
  type Rgb,
} from "../model/asciiShader";
import {
  ASCII_RIPPLE_HIGHLIGHT_MIX,
  ASCII_RIPPLE_LIFETIME_MS,
  MAX_ASCII_RIPPLES,
  type AsciiRipple,
} from "../model/asciiRipple";
import {
  ACCENT_COLOR_CHANGE_EVENT,
  SCHEME_CHANGE_EVENT,
  isGlassTheme,
  isLightScheme,
  loadComposerFrost,
  subscribeComposerFrost,
  COMPOSER_FROST_DEFAULT,
} from "../../settings/model/appearance";

import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  CHARGE,
  FIELD,
  InkFieldSim,
  LIGHT_ALPHA_BOOST,
  inked,
  rippleBand,
  rippleFront,
  sampleField,
} from "../model/inkField";

// One full-size RGBA backing store, bounded even on Retina/4K displays.
const MAX_BACKING_PIXELS = 4_000_000;
// Side of a halftone cell; the field is sampled every 3px behind it.
const CELL = 3;
// Clicks on controls and text keep their own meaning and do not ripple.
const INTERACTIVE_SELECTOR =
  "a,button,input,textarea,select,label,[contenteditable='true'],[role='button'],[role='combobox'],[role='menuitem'],[role='option'],[role='textbox'],[role='dialog'],[role='menu'],[role='listbox'],[data-composer-box]";
// A press that travels farther than this is a drag (e.g. selecting text), not a click.
const CLICK_SLOP_PX = 4;

// Idle drift is paced to ~60fps (every tick on 60Hz, every other on 120Hz);
// click ripples paint every frame. A window that lost focus drops to a slow
// trickle instead of stopping, so the field can never sit parked on its blank
// first frame if a focus event is missed.
const IDLE_FRAME_MS = 1000 / 60 - 2;
const UNFOCUSED_FRAME_MS = 250;
// How often the canvas re-checks whether it is still visible; the probe costs
// a style recalc, so it does not belong in the per-frame path. Kept short so a
// hidden landing stops painting within a couple of frames.
const VISIBILITY_CHECK_MS = 120;

function rgbChannels(color: Rgb): string {
  return `${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)}`;
}

const isInteractive = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest(INTERACTIVE_SELECTOR);

function subscribeScheme(change: () => void) {
  window.addEventListener(SCHEME_CHANGE_EVENT, change);
  return () => window.removeEventListener(SCHEME_CHANGE_EVENT, change);
}

const darkWorkspace = () => !isLightScheme() && !isGlassTheme();

/** Reads a themed CSS colour as 0..1 RGB through a probe element. */
function probeColor(variable: string, fallback: Rgb): Rgb {
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;color:var(${variable})`;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const match = computed.match(/rgba?\(([^)]+)\)/);
  if (!match) return fallback;
  const parts = match[1].split(/[,\s/]+/).map(Number);
  if (parts.length < 3 || parts.some((value) => !Number.isFinite(value)))
    return fallback;
  return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Faint, bright and halftone colours that follow the active accent and theme. */
function themeInk(): {
  faint: Rgb;
  bright: Rgb;
  accent: Rgb;
  highlight: Rgb;
  halftone: { rgb: string; ink: number; lit: number }[];
} {
  const content = probeColor("--color-content", [0.94, 0.94, 0.94]);
  const background = probeColor("--color-background-base", [0.09, 0.1, 0.11]);
  // --color-accent is remapped to --user-accent-color when the user picks an
  // accent in Settings, so the field always follows the chosen colour.
  const accent = probeColor("--color-accent", content);
  const tone = (amount: number) =>
    rgbChannels(mixRgb(background, accent, amount));
  return {
    faint: mixRgb(background, accent, 0.28),
    // Never full white: the field stays a quiet texture behind the copy.
    bright: mixRgb(background, accent, 0.68),
    accent,
    // A click ripple's crest mixes the ink toward white by the same amount as
    // the reference backdrop ripple.
    highlight: mixRgb(accent, [1, 1, 1], ASCII_RIPPLE_HIGHLIGHT_MIX),
    halftone: [
      { rgb: tone(0.34), ink: 0.14, lit: 0.18 },
      { rgb: tone(0.6), ink: 0.18, lit: 0.24 },
      { rgb: rgbChannels(accent), ink: 0.24, lit: 0.3 },
    ],
  };
}

function rgbCss(color: Rgb): string {
  return `rgb(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)})`;
}

export function InkFieldBackground() {
  const { texture, motion, fieldDensity } = useWorkspaceStyle();
  const frost = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );
  const ascii = useSyncExternalStore(
    subscribeScheme,
    darkWorkspace,
    () => false,
  );
  if (motion === "reduced" || texture || (frost && !ascii)) return null;
  return <InteractiveInk ascii={ascii} density={fieldDensity / 100} />;
}

function InteractiveInk({ ascii, density }: { ascii: boolean; density: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const densityRef = useRef(density);
  densityRef.current = density;
  // Lets a style change repaint the shader even when reduced motion has parked
  // the loop on a single still frame.
  const repaintRef = useRef<() => void>(() => {});
  useEffect(() => {
    repaintRef.current();
  }, [density]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // The effect owns its canvas: a canvas keeps the first context it is given,
    // and a React-reused node can still hold a 2D context that would block
    // WebGL2 (e.g. after a hot reload or a theme switch).
    const canvas = document.createElement("canvas");
    canvas.className = "size-full";
    container.appendChild(canvas);

    const motionQuery = window.matchMedia(
      ascii
        ? "(prefers-reduced-motion: reduce), (forced-colors: active), (prefers-contrast: more)"
        : "(prefers-reduced-motion: reduce)",
    );
    let reduce = motionQuery.matches;
    let frameId = 0;
    let retryId = 0;
    let introId = 0;
    let initId = 0;
    let disposed = false;
    let greeted = false;
    let lastFrame = 0;
    let lastPaint = 0;
    let lastVisibilityCheck = 0;
    let windowFocused = true;
    let press: { id: number; x: number; y: number } | null = null;

    // Dark theme runs the WebGL2 ASCII shader field. Without WebGL2 it falls
    // back to the 2D constellation, and glass keeps the halftone ink field.
    // The renderer is created after the landing's first paint (see init), so
    // shader compilation and the first draw never stall startup.
    let shader: AsciiShaderRenderer | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let ink = themeInk();
    const createField = () =>
      ascii ? new AsciiField(rgbCss(ink.accent)) : new InkFieldSim();
    let sim: AsciiField | InkFieldSim | null = null;

    // Shader state: click ripples (CSS pixels, top-left origin), drift time and reveal.
    let ripples: {
      x: number;
      y: number;
      startMs: number;
      phaseA: number;
      phaseB: number;
    }[] = [];
    let shaderTime = 0;
    let reveal = 0;

    const drawShader = (revealValue: number) => {
      if (!shader) return;
      const rawDensity = densityRef.current;
      const nowMs = performance.now();
      const activeRipples: AsciiRipple[] = [];
      for (const ripple of ripples) {
        const ageMs = nowMs - ripple.startMs;
        if (ageMs < 0 || ageMs >= ASCII_RIPPLE_LIFETIME_MS) continue;
        activeRipples.push({
          x: ripple.x,
          y: ripple.y,
          ageMs,
          phaseA: ripple.phaseA,
          phaseB: ripple.phaseB,
        });
      }
      shader.draw({
        time: shaderTime,
        reveal: revealValue,
        ripples: activeRipples,
        density: Number.isFinite(rawDensity)
          ? Math.min(1, Math.max(0, rawDensity))
          : 0.5,
        faint: ink.faint,
        bright: ink.bright,
        accent: ink.accent,
        highlight: ink.highlight,
      });
    };

    const clear = () => {
      if (shader) {
        drawShader(0);
        return;
      }
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    // Claude's mark decodes in as a constellation once the landing has settled:
    // a band sweeps the field, scrambling glyphs under it before they lock on.
    // It is skipped when the field is too small or motion is reduced.
    const scheduleIntro = () => {
      if (shader || greeted || !ascii || reduce || introId !== 0) return;
      if (!(sim instanceof AsciiField) || sim.width < 2) return;
      const field = sim;
      greeted = true;
      introId = window.setTimeout(() => {
        introId = 0;
        if (reduce) return;
        field.decode(ARRIVAL_SECONDS);
        wake();
      }, 320);
    };

    const layout = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = window.devicePixelRatio || 1;
      const ratio = Math.min(
        dpr,
        Math.sqrt(MAX_BACKING_PIXELS / (rect.width * rect.height)),
      );
      const width = Math.round(rect.width * ratio);
      const height = Math.round(rect.height * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (shader) {
        // Clear an ellipse around the landing copy itself, so the field opens
        // up around whatever the heading and project picker currently occupy.
        const welcome = container.parentElement
          ?.querySelector(".landing-welcome")
          ?.getBoundingClientRect();
        const clearZone: AsciiClearZone | undefined =
          welcome && welcome.width > 2 && welcome.height > 2
            ? {
                centerX: (welcome.left + welcome.width / 2 - rect.left) * ratio,
                centerY:
                  (rect.bottom - (welcome.top + welcome.height / 2)) * ratio,
                radiusX: (welcome.width / 2 + 150) * ratio,
                radiusY: (welcome.height / 2 + 140) * ratio,
              }
            : undefined;
        shader.resize(
          width,
          height,
          ratio,
          rect.width,
          rect.height,
          clearZone,
        );
        return;
      }
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      sim?.resize(rect.width, rect.height);
      if (ascii) {
        const welcome = container.parentElement
          ?.querySelector(".landing-welcome")
          ?.getBoundingClientRect();
        canvas.style.maskImage = welcome
          ? `radial-gradient(ellipse ${welcome.width * 0.78 + 38}px ${welcome.height + 34}px at 50% ${welcome.top - rect.top + welcome.height / 2}px, transparent 53%, black 100%)`
          : "";
      }
      scheduleIntro();
    };

    const paintShader = () => {
      drawShader(reveal);
    };
    repaintRef.current = paintShader;

    const paint = () => {
      if (shader) {
        paintShader();
        return;
      }
      if (!ctx || !sim) return;
      if (sim instanceof AsciiField) return sim.paint(ctx);
      const light = document.documentElement.classList.contains("theme-light");
      const boost = light ? LIGHT_ALPHA_BOOST : 1;
      const glowRgb = rgbChannels(ink.accent);
      const inkFill = ink.halftone.map(
        (color) => `rgba(${color.rgb},${color.ink * boost})`,
      );
      const litFill = ink.halftone.map(
        (color) => `rgba(${color.rgb},${color.lit * boost})`,
      );
      ctx.clearRect(0, 0, sim.width, sim.height);
      if (sim.quiet()) return;

      const rings: {
        x: number;
        y: number;
        radius: number;
        band: number;
        amp: number;
      }[] = [];
      for (const ripple of sim.ripples) {
        const front = rippleFront(ripple);
        if (front) {
          rings.push({
            x: ripple.x,
            y: ripple.y,
            radius: front[0],
            band: rippleBand(ripple),
            amp: front[1],
          });
        }
      }
      // A faint, soft underglow gives each expanding ring depth while the
      // halftone remains the visible texture above it.
      for (const ring of rings) {
        if (ring.radius < 1 || ring.amp < 0.01) continue;
        const inner = Math.max(0, ring.radius - ring.band * 2);
        const outer = ring.radius + ring.band * 2;
        const glow = ctx.createRadialGradient(
          ring.x,
          ring.y,
          inner,
          ring.x,
          ring.y,
          outer,
        );
        const alpha = ring.amp * (light ? 0.025 : 0.045);
        glow.addColorStop(0, `rgba(${glowRgb},0)`);
        glow.addColorStop(0.5, `rgba(${glowRgb},${alpha})`);
        glow.addColorStop(1, `rgba(${glowRgb},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(ring.x - outer, ring.y - outer, outer * 2, outer * 2);
      }
      const press = sim.press;
      const orb = press
        ? {
            x: press.x,
            y: press.y,
            radius:
              4 +
              14 * Math.min(press.held / CHARGE, 1) +
              Math.sin(sim.time * 9) * 1.5,
            amp: 0.4 + 0.5 * Math.min(press.held / CHARGE, 1),
          }
        : null;

      if (orb) {
        const r = orb.radius * 1.4;
        const alpha = 0.08 * orb.amp * (light ? 0.4 : 1);
        const glow = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, r);
        glow.addColorStop(0, `rgba(${glowRgb},${alpha})`);
        glow.addColorStop(0.55, `rgba(${glowRgb},${alpha * 0.45})`);
        glow.addColorStop(1, `rgba(${glowRgb},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(orb.x - r, orb.y - r, r * 2, r * 2);
      }

      const cols = Math.floor(sim.width / CELL);
      const rows = Math.floor(sim.height / CELL);
      for (let row = 0; row < rows; row += 1) {
        let runStart = -1;
        let runFill: string | null = null;
        for (let col = 0; col <= cols; col += 1) {
          let fill: string | null = null;
          if (col < cols) {
            const x = (col + 0.5) * CELL;
            const y = (row + 0.5) * CELL;
            const tone = sampleField(
              sim.ink,
              sim.cols,
              sim.rows,
              x / FIELD - 0.5,
              y / FIELD - 0.5,
            );
            let lit = 0;
            for (const ring of rings) {
              const off = Math.hypot(x - ring.x, y - ring.y) - ring.radius;
              if (Math.abs(off) < ring.band * 2.5) {
                lit = Math.max(
                  lit,
                  Math.exp(-((off / ring.band) ** 2)) * ring.amp,
                );
              }
            }
            if (orb) {
              const d = Math.hypot(x - orb.x, y - orb.y);
              if (d < orb.radius) {
                lit = Math.max(lit, Math.sqrt(1 - d / orb.radius) * orb.amp);
              }
            }
            // Coverage stays sparse, so the halftone never fills in solid.
            if (lit > tone && inked(col, row, lit * 0.5)) {
              fill = litFill[Math.min(Math.floor(lit * 3), 2)];
            } else if (inked(col, row, tone * 0.55)) {
              fill = inkFill[Math.min(Math.floor(tone * 3), 2)];
            }
          }
          if (fill !== runFill) {
            if (runFill) {
              ctx.fillStyle = runFill;
              ctx.fillRect(
                runStart * CELL,
                row * CELL,
                (col - runStart) * CELL,
                CELL,
              );
            }
            runFill = fill;
            runStart = col;
          }
        }
      }
    };

    const stepShader = (dt: number) => {
      shaderTime += dt;
      reveal = Math.min(1, reveal + dt / REVEAL_SECONDS);
    };

    const tick = (now: number) => {
      frameId = 0;
      if (reduce || document.hidden) return;
      // Retained chat owners can be parked under an invisible ancestor. The
      // probe forces a style recalc, so poll it instead of paying every frame.
      if (now - lastVisibilityCheck >= VISIBILITY_CHECK_MS) {
        lastVisibilityCheck = now;
        if (
          !container.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          })
        ) {
          retryId = window.setTimeout(() => {
            retryId = 0;
            tick(performance.now());
          }, 1000);
          return;
        }
      }
      const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
      lastFrame = now;
      if (shader) {
        stepShader(dt);
        // A missed focus event heals itself as soon as the window is key again.
        if (!windowFocused && document.hasFocus()) windowFocused = true;
        if (ripples.length > 0) {
          const nowMs = performance.now();
          ripples = ripples.filter(
            (ripple) => nowMs - ripple.startMs < ASCII_RIPPLE_LIFETIME_MS,
          );
        }
        // Ripple work paints every frame; the drift is paced to ~60fps (one
        // paint per tick on 60Hz, every other tick on 120Hz), and an
        // unfocused window drops to a slow trickle instead of stopping.
        const active = ripples.length > 0;
        const interval = active
          ? 0
          : windowFocused
            ? IDLE_FRAME_MS
            : UNFOCUSED_FRAME_MS;
        if (now - lastPaint >= interval) {
          paintShader();
          lastPaint = now;
        }
        // The field drifts continuously while the landing is on screen.
        frameId = requestAnimationFrame(tick);
        return;
      }
      sim?.step(dt);
      paint();
      if (sim && !sim.quiet()) {
        frameId = requestAnimationFrame(tick);
      } else {
        lastFrame = 0;
        if (ctx) ctx.clearRect(0, 0, sim?.width ?? 0, sim?.height ?? 0);
      }
    };

    const wake = () => {
      if (reduce || document.hidden) return;
      if (frameId !== 0) return;
      if (retryId !== 0) {
        window.clearTimeout(retryId);
        retryId = 0;
      }
      frameId = requestAnimationFrame(tick);
    };

    // Listen on the landing itself: its heading and composer sit above the canvas.
    const host = container.parentElement ?? container;
    const onPointerMove = (event: PointerEvent) => {
      if (reduce || !event.isPrimary) return;
      // Pointer activity proves the window is in use, even if focus was missed.
      windowFocused = true;
      // The ASCII field reacts to clicks only; hovering never stirs it.
      if (shader || ascii) return;
      if (isInteractive(event.target)) {
        sim?.left();
        return;
      }
      const rect = container.getBoundingClientRect();
      const woke = sim?.moved(
        event.clientX - rect.left,
        event.clientY - rect.top,
        performance.now() / 1000,
      );
      if (woke) wake();
    };
    const onPointerDown = (event: PointerEvent) => {
      press = null;
      if (reduce || event.button !== 0 || !event.isPrimary) return;
      windowFocused = true;
      if (isInteractive(event.target)) return;
      const rect = container.getBoundingClientRect();
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      if (shader) return;
      sim?.pressed(event.clientX - rect.left, event.clientY - rect.top);
      wake();
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      if (!start || start.id !== event.pointerId) return;
      if (shader) {
        if (
          Math.hypot(event.clientX - start.x, event.clientY - start.y) >
          CLICK_SLOP_PX
        ) {
          return;
        }
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) return;
        const rect = container.getBoundingClientRect();
        ripples.push({
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
          startMs: performance.now(),
          phaseA: Math.random() * Math.PI * 2,
          phaseB: Math.random() * Math.PI * 2,
        });
        if (ripples.length > MAX_ASCII_RIPPLES) ripples.shift();
        wake();
        return;
      }
      if (!sim?.press) return;
      if (
        Math.hypot(event.clientX - start.x, event.clientY - start.y) >
        CLICK_SLOP_PX
      ) {
        sim.press = null;
        wake();
        return;
      }
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        sim.press = null;
        wake();
        return;
      }
      sim.released();
      wake();
      wake();
    };
    const cancelPress = () => {
      press = null;
      if (shader) return;
      if (sim) sim.press = null;
    };
    const onPointerLeave = () => {
      if (shader) return;
      sim?.left();
    };
    // A backgrounded window drops the drift to a slow trickle until it returns.
    const onWindowBlur = () => {
      windowFocused = false;
    };
    const onWindowFocus = () => {
      windowFocused = true;
      wake();
    };
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pointercancel", cancelPress);
    host.addEventListener("pointermove", onPointerMove, { passive: true });
    host.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    host.addEventListener("pointerleave", onPointerLeave, { passive: true });

    const resizeObserver = new ResizeObserver(() => {
      if (reduce) return;
      layout();
      wake();
    });
    resizeObserver.observe(container);
    const stage = container.parentElement?.querySelector(".landing-stage");
    if (ascii && stage) resizeObserver.observe(stage);
    const welcome = container.parentElement?.querySelector(".landing-welcome");
    if (ascii && welcome) resizeObserver.observe(welcome);

    const onVisibility = () => {
      if (document.hidden) return;
      // Returning to the window blooms the constellation back in.
      if (!shader && ascii && sim instanceof AsciiField && sim.quiet())
        sim.begin();
      wake();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onSchemeChange = () => {
      ink = themeInk();
      if (shader) {
        if (reduce) paintShader();
        else wake();
        return;
      }
      if (sim instanceof AsciiField) sim.setAccent(rgbCss(ink.accent));
      if (!reduce) wake();
    };
    window.addEventListener(SCHEME_CHANGE_EVENT, onSchemeChange);
    window.addEventListener(ACCENT_COLOR_CHANGE_EVENT, onSchemeChange);

    const onMotionChange = () => {
      reduce = motionQuery.matches;
      if (!shader && !ctx) return;
      if (frameId !== 0) cancelAnimationFrame(frameId);
      frameId = 0;
      if (retryId !== 0) window.clearTimeout(retryId);
      retryId = 0;
      if (introId !== 0) window.clearTimeout(introId);
      introId = 0;
      greeted = false;
      press = null;
      if (shader) {
        ripples = [];
        if (reduce) {
          // Reduced motion holds one still frame of the field.
          shaderTime = 0.6;
          reveal = 1;
          layout();
          paintShader();
        } else {
          shaderTime = 0;
          reveal = 0;
          layout();
          wake();
        }
        return;
      }
      sim = createField();
      clear();
      if (!reduce) {
        layout();
        wake();
      }
    };
    motionQuery.addEventListener("change", onMotionChange);

    // Build the renderer and paint the first frame one task after mount, once
    // the landing has had its first paint. Compiling the shaders, allocating
    // the canvas backing store and the first draw then cost nothing at startup.
    const init = () => {
      initId = 0;
      if (disposed) return;
      shader = ascii ? AsciiShaderRenderer.create(canvas) : null;
      ctx = shader ? null : canvas.getContext("2d");
      if (!shader && !ctx) return;
      sim = shader ? null : createField();
      if (shader) {
        ink = themeInk();
        if (reduce) {
          shaderTime = 0.6;
          reveal = 1;
          layout();
          paintShader();
        } else {
          layout();
          wake();
        }
        return;
      }
      if (!reduce) {
        layout();
        wake();
      }
    };
    initId = window.setTimeout(init, 0);

    return () => {
      disposed = true;
      repaintRef.current = () => {};
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pointercancel", cancelPress);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener(SCHEME_CHANGE_EVENT, onSchemeChange);
      window.removeEventListener(ACCENT_COLOR_CHANGE_EVENT, onSchemeChange);
      resizeObserver.disconnect();
      motionQuery.removeEventListener("change", onMotionChange);
      document.removeEventListener("visibilitychange", onVisibility);
      if (frameId !== 0) cancelAnimationFrame(frameId);
      if (retryId !== 0) window.clearTimeout(retryId);
      if (introId !== 0) window.clearTimeout(introId);
      if (initId !== 0) window.clearTimeout(initId);
      shader?.dispose();
      canvas.remove();
    };
  }, [ascii]);

  return (
    <div
      ref={containerRef}
      data-ink-field={ascii ? "ascii" : "ink"}
      aria-hidden="true"
      className="ink-field-background pointer-events-none absolute inset-0 overflow-hidden"
    />
  );
}
