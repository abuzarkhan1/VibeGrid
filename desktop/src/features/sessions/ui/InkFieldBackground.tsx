import { useWorkspaceStyle } from "../../settings/model/workspaceStyle";
import { AsciiField } from "../model/asciiField";
import {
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
  SPINNER_INK,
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

const PINK = "228,127,166";

function hexRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `${(value >> 16) & 0xff},${(value >> 8) & 0xff},${value & 0xff}`;
}

const INK_COLORS = SPINNER_INK.map((color) => ({
  rgb: hexRgb(color.hex),
  ink: color.ink,
  lit: color.lit,
}));

const isInteractive = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest(INTERACTIVE_SELECTOR);

function subscribeScheme(change: () => void) {
  window.addEventListener(SCHEME_CHANGE_EVENT, change);
  return () => window.removeEventListener(SCHEME_CHANGE_EVENT, change);
}

const darkWorkspace = () => !isLightScheme() && !isGlassTheme();

export function InkFieldBackground() {
  const { texture, motion } = useWorkspaceStyle();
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
  return <InteractiveInk ascii={ascii} />;
}

function InteractiveInk({ ascii }: { ascii: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!container || !canvas || !ctx) return;

    const motionQuery = window.matchMedia(
      ascii
        ? "(prefers-reduced-motion: reduce), (forced-colors: active), (prefers-contrast: more)"
        : "(prefers-reduced-motion: reduce)",
    );
    const createField = () => (ascii ? new AsciiField() : new InkFieldSim());
    let sim = createField();
    let reduce = motionQuery.matches;
    let frameId = 0;
    let retryId = 0;
    let lastFrame = 0;
    let press: { id: number; x: number; y: number } | null = null;

    const clear = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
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
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      sim.resize(rect.width, rect.height);
      if (ascii) {
        const welcome = container.parentElement
          ?.querySelector(".landing-welcome")
          ?.getBoundingClientRect();
        canvas.style.maskImage = welcome
          ? `radial-gradient(ellipse ${welcome.width * 0.78 + 38}px ${welcome.height + 34}px at 50% ${welcome.top - rect.top + welcome.height / 2}px, transparent 53%, black 100%)`
          : "";
      }
    };

    const paint = () => {
      if (sim instanceof AsciiField) return sim.paint(ctx);
      const light = document.documentElement.classList.contains("theme-light");
      const boost = light ? LIGHT_ALPHA_BOOST : 1;
      const inkFill = INK_COLORS.map(
        (color) => `rgba(${color.rgb},${color.ink * boost})`,
      );
      const litFill = INK_COLORS.map(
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
        glow.addColorStop(0, `rgba(${PINK},0)`);
        glow.addColorStop(0.5, `rgba(${PINK},${alpha})`);
        glow.addColorStop(1, `rgba(${PINK},0)`);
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
        glow.addColorStop(0, `rgba(${PINK},${alpha})`);
        glow.addColorStop(0.55, `rgba(${PINK},${alpha * 0.45})`);
        glow.addColorStop(1, `rgba(${PINK},0)`);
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

    const tick = (now: number) => {
      frameId = 0;
      if (reduce || document.hidden) return;
      // Retained chat owners can be parked under an invisible ancestor.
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
      const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
      lastFrame = now;
      sim.step(dt);
      paint();
      if (!sim.quiet()) {
        frameId = requestAnimationFrame(tick);
      } else {
        lastFrame = 0;
        ctx.clearRect(0, 0, sim.width, sim.height);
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
      if (isInteractive(event.target) || (ascii && event.buttons !== 0)) {
        sim.left();
        return;
      }
      const rect = container.getBoundingClientRect();
      const woke = sim.moved(
        event.clientX - rect.left,
        event.clientY - rect.top,
        performance.now() / 1000,
      );
      if (woke) wake();
    };
    const onPointerDown = (event: PointerEvent) => {
      press = null;
      if (reduce || event.button !== 0 || !event.isPrimary) return;
      if (isInteractive(event.target)) return;
      const rect = container.getBoundingClientRect();
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      sim.pressed(event.clientX - rect.left, event.clientY - rect.top);
      wake();
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      if (!start || start.id !== event.pointerId || !sim.press) return;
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
      sim.press = null;
    };
    const onPointerLeave = () => {
      sim.left();
    };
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

    const onVisibility = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onMotionChange = () => {
      reduce = motionQuery.matches;
      if (frameId !== 0) cancelAnimationFrame(frameId);
      frameId = 0;
      if (retryId !== 0) window.clearTimeout(retryId);
      retryId = 0;
      press = null;
      sim = createField();
      clear();
      if (!reduce) {
        layout();
        wake();
      }
    };
    motionQuery.addEventListener("change", onMotionChange);

    if (!reduce) {
      layout();
      wake();
    }

    return () => {
      window.removeEventListener("pointercancel", cancelPress);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointerleave", onPointerLeave);
      resizeObserver.disconnect();
      motionQuery.removeEventListener("change", onMotionChange);
      document.removeEventListener("visibilitychange", onVisibility);
      if (frameId !== 0) cancelAnimationFrame(frameId);
      if (retryId !== 0) window.clearTimeout(retryId);
    };
  }, [ascii]);

  return (
    <div
      ref={containerRef}
      data-ink-field={ascii ? "ascii" : "ink"}
      aria-hidden="true"
      className="ink-field-background pointer-events-none absolute inset-0 overflow-hidden"
    >
      <canvas ref={canvasRef} className="size-full" />
    </div>
  );
}
