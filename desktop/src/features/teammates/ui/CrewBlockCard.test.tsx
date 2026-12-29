// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrewBlockCard } from "./CrewBlockCard";
import { CrewHoldButton } from "./CrewHoldButton";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CrewBlockCard & CrewHoldButton", () => {
  it("neutralizes .tm-hold-btn--active .tm-hold-btn__fill under both prefers-reduced-motion and html[data-motion='reduced'] after the base rule", () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), "src/features/teammates/styles/teammates.css"),
      "utf8",
    );

    const baseMatch = /\.tm-hold-btn--active\s+\.tm-hold-btn__fill\s*\{([^}]+)\}/.exec(css);
    expect(baseMatch).not.toBeNull();
    const baseIndex = baseMatch!.index;
    const baseBody = baseMatch![1]!;
    expect(baseBody).toContain("transform: scaleX(1)");
    expect(baseBody).toContain("transition: transform var(--tm-hold-ms, 750ms) linear");
    expect(baseBody).not.toContain("!important");

    const afterBase = css.slice(baseIndex + baseMatch![0].length);

    const mediaReducedMatch =
      /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{[\s\S]*?\.tm-hold-btn--active\s+\.tm-hold-btn__fill\s*\{([^}]+)\}/.exec(
        afterBase,
      );
    expect(mediaReducedMatch).not.toBeNull();
    const mediaBody = mediaReducedMatch![1]!;
    expect(mediaBody).not.toContain("!important");
    expect(mediaBody).not.toMatch(/transition\s*:[^;]*transform/);
    expect(mediaBody).toMatch(/transition\s*:\s*(?:none|opacity\s+(?:[0-9]{1,2}|100)ms\b)/);

    const dataMotionMatch =
      /html\[data-motion="reduced"\]\s+\.tm-hold-btn--active\s+\.tm-hold-btn__fill\s*\{([^}]+)\}/.exec(
        afterBase,
      );
    expect(dataMotionMatch).not.toBeNull();
    const dataMotionBody = dataMotionMatch![1]!;
    expect(dataMotionBody).not.toContain("!important");
    expect(dataMotionBody).not.toMatch(/transition\s*:[^;]*transform/);
    expect(dataMotionBody).toMatch(/transition\s*:\s*(?:none|opacity\s+(?:[0-9]{1,2}|100)ms\b)/);
  });

  it("renders full 2-column card when unresolved and collapses to an expandable 1-line audit pill when resolved", async () => {
    await act(async () => {
      root.render(
        createElement(
          CrewBlockCard,
          {
            icon: createElement("span", { "data-testid": "icon" }, "!"),
            tone: "warning",
            title: "Run tests",
            subtitle: "Needs approval",
            actions: createElement("button", { type: "button" }, "Approve"),
          },
          createElement("pre", null, "npm test -- --run"),
        ),
      );
    });

    expect(container.querySelector(".tm-block-card.tm-block-card--warning")).not.toBeNull();
    expect(container.querySelector(".tm-block-card__mark")).not.toBeNull();
    expect(container.querySelector(".tm-block-card__content")).not.toBeNull();
    expect(container.textContent).toContain("Run tests");
    expect(container.textContent).toContain("Needs approval");
    expect(container.textContent).toContain("npm test -- --run");
    expect(container.querySelector(".tm-block-pill")).toBeNull();

    await act(async () => {
      root.render(
        createElement(
          CrewBlockCard,
          {
            icon: createElement("span", null, "!"),
            title: "Approved",
            resolved: { status: "approved", summary: "npm test" },
          },
          createElement("pre", null, "npm test -- --run"),
        ),
      );
    });

    const pill = container.querySelector<HTMLButtonElement>(".tm-block-pill")!;
    expect(pill).not.toBeNull();
    expect(pill.classList.contains("tm-block-pill--success")).toBe(true);
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".tm-block-resolved__body")).toBeNull();

    await act(async () => {
      pill.click();
    });
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".tm-block-resolved__body")?.textContent).toContain(
      "npm test -- --run",
    );
  });

  it("enforces pointer hold duration and cancels on early release or pointer leave", async () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();

    await act(async () => {
      root.render(
        createElement(CrewHoldButton, {
          label: "Force clean",
          holdMs: 750,
          onConfirm,
        }),
      );
    });

    const btn = container.querySelector<HTMLButtonElement>(".tm-hold-btn")!;
    expect(btn).not.toBeNull();

    await act(async () => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 2, bubbles: true }));
      vi.advanceTimersByTime(800);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
      vi.advanceTimersByTime(100);
      btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      vi.advanceTimersByTime(700);
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(btn.classList.contains("tm-hold-btn--active")).toBe(false);

    await act(async () => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
      vi.advanceTimersByTime(400);
      btn.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: null }));
      vi.advanceTimersByTime(400);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
      vi.advanceTimersByTime(400);
      btn.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true }));
      vi.advanceTimersByTime(400);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
    });
    expect(btn.classList.contains("tm-hold-btn--active")).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(750);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.classList.contains("tm-hold-btn--active")).toBe(false);
  });

  it("stays operable via keyboard Enter and Space hold-to-confirm and cancels on early keyup or blur", async () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();

    await act(async () => {
      root.render(
        createElement(CrewHoldButton, {
          label: "Delete branch",
          holdMs: 750,
          onConfirm,
        }),
      );
    });

    const btn = container.querySelector<HTMLButtonElement>(".tm-hold-btn")!;

    await act(async () => {
      btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      vi.advanceTimersByTime(200);
      btn.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
      vi.advanceTimersByTime(600);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      btn.focus();
      btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      vi.advanceTimersByTime(300);
      btn.blur();
      vi.advanceTimersByTime(500);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      vi.advanceTimersByTime(250);
      btn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }),
      );
      vi.advanceTimersByTime(500);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      vi.advanceTimersByTime(750);
    });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
