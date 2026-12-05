// The empty landing's ink field: a small smoke simulation stirred by the pointer.
// Moves leave trails, holding charges a vortex, and letting go bursts a shockwave.
// Ported from the native host's `ink_field.rs`; keep its constants in sync.

/** Side of a smoke cell; the halftone samples the field every 3px. */
export const FIELD = 6;
/** Seconds of holding that fully charge a burst. */
export const CHARGE = 1.2;
/** The 4x4 Bayer threshold matrix the halftone inks against. */
export const BAYER4 = [
  0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5,
] as const;
/** The working spinner's slate, peach and pink: wisps cool, cores warm. */
export const SPINNER_INK = [
  { hex: "#6f84a3", ink: 0.14, lit: 0.18 },
  { hex: "#e8b583", ink: 0.18, lit: 0.24 },
  { hex: "#e47fa6", ink: 0.24, lit: 0.3 },
] as const;
/** Light backgrounds need denser ink to read. */
export const LIGHT_ALPHA_BOOST = 1.3;

export interface InkSplat {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface InkRipple {
  x: number;
  y: number;
  age: number;
  strength: number;
}

export interface InkPress {
  x: number;
  y: number;
  held: number;
}

export function rippleLife(ripple: InkRipple): number {
  return 0.7 + 0.7 * ripple.strength;
}

export function rippleBand(ripple: InkRipple): number {
  return 7 + 12 * ripple.strength;
}

/** The ring's radius and how strongly it still shows, once it has started. */
export function rippleFront(ripple: InkRipple): [number, number] | null {
  if (ripple.age < 0) return null;
  const t = Math.min(ripple.age / rippleLife(ripple), 1);
  const reach = (260 + 300 * ripple.strength) * rippleLife(ripple) * 0.5;
  return [
    reach * (1 - (1 - t) ** 3),
    Math.min(ripple.strength, 1) * (1 - t) ** 1.5,
  ];
}

export function inked(col: number, row: number, tone: number): boolean {
  return tone > (BAYER4[((row & 3) * 4 + (col & 3)) as number] + 0.5) / 16;
}

/** The field at fractional cell coordinates, interpolated between cells. */
export function sampleField(
  field: ArrayLike<number>,
  cols: number,
  rows: number,
  x: number,
  y: number,
): number {
  const cx = Math.min(Math.max(x, 0), cols - 1.001);
  const cy = Math.min(Math.max(y, 0), rows - 1.001);
  const c = Math.floor(cx);
  const r = Math.floor(cy);
  const fx = cx - c;
  const fy = cy - r;
  const at = (col: number, row: number) => field[row * cols + col];
  const top = at(c, r) + (at(c + 1, r) - at(c, r)) * fx;
  const bottom = at(c, r + 1) + (at(c + 1, r + 1) - at(c, r + 1)) * fx;
  return top + (bottom - top) * fy;
}

export class InkFieldSim {
  width = 0;
  height = 0;
  cols = 0;
  rows = 0;
  ink = new Float32Array(0);
  vx = new Float32Array(0);
  vy = new Float32Array(0);
  scratch = new Float32Array(0);
  splats: InkSplat[] = [];
  pointer: { x: number; y: number; t: number } | null = null;
  press: InkPress | null = null;
  ripples: InkRipple[] = [];
  peak = 0;
  time = 0;
  greeted = false;

  quiet(): boolean {
    return (
      this.peak < 0.01 &&
      this.ripples.length === 0 &&
      this.press === null &&
      this.splats.length === 0
    );
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const cols = Math.ceil(width / FIELD) + 1;
    const rows = Math.ceil(height / FIELD) + 1;
    if (cols !== this.cols || rows !== this.rows) {
      this.cols = cols;
      this.rows = rows;
      const cells = cols * rows;
      this.ink = new Float32Array(cells);
      this.vx = new Float32Array(cells);
      this.vy = new Float32Array(cells);
      this.scratch = new Float32Array(cells);
      this.peak = 0;
    }
    // A soft ring on arrival hints that the space is alive.
    if (!this.greeted && width > 0) {
      this.greeted = true;
      this.ripples.push({
        x: width / 2,
        y: height * 0.38,
        age: 0,
        strength: 0.2,
      });
    }
  }

