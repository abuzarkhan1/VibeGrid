// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ChartTooltip,
  DeltaChip,
  SourceBadge,
  Sparkline,
  StatTile,
  UsageCard,
} from "./UsagePrimitives";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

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

describe("UsageCard", () => {
  it("uses the settings card surface with a full-bleed content divider header", async () => {
    await render(
      createElement(
        UsageCard,
        {
          title: "Quota & credits",
          badge: createElement(SourceBadge, { source: "provider-api" }),
          action: createElement("button", { type: "button" }, "Action"),
        },
        createElement("p", null, "Body"),
      ),
    );

    const section = container.querySelector("section")!;
    expect(section.className).toContain("rounded-xl");
    expect(section.className).toContain("border-content/10");
    expect(section.className).toContain("bg-content/3");
    expect(section.className).toContain("overflow-hidden");

    const header = section.firstElementChild as HTMLElement;
    expect(header.className).toContain("min-h-11");
    expect(header.className).toContain("flex-wrap");
    expect(header.className).toContain("border-content/10");
    expect(header.className).not.toContain("border-stroke");
    expect(header.querySelector("h2")?.textContent).toBe("Quota & credits");
    // The action slot wraps and right-aligns instead of clipping.
    const action = header.lastElementChild as HTMLElement;
    expect(action.className).toContain("ml-auto");
    expect(action.className).toContain("flex-wrap");
    expect(action.className).toContain("justify-end");
  });

  it("drops body padding for full-bleed rows when flush", async () => {
    await render(
      createElement(
        UsageCard,
        { title: "Flush", flush: true },
        createElement("p", null, "Row"),
      ),
    );
    const body = container.querySelector("section")?.lastElementChild as HTMLElement;
    expect(body.className).toBe("");
  });
});

describe("StatTile", () => {
  it("renders the label, value, detail and optional badge", async () => {
    await render(
      createElement(StatTile, {
        label: "Estimated cost",
        value: "$2.40",
        detail: "3 priced models",
        badge: createElement(SourceBadge, { source: "estimate" }),
      }),
    );
    expect(container.textContent).toContain("Estimated cost");
    expect(container.textContent).toContain("$2.40");
    expect(container.textContent).toContain("3 priced models");
    expect(container.textContent).toContain("Estimate");
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("renders a pulse skeleton instead of a fabricated zero while loading", async () => {
    await render(
      createElement(StatTile, {
        label: "Total tokens",
        value: "0",
        loading: true,
      }),
    );
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.getAttribute("aria-busy")).toBe("true");
    expect(container.textContent).toBe("");
    expect(tile.querySelectorAll(".animate-pulse").length).toBe(2);
  });

  it("carries an optional delta node and sparkline slot", async () => {
    await render(
      createElement(StatTile, {
        label: "Total tokens",
        value: "4.2M",
        delta: createElement(DeltaChip, { value: 18.2 }),
        sparkline: createElement(Sparkline, {
          values: [1, 2, 3],
          label: "Tokens per day",
        }),
      }),
    );
    expect(container.textContent).toContain("▲");
    expect(container.textContent).toContain("+18.2%");
    expect(container.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  });

  it("hides the sparkline below sm so the value keeps its width", async () => {
    await render(
      createElement(StatTile, {
        label: "Est. spend",
        value: "$1.76",
        sparkline: createElement(Sparkline, {
          values: [1, 2, 3],
          label: "Estimated cost per bucket",
        }),
      }),
    );
    const slot = container.querySelector("svg")?.parentElement as HTMLElement;
    expect(slot.classList.contains("hidden")).toBe(true);
    expect(slot.classList.contains("sm:block")).toBe(true);
  });

  it("lets the label and badge wrap instead of clipping the label at narrow widths", async () => {
    await render(
      createElement(StatTile, {
        label: "Est. spend",
        value: "$1.76",
        badge: createElement(SourceBadge, { source: "estimate" }),
      }),
    );
    const labelRow = (container.firstElementChild as HTMLElement)
      .firstElementChild as HTMLElement;
    const label = labelRow.firstElementChild as HTMLElement;
    expect(labelRow.className).toContain("flex-wrap");
    expect(label.classList.contains("truncate")).toBe(false);
    expect(label.classList.contains("sm:truncate")).toBe(true);
  });
});

describe("DeltaChip", () => {
  it("formats signed deltas with a direction glyph", async () => {
    await render(
      createElement("div", null, [
        createElement(DeltaChip, { value: 12.4, key: "up" }),
        createElement(DeltaChip, { value: -8.1, key: "down" }),
        createElement(DeltaChip, { value: 0, key: "flat" }),
      ]),
    );
    expect(container.textContent).toContain("▲ +12.4%");
    expect(container.textContent).toContain("▼ −8.1%");
    expect(container.textContent).toContain("0%");
  });

  it("renders an em dash when there is no previous period", async () => {
    await render(createElement(DeltaChip, { value: null }));
    expect(container.textContent).toBe("—");
    expect(container.firstElementChild?.getAttribute("title")).toBe(
      "No comparable previous period",
    );
  });

  it("supports a points suffix for share metrics", async () => {
    await render(createElement(DeltaChip, { value: 2.1, suffix: "pts" }));
    expect(container.textContent).toContain("+2.1pts");
  });
});

describe("Sparkline", () => {
  it("draws the line, area fill and last point for at least two values", async () => {
    await render(
      createElement(Sparkline, {
        values: [1, 4, 2, 6],
        label: "Tokens per day",
      }),
    );
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelector("path[class*='fill-accent/10']")).not.toBeNull();
    expect(svg.querySelector("path[class*='stroke-accent']")).not.toBeNull();
    expect(svg.querySelector("circle")).not.toBeNull();
  });

  it("renders nothing but a placeholder when values are missing", async () => {
    await render(createElement(Sparkline, { values: [null], label: "Empty" }));
    expect(container.querySelector("svg")).toBeNull();
  });
});

describe("ChartTooltip", () => {
  it("renders a title, value rows and an optional note", async () => {
    await render(
      createElement(ChartTooltip, {
        title: "Oct 12",
        delta: createElement(DeltaChip, { value: 12.4 }),
        rows: [
          { label: "Input", value: "12.4K", swatch: "bg-accent/80" },
          { label: "Output", value: "3.1K" },
        ],
        note: "Cost is a list-price estimate.",
      }),
    );
    const card = container.firstElementChild as HTMLElement;
    expect(card.className).toContain("pointer-events-none");
    expect(card.className).toContain("border-stroke");
    expect(card.className).toContain("bg-background-base");
    expect(card.className).toContain("shadow-md");
    expect(container.textContent).toContain("Oct 12");
    expect(container.textContent).toContain("Input");
    expect(container.textContent).toContain("12.4K");
    expect(container.textContent).toContain("Cost is a list-price estimate.");
  });
});
