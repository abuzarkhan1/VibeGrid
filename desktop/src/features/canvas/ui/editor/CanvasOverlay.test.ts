// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rotatePointAround } from "../../model/canvasGestures";
import type { CanvasCamera } from "../../model/canvasCamera";
import { CanvasOverlay } from "./CanvasOverlay";
import { CanvasZoomField } from "./CanvasZoomField";

let container: HTMLDivElement;
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("CanvasOverlay & CanvasZoomField regressions", () => {
  it("anchors the rotate handle knob at the rotated stem origin", () => {
    const rect = { x: 100, y: 80, width: 200, height: 100 };
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const topMid = { x: center.x, y: rect.y };
    const expected = rotatePointAround(center, topMid, 90);

    act(() => {
      root.render(
        createElement(CanvasOverlay, {
          frames: [
            {
              id: "frame-1",
              title: "Frame 1",
              x: 0,
              y: 0,
              width: 400,
              height: 400,
              revision: 1,
              layers: {
                roots: ["layer-1"],
                nodes: [
                  {
                    id: "layer-1",
                    tag: "div",
                    kind: "element",
                    name: "Box",
                    children: [],
                  },
                ],
              },
            },
          ],
          selection: {
            frameIds: ["frame-1"],
            layerIds: ["layer-1"],
            activeFrameId: "frame-1",
          },
          layerRects: [
            {
              frameId: "frame-1",
              layerId: "layer-1",
              rect,
              kind: "element",
              rotation: 90,
            },
          ],
          zoom: 1,
        }),
      );
    });

    const knob = container.querySelector<HTMLDivElement>(
      '[data-canvas-handle="rotate"]',
    );
    expect(knob).not.toBeNull();
    expect(parseFloat(knob!.style.left)).toBeCloseTo(expected.x, 3);
    expect(parseFloat(knob!.style.top)).toBeCloseTo(expected.y, 3);
  });

  it("tracks live zoom during uncommitted frames and preserves typing across commits", () => {
    let listener: ((camera: CanvasCamera) => void) | null = null;
    const onZoomChange = vi.fn();
    const subscribeFrame = (cb: (camera: CanvasCamera) => void) => {
      listener = cb;
      return () => {
        listener = null;
      };
    };

    const renderZoom = (zoom: number) => {
      act(() => {
        root.render(
          createElement(CanvasZoomField, {
            zoom,
            onZoomChange,
            subscribeFrame,
          }),
        );
      });
    };

    renderZoom(1);
    const input = container.querySelector<HTMLInputElement>(
      "[data-canvas-zoom-field]",
    )!;
    expect(input.value).toBe("100%");

    act(() => {
      listener?.({ x: 0, y: 0, zoom: 1.5 });
    });
    expect(input.value).toBe("150%");

    act(() => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
    });
    const setVal = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setVal.call(input, "100");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    renderZoom(1.25);
    expect(input.value).toBe("100");

    act(() => {
      input.blur();
      input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    });
    expect(onZoomChange).toHaveBeenCalledWith(1);
  });
});
