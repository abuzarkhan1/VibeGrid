import { useEffect, useRef } from "react";
import { ACCENT_COLOR_CHANGE_EVENT, SCHEME_CHANGE_EVENT } from "../../settings/model/appearance";

const MAX_DPR = 2;
const SNOW_MAX_DPR = 1;
const SNOW_FRAME_MS = 1000 / 24;
const SNOW_HEIGHT = 148;
const SNOW_OUTSET_X = 14;
const RIDGE_HEIGHT = 11;
const RIDGE_INSET_X = 13;

type Snowflake = {
  x: number;
  y: number;
  r: number;
  alpha: number;
  vy: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
};

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

function isLightTheme() {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("theme-light")
  );
}

type RgbChannels = [number, number, number];

function parseRgbChannels(value: string): RgbChannels | null {
  const legacy = value.match(/rgba?\(([^)]+)\)/);
  if (legacy) {
    const parts = legacy[1].split(/[,\s/]+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return [parts[0], parts[1], parts[2]];
    }
  }
  const srgb = value.match(/color\(srgb\s+([^)]+)\)/);
  if (srgb) {
    const parts = srgb[1].split(/[\s/]+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return [parts[0] * 255, parts[1] * 255, parts[2] * 255];
    }
  }
  return null;
}

function accentChannels(): RgbChannels | null {
  if (typeof document === "undefined" || !document.body) return null;
  const probe = document.createElement("span");
  probe.style.cssText =
    "position:absolute;visibility:hidden;pointer-events:none;color:var(--color-accent)";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return parseRgbChannels(computed);
}

function tintIce(base: string, accent: RgbChannels | null, amount: number): string {
  const baseParts = base.split(",").map(Number);
  if (
    !accent ||
    baseParts.length < 3 ||
    baseParts.slice(0, 3).some((n) => !Number.isFinite(n))
  ) {
    return base;
  }
  return baseParts
    .slice(0, 3)
    .map((channel, i) => Math.round(channel + (accent[i] - channel) * amount))
    .join(",");
}

function subscribeThemeAndMotion(onChange: () => void) {
  if (typeof window === "undefined") return () => {};

  const handleScheme = () => onChange();
  window.addEventListener(SCHEME_CHANGE_EVENT, handleScheme);
  window.addEventListener(ACCENT_COLOR_CHANGE_EVENT, handleScheme);

  const observer =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(onChange)
      : null;
  observer?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-motion"],
  });

  const motionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  motionQuery?.addEventListener?.("change", handleScheme);

  return () => {
    window.removeEventListener(SCHEME_CHANGE_EVENT, handleScheme);
    window.removeEventListener(ACCENT_COLOR_CHANGE_EVENT, handleScheme);
    observer?.disconnect();
    motionQuery?.removeEventListener?.("change", handleScheme);
  };
}

function ridgeNoise(x: number) {
  return (
    0.42 * Math.sin(x * 0.023 + 0.7) +
    0.26 * Math.sin(x * 0.059 + 2.1) +
    0.18 * Math.sin(x * 0.131 + 0.4) +
    0.09 * Math.sin(x * 0.277 + 3.9) +
    0.05 * Math.sin(x * 0.51 + 1.3)
  );
}

