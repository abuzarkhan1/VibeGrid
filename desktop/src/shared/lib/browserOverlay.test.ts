import { describe, expect, it, vi } from "vitest";
import {
  browserOverlayOpen,
  holdBrowserOverlay,
  subscribeBrowserOverlay,
} from "./browserOverlay";

describe("browser overlay signal", () => {
  it("is closed until something holds it", () => {
    expect(browserOverlayOpen()).toBe(false);
  });

  it("notifies subscribers when an overlay opens and closes", () => {
    const heard = vi.fn();
    const stop = subscribeBrowserOverlay(heard);

    const release = holdBrowserOverlay();
    expect(browserOverlayOpen()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);

    release();
    expect(browserOverlayOpen()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });

  it("stays open until the last of two overlays closes", () => {
    const first = holdBrowserOverlay();
    const second = holdBrowserOverlay();
    first();
    // The page must not reappear under the still-open second overlay.
    expect(browserOverlayOpen()).toBe(true);
    second();
    expect(browserOverlayOpen()).toBe(false);
  });

  it("ignores a release that is called twice", () => {
    const release = holdBrowserOverlay();
    release();
    release();
    expect(browserOverlayOpen()).toBe(false);
    // A stray double release must not push the counter negative either.
    const another = holdBrowserOverlay();
    expect(browserOverlayOpen()).toBe(true);
    another();
    expect(browserOverlayOpen()).toBe(false);
  });
});
