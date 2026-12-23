import {
  screenToWorld,
  type CanvasCamera,
  type CanvasSize,
} from "../../model/canvasCamera";
import type { GestureRect } from "../../model/canvasGestures";
import type { DesignFrame } from "../../model/types";

export interface CanvasFramePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  category: "screen" | "component";
}

export const CANVAS_FRAME_PRESETS: readonly CanvasFramePreset[] = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900, category: "screen" },
  { id: "mobile", label: "Mobile", width: 390, height: 844, category: "screen" },
  { id: "tablet", label: "Tablet", width: 834, height: 1194, category: "screen" },
  { id: "slide", label: "Slide 16:9", width: 1280, height: 720, category: "screen" },
  { id: "card", label: "Card", width: 480, height: 360, category: "component" },
  { id: "square", label: "Square", width: 600, height: 600, category: "component" },
];

const FRAME_GUTTER = 64;

export function placementForPresetFrame(
  frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[],
  camera: CanvasCamera,
  viewport: CanvasSize,
  preset: Pick<CanvasFramePreset, "width" | "height">,
): GestureRect {
  const visible = frames.filter((frame) => !frame.hidden);
  if (visible.length === 0) {
    if (viewport.width > 0 && viewport.height > 0) {
      const center = screenToWorld(camera, {
        x: viewport.width / 2,
        y: viewport.height / 2,
      });
      return {
        x: Math.round(center.x - preset.width / 2),
        y: Math.round(center.y - preset.height / 2),
        width: preset.width,
        height: preset.height,
      };
    }
    return { x: 80, y: 80, width: preset.width, height: preset.height };
  }
  let rightmost = visible[0]!;
  for (const frame of visible) {
    if (frame.x + frame.width > rightmost.x + rightmost.width) {
      rightmost = frame;
    }
  }
  return {
    x: Math.round(rightmost.x + rightmost.width + FRAME_GUTTER),
    y: Math.round(rightmost.y),
    width: preset.width,
    height: preset.height,
  };
}