function paintSnowRidge(
  canvas: HTMLCanvasElement,
  width: number,
  light: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx || width < 24) return;

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const backingW = Math.round(width * dpr);
  const backingH = Math.round(RIDGE_HEIGHT * dpr);
  if (canvas.width !== backingW || canvas.height !== backingH) {
    canvas.width = backingW;
    canvas.height = backingH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, RIDGE_HEIGHT);

  const baseline = RIDGE_HEIGHT - 1.5;
  const endFade = Math.min(20, width * 0.08);
  const step = 2;
  const points: Array<{ x: number; y: number }> = [];

  for (let x = 0; x <= width; x += step) {
    const leftEnv = smoothstep(0, endFade, x);
    const rightEnv = smoothstep(0, endFade, width - x);
    const env = Math.min(leftEnv, rightEnv);
    const n = (ridgeNoise(x) + 1) * 0.5;
    const thickness = (2.1 + n * 4.2) * env;
    points.push({ x, y: baseline - thickness });
  }
  if (points[points.length - 1]?.x !== width) {
    points.push({ x: width, y: baseline });
  }

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, baseline + 1.5);
  ctx.lineTo(0, baseline);
  for (const pt of points) {
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.lineTo(width, baseline + 1.5);
  ctx.closePath();

  const fill = ctx.createLinearGradient(0, 2, 0, baseline + 1);
  if (light) {
    fill.addColorStop(0, "#ffffff");
    fill.addColorStop(0.58, "#eef5ff");
    fill.addColorStop(1, "#d8e6f8");
  } else {
    fill.addColorStop(0, "#ebf3ff");
    fill.addColorStop(0.55, "#d8e6f8");
    fill.addColorStop(1, "#bfd3ec");
  }
  const accent = accentChannels();
  ctx.shadowColor = `rgba(${tintIce(
    light ? "115,152,205" : "190,216,255",
    accent,
    0.32,
  )},${light ? 0.28 : 0.16})`;
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = -0.5;
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (i === 0) ctx.moveTo(pt.x, pt.y + 0.35);
    else ctx.lineTo(pt.x, pt.y + 0.35);
  }
  ctx.strokeStyle = light
    ? "rgba(255, 255, 255, 0.95)"
    : "rgba(255, 255, 255, 0.72)";
  ctx.lineWidth = 0.85;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(4, baseline);
  ctx.lineTo(width - 4, baseline);
  ctx.strokeStyle = `rgba(${tintIce(
    light ? "110,148,200" : "128,162,210",
    accent,
    0.32,
  )},${light ? 0.28 : 0.38})`;
  ctx.lineWidth = 1.1;
  ctx.stroke();
}

