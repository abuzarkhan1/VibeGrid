// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  animateExitSnapshot,
  panelTiming,
  canAnimateElement,
  MOTION_DURATION_MODAL_CLOSE,
  MOTION_EASE_PANEL,
  prefersReducedMotion,
} from "./motion";
import { Modal } from "../ui/Modal";
import { Popover } from "../ui/Popover";
import { RevealHeight } from "../ui/RevealHeight";

let container: HTMLDivElement;
let root: Root;

function measuredRect(width = 320, height = 200): DOMRect {
  return {
    left: 100,
    top: 100,
    right: 100 + width,
    bottom: 100 + height,
    width,
    height,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  } as DOMRect;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  delete document.documentElement.dataset.motion;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  delete document.documentElement.dataset.motion;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("motion helpers", () => {
  it("shortens a reversed slide in proportion to remaining travel", () => {
    expect(panelTiming(75, 100, 100, true).duration).toBe(120);
    expect(panelTiming(25, 0, 100, false).duration).toBe(100);
  });

  it("dismisses an interrupted popover from its visible opacity and scroll offset", async () => {
    const surface = document.createElement("div");
    surface.style.opacity = "0.46";
    const list = surface.appendChild(document.createElement("div"));
    document.body.append(surface);
    list.scrollTop = 42;
    surface.getBoundingClientRect = () => measuredRect();
    const animate = vi.spyOn(HTMLElement.prototype, "animate").mockReturnValue({} as Animation);
    animateExitSnapshot(surface);
    surface.remove();
    await Promise.resolve();
    expect(animate.mock.calls[0][0]).toMatchObject([{ opacity: 0.46 }, { opacity: 0 }]);
    expect(document.body.lastElementChild?.firstElementChild?.scrollTop).toBe(42);
  });

  it("detects reduced motion from both data-motion and matchMedia", () => {
    expect(prefersReducedMotion()).toBe(false);

    document.documentElement.dataset.motion = "reduced";
    expect(prefersReducedMotion()).toBe(true);
    delete document.documentElement.dataset.motion;

    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    expect(prefersReducedMotion()).toBe(true);
  });

  it("checks element WAAPI capability and reduced motion together", () => {
    const el = document.createElement("div");
    Object.defineProperty(el, "animate", {
      value: undefined,
      configurable: true,
    });
    expect(canAnimateElement(el)).toBe(false);

    Object.defineProperty(el, "animate", {
      value: vi.fn(),
      configurable: true,
    });
    expect(canAnimateElement(el)).toBe(true);

    document.documentElement.dataset.motion = "reduced";
    expect(canAnimateElement(el)).toBe(false);
  });
});

describe("unified surface entrance and exit animations", () => {
  it("applies modal-panel on the outer dialog frame and delegates close to the caller without blocking dismissal", async () => {
    const onClose = vi.fn();
    const calls: { options?: KeyframeAnimationOptions }[] = [];
    const animateMock = vi.fn(
      (_keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) => {
        const animation = {
          onfinish: null as (() => void) | null,
          oncancel: null as (() => void) | null,
          cancel: vi.fn(),
        };
        calls.push({
          options: typeof options === "object" ? options : undefined,
        });
        return animation;
      },
    );
    const originalAnimate = HTMLElement.prototype.animate;
    Object.defineProperty(HTMLElement.prototype, "animate", {
      value: animateMock,
      configurable: true,
      writable: true,
    });

    try {
      await act(async () => {
        root.render(
          createElement(Modal, {
            title: "Animated dialog",
            onClose,
            children: "Body",
          }),
        );
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      dialog.getBoundingClientRect = () => measuredRect(480, 320);
      const backdrop = document.body.querySelector<HTMLElement>(".modal-backdrop")!;
      backdrop.getBoundingClientRect = () => measuredRect(1200, 800);
      expect(dialog.className).toContain("modal-panel");

      const closeButton = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="Close"]',
      )!;
      await act(async () => closeButton.click());

      expect(animateMock).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);

      await act(async () => root.render(null));
      await act(async () => Promise.resolve());
      expect(animateMock).toHaveBeenCalledTimes(2);
      expect(calls[1].options?.duration).toBe(MOTION_DURATION_MODAL_CLOSE);
      expect(calls[1].options?.easing).toBe(MOTION_EASE_PANEL);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "animate", {
        value: originalAnimate,
        configurable: true,
        writable: true,
      });
    }
  });

  it("keeps the dialog interactive when a busy caller declines onClose", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        createElement(Modal, {
          title: "Busy dialog",
          onClose,
          children: "Body",
        }),
      );
    });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    const closeButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Close"]',
    )!;
    await act(async () => closeButton.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.style.pointerEvents).toBe("");
    expect(dialog.style.opacity).toBe("");
    await act(async () => {
      dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("animates an exit snapshot when a modal unmounts directly", async () => {
    const clones: HTMLElement[] = [];
    const finishes: (() => void)[] = [];
    const animateMock = vi.fn(function (this: HTMLElement) {
      clones.push(this);
      const animation = {
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null,
        cancel: vi.fn(),
      };
      finishes.push(() => animation.onfinish?.());
      return animation;
    });
    const originalAnimate = HTMLElement.prototype.animate;
    Object.defineProperty(HTMLElement.prototype, "animate", {
      value: animateMock,
      configurable: true,
      writable: true,
    });

    try {
      await act(async () => {
        root.render(
          createElement(Modal, {
            title: "Direct unmount dialog",
            onClose: vi.fn(),
            children: "Body",
          }),
        );
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      dialog.getBoundingClientRect = () => measuredRect(480, 320);
      const backdrop = document.body.querySelector<HTMLElement>(".modal-backdrop")!;
      backdrop.getBoundingClientRect = () => measuredRect(1200, 800);

      await act(async () => root.render(null));
      await act(async () => Promise.resolve());

      expect(clones).toHaveLength(2);
      expect(clones[1].style.translate).toBe("none");
      expect(clones[1].getAttribute("aria-hidden")).toBe("true");
      expect(clones[1].isConnected).toBe(true);

      await act(async () => {
        for (const finish of finishes) finish();
      });
      expect(clones[0].isConnected).toBe(false);
      expect(clones[1].isConnected).toBe(false);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "animate", {
        value: originalAnimate,
        configurable: true,
        writable: true,
      });
    }
  });

  it("places popover-open on the outer popover frame once positioned", async () => {
    const anchor = document.createElement("button");
    anchor.getBoundingClientRect = () => measuredRect(80, 32);
    document.body.append(anchor);

    try {
      await act(async () => {
        root.render(
          createElement(
            Popover,
            { anchor, role: "menu" },
            createElement("button", { role: "menuitem", type: "button" }, "Action"),
          ),
        );
      });

      const menu = document.body.querySelector<HTMLElement>('[role="menu"]')!;
      expect(menu.className).not.toContain("popover-open");
      expect(menu.parentElement?.className).toContain("popover-open");
    } finally {
      anchor.remove();
    }
  });

  it("reverses RevealHeight cleanly mid-close and unmounts on grid-template-rows transitionend", async () => {
    const frameCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        frameCallbacks.push(cb);
        return frameCallbacks.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    await act(async () => {
      root.render(
        createElement(
          RevealHeight,
          { open: true, "data-reveal-test": "1" },
          createElement("div", null, "Content"),
        ),
      );
    });

    const node = container.querySelector<HTMLElement>('[data-reveal-test="1"]')!;
    node.getBoundingClientRect = () => measuredRect(240, 80);
    expect(node.className).toContain("reveal-height");
    expect(node.dataset.revealState).toBe("open");

    await act(async () => {
      root.render(
        createElement(
          RevealHeight,
          { open: false, "data-reveal-test": "1" },
          createElement("div", null, "Content"),
        ),
      );
    });
    expect(node.isConnected).toBe(true);
    expect(node.dataset.revealState).toBe("closed");

    await act(async () => {
      root.render(
        createElement(
          RevealHeight,
          { open: true, "data-reveal-test": "1" },
          createElement("div", null, "Content"),
        ),
      );
    });
    await act(async () => {
      while (frameCallbacks.length > 0) frameCallbacks.shift()?.(16);
    });
    expect(node.isConnected).toBe(true);
    expect(node.dataset.revealState).toBe("open");

    await act(async () => {
      root.render(
        createElement(
          RevealHeight,
          { open: false, "data-reveal-test": "1" },
          createElement("div", null, "Content"),
        ),
      );
    });
    expect(node.dataset.revealState).toBe("closed");

    await act(async () => {
      const event = new Event("transitionend", { bubbles: true });
      Object.defineProperty(event, "propertyName", { value: "grid-template-rows" });
      node.dispatchEvent(event);
    });
    expect(container.querySelector('[data-reveal-test="1"]')).toBeNull();
  });
});
