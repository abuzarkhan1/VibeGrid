// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Segmented } from "./Segmented";

const OPTIONS = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
] as const;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("shared Segmented", () => {
  it("renders a radiogroup with radio options and announces the selection", async () => {
    await act(async () =>
      root.render(
        createElement(Segmented, {
          label: "Trend granularity",
          value: "day",
          options: OPTIONS,
          onChange: vi.fn(),
        }),
      ),
    );
    const group = container.querySelector('[role="radiogroup"]');
    expect(group?.getAttribute("aria-label")).toBe("Trend granularity");
    const radios = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    // The selected option lifts off the track with the raised shadow, and
    // every option carries a visible focus ring.
    expect(radios[0].className).toContain("shadow-raised");
    expect(radios[1].className).toContain("hover:text-content");
    for (const radio of radios) {
      expect(radio.className).toContain("focus-visible:outline-ring");
    }
  });

  it("moves the selection on click and reflects it via aria-checked", async () => {
    function Harness() {
      const [value, setValue] = useState<"day" | "week" | "month">("day");
      return createElement(Segmented<"day" | "week" | "month">, {
        label: "Trend granularity",
        value,
        options: OPTIONS,
        onChange: setValue,
      });
    }
    await act(async () => root.render(createElement(Harness)));
    const weekly = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    ).find((radio) => radio.textContent === "Weekly")!;
    await act(async () => weekly.click());
    expect(weekly.getAttribute("aria-checked")).toBe("true");
    expect(weekly.className).toContain("shadow-raised");
    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios.map((item) => item.tabIndex)).toEqual([-1, 0, -1]);
    weekly.focus();
    for (const [key, target] of [
      ["ArrowRight", 2], ["ArrowRight", 0], ["ArrowLeft", 2],
      ["Home", 0], ["End", 2], ["ArrowUp", 1], ["ArrowDown", 2],
    ] as const) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
      expect(document.activeElement).toBe(radios[target]);
      expect(radios[target].getAttribute("aria-checked")).toBe("true");
      expect(radios.filter((item) => item.tabIndex === 0)).toEqual([radios[target]]);
    }
  });
});