function drawCrystalNeedle(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  angle: number,
  length: number,
  width: number,
  alpha: number,
  rgb: string,
) {
  const x1 = x0 + Math.cos(angle) * length;
  const y1 = y0 + Math.sin(angle) * length;
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, `rgba(${rgb},${alpha})`);
  grad.addColorStop(0.55, `rgba(${rgb},${alpha * 0.42})`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.stroke();
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function paintCornerFrost(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  radius: number,
  light: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx || width < 40 || height < 24) return;

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const backingW = Math.round(width * dpr);
  const backingH = Math.round(height * dpr);
  if (canvas.width !== backingW || canvas.height !== backingH) {
    canvas.width = backingW;
    canvas.height = backingH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const cornerR = Math.min(Math.max(0, radius), width / 2, height / 2);
  const rand = mulberry32(20261210);
  const accent = accentChannels();
  const rgb = tintIce(light ? "118,166,228" : "216,233,255", accent, 0.34);
  const mistRgb = tintIce(light ? "135,180,238" : "196,220,252", accent, 0.4);

  const rightReach = Math.min(width * 0.31, 250);
  const leftReach = Math.min(width * 0.16, 130);

  ctx.save();
  traceRoundedRect(ctx, 0, 0, width, height, cornerR);
  ctx.clip();

  const rightCenterX = width - rightReach * 0.04;
  const rightCenterY = height * 0.46;
  const rightMist = ctx.createRadialGradient(
    rightCenterX,
    rightCenterY,
    0,
    rightCenterX,
    rightCenterY,
    rightReach,
  );
  rightMist.addColorStop(0, `rgba(${mistRgb},${light ? 0.2 : 0.16})`);
  rightMist.addColorStop(0.45, `rgba(${mistRgb},${light ? 0.09 : 0.065})`);
  rightMist.addColorStop(1, `rgba(${mistRgb},0)`);
  ctx.fillStyle = rightMist;
  ctx.fillRect(0, 0, width, height);

  const leftCenterX = leftReach * 0.08;
  const leftCenterY = height * 0.94;
  const leftMist = ctx.createRadialGradient(
    leftCenterX,
    leftCenterY,
    0,
    leftCenterX,
    leftCenterY,
    leftReach,
  );
  leftMist.addColorStop(0, `rgba(${mistRgb},${light ? 0.16 : 0.13})`);
  leftMist.addColorStop(0.48, `rgba(${mistRgb},${light ? 0.06 : 0.045})`);
  leftMist.addColorStop(1, `rgba(${mistRgb},0)`);
  ctx.fillStyle = leftMist;
  ctx.fillRect(0, 0, width, height);

  const frostWeight = (x: number, y: number) => {
    const dxR = (x - rightCenterX) / rightReach;
    const dyR = (y - rightCenterY) / (height * 0.95);
    const wR = Math.pow(clamp01(1 - Math.hypot(dxR, dyR)), 1.35);

    const dxL = (x - leftCenterX) / leftReach;
    const dyL = (y - leftCenterY) / (height * 0.78);
    const wL = Math.pow(clamp01(1 - Math.hypot(dxL, dyL)), 1.55) * 0.85;

    return Math.max(wR, wL);
  };

  const rightDustCount = Math.round(620 + rightReach * 1.1);
  for (let i = 0; i < rightDustCount; i++) {
    const u = Math.pow(rand(), 1.9);
    const x = width - u * rightReach;
    const y = rand() * height;
    const weight = frostWeight(x, y);
    if (weight < 0.04) continue;
    const size = 0.55 + rand() * 0.75;
    const alpha = (0.08 + rand() * 0.34) * weight * (light ? 0.95 : 1);
    ctx.fillStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, size, size);
  }

  const leftDustCount = Math.round(180 + leftReach * 0.7);
  for (let i = 0; i < leftDustCount; i++) {
    const u = Math.pow(rand(), 1.85);
    const x = u * leftReach;
    const y = height - Math.pow(rand(), 1.35) * height * 0.88;
    const weight = frostWeight(x, y);
    if (weight < 0.04) continue;
    const size = 0.5 + rand() * 0.7;
    const alpha = (0.07 + rand() * 0.3) * weight * (light ? 0.95 : 1);
    ctx.fillStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, size, size);
  }

  ctx.lineCap = "round";
  const rightNeedleCount = 96;
  for (let i = 0; i < rightNeedleCount; i++) {
    const edgePick = rand();
    let x0: number;
    let y0: number;
    let baseAngle: number;

    if (edgePick < 0.24 && cornerR > 4) {
      const theta = -Math.PI * 0.5 + rand() * (Math.PI * 0.5);
      x0 = width - cornerR + Math.cos(theta) * cornerR;
      y0 = cornerR + Math.sin(theta) * cornerR;
      baseAngle = theta + Math.PI + (rand() - 0.5) * 0.7;
    } else if (edgePick < 0.44 && cornerR > 4) {
      const theta = rand() * (Math.PI * 0.5);
      x0 = width - cornerR + Math.cos(theta) * cornerR;
      y0 = height - cornerR + Math.sin(theta) * cornerR;
      baseAngle = theta + Math.PI + (rand() - 0.5) * 0.7;
    } else if (edgePick < 0.62) {
      x0 = width - rand() * 3;
      y0 = cornerR + rand() * Math.max(4, height - cornerR * 2);
      const centerBias = (height * 0.5 - y0) / (height * 0.5);
      baseAngle = Math.PI + centerBias * 0.4 + (rand() - 0.5) * 1.05;
    } else if (edgePick < 0.82) {
      const t = Math.pow(rand(), 1.4);
      x0 = width - cornerR - t * Math.max(10, rightReach * 0.85 - cornerR);
      y0 = rand() * 3;
      baseAngle = Math.PI * 0.65 + (rand() - 0.5) * 0.85;
    } else {
      const t = Math.pow(rand(), 1.4);
      x0 = width - cornerR - t * Math.max(10, rightReach * 0.75 - cornerR);
      y0 = height - rand() * 3;
      baseAngle = -Math.PI * 0.65 + (rand() - 0.5) * 0.85;
    }

    const weight = clamp01(frostWeight(x0, y0) * 1.35);
    const len = (16 + rand() * 50) * (0.45 + weight * 0.65);
    const lw = 0.4 + rand() * 0.42;
    const alpha = (0.11 + rand() * 0.23) * (0.4 + weight * 0.6);
    drawCrystalNeedle(ctx, x0, y0, baseAngle, len, lw, alpha, rgb);

    if (rand() < 0.45 && len > 24) {
      const branchT = 0.25 + rand() * 0.45;
      const bx = x0 + Math.cos(baseAngle) * len * branchT;
      const by = y0 + Math.sin(baseAngle) * len * branchT;
      const side = rand() < 0.5 ? 1 : -1;
      const branchAngle = baseAngle + side * (0.45 + rand() * 0.35);
      drawCrystalNeedle(
        ctx,
        bx,
        by,
        branchAngle,
        len * (0.28 + rand() * 0.22),
        lw * 0.75,
        alpha * 0.72,
        rgb,
      );
    }
  }

  for (let i = 0; i < 14; i++) {
    const x0 = width - rand() * rightReach * 0.52;
    const y0 = rand() < 0.65 ? rand() * (height * 0.35) : height - rand() * 14;
    const angle =
      y0 < height * 0.5
        ? Math.PI * (0.58 + rand() * 0.32)
        : -Math.PI * (0.58 + rand() * 0.32);
    const len = 38 + rand() * 48;
    drawCrystalNeedle(ctx, x0, y0, angle, len, 0.42, 0.1 + rand() * 0.1, rgb);
  }

  const leftNeedleCount = 32;
  for (let i = 0; i < leftNeedleCount; i++) {
    const pick = rand();
    let x0: number;
    let y0: number;
    let baseAngle: number;
    if (pick < 0.45 && cornerR > 4) {
      const theta = Math.PI * 0.5 + rand() * (Math.PI * 0.5);
      x0 = cornerR + Math.cos(theta) * cornerR;
      y0 = height - cornerR + Math.sin(theta) * cornerR;
      baseAngle = theta + Math.PI + (rand() - 0.5) * 0.75;
    } else if (pick < 0.78) {
      x0 = cornerR + Math.pow(rand(), 1.4) * Math.max(8, leftReach * 0.78 - cornerR);
      y0 = height - rand() * 3;
      baseAngle = -Math.PI * 0.34 + (rand() - 0.5) * 0.85;
    } else {
      x0 = rand() * 3;
      y0 = height - cornerR - Math.pow(rand(), 1.3) * Math.max(8, height * 0.52 - cornerR);
      baseAngle = -Math.PI * 0.14 + (rand() - 0.5) * 0.85;
    }
    const weight = clamp01(frostWeight(x0, y0) * 1.45);
    const len = (12 + rand() * 32) * (0.45 + weight * 0.65);
    const alpha = (0.14 + rand() * 0.28) * (0.35 + weight * 0.65);
    drawCrystalNeedle(ctx, x0, y0, baseAngle, len, 0.42 + rand() * 0.38, alpha, rgb);
  }

  traceRoundedRect(ctx, 0.5, 0.5, width - 1, height - 1, Math.max(0, cornerR - 0.5));
  const rightRim = ctx.createRadialGradient(
    width,
    height * 0.5,
    0,
    width,
    height * 0.5,
    rightReach * 0.92,
  );
  rightRim.addColorStop(0, `rgba(${rgb},${light ? 0.34 : 0.28})`);
  rightRim.addColorStop(0.7, `rgba(${rgb},${light ? 0.12 : 0.09})`);
  rightRim.addColorStop(1, `rgba(${rgb},0)`);
  ctx.strokeStyle = rightRim;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const leftRim = ctx.createRadialGradient(
    0,
    height,
    0,
    0,
    height,
    leftReach * 0.9,
  );
  leftRim.addColorStop(0, `rgba(${rgb},${light ? 0.28 : 0.22})`);
  leftRim.addColorStop(1, `rgba(${rgb},0)`);
  ctx.strokeStyle = leftRim;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.restore();
}

