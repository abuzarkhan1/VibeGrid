import { describe, expect, it } from "vitest";
import {
  boxRelativeToFrame,
  clampPointToFrame,
  commentPinAnchor,
  commentPinWorldBox,
  commentPinWorldPosition,
  frameLocalToWorld,
  hitTestCommentPins,
  pointInsideFrame,
  worldToFrameLocal,
} from "./canvasPinPlacement";
import type { CanvasCommentThread, DesignFrame } from "../../model/types";

const frame: DesignFrame = {
  id: "frame-1",
  title: "Frame",
  x: 100,
  y: 50,
  width: 240,
  height: 180,
  revision: 1,
  layers: { roots: [], nodes: [] },
};

function thread(overrides: Partial<CanvasCommentThread> = {}): CanvasCommentThread {
  return {
    id: "thread-1",
    frameId: "frame-1",
    x: 20,
    y: 30,
    status: "open",
    createdAt: 1,
    updatedAt: 1,
    messages: [{ id: "m1", author: "user", text: "hi", createdAt: 1 }],
    ...overrides,
  };
}

describe("frame/world conversions", () => {
  it("converts between frame-local and world coordinates", () => {
    expect(frameLocalToWorld(frame, { x: 10, y: 20 })).toEqual({ x: 110, y: 70 });
    expect(worldToFrameLocal(frame, { x: 110, y: 70 })).toEqual({ x: 10, y: 20 });
  });

  it("clamps points inside the frame", () => {
    expect(clampPointToFrame(frame, { x: -20, y: 500 })).toEqual({ x: 2, y: 178 });
    expect(clampPointToFrame(frame, { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
    expect(clampPointToFrame(frame, { x: Number.NaN, y: 10 })).toEqual({ x: 2, y: 10 });
    expect(pointInsideFrame(frame, { x: 240, y: 180 })).toBe(true);
    expect(pointInsideFrame(frame, { x: 241, y: 180 })).toBe(false);
  });
});

describe("comment pin placement", () => {
  it("places unanchored pins at their stored frame-local point", () => {
    const pin = thread({ x: 20, y: 30 });
    expect(commentPinAnchor(frame, pin)).toEqual({ x: 20, y: 30 });
    expect(commentPinWorldPosition(frame, pin)).toEqual({ x: 120, y: 80 });
    expect(commentPinWorldBox(frame, pin)).toEqual({
      x: 120 - 13,
      y: 80 - 13,
      width: 26,
      height: 26,
    });
  });

  it("clamps unanchored pins to the frame bounds", () => {
    const pin = thread({ x: -50, y: 999 });
    expect(commentPinAnchor(frame, pin)).toEqual({ x: 2, y: 178 });
  });

  it("anchors pins with a layer to the layer's top-right corner", () => {
    const pin = thread({ layerId: "card", x: 0, y: 0 });
    const layerBox = { x: 20, y: 20, width: 160, height: 80 };
    expect(commentPinAnchor(frame, pin, layerBox)).toEqual({ x: 180, y: 20 });
    expect(commentPinWorldPosition(frame, pin, layerBox)).toEqual({ x: 280, y: 70 });
  });

  it("falls back to stored coordinates when the layer box is missing", () => {
    const pin = thread({ layerId: "gone", x: 40, y: 60 });
    expect(commentPinAnchor(frame, pin, null)).toEqual({ x: 40, y: 60 });
  });
});

describe("hit testing pins", () => {
  const threads = [
    thread({ id: "t1", x: 20, y: 30 }),
    thread({ id: "t2", x: 200, y: 150, layerId: "card" }),
  ];
  const layerBoxes = new Map([["card", { x: 100, y: 100, width: 80, height: 40 }]]);

  it("returns the topmost pin under the point", () => {
    // t1 world anchor (120, 80); t2 anchored at (180+100, 100+50) = (280, 150).
    expect(hitTestCommentPins([frame], threads, layerBoxes, { x: 125, y: 85 })).toEqual({
      frameId: "frame-1",
      threadId: "t1",
    });
    expect(hitTestCommentPins([frame], threads, layerBoxes, { x: 282, y: 148 })).toEqual({
      frameId: "frame-1",
      threadId: "t2",
    });
    expect(hitTestCommentPins([frame], threads, layerBoxes, { x: 500, y: 500 })).toBeNull();
  });

  it("skips hidden frames", () => {
    const hidden = { ...frame, hidden: true };
    expect(hitTestCommentPins([hidden], threads, layerBoxes, { x: 120, y: 80 })).toBeNull();
  });
});

describe("boxRelativeToFrame", () => {
  it("subtracts the frame origin from an element rect", () => {
    expect(
      boxRelativeToFrame(
        { left: 150, top: 90, width: 80, height: 40 },
        { left: 100, top: 50 },
      ),
    ).toEqual({ x: 50, y: 40, width: 80, height: 40 });
  });
});
