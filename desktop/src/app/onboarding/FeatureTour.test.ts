// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FEATURE_TOUR_STORAGE_KEY,
  TOUR_SPOTS,
  loadTourSeen,
} from "./model/featureTour";
import { FeatureTour } from "./FeatureTour";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

function render(props: Partial<ComponentProps<typeof FeatureTour>> = {}) {
  act(() => root.render(createElement(FeatureTour, { onClose: () => {}, ...props })));
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(label),
  );
  if (!match) throw new Error(`missing button: ${label}`);
  return match;
}

function anchorAll() {
  for (const spot of TOUR_SPOTS) {
    const el = document.createElement("div");
    el.setAttribute("data-tour", spot.id);
    document.body.append(el);
  }
}

describe("FeatureTour", () => {
  it("anchors each step to its data-tour target and records it as seen", () => {
    anchorAll();
    render();

    const bubble = document.querySelector('[data-tour-bubble="rail"]');
    expect(bubble).not.toBeNull();
    expect(document.body.textContent).toContain("Your workspaces");

    act(() => button("Next").click());
    expect(document.querySelector('[data-tour-bubble="composer"]')).not.toBeNull();
    expect(loadTourSeen()).toContain("rail");
    expect(JSON.parse(localStorage.getItem(FEATURE_TOUR_STORAGE_KEY) ?? "{}")).toEqual({
      seen: ["rail"],
    });
  });

  it("opens each card with the tour's own band, not an announcement's", () => {
    anchorAll();
    render();
    // The band is shared with the announcement sheets, so the marker says who
    // opened it: a selector looking for an announcement must not find the tour.
    const band = document.querySelector('[data-hero-band="tour"]');
    expect(band).not.toBeNull();
    expect(document.querySelector('[data-hero-band="announcement"]')).toBeNull();
  });

  it("anchors the inbox step on the rail control when it is the first one up", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => JSON.stringify({ seen: ["rail", "composer", "changes", "browser"] }),
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
    });
    const el = document.createElement("div");
    el.setAttribute("data-tour", "inbox");
    document.body.append(el);
    render();
    expect(document.querySelector('[data-tour-bubble="inbox"]')).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it("centers its cards when no target is mounted instead of vanishing", () => {
    render();
    // No anchors at all: every card still shows, centered, so the tour runs.
    expect(document.querySelector("[data-tour-side]")?.getAttribute("data-tour-side")).toBe(
      "center",
    );
    for (let i = 0; i < TOUR_SPOTS.length; i++) {
      expect(document.querySelector(`[data-tour-bubble="${TOUR_SPOTS[i].id}"]`)).not.toBeNull();
      expect(document.body.textContent).toContain(TOUR_SPOTS[i].title);
      if (i < TOUR_SPOTS.length - 1) act(() => button("Next").click());
    }
    act(() => button("Skip tour").click());
  });

  it("skips a step whose control is not on screen", () => {
    // Only the composer has a box on screen, so the rail step is skipped rather
    // than pointing a highlight at nothing.
    const el = document.createElement("div");
    el.setAttribute("data-tour", "composer");
    document.body.append(el);
    const box = (left: number, top: number) => ({
      left,
      top,
      right: left + 120,
      bottom: top + 40,
      width: 120,
      height: 40,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this === el ? box(40, 40) : box(0, 0);
    });
    render();
    expect(document.querySelector('[data-tour-bubble="composer"]')).not.toBeNull();
    expect(document.querySelector('[data-tour-bubble="rail"]')).toBeNull();
    expect(document.body.textContent).toContain("Tour 1 of 1");
  });

  it("marks every remaining step seen when the tour is skipped", () => {
    anchorAll();
    const onClose = vi.fn();
    render({ onClose });
    act(() => button("Skip tour").click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(loadTourSeen().sort()).toEqual(TOUR_SPOTS.map((spot) => spot.id).sort());
  });

  it("finishes after the last spot and closes", () => {
    const onClose = vi.fn();
    anchorAll();
    render({ onClose });

    for (let i = 0; i < TOUR_SPOTS.length - 1; i++) {
      act(() => button("Next").click());
    }
    act(() => button("Done").click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(loadTourSeen().sort()).toEqual(TOUR_SPOTS.map((s) => s.id).sort());
  });
});
