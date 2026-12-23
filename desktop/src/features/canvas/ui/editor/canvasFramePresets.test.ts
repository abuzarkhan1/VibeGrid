import { describe, expect, it } from "vitest";
import {
  CANVAS_FRAME_PRESETS,
  placementForPresetFrame,
} from "./canvasFramePresets";

describe("canvasFramePresets", () => {
  it("centers a preset frame inside the viewport on an empty page", () => {
    const rect = placementForPresetFrame(
      [],
      { x: 0, y: 0, zoom: 1 },
      { width: 1000, height: 800 },
      { width: 400, height: 300 },
    );
    expect(rect).toEqual({ x: 300, y: 250, width: 400, height: 300 });
  });

  it("places a new preset frame to the right of the rightmost visible frame", () => {
    const rect = placementForPresetFrame(
      [
        { x: 40, y: 80, width: 320, height: 200 },
        { x: 500, y: 120, width: 400, height: 300 },
        { x: 2000, y: 0, width: 100, height: 100, hidden: true },
      ],
      { x: 0, y: 0, zoom: 1 },
      { width: 1000, height: 800 },
      CANVAS_FRAME_PRESETS[0]!,
    );
    expect(rect).toEqual({ x: 964, y: 120, width: 1440, height: 900 });
  });
});