  /** Records a pointer move at `now` seconds. Returns whether the field was asleep. */
  moved(x: number, y: number, now: number): boolean {
    const woke = this.quiet();
    const before = this.pointer;
    if (before) {
      const dt = Math.max(now - before.t, 1 / 240);
      const dx = x - before.x;
      const dy = y - before.y;
      const vx = Math.min(Math.max(dx / dt, -3000), 3000);
      const vy = Math.min(Math.max(dy / dt, -3000), 3000);
      const steps = Math.min(
        Math.max(Math.ceil(Math.hypot(dx, dy) / 3), 1),
        200,
      );
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        this.splats.push({
          x: before.x + dx * t,
          y: before.y + dy * t,
          vx,
          vy,
        });
      }
    }
    this.pointer = { x, y, t: now };
    if (this.press) {
      this.press.x = x;
      this.press.y = y;
    }
    return woke;
  }

  pressed(x: number, y: number): boolean {
    const woke = this.quiet();
    this.press = { x, y, held: 0 };
    return woke;
  }

  released(): void {
    const press = this.press;
    this.press = null;
    if (!press) return;
    const charge = Math.min(press.held / CHARGE, 1);
    const strength = 0.3 + 0.7 * charge;
    this.ripples.push({ x: press.x, y: press.y, age: 0, strength });
    // A charged burst echoes.
    if (charge > 0.4) {
      this.ripples.push({
        x: press.x,
        y: press.y,
        age: -0.14,
        strength: strength * 0.55,
      });
    }
  }

  left(): void {
    this.pointer = null;
  }

  /**
   * Visits the cells within `radius` of (x, y) with their offset from the
   * centre and a falloff squared from 1 at the centre to 0 at the edge.
   */
  private around(
    x: number,
    y: number,
    radius: number,
    visit: (index: number, dx: number, dy: number, w: number) => void,
  ): void {
    const c0 = Math.max(Math.floor((x - radius) / FIELD), 0);
    const c1 = Math.min(
      Math.ceil((x + radius) / FIELD),
      Math.max(this.cols - 1, 0),
    );
    const r0 = Math.max(Math.floor((y - radius) / FIELD), 0);
    const r1 = Math.min(
      Math.ceil((y + radius) / FIELD),
      Math.max(this.rows - 1, 0),
    );
    for (let row = r0; row <= r1; row += 1) {
      for (let col = c0; col <= c1; col += 1) {
        const dx = (col + 0.5) * FIELD - x;
        const dy = (row + 0.5) * FIELD - y;
        const d = Math.hypot(dx, dy);
        if (d < radius) visit(row * this.cols + col, dx, dy, (1 - d / radius) ** 2);
      }
    }
  }