function createSnowflakes(width: number, height: number): Snowflake[] {
  const rand = mulberry32(90421);
  const count = Math.max(24, Math.min(48, Math.round(width / 20)));
  const flakes: Snowflake[] = [];
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: rand() * width,
      y: rand() * height,
      r: 0.6 + Math.pow(rand(), 1.6) * 1.05,
      alpha: 0.18 + Math.pow(rand(), 1.2) * 0.68,
      vy: 9 + rand() * 14,
      swayAmp: 3 + rand() * 9,
      swayFreq: 0.4 + rand() * 0.8,
      phase: rand() * Math.PI * 2,
    });
  }
  return flakes;
}

export function ComposerFrostBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const redraw = () => {
      const rect = parent.getBoundingClientRect();
      const computedRadius = Number.parseFloat(
        getComputedStyle(parent).borderTopLeftRadius || "19.2",
      );
      const radius = Number.isFinite(computedRadius) ? computedRadius : 19.2;
      paintCornerFrost(canvas, rect.width, rect.height, radius, isLightTheme());
    };

    redraw();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(redraw)
        : null;
    observer?.observe(parent);
    const unsubTheme = subscribeThemeAndMotion(redraw);

    return () => {
      observer?.disconnect();
      unsubTheme();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-composer-frost-backdrop
      className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-hidden rounded-[inherit]"
    />
  );
}

