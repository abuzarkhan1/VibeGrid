import {
  ASCII_RIPPLE_HIGHLIGHT_MIX,
  ASCII_RIPPLE_LIFETIME_MS,
  ASCII_RIPPLE_REACH_PX,
  ASCII_RIPPLE_SPEED_PX_PER_MS,
  ASCII_RIPPLE_STRENGTH,
  MAX_ASCII_RIPPLES,
  sampleAsciiRipple,
  type AsciiRipple,
} from "./asciiRipple";

// CSS pixels. The click ripple and the Claude mark constellation share one
// fixed character grid.
const CELL = 12;
const FADE = 0.55;
/** Claude Code's thinking mark: dot to full star, then back, ends held. */
export const SPINNER_FRAMES = [
  "·",
  "✢",
  "✳",
  "✶",
  "✻",
  "✽",
  "✽",
  "✻",
  "✶",
  "✳",
  "✢",
  "·",
];
const FRAME_SECONDS = 0.12;
/**
 * Characters a star cycles through while the decode band is over it, before it
 * locks on its mark. The trend's reveal has three states: dark, scrambling, and
 * settled.
 */
const SCRAMBLE = "01<>/\\|{}[]()*+-=_:;";
/** Seconds the decode band takes to cross the field, corner to corner. */
const DECODE_SECONDS = 1.15;
/** Half-width of the band, as a fraction of the diagonal it travels. */
const BAND_HALF = 0.09;
/** The band re-picks its glyphs at this rate, the characteristic decode flicker. */
const SCRAMBLE_HZ = 11;
/** Seconds the constellation stays awake after the pointer stirs it. */
const WAKE_SECONDS = 1.2;
/** Seconds the landing's arrival bloom runs before the field settles. */
export const ARRIVAL_SECONDS = 4.2;
/** Seconds the constellation takes to bloom in after waking. */
const BLOOM_SECONDS = 0.42;
/** Seconds the constellation spends fading out before it sleeps. */
const SETTLE_SECONDS = 0.6;
/** Claude's clay, the default until the shell's accent colour is applied. */
const INK = "#d97757";
/** Classic ASCII ramp the pointer trail and click ripples step through. */
const TRAIL_RAMP = " .,:;-~=+*!?/#%&@";
const FIELD_SPACING = 86;
const FIELD_MIN_SIZE = 12;
const FIELD_SIZE_RANGE = 7;
const FIELD_MARGIN = 26;

type Point = { x: number; y: number };
type RgbChannels = [number, number, number];
type Star = {
  x: number;
  y: number;
  size: number;
  phase: number;
  alpha: number;
};

function parseCssColor(value: string): RgbChannels {
  const trimmed = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex) {
    const parsed = Number.parseInt(hex[1], 16);
    return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(trimmed);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite))
      return [parts[0], parts[1], parts[2]];
  }
  return [217, 119, 87];
}

function highlightRgbOf(rgb: RgbChannels): RgbChannels {
  const mix = (channel: number) =>
    Math.round(channel + (255 - channel) * ASCII_RIPPLE_HIGHLIGHT_MIX);
  return [mix(rgb[0]), mix(rgb[1]), mix(rgb[2])];
}

