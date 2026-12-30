import { useEffect, useRef } from "react";
import {
  ambientMotionActive,
  subscribeAmbientMotion,
} from "../../shared/lib/ambientMotion";
import { useWorkspaceStyle } from "../settings/model/workspaceStyle";
import type { Theme, Mode } from "./theme";

export function Wallpaper({
  theme,
  mode,
  view,
  still = false,
}: {
  theme: Theme;
  mode: Mode;
  view: "home" | "chat";
  still?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { motion } = useWorkspaceStyle();
  const scene = theme.wallpapers[view];
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || scene.effect === "none") return;
    const media = matchMedia(
      "(prefers-reduced-motion: reduce), (forced-colors: active), (prefers-contrast: more)",
    );
    const palette = theme.variants[mode];
    const chat = view === "chat";
    let width = 0,
      height = 0,
      raf = 0,
      last = 0,
      time = 0;
    let seed = theme.seed;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const particles = Array.from({ length: 600 }, () => ({
      x: random(),
      y: random(),
      v: 0.35 + random(),
      phase: random() * 6.28,
    }));
    function draw() {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      const area = Math.max(0.65, (width * height) / 300000);
      const count = Math.min(
        particles.length,
        Math.ceil(area * scene.density * (chat ? 1.1 : 2.6)),
      );
      ctx.font = "13px monospace";
      for (let i = 0; i < count; i++) {
        const p = particles[i];
        const y =
          ((p.y * (height + 35) +
            time * p.v * (scene.effect === "rain" ? 90 : 12)) %
            (height + 35)) -
          14;
        const band = Math.min(140, width * 0.21);
        const start = chat
          ? i % 2
            ? width - p.x * band
            : p.x * band
          : p.x * width;
        const x = start + Math.sin(p.phase + time * 0.4) * 6;
        const edge = chat
          ? Math.min(1, Math.max(0, 1 - Math.min(x, width - x) / band))
          : 1;
        if (!edge) continue;
        ctx.fillStyle = i % 3 ? palette.accent : palette.foreground;
        ctx.globalAlpha =
          edge * (0.55 + 0.3 * Math.sin(p.phase + time)) * (chat ? 0.8 : 1);
        if (scene.effect === "rain") {
          ctx.strokeStyle = ctx.fillStyle;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - 3, y + 14 * p.v);
          ctx.stroke();
        } else if (scene.effect === "ascii") {
          ctx.fillText(
            "·+∴/01*:"[Math.floor(p.phase * 8 + time * 0.8) % 8],
            x,
            y,
          );
        } else {
          ctx.beginPath();
          ctx.arc(x, y, 1 + p.v, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    function tick(now: number) {
      const elapsed = now - last;
      if (elapsed >= 1000 / (chat ? 18 : 30) - 1) {
        time += (Math.min(elapsed, 80) * scene.speed) / 50000;
        last = now;
        draw();
      }
      raf = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(raf);
      if (!canvas || !ctx || document.hidden) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.ceil(width * ratio);
      canvas.height = Math.ceil(height * ratio);
      ctx.scale(ratio, ratio);
      draw();
      if (
        !still &&
        ambientMotionActive() &&
        !media.matches &&
        motion !== "reduced" &&
        scene.speed &&
        scene.density &&
        scene.opacity
      ) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    }
    const observer = new ResizeObserver(sync);
    observer.observe(canvas);
    media.addEventListener("change", sync);
    const unsubAmbient = subscribeAmbientMotion(sync);
    sync();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      media.removeEventListener("change", sync);
      unsubAmbient();
    };
  }, [theme, mode, view, scene, motion, still]);
  if (scene.effect === "none") return null;
  return (
    <canvas
      ref={ref}
      data-theme-wallpaper={view}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-1 size-full"
      style={{ opacity: scene.opacity / 100 }}
    />
  );
}
