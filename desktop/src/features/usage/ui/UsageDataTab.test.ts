// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageDataTab } from "./UsageDataTab";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

function buttonByText(text: string): HTMLButtonElement {
  const match = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) => button.textContent?.trim() === text);
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

const BASE = {
  dataSince: "2026-10-01",
  backfill: { state: "complete" as const, processed: 4, total: 4 },
  clearing: false,
  actionError: null,
  exporting: null,
  exportStatus: null,
  exportError: null,
  onClear: () => {},
  onExport: () => {},
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("UsageDataTab", () => {
  it("reports history since and the backfill state", async () => {
    await render(createElement(UsageDataTab, BASE));

    expect(container.textContent).toContain("History since");
    expect(container.textContent).toContain("2026-10-01");
    expect(container.textContent).toContain("Background backfill");
    expect(container.textContent).toContain("Up to date");
    expect(container.textContent).toContain("recorded turns");
  });

  it("exposes only the export scopes that are true", async () => {
    const onExport = vi.fn();
    await render(createElement(UsageDataTab, { ...BASE, onExport }));

    const csv = buttonByText("Export models (CSV)");
    const json = buttonByText("Export usage (JSON)");
    expect(csv.getAttribute("title")).toContain("filtered model rows");
    expect(json.getAttribute("title")).toContain("every section");
    await act(async () => csv.click());
    await act(async () => json.click());
    expect(onExport.mock.calls).toEqual([["csv"], ["json"]]);
  });

  it("reports export progress and failures inline", async () => {
    await render(
      createElement(UsageDataTab, {
        ...BASE,
        exporting: "csv",
        exportStatus: "Exported vibegrid-usage.csv",
        exportError: null,
      }),
    );
    expect(buttonByText("Exporting…").disabled).toBe(true);
    expect(container.textContent).toContain("Exported vibegrid-usage.csv");
  });

  it("asks for a clear only through the caller's confirmation", async () => {
    const onClear = vi.fn();
    await render(createElement(UsageDataTab, { ...BASE, onClear }));
    const clear = buttonByText("Clear usage history");
    expect(clear.className).toContain("text-danger-fg");
    await act(async () => clear.click());
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("keeps the method explainer collapsed in a details element", async () => {
    await render(createElement(UsageDataTab, BASE));

    const details = container.querySelector("details")!;
    expect(details).not.toBeNull();
    expect(details.hasAttribute("open")).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe(
      "How these numbers work",
    );
    expect(details.textContent).toContain("Cache read:");
    expect(details.textContent).toContain("Quota is account-level");
  });

  it("shows live progress while the backfill runs", async () => {
    await render(
      createElement(UsageDataTab, {
        ...BASE,
        backfill: { state: "running", processed: 2, total: 5 },
      }),
    );
    expect(container.textContent).toContain("2 of 5 sessions");
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  });
});
