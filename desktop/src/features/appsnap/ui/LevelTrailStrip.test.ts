// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LevelTrailStrip } from "./LevelTrailStrip";

let root: Root;
let container: HTMLDivElement;

function render(levels: number[]) {
  act(() =>
    root.render(createElement(LevelTrailStrip, { active: true, levels })),
  );
}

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

it("draws one bar per level while a trail capture runs", () => {
  render([12, 50, 100]);
  const strip = container.querySelector('[role="img"]');
  expect(strip?.getAttribute("aria-label")).toBe("Microphone levels");
  const bars = [...container.querySelectorAll<HTMLElement>("[data-level]")];
  expect(bars.map((bar) => bar.style.height)).toEqual(["12%", "50%", "100%"]);
  expect(bars.map((bar) => bar.dataset.level)).toEqual(["12", "50", "100"]);
});

it("renders nothing when the capture settles or has no samples", () => {
  render([]);
  expect(container.innerHTML).toBe("");
  act(() =>
    root.render(
      createElement(LevelTrailStrip, { active: false, levels: [40] }),
    ),
  );
  expect(container.innerHTML).toBe("");
});