export function ComposerWinterCrown({ paused = false }: { paused?: boolean }) {
  const crownRef = useRef<HTMLDivElement>(null);
  const ridgeCanvasRef = useRef<HTMLCanvasElement>(null);
  const snowCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const crown = crownRef.current;
    const ridgeCanvas = ridgeCanvasRef.current;
    const snowCanvas = snowCanvasRef.current;
    if (!crown || !ridgeCanvas || !snowCanvas) return;

    const snowCtx = snowCanvas.getContext("2d");
    let width = 0;
    let flakes: Snowflake[] = [];
    let frameId = 0;
    let lastTime = 0;
    let lastPaint = 0;
    let elapsed = 0;
    let windowFocused =
      typeof document !== "undefined" ? document.hasFocus() : true;

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const layout = () => {
      const rect = crown.getBoundingClientRect();
      const nextWidth = rect.width;
      if (nextWidth < 24) return;

      const ridgeWidth = Math.max(24, nextWidth - RIDGE_INSET_X * 2);
      paintSnowRidge(ridgeCanvas, ridgeWidth, isLightTheme());

      const snowWidth = nextWidth + SNOW_OUTSET_X * 2;
      const dpr = Math.min(window.devicePixelRatio || 1, SNOW_MAX_DPR);
      const backingW = Math.round(snowWidth * dpr);
      const backingH = Math.round(SNOW_HEIGHT * dpr);
      if (snowCanvas.width !== backingW || snowCanvas.height !== backingH) {
        snowCanvas.width = backingW;
        snowCanvas.height = backingH;
      }
      snowCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (Math.abs(snowWidth - width) > 4 || flakes.length === 0) {
        width = snowWidth;
        flakes = createSnowflakes(snowWidth, SNOW_HEIGHT);
      }
    };

    const drawSnow = () => {
      if (!snowCtx || width < 24) return;
      const light = isLightTheme();
      const rgb = light ? "148,184,232" : "228,238,255";
      snowCtx.clearRect(0, 0, width, SNOW_HEIGHT);

      for (const flake of flakes) {
        const topFade = smoothstep(0, 44, flake.y);
        const bottomFade = 1 - smoothstep(SNOW_HEIGHT - 8, SNOW_HEIGHT, flake.y) * 0.65;
        const alpha = flake.alpha * topFade * bottomFade * (light ? 0.72 : 1);
        if (alpha <= 0.01) continue;

        const swayX =
          flake.x + Math.sin(elapsed * flake.swayFreq + flake.phase) * flake.swayAmp;
        const wrappedX = ((swayX % width) + width) % width;

        snowCtx.beginPath();
        snowCtx.arc(wrappedX, flake.y, flake.r, 0, Math.PI * 2);
        snowCtx.fillStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
        snowCtx.fill();
      }
    };

    const stopLoop = () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }
      lastTime = 0;
      lastPaint = 0;
    };

    const step = (now: number) => {
      frameId = 0;
      if (
        paused ||
        document.hidden ||
        !windowFocused ||
        (motionQuery?.matches || document.documentElement.dataset.motion === "reduced")
      ) {
        drawSnow();
        return;
      }
      if (lastPaint && now - lastPaint < SNOW_FRAME_MS - 0.5) {
        frameId = requestAnimationFrame(step);
        return;
      }
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0;
      lastTime = now;
      lastPaint = now;
      elapsed += dt;

      for (const flake of flakes) {
        flake.y += flake.vy * dt;
        if (flake.y > SNOW_HEIGHT + 2) {
          flake.y = -2;
        }
      }

      drawSnow();
      frameId = requestAnimationFrame(step);
    };

    const startOrPaint = () => {
      layout();
      drawSnow();
      stopLoop();
      if (
        !paused &&
        !document.hidden &&
        windowFocused &&
        !(motionQuery?.matches || document.documentElement.dataset.motion === "reduced") &&
        snowCtx
      ) {
        frameId = requestAnimationFrame(step);
      }
    };

    const handleVisibility = () => {
      if (paused || document.hidden || !windowFocused) stopLoop();
      else startOrPaint();
    };
    const handleBlur = () => {
      windowFocused = false;
      stopLoop();
    };
    const handleFocus = () => {
      windowFocused = true;
      handleVisibility();
    };

    startOrPaint();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            layout();
            drawSnow();
          })
        : null;
    observer?.observe(crown);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    const unsubTheme = subscribeThemeAndMotion(startOrPaint);

    return () => {
      stopLoop();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      unsubTheme();
    };
  }, [paused]);

  return (
    <div
      ref={crownRef}
      aria-hidden="true"
      data-composer-winter-crown
      className="pointer-events-none absolute inset-x-0 bottom-full z-20"
    >
      <canvas
        ref={snowCanvasRef}
        className="pointer-events-none absolute"
        style={{
          left: -SNOW_OUTSET_X,
          right: -SNOW_OUTSET_X,
          bottom: -2,
          width: `calc(100% + ${SNOW_OUTSET_X * 2}px)`,
          height: SNOW_HEIGHT,
        }}
      />
      <canvas
        ref={ridgeCanvasRef}
        className="pointer-events-none absolute"
        style={{
          left: RIDGE_INSET_X,
          right: RIDGE_INSET_X,
          bottom: -1.5,
          width: `calc(100% - ${RIDGE_INSET_X * 2}px)`,
          height: RIDGE_HEIGHT,
        }}
      />
    </div>
  );
}