function hash(col: number, row: number, seed: number): number {
  let h = Math.imul(col + 374761393, 668265263);
  h = (h ^ Math.imul(row + 1274126177, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ Math.imul(seed + 1013904223, 3266489917)) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class AsciiField {
  width = 0;
  height = 0;
  press: Point | null = null;
  /** Accent colour the ripples and constellation are painted in. */
  private accent = INK;
  private accentRgb: RgbChannels = parseCssColor(INK);
  private highlightRgb: RgbChannels = highlightRgbOf(this.accentRgb);
  private time = 0;
  private wakeFor = 0;
  private wakeAge = 0;
  /** Seconds the decode band has been running; -1 while it is idle. */
  private decodeAge = -1;
  private last: Point | null = null;
  private cells = new Map<number, Point & { life: number }>();
  private ripples: AsciiRipple[] = [];
  private stars: Star[] = [];
  /** The stars' own range along the decode band's diagonal, so it starts and
   * finishes on the outermost marks rather than off the corners. */
  private spanMin = 0;
  private spanMax = 1;

  constructor(accent = INK) {
    this.setAccent(accent);
  }

  /** Repoints the field at the user's selected accent colour. */
  setAccent(accent: string) {
    this.accent = accent;
    this.accentRgb = parseCssColor(accent);
    this.highlightRgb = highlightRgbOf(this.accentRgb);
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.buildStars();
  }

  quiet() {
    return (
      !this.cells.size &&
      !this.ripples.length &&
      this.wakeFor <= 0 &&
      this.decodeAge < 0
    );
  }

  /** Drops the trail; returns whether the pointer had been inside. */
  left() {
    const hadTrail = this.last !== null;
    this.last = null;
    return hadTrail;
  }

  /** Wakes the constellation, e.g. on arrival or when the window returns. */
  begin(seconds = WAKE_SECONDS) {
    if (this.wakeFor <= 0) this.wakeAge = 0;
    this.wakeFor = Math.max(this.wakeFor, seconds);
  }

  /**
   * Runs the decode band once across the field: cells ahead of it are dark,
   * cells under it scramble, cells behind it settle on their mark.
   */
  decode(seconds = WAKE_SECONDS) {
    this.decodeAge = 0;
    this.begin(seconds);
  }

  moved(x: number, y: number, _now?: number) {
    const wake = this.quiet();
    this.begin();
    const from = this.last ?? { x, y };
    this.last = { x, y };
    const steps = Math.min(
      12,
      Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / CELL)),
    );
    for (let i = 1; i <= steps; i++) {
      const cx = Math.floor((from.x + ((x - from.x) * i) / steps) / CELL);
      const cy = Math.floor((from.y + ((y - from.y) * i) / steps) / CELL);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const life = FADE * (1 - Math.hypot(dx, dy) / 3.6);
          if (life <= 0) continue;
          const col = cx + dx,
            row = cy + dy;
          const key = row * 65536 + col;
          if ((this.cells.get(key)?.life ?? 0) < life)
            this.cells.set(key, { x: col, y: row, life });
        }
      }
    }
    return wake;
  }

  pressed(x: number, y: number) {
    this.press = { x, y };
  }

  released() {
    if (!this.press) return;
    this.begin();
    if (this.ripples.length >= MAX_ASCII_RIPPLES) this.ripples.shift();
    this.ripples.push({
      x: this.press.x,
      y: this.press.y,
      ageMs: 0,
      phaseA: Math.random() * Math.PI * 2,
      phaseB: Math.random() * Math.PI * 2,
    });
    this.press = null;
  }

  step(dt: number) {
    this.time += dt;
    this.wakeFor = Math.max(0, this.wakeFor - dt);
    this.wakeAge += dt;
    if (this.decodeAge >= 0) {
      this.decodeAge += dt;
      // The band has left the far corner; the constellation carries on alone.
      if (this.decodeAge >= DECODE_SECONDS) this.decodeAge = -1;
    }
    for (const [key, cell] of this.cells) {
      cell.life -= dt;
      if (cell.life <= 0) this.cells.delete(key);
    }
    for (const ripple of this.ripples) ripple.ageMs += dt * 1000;
    this.ripples = this.ripples.filter(
      (ripple) => ripple.ageMs < ASCII_RIPPLE_LIFETIME_MS,
    );
  }

  paint(ctx: CanvasRenderingContext2D) {
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const frame = Math.floor(this.time / FRAME_SECONDS) % SPINNER_FRAMES.length;
    if (this.wakeFor > 0) this.paintConstellation(ctx, frame);
    ctx.font = "600 11px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
    const draw = (col: number, row: number, weight: number, lit = 0) => {
      const seed = (((col * 73) ^ (row * 151) ^ (col * row * 31)) & 255) / 255;
      if (weight < 0.06 + seed * 0.2) return;
      const step = Math.min(
        TRAIL_RAMP.length - 1,
        Math.floor((0.18 + weight * 0.82 + seed * 0.12) * TRAIL_RAMP.length),
      );
      const glyph = TRAIL_RAMP[step];
      if (glyph === " ") return;
      if (lit > 0) {
        const amount = Math.min(1, lit);
        const mix = (from: number, to: number) =>
          Math.round(from + (to - from) * amount);
        ctx.fillStyle = `rgb(${mix(this.accentRgb[0], this.highlightRgb[0])},${mix(this.accentRgb[1], this.highlightRgb[1])},${mix(this.accentRgb[2], this.highlightRgb[2])})`;
      } else {
        ctx.fillStyle = this.accent;
      }
      ctx.globalAlpha =
        weight * (0.38 + seed * 0.38) * (weight > 0.55 ? 1 : 0.72);
      ctx.fillText(glyph, (col + 0.5) * CELL, (row + 0.5) * CELL);
    };
    for (const cell of this.cells.values())
      draw(cell.x, cell.y, cell.life / FADE);
    for (const ripple of this.ripples) {
      const reach =
        ripple.ageMs * ASCII_RIPPLE_SPEED_PX_PER_MS + ASCII_RIPPLE_REACH_PX;
      const x0 = Math.max(0, Math.floor((ripple.x - reach) / CELL));
      const x1 = Math.min(
        Math.ceil(this.width / CELL),
        Math.ceil((ripple.x + reach) / CELL),
      );
      const y0 = Math.max(0, Math.floor((ripple.y - reach) / CELL));
      const y1 = Math.min(
        Math.ceil(this.height / CELL),
        Math.ceil((ripple.y + reach) / CELL),
      );
      for (let row = y0; row < y1; row++) {
        for (let col = x0; col < x1; col++) {
          const sample = sampleAsciiRipple(
            (col + 0.5) * CELL,
            (row + 0.5) * CELL,
            ripple,
          );
          if (!sample || sample.delta <= 0) continue;
          draw(col, row, sample.delta / ASCII_RIPPLE_STRENGTH, sample.lit);
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private buildStars() {
    const stars: Star[] = [];
    const cols = Math.ceil(this.width / FIELD_SPACING);
    const rows = Math.ceil(this.height / FIELD_SPACING);
    for (let row = 0; row <= rows; row++) {
      for (let col = 0; col <= cols; col++) {
        if (hash(col, row, 19) < 0.22) continue;
        const x = (col + 0.18 + hash(col, row, 23) * 0.64) * FIELD_SPACING;
        const y = (row + 0.18 + hash(col, row, 29) * 0.64) * FIELD_SPACING;
        if (
          x < FIELD_MARGIN ||
          y < FIELD_MARGIN ||
          x > this.width - FIELD_MARGIN ||
          y > this.height - FIELD_MARGIN
        )
          continue;
        stars.push({
          x,
          y,
          size: FIELD_MIN_SIZE + hash(col, row, 37) * FIELD_SIZE_RANGE,
          phase: Math.floor(hash(col, row, 31) * SPINNER_FRAMES.length),
          alpha: 0.16 + hash(col, row, 41) * 0.18,
        });
      }
    }
    this.stars = stars;
    // Where the outermost marks sit along the band's diagonal, 0 at the
    // top-left. The sweep runs edge to edge over this range, so the leading
    // band has marks under it from the first frame and the last mark settles as
    // the band arrives rather than after it has already left.
    const across = (star: Star) =>
      (star.x * 0.6 + star.y * 0.4) / (this.width * 0.6 + this.height * 0.4 || 1);
    if (stars.length) {
      const positions = stars.map(across);
      this.spanMin = Math.min(...positions);
      this.spanMax = Math.max(...positions);
    } else {
      this.spanMin = 0;
      this.spanMax = 1;
    }
  }

  private paintConstellation(ctx: CanvasRenderingContext2D, frame: number) {
    // While the decode runs, the band sweeps the diagonal: cells ahead of it stay
    // dark, the cells under it scramble, and the cells it has passed settle. The
    // band is the reveal, so it does not also wait on the bloom ramp.
    const decoding = this.decodeAge >= 0;
    // Runs from just outside the first mark to just outside the last, so the
    // band is on screen for the whole of its own sweep.
    const progress = decoding ? this.decodeAge / DECODE_SECONDS : 1;
    const span = this.spanMax - this.spanMin;
    const lead =
      this.spanMin - BAND_HALF + progress * (span + 2 * BAND_HALF);
    const scrambleFrame = Math.floor(this.time * SCRAMBLE_HZ);
    const diagonal = this.width * 0.6 + this.height * 0.4 || 1;
    // Bloom in on wake, then fade the whole constellation before sleeping.
    const fade =
      decoding
        ? 1
        : Math.min(1, this.wakeAge / BLOOM_SECONDS) *
          Math.min(1, this.wakeFor / SETTLE_SECONDS);
    for (const star of this.stars) {
      // Where the star sits along the band's diagonal, 0 at the top-left.
      const across = (star.x * 0.6 + star.y * 0.4) / diagonal;
      if (decoding && across > lead + BAND_HALF) continue;
      const scrambling = decoding && across > lead - BAND_HALF;
      const index = (frame + star.phase) % SPINNER_FRAMES.length;
      const glyph = scrambling
        ? SCRAMBLE[
            Math.floor(hash(star.x, star.y, scrambleFrame) * SCRAMBLE.length)
          ]
        : SPINNER_FRAMES[index];
      const pulse = 0.72 + 0.28 * Math.sin(this.time * 2.2 + star.phase);
      ctx.font = `${star.size}px ui-monospace, monospace`;
      ctx.fillStyle = this.accent;
      ctx.globalAlpha =
        star.alpha *
        pulse *
        fade *
        (scrambling ? 0.55 : 1) *
        (index === 5 || index === 6 ? 1 : 0.72);
      ctx.fillText(glyph, star.x, star.y);
    }
    ctx.globalAlpha = 1;
  }
}