  step(dt: number): void {
    if (this.cols < 2 || this.rows < 2 || this.quiet() || dt <= 0) return;
    this.time += dt;

    // Trails: ink thickens with speed and inherits the pointer's motion.
    const splats = this.splats;
    this.splats = [];
    for (const splat of splats) {
      const radius = Math.min(6 + Math.hypot(splat.vx, splat.vy) * 0.006, 16);
      this.around(splat.x, splat.y, radius, (i, _dx, _dy, w) => {
        this.ink[i] += (1 - this.ink[i]) * w * 0.28;
        this.vx[i] += (splat.vx * 0.45 - this.vx[i]) * w * 0.5;
        this.vy[i] += (splat.vy * 0.45 - this.vy[i]) * w * 0.5;
      });
    }

    // Holding spins a vortex that drinks nearby ink, shedding two arms.
    if (this.press) {
      const press = this.press;
      press.held += dt;
      const charge = Math.min(press.held / CHARGE, 1);
      const reach = 40 + 80 * charge;
      const spin = 140 + 320 * charge;
      const blend = Math.min(dt * 8, 1);
      this.around(press.x, press.y, reach, (i, dx, dy, w) => {
        const d = Math.max(Math.hypot(dx, dy), 1);
        const tx = (-dy / d) * spin * w;
        const ty = (dx / d) * spin * w;
        const pull = 70 * w;
        this.vx[i] += (tx - (dx / d) * pull - this.vx[i]) * blend * Math.sqrt(w);
        this.vy[i] += (ty - (dy / d) * pull - this.vy[i]) * blend * Math.sqrt(w);
      });
      for (const arm of [0, Math.PI]) {
        const a = this.time * (5 + 6 * charge) + arm;
        const r = reach * 0.55;
        this.around(press.x + Math.cos(a) * r, press.y + Math.sin(a) * r, 7, (i, _dx, _dy, w) => {
          this.ink[i] += (1 - this.ink[i]) * w * 0.5;
        });
      }
    }

    // Shockwaves shove the ink outward and leave a faint wake. Fronts are read
    // before the age advances so a fresh ring starts from nothing.
    const ripples = this.ripples;
    this.ripples = [];
    for (const ripple of ripples) {
      const front = rippleFront(ripple);
      if (front) {
        const [radius, amp] = front;
        const band = rippleBand(ripple);
        this.around(ripple.x, ripple.y, radius + band * 2.5, (i, dx, dy) => {
          const d = Math.max(Math.hypot(dx, dy), 1);
          const g = Math.exp(-(((d - radius) / band) ** 2)) * amp;
          if (g > 0.02) {
            const push = 800 * ripple.strength * g * dt;
            this.vx[i] += (dx / d) * push;
            this.vy[i] += (dy / d) * push;
            this.ink[i] += (1 - this.ink[i]) * g * 3 * dt;
          }
        });
      }
    }
    for (const ripple of ripples) {
      ripple.age += dt;
      if (ripple.age < rippleLife(ripple)) this.ripples.push(ripple);
    }

    // A slow curl keeps resting smoke wandering.
    const time = this.time;
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const i = row * this.cols + col;
        if (this.ink[i] > 0.01) {
          const x = col * FIELD;
          const y = row * FIELD;
          const a =
            (Math.sin(x * 0.021 + time * 0.37) +
              Math.cos(y * 0.027 - time * 0.29) +
              Math.sin((x + y) * 0.013 + time * 0.21)) *
            1.4;
          this.vx[i] += Math.cos(a) * 45 * dt;
          this.vy[i] += Math.sin(a) * 45 * dt;
        }
      }
    }

    // Carry the ink along its velocity, then soften and fade it.
    const { cols, rows } = this;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const i = row * cols + col;
        this.scratch[i] = sampleField(
          this.ink,
          cols,
          rows,
          col - (this.vx[i] * dt) / FIELD,
          row - (this.vy[i] * dt) / FIELD,
        );
      }
    }
    const fade = Math.exp(-dt * 1.6);
    const calm = Math.exp(-dt * 1.8);
    let peak = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const i = row * cols + col;
        const at = (c: number, r: number) => this.scratch[r * cols + c];
        const near =
          at(Math.max(col - 1, 0), row) +
          at(Math.min(col + 1, cols - 1), row) +
          at(col, Math.max(row - 1, 0)) +
          at(col, Math.min(row + 1, rows - 1));
        const v = Math.min(
          Math.max((this.scratch[i] * 0.84 + near * 0.04) * fade - 0.002, 0),
          1,
        );
        this.ink[i] = v;
        if (v > peak) peak = v;
        this.vx[i] *= calm;
        this.vy[i] *= calm;
      }
    }
    this.peak = peak;
  }
}
