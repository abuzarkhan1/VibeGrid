// CSS pixels. The sparse trail and the wave share the same fixed character grid.
const CELL = 12;
const FADE = 0.52;
const GLYPHS = ".,:;+=x*#";
type Point = { x: number; y: number };

export class AsciiField {
  width = 0;
  height = 0;
  press: Point | null = null;
  private last: Point | null = null;
  private cells = new Map<number, Point & { life: number }>();
  private waves: (Point & { age: number })[] = [];

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  quiet() {
    return !this.cells.size && !this.waves.length;
  }

  left() {
    this.last = null;
  }

  moved(x: number, y: number) {
    const wake = this.quiet();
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
    if (this.waves.length >= 3) this.waves.shift();
    this.waves.push({ ...this.press, age: 0 });
    this.press = null;
  }

  step(dt: number) {
    for (const [key, cell] of this.cells) {
      cell.life -= dt;
      if (cell.life <= 0) this.cells.delete(key);
    }
    for (const wave of this.waves) wave.age += dt;
    this.waves = this.waves.filter((wave) => wave.age < 1.25);
  }

  paint(ctx: CanvasRenderingContext2D) {
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.fillStyle = "#d4e5ef";
    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const draw = (col: number, row: number, weight: number) => {
      const seed = (((col * 73) ^ (row * 151) ^ (col * row * 31)) & 255) / 255;
      if (weight < 0.06 + seed * 0.2) return;
      ctx.globalAlpha = weight * (0.38 + seed * 0.38);
      const glyph = Math.floor(
        weight * (GLYPHS.length - 1) * (1 - seed * 0.55),
      );
      ctx.fillText(GLYPHS[glyph], (col + 0.5) * CELL, (row + 0.5) * CELL);
    };
    for (const cell of this.cells.values())
      draw(cell.x, cell.y, cell.life / FADE);
    for (const { x, y, age } of this.waves) {
      const t = age / 1.25;
      const reach = Math.hypot(
        Math.max(x, this.width - x),
        Math.max(y, this.height - y),
      );
      const radius = (reach + 55) * (1 - (1 - t) ** 1.6);
      const band = 44 + 24 * t;
      // Only sample the annulus, even on a large external monitor.
      for (let row = 0; row * CELL < this.height; row++) {
        const dy = (row + 0.5) * CELL - y;
        if (Math.abs(dy) > radius + band) continue;
        const outer = Math.sqrt((radius + band) ** 2 - dy * dy);
        const inner = Math.sqrt(
          Math.max(0, Math.max(0, radius - band) ** 2 - dy * dy),
        );
        for (
          let col = Math.max(0, Math.floor((x - outer) / CELL));
          col * CELL < Math.min(this.width, x + outer);
          col++
        ) {
          const dx = (col + 0.5) * CELL - x;
          if (Math.abs(dx) < inner) {
            col = Math.max(col, Math.ceil((x + inner) / CELL - 0.5) - 1);
            continue;
          }
          const offset = Math.hypot(dx, dy) - radius;
          const crest = Math.max(0, 1 - Math.abs(offset) / band);
          draw(col, row, crest ** 1.5 * (1 - t * t));
        }
      }
    }
    ctx.restore();
  }
}