function createAmbientFlakes(width: number, height: number): Snowflake[] {
  const rand = mulberry32(41209);
  const count = Math.max(14, Math.min(28, Math.round((width * height) / 38_000)));
  const flakes: Snowflake[] = [];
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: rand() * width,
      y: rand() * height * 0.78,
      r: 0.55 + Math.pow(rand(), 1.5) * 0.75,
      alpha: 0.08 + Math.pow(rand(), 1.2) * 0.24,
      vy: 4.5 + rand() * 6.5,
      swayAmp: 4 + rand() * 10,
      swayFreq: 0.25 + rand() * 0.55,
      phase: rand() * Math.PI * 2,
    });
  }
  return flakes;
}

export function LandingWinterAtmosphere() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let flakes: Snowflake[] = [];
    let frameId = 0;
    let lastTime = 0;
    let lastPaint = 0;
    let elapsed = 0;
    let windowFocused =
      typeof document !== "undefined" ? document.hasFocus() : true;

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const layout = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 24) return;
      const dpr = Math.min(window.devicePixelRatio || 1, SNOW_MAX_DPR);
      const backingW = Math.round(rect.width * dpr);
      const backingH = Math.round(rect.height * dpr);
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW;
        canvas.height = backingH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (
        Math.abs(rect.width - width) > 12 ||
        Math.abs(rect.height - height) > 12 ||
        flakes.length === 0
      ) {
        width = rect.width;
        height = rect.height;
        flakes = createAmbientFlakes(width, height);
      }
    };

    const draw = () => {
      if (width < 24 || height < 24) return;
      const light = isLightTheme();
      ctx.clearRect(0, 0, width, height);

      const rgb = light ? "148,184,232" : "220,234,255";
      const fadeStart = height * 0.6;
      const fadeEnd = height * 0.8;

      for (const flake of flakes) {
        const topFade = smoothstep(0, 48, flake.y);
        const bottomFade = 1 - smoothstep(fadeStart, fadeEnd, flake.y);
        const alpha = flake.alpha * topFade * bottomFade * (light ? 0.65 : 1);
        if (alpha <= 0.008) continue;

        const swayX =
          flake.x + Math.sin(elapsed * flake.swayFreq + flake.phase) * flake.swayAmp;
        const wrappedX = ((swayX % width) + width) % width;

        ctx.beginPath();
        ctx.arc(wrappedX, flake.y, flake.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
        ctx.fill();
      }
    };

    const stopLoop = () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }
      lastTime = 0;
      lastPaint = 0;
    };

    const step = (now: number) => {
      frameId = 0;
      if (
        document.hidden ||
        !windowFocused ||
        (motionQuery?.matches || document.documentElement.dataset.motion === "reduced")
      ) {
        draw();
        return;
      }
      if (lastPaint && now - lastPaint < SNOW_FRAME_MS - 0.5) {
        frameId = requestAnimationFrame(step);
        return;
      }
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0;
      lastTime = now;
      lastPaint = now;
      elapsed += dt;

      const wrapY = height * 0.82;
      for (const flake of flakes) {
        flake.y += flake.vy * dt;
        if (flake.y > wrapY) flake.y = -2;
      }

      draw();
      frameId = requestAnimationFrame(step);
    };

    const startOrPaint = () => {
      layout();
      draw();
      stopLoop();
      if (
        !document.hidden &&
        windowFocused &&
        !(motionQuery?.matches || document.documentElement.dataset.motion === "reduced")
      ) {
        frameId = requestAnimationFrame(step);
      }
    };

    const handleVisibility = () => {
      if (document.hidden || !windowFocused) stopLoop();
      else startOrPaint();
    };
    const handleBlur = () => {
      windowFocused = false;
      stopLoop();
    };
    const handleFocus = () => {
      windowFocused = true;
      handleVisibility();
    };

    startOrPaint();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            layout();
            draw();
          })
        : null;
    observer?.observe(container);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    const unsubTheme = subscribeThemeAndMotion(startOrPaint);

    return () => {
      stopLoop();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      unsubTheme();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-landing-winter-atmosphere
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
