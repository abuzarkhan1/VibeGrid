// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCropRect, ScreenMarkupCanvas } from "./ScreenMarkupCanvas";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function pointerDrag(
  target: Element,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  target.dispatchEvent(
    new MouseEvent("pointerdown", {
      clientX: from.x,
      clientY: from.y,
      bubbles: true,
    }),
  );
  target.dispatchEvent(
    new MouseEvent("pointerup", {
      clientX: to.x,
      clientY: to.y,
      bubbles: true,
    }),
  );
}

function findButton(label: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!btn) throw new Error(`Button "${label}" not found`);
  return btn;
}

describe("ScreenMarkupCanvas", () => {
  it("computes normalized crop rectangles from reversed pointer drags", async () => {
    expect(normalizeCropRect(240, 180, 40, 30)).toEqual({
      x: 40,
      y: 30,
      width: 200,
      height: 150,
    });

    await act(async () => {
      root.render(
        createElement(ScreenMarkupCanvas, {
          teammates: [{ id: "tm-lead", name: "Lead" }],
          onSubmit: vi.fn(),
          onCancel: vi.fn(),
        }),
      );
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    await act(async () => {
      pointerDrag(dialog, { x: 260, y: 210 }, { x: 60, y: 50 });
    });

    const cropBox = container.querySelector<HTMLElement>("[data-screen-crop]");
    expect(cropBox).not.toBeNull();
    expect(cropBox?.style.left).toBe("60px");
    expect(cropBox?.style.top).toBe("50px");
    expect(cropBox?.style.width).toBe("200px");
    expect(cropBox?.style.height).toBe("160px");
  });

  it("records pen and redact marks, undoes the last mark via Cmd+Z, and submits with selected teammate", async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();

    await act(async () => {
      root.render(
        createElement(ScreenMarkupCanvas, {
          teammates: [
            { id: "tm-lead", name: "Lead" },
            { id: "tm-qa", name: "QA" },
          ],
          onSubmit,
          onCancel,
        }),
      );
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    await act(async () => {
      pointerDrag(dialog, { x: 20, y: 30 }, { x: 220, y: 180 });
    });

    await act(async () => {
      findButton("Draw").click();
    });
    await act(async () => {
      pointerDrag(dialog, { x: 40, y: 40 }, { x: 140, y: 120 });
    });
    expect(container.querySelectorAll("svg polyline")).toHaveLength(1);

    await act(async () => {
      findButton("Redact").click();
    });
    await act(async () => {
      pointerDrag(dialog, { x: 150, y: 60 }, { x: 210, y: 110 });
    });
    expect(container.querySelectorAll("svg rect")).toHaveLength(1);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(container.querySelectorAll("svg rect")).toHaveLength(0);
    expect(container.querySelectorAll("svg polyline")).toHaveLength(1);

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Target teammate"]',
    )!;
    await act(async () => {
      select.value = "tm-qa";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[placeholder*="Ask about"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "  Inspect this clipped header  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      findButton("Ask").click();
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      teammateId: "tm-qa",
      prompt: "Inspect this clipped header",
      crop: { x: 20, y: 30, width: 200, height: 150 },
      marks: [
        {
          kind: "pen",
          points: [
            { x: 40, y: 40 },
            { x: 140, y: 120 },
          ],
          color: "#ef4444",
        },
      ],
    });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("closes on Escape", async () => {
    const onCancel = vi.fn();

    await act(async () => {
      root.render(
        createElement(ScreenMarkupCanvas, {
          teammates: [{ id: "tm-lead", name: "Lead" }],
          onSubmit: vi.fn(),
          onCancel,
        }),
      );
    });

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
