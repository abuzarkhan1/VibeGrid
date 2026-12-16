import { describe, expect, it } from "vitest";
import { AsciiField, SPINNER_FRAMES } from "./asciiField";

function field() {
  const value = new AsciiField();
  value.resize(600, 400);
  return value;
}

function stubContext() {
  const calls = { glyphs: [] as string[] };
  const ctx = {
    clearRect() {},
    save() {},
    restore() {},
    fillText(text: string) {
      calls.glyphs.push(text);
    },
    set fillStyle(_value: string) {},
    set globalAlpha(_value: number) {},
    set font(_value: string) {},
    set textAlign(_value: string) {},
    set textBaseline(_value: string) {},
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe("ascii field transitions", () => {
  it("cycles Claude Code's thinking mark forward and back", () => {
    expect(SPINNER_FRAMES).toEqual([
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
    ]);
  });

  it("wakes for the arrival bloom, then sleeps once it settles", () => {
    const value = field();
    expect(value.quiet()).toBe(true);
    value.begin(1);
    expect(value.quiet()).toBe(false);
    value.step(0.5);
    expect(value.quiet()).toBe(false);
    value.step(0.6);
    expect(value.quiet()).toBe(true);
  });

  it("paints the constellation from the thinking frames and advances it", () => {
    const value = field();
    value.begin(2);
    value.step(0.5);
    const first = stubContext();
    value.paint(first.ctx);
    expect(first.calls.glyphs.length).toBeGreaterThan(0);
    for (const glyph of first.calls.glyphs)
      expect(SPINNER_FRAMES).toContain(glyph);
    // Staggered phases show several frames of the cycle at once.
    expect(new Set(first.calls.glyphs).size).toBeGreaterThan(1);

    // Two frames later every mark has stepped to a different glyph.
    const next = stubContext();
    value.step(0.24);
    value.paint(next.ctx);
    expect(next.calls.glyphs).not.toEqual(first.calls.glyphs);
  });

  it("paints nothing after the constellation settles", () => {
    const value = field();
    value.begin(0.5);
    value.step(1);
    const after = stubContext();
    value.paint(after.ctx);
    expect(after.calls.glyphs).toHaveLength(0);
  });

  it("settles the trail only after the pointer has been inside", () => {
    const value = field();
    expect(value.left()).toBe(false);
    value.moved(100, 100);
    expect(value.left()).toBe(true);
    expect(value.left()).toBe(false);
  });

  it("keeps a click ripple independent of the constellation", () => {
    const value = field();
    value.pressed(300, 200);
    value.released();
    expect(value.quiet()).toBe(false);
    value.step(2.5);
    expect(value.quiet()).toBe(true);
  });

  it("paints a click ripple before it fades out", () => {
    const value = field();
    value.pressed(300, 200);
    value.released();
    value.step(0.3);
    const frame = stubContext();
    value.paint(frame.ctx);
    expect(frame.calls.glyphs.length).toBeGreaterThan(0);
  });

  it("reveals the field through a decode band: dark, scrambling, then settled", () => {
    const value = field();
    // Nothing is painted before the band starts.
    const before = stubContext();
    value.paint(before.ctx);
    expect(before.calls.glyphs).toHaveLength(0);

    // The band is already on screen at its own first frame: the sweep spans the
    // marks' range, so it does not spend its opening off the corner.
    value.decode(4);
    const early = stubContext();
    value.paint(early.ctx);
    const total = early.calls.glyphs.length;
    expect(total).toBeGreaterThan(0);

    // Partway across some marks have settled while the band still scrambles
    // the ones it is over.
    value.step(0.5);
    const middle = stubContext();
    value.paint(middle.ctx);
    expect(middle.calls.glyphs.length).toBeGreaterThan(total);
    const settledSoFar = middle.calls.glyphs.filter((glyph) =>
      SPINNER_FRAMES.includes(glyph),
    ).length;
    expect(settledSoFar).toBeGreaterThan(0);
    expect(settledSoFar).toBeLessThan(middle.calls.glyphs.length);

    // The band finishes: every mark is settled and the constellation is held.
    value.step(0.8);
    const after = stubContext();
    value.paint(after.ctx);
    expect(after.calls.glyphs.length).toBeGreaterThan(total);
    expect(after.calls.glyphs.every((glyph) => SPINNER_FRAMES.includes(glyph))).toBe(
      true,
    );
    expect(value.quiet()).toBe(false);

    // Once the arrival's own window runs out the whole field sleeps.
    value.step(4);
    expect(value.quiet()).toBe(true);
    const slept = stubContext();
    value.paint(slept.ctx);
    expect(slept.calls.glyphs).toHaveLength(0);
  });

  it("re-scrambles a banded glyph rather than holding it still", () => {
    const value = field();
    value.decode(6);
    // Reach the middle of the sweep, where the band has cells under it.
    value.step(0.55);
    const first = stubContext();
    value.paint(first.ctx);
    const scrambled = first.calls.glyphs.filter(
      (glyph) => !SPINNER_FRAMES.includes(glyph),
    );
    expect(scrambled.length).toBeGreaterThan(0);

    value.step(0.1);
    const next = stubContext();
    value.paint(next.ctx);
    expect(next.calls.glyphs).not.toEqual(first.calls.glyphs);
  });

  it("keeps the band out of the quiet check once it has run its course", () => {
    const value = field();
    value.decode(0.2);
    expect(value.quiet()).toBe(false);
    value.step(1.3);
    expect(value.quiet()).toBe(true);
  });
});
