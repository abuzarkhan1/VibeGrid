// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../model/session";
import { saveShowRateLimitWarnings } from "../../settings/model/displayPrefs";
import { MonoRateLimitWarning } from "./VibeRateLimitWarning";

let container: HTMLDivElement;
let root: Root;

function render(extra: Partial<Session>) {
  const session = { id: "mono-1", ...extra } as Session;
  act(() => root.render(createElement(MonoRateLimitWarning, { session })));
}
const banner = () => container.querySelector("[data-rate-limit-warning]");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.removeItem("vibegrid.showRateLimitWarnings");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem("vibegrid.showRateLimitWarnings");
  vi.unstubAllGlobals();
});

describe("MonoRateLimitWarning", () => {
  it("shows the tip for a Vibe session nearing its limit", () => {
    render({
      rateLimitWarning: { utilization: 91, resetsAt: Date.now() + 3_600_000 },
    });
    expect(banner()?.textContent).toContain("91% used");
  });

  it("yields to a reached limit", () => {
    render({
      rateLimitWarning: { utilization: 91 },
      usageLimit: { resetsAt: Date.now() + 3_600_000 },
    });
    expect(banner()).toBeNull();
  });

  it("follows the setting live", () => {
    render({ rateLimitWarning: { utilization: 91 } });
    expect(banner()).not.toBeNull();
    act(() => saveShowRateLimitWarnings(false));
    expect(banner()).toBeNull();
  });

  it("dismisses until the episode changes", () => {
    const episode = { utilization: 91, resetsAt: Date.now() + 3_600_000 };
    render({ rateLimitWarning: episode });
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Dismiss rate limit warning"]',
        )!
        .click(),
    );
    expect(banner()).toBeNull();
    render({ rateLimitWarning: { ...episode } });
    expect(banner()).toBeNull();
    render({ rateLimitWarning: { ...episode, utilization: 94 } });
    expect(banner()).not.toBeNull();
  });

  it("renders nothing without a warning", () => {
    render({});
    expect(banner()).toBeNull();
  });
});