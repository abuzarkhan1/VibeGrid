import { describe, expect, it } from "vitest";
import {
  BAYER4,
  CHARGE,
  InkFieldSim,
  SPINNER_INK,
  inked,
  rippleFront,
  rippleLife,
  sampleField,
} from "./inkField";

function sim(): InkFieldSim {
  const field = new InkFieldSim();
  field.resize(600, 400);
  // The arrival greeting is not part of these cases.
  field.ripples.length = 0;
  return field;
}

describe("ink field simulation", () => {
  it("a trail inks the field then fades to sleep", () => {
    const field = sim();
    expect(field.quiet()).toBe(true);
    field.moved(100, 100, 0);
    field.moved(300, 120, 0.033);
    field.step(0.033);
    expect(field.peak).toBeGreaterThan(0.3);
    for (let i = 0; i < 400; i += 1) field.step(0.033);
    expect(field.quiet()).toBe(true);
  });

  it("a longer hold bursts harder, and a charged burst echoes", () => {
    const field = sim();
    field.pressed(300, 200);
    field.released();
    const tap = field.ripples[0].strength;
    expect(field.ripples).toHaveLength(1);

    field.ripples.length = 0;
    field.pressed(300, 200);
    for (let i = 0; i < Math.ceil(CHARGE / 0.03); i += 1) field.step(0.03);
    field.released();
    expect(field.ripples[0].strength).toBeGreaterThan(tap);
    expect(field.ripples).toHaveLength(2);
    expect(field.ripples[1].age).toBeLessThan(0);
  });

  it("a short hold stays a single ripple", () => {
    const field = sim();
    field.pressed(300, 200);
    for (let i = 0; i < 5; i += 1) field.step(0.03);
    field.released();
    expect(field.ripples).toHaveLength(1);
  });

  it("holding keeps the field awake and leaving drops the trail", () => {
    const field = sim();
    field.pressed(300, 200);
    expect(field.quiet()).toBe(false);
    field.released();
    field.ripples.length = 0;
    expect(field.quiet()).toBe(true);
    field.moved(10, 10, 1);
    field.moved(410, 10, 1.033);
    expect(field.splats.length).toBeGreaterThan(0);
    field.splats.length = 0;
    field.left();
    field.moved(200, 100, 2);
    expect(field.splats).toHaveLength(0);
  });

  it("a ripple front expands, decays, then dies", () => {
    const field = sim();
    field.pressed(300, 200);
    field.released();
    const ripple = field.ripples[0];
    const life = rippleLife(ripple);
    ripple.age = 0.2;
    const early = rippleFront(ripple);
    expect(early).not.toBeNull();
    expect(early![0]).toBeGreaterThan(0);
    ripple.age = life * 0.5;
    const mid = rippleFront(ripple);
    expect(mid![0]).toBeGreaterThan(early![0]);
    expect(mid![1]).toBeLessThan(early![1]);
    expect(rippleFront({ ...ripple, age: -0.14 })).toBeNull();
  });
});

describe("halftone paint math", () => {
  it("inks exactly a quarter of the cells for a quarter tone", () => {
    let count = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        if (inked(col, row, 0.26)) count += 1;
      }
    }
    expect(count).toBe(4);
    expect([...BAYER4].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 16 }, (_, i) => i),
    );
  });

  it("keeps the working spinner's slate, peach and pink", () => {
    expect(SPINNER_INK).toEqual([
      { hex: "#6f84a3", ink: 0.14, lit: 0.18 },
      { hex: "#e8b583", ink: 0.18, lit: 0.24 },
      { hex: "#e47fa6", ink: 0.24, lit: 0.3 },
    ]);
  });

  it("samples the field bilinearly and clamps outside it", () => {
    const cols = 2;
    const field = Float32Array.from([0, 1, 0, 1]);
    expect(sampleField(field, cols, 2, 0, 0)).toBe(0);
    expect(sampleField(field, cols, 2, 0.5, 0)).toBeCloseTo(0.5);
    expect(sampleField(field, cols, 2, 1, 1)).toBeCloseTo(1);
    expect(sampleField(field, cols, 2, -10, 99)).toBe(0);
    expect(sampleField(field, cols, 2, 99, 0.5)).toBeCloseTo(1, 2);
  });
});
