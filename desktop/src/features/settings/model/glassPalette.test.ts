import { expect, it } from "vitest";
import { glassPalette } from "./glassPalette";

it("chooses contrasting ink and derives the wallpaper hue", () => {
  const sample = (...rgb: number[]) => glassPalette(new Uint8ClampedArray([...rgb, 255]), 1);
  expect(sample(230, 240, 250)).toEqual({ bright: true, hue: 210 });
  expect(sample(10, 45, 10)).toEqual({ bright: false, hue: 120 });
  expect(sample(252, 193, 134)).toEqual({ bright: true, hue: 30 });
  expect(sample(30, 30, 30)).toEqual({ bright: false, hue: 212 });
});
