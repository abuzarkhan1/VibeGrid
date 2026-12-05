// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { QuotaSnapshotInput } from "../model/usageApi";
import { UsageQuotaTrend } from "./UsageQuotaTrend";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const POINTS = [
  { capturedAt: Date.UTC(2026, 10, 1), usedPercent: 40, resetsAt: null },
  { capturedAt: Date.UTC(2026, 10, 2), usedPercent: 42, resetsAt: null },
  { capturedAt: Date.UTC(2026, 10, 3), usedPercent: 55, resetsAt: null },
];

const INPUTS: QuotaSnapshotInput[] = [
  {
    provider: "claude",
    accountId: "default",
    capturedAt: Date.UTC(2026, 10, 3),
    windows: [
      { key: "session", minutes: 300, usedPercent: 55, resetsAt: null },
    ],
  },
];

let container: HTMLDivElement;
let root: Root;

async function render() {
  await act(async () =>
    root.render(createElement(UsageQuotaTrend, { inputs: INPUTS, version: 0 })),
  );
}

function svg(): SVGSVGElement {
  const match = container.querySelector<SVGSVGElement>('svg[role="img"]');
  if (!match) throw new Error("Missing chart");
  return match;
}

function press(key: string) {
  svg().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

function liveText(): string {
  return container.querySelector('[aria-live="polite"]')?.textContent ?? "";
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(POINTS);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("quota trend chart", () => {
  it("lists every plotted sample for screen readers", async () => {
    await render();
    await vi.waitFor(() =>
      expect(container.querySelector("table")).not.toBeNull(),
    );
    expect(container.querySelector("caption")?.textContent).toContain(
      "Quota used percent samples",
    );
    const rows = Array.from(container.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("40%");
    expect(rows[2]?.textContent).toContain("55%");
  });

  it("inspects samples with the keyboard", async () => {
    await render();
    await vi.waitFor(() => expect(container.querySelector("table")).not.toBeNull());
    expect(svg().getAttribute("tabindex")).toBe("0");

    await act(async () => press("ArrowLeft"));
    await vi.waitFor(() =>
      expect(liveText()).toContain("42% used"),
    );
    expect(svg().querySelector("[data-quota-crosshair]")).not.toBeNull();

    await act(async () => press("ArrowRight"));
    await vi.waitFor(() => expect(liveText()).toContain("55% used"));

    await act(async () => press("Home"));
    await vi.waitFor(() => expect(liveText()).toContain("40% used"));

    await act(async () => press("Escape"));
    await vi.waitFor(() => {
      expect(liveText()).toContain("Latest");
      expect(svg().querySelector("[data-quota-crosshair]")).toBeNull();
    });
  });
});
