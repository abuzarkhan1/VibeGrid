// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThemeHue, loadThemeSaturation } from "../../features/settings/model/appearance";
import { OnboardingDialog } from "./OnboardingDialog";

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

function render(
  props: Partial<ComponentProps<typeof OnboardingDialog>> = {},
) {
  act(() =>
    root.render(
      createElement(OnboardingDialog, {
        projectCount: 0,
        onAddProject: () => {},
        onStartTour: () => {},
        onClose: () => {},
        ...props,
      }),
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(label),
  );
  if (!match) throw new Error(`missing button: ${label}`);
  return match;
}

function step(): string | null | undefined {
  return document.querySelector("[data-onboarding-step]")?.getAttribute(
    "data-onboarding-step",
  );
}

describe("OnboardingDialog", () => {
  it("starts on welcome and walks the steps in order without leaving them", () => {
    render();
    expect(step()).toBe("welcome");
    expect(document.body.textContent).toContain("Welcome to VibeGrid");
    expect(document.querySelector('img[src="/stitch.webp"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Back");

    act(() => button("Get started").click());
    expect(step()).toBe("providers");
    act(() => button("Back").click());
    expect(step()).toBe("welcome");
    act(() => button("Skip").click());
  });

  it("reaches every step and finishes through onClose", () => {
    const onClose = vi.fn();
    const onStartTour = vi.fn();
    render({ onClose, onStartTour });

    act(() => button("Get started").click());
    act(() => button("Continue").click());
    act(() => button("Continue").click());
    act(() => button("Continue").click());
    expect(step()).toBe("privacy");
    const shares = [...document.querySelectorAll<HTMLInputElement>("[data-onboarding-share]")];
    expect(shares.map((input) => input.checked)).toEqual([false, false]);
    act(() => button("Continue").click());
    expect(step()).toBe("tour");
    act(() => button("Show me around").click());
    expect(onStartTour).toHaveBeenCalledTimes(1);

    act(() => button("Continue").click());
    expect(step()).toBe("done");
    act(() => button("Finish").click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("adds a project from the project step and applies a theme seed", () => {
    const onAddProject = vi.fn();
    render({ onAddProject });

    act(() => button("Get started").click());
    act(() => button("Continue").click());
    expect(step()).toBe("project");
    act(() => button("Add project").click());
    expect(onAddProject).toHaveBeenCalledTimes(1);
    act(() => button("Continue").click());

    expect(step()).toBe("theme");
    const seed = document.querySelector<HTMLButtonElement>(
      '[data-theme-seed="violet"]',
    );
    expect(seed).not.toBeNull();
    act(() => seed?.click());
    expect(loadThemeHue()).toBeTypeOf("number");
    expect(loadThemeSaturation()).toBeTypeOf("number");
    expect(
      localStorage.getItem("vibegrid.themeHue") ??
        localStorage.getItem("vibegrid.themeSaturation"),
    ).not.toBeNull();
  });

  it("skips out of the flow through onClose", () => {
    const onClose = vi.fn();
    render({ onClose });
    act(() => button("Skip").click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
