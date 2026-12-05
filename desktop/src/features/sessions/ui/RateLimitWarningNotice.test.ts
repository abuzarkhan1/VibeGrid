// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitWarningNotice } from "./RateLimitWarningNotice";

const now = Date.now();

function markup(warning: { utilization?: number; resetsAt?: number }) {
  return renderToStaticMarkup(
    createElement(RateLimitWarningNotice, { warning, onDismiss: vi.fn() }),
  );
}

describe("RateLimitWarningNotice", () => {
  it("reads the used share and when the window resets", () => {
    const html = markup({ utilization: 91, resetsAt: now + 3 * 3_600_000 });
    expect(html).toContain("91% used");
    expect(html).toContain("Resets");
    expect(html).toContain("data-rate-limit-warning");
  });

  it("falls back to a plain warning without a percent", () => {
    const html = markup({ resetsAt: now + 60_000 });
    expect(html).toContain("Approaching usage limit");
  });

  it("drops the countdown once the reset has passed", () => {
    const html = markup({ utilization: 91, resetsAt: now - 60_000 });
    expect(html).toContain("91% used");
    expect(html).not.toContain("Resets");
  });
});

describe("RateLimitWarningNotice dismissal", () => {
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
  });

  it("dismisses from the close control", () => {
    const onDismiss = vi.fn();
    act(() =>
      root.render(
        createElement(RateLimitWarningNotice, {
          warning: { utilization: 91 },
          onDismiss,
        }),
      ),
    );
    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss rate limit warning"]',
    );
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
