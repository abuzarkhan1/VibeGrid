import { useQuietSignature } from "../../themes/signature/effects";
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

const MAX_BACKING_PIXELS = 1_200_000;
const CELL = 3;
const INTERACTIVE_SELECTOR =
  "a,button,input,textarea,select,label,[contenteditable='true'],[role='button'],[role='combobox'],[role='menuitem'],[role='option'],[role='textbox'],[role='dialog'],[role='menu'],[role='listbox'],[data-composer-box]";
const CLICK_SLOP_PX = 4;

const IDLE_FRAME_MS = 1000 / 24;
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

const inkScheme = () => isGlassTheme() ? "glass" : isLightScheme() ? "light" : "dark";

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

function themeInk(ascii: boolean): {
  gradient: boolean;
  faint: Rgb;
  bright: Rgb;
  accent: Rgb;
  highlight: Rgb;
  halftone: { rgb: string; ink: number; lit: number }[];
} {
  const content = probeColor("--color-content", [0.94, 0.94, 0.94]);
  const background = probeColor("--color-background-base", [0.09, 0.1, 0.11]);
  const paper = ascii && isLightScheme();
  const gradient = ascii && !paper && document.documentElement.hasAttribute("data-home-gradient");
  const accent: Rgb = paper ? [20 / 255, 56 / 255, 156 / 255] : probeColor(gradient ? "--sky-center" : "--color-accent", content);
  const tone = (amount: number) =>
    rgbChannels(mixRgb(background, accent, amount));
  return {
    gradient,
    faint: paper ? accent : gradient ? probeColor("--sky-left", accent) : mixRgb(background, accent, 0.28),
    bright: paper ? accent : gradient ? probeColor("--sky-right", accent) : mixRgb(background, accent, 0.68),
    accent,
    highlight: paper ? [0.08, 0.14, 0.40] : mixRgb(accent, [1, 1, 1], ASCII_RIPPLE_HIGHLIGHT_MIX),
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
  const quiet = useQuietSignature();
  const { texture, motion, fieldDensity, lightGradientIntensity } = useWorkspaceStyle();
  const frost = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );
  const scheme = useSyncExternalStore(subscribeScheme, inkScheme, () => "glass");
  const ascii = scheme !== "glass";
  if (scheme === "light" && !lightGradientIntensity) return null;
  if (quiet || motion === "reduced" || texture || (frost && !ascii)) return null;
  return <InteractiveInk ascii={ascii} density={fieldDensity / 100} />;
}

function InteractiveInk({
  ascii,
  density,
}: {
  ascii: boolean;
  density: number;
}) {
  const { darkGradient, gradientIntensity } = useWorkspaceStyle();
  const paletteChanged = useRef<() => void>(() => {});
  const gradientEnabled = gradientIntensity > 0;
  useEffect(() => {
    if (ascii) paletteChanged.current();
  }, [darkGradient, gradientEnabled, ascii]);
  const containerRef = useRef<HTMLDivElement>(null);
  const densityRef = useRef(density);
  densityRef.current = density;
  const repaintRef = useRef<() => void>(() => {});
  useEffect(() => {
    repaintRef.current();
  }, [density]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // EXTERNAL(HTMLCanvasElement): Per the HTML Canvas spec, a `<canvas>` element is
    // permanently bound to the first context type requested on it, so a reused node with a 2D
    // context blocks creating a WebGL2 context.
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
    let windowFocused =
      typeof document !== "undefined" ? document.hasFocus() : true;
    let press: { id: number; x: number; y: number } | null = null;

    let shader: AsciiShaderRenderer | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    const stage = container.parentElement?.querySelector(".landing-stage");
    let ink = themeInk(ascii);
    const createField = () =>
      ascii ? new AsciiField(rgbCss(ink.accent)) : new InkFieldSim();
    let sim: AsciiField | InkFieldSim | null = null;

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
      if (!shader || contextLost) return;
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
        gradient: ink.gradient,
        faint: ink.faint,
        bright: ink.bright,
        accent: ink.accent,
        highlight: ink.highlight,
      });
    };

    const clear = () => {
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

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
        const welcome = container.parentElement
          ?.querySelector(".landing-welcome")
          ?.getBoundingClientRect();
        const welcomeRect =
          welcome && welcome.width > 2 && welcome.height > 2 ? welcome : null;
        const stageBottom = stage?.getBoundingClientRect().bottom;
        const footerHeight =
          stageBottom === undefined
            ? undefined
            : Math.max(0, rect.bottom - stageBottom) * ratio;
        const clearZone: AsciiClearZone | undefined =
          welcomeRect || footerHeight !== undefined
            ? {
                centerX: welcomeRect
                  ? (welcomeRect.left + welcomeRect.width / 2 - rect.left) * ratio
                  : width * 0.5,
                centerY: welcomeRect
                  ? (rect.bottom - (welcomeRect.top + welcomeRect.height / 2)) * ratio
                  : height * 0.5,
                radiusX: welcomeRect
                  ? (welcomeRect.width / 2 + 150) * ratio
                  : Math.max(1, Math.min(400, rect.width * 0.44) * ratio),
                radiusY: welcomeRect
                  ? (welcomeRect.height / 2 + 104) * ratio
                  : Math.max(1, Math.min(190, rect.height * 0.34) * ratio),
                footerHeight,
              }
            : undefined;
        shader.resize(width, height, ratio, rect.width, rect.height, clearZone);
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
      if (reduce || document.hidden || contextLost) return;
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
        if (!windowFocused && document.hasFocus()) windowFocused = true;
        if (ripples.length > 0) {
          const nowMs = performance.now();
          ripples = ripples.filter(
            (ripple) => nowMs - ripple.startMs < ASCII_RIPPLE_LIFETIME_MS,
          );
        }
        const active = ripples.length > 0;
        if (!windowFocused && !active) {
          paintShader();
          retryId = window.setTimeout(() => {
            retryId = 0;
            tick(performance.now());
          }, 250);
          return;
        }
        const interval = active ? 0 : IDLE_FRAME_MS;
        const elapsed = now - lastPaint;
        if (elapsed >= interval - 0.5) {
          paintShader();
          lastPaint =
            interval > 0 && elapsed < 2 * interval ? lastPaint + interval : now;
        }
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
      if (reduce || document.hidden || contextLost) return;
      if (frameId !== 0) return;
      if (retryId !== 0) {
        window.clearTimeout(retryId);
        retryId = 0;
      }
      frameId = requestAnimationFrame(tick);
    };

    const host = container.parentElement ?? container;
    const onPointerMove = (event: PointerEvent) => {
      if (reduce || !event.isPrimary) return;
      windowFocused = true;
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
    const onWindowBlur = () => {
      windowFocused = false;
    };
    const onWindowFocus = () => {
      windowFocused = true;
      lastFrame = 0;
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
      if (reduce && !shader) return;
      layout();
      if (reduce) paintShader();
      else wake();
    });
    resizeObserver.observe(container);
    if (ascii && stage) resizeObserver.observe(stage);
    const welcome = container.parentElement?.querySelector(".landing-welcome");
    if (ascii && welcome) resizeObserver.observe(welcome);

    const onVisibility = () => {
      if (document.hidden) return;
      if (!shader && ascii && sim instanceof AsciiField && sim.quiet())
        sim.begin();
      wake();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onSchemeChange = () => {
      ink = themeInk(ascii);
      if (shader) {
        if (reduce) paintShader();
        else wake();
        return;
      }
      if (sim instanceof AsciiField) sim.setAccent(rgbCss(ink.accent));
      if (!reduce) wake();
    };
    paletteChanged.current = onSchemeChange;
    window.addEventListener(SCHEME_CHANGE_EVENT, onSchemeChange);
    window.addEventListener(ACCENT_COLOR_CHANGE_EVENT, onSchemeChange);

    const onContextLost = (event: Event) => {
      if (!ascii) return;
      event.preventDefault();
      contextLost = true;
      if (frameId !== 0) cancelAnimationFrame(frameId);
      frameId = 0;
      if (retryId !== 0) window.clearTimeout(retryId);
      retryId = 0;
    };
    const onContextRestored = () => {
      if (!ascii) return;
      contextLost = false;
      shader?.dispose();
      shader = AsciiShaderRenderer.create(canvas);
      ctx = shader ? null : canvas.getContext("2d");
      if (!shader) return;
      ink = themeInk(ascii);
      if (reduce) {
        shaderTime = 0.6;
        reveal = 1;
        layout();
        paintShader();
      } else {
        layout();
        wake();
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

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

    const init = () => {
      initId = 0;
      if (disposed) return;
      shader = ascii ? AsciiShaderRenderer.create(canvas) : null;
      ctx = shader ? null : canvas.getContext("2d");
      if (!shader && !ctx) return;
      sim = shader ? null : createField();
      if (shader) {
        ink = themeInk(ascii);
        if (reduce) {
          shaderTime = 0.6;
          reveal = 1;
          layout();
          paintShader();
        } else {
          if (!windowFocused) reveal = 1;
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
      paletteChanged.current = () => {};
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
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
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
