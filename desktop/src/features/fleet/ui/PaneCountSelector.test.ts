// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PaneCountSelector } from "./PaneCountSelector";

afterEach(() => {
  vi.clearAllMocks();
});

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  return { host, root: createRoot(host) };
}

it("renders one radio per pane count from 1 to 16", async () => {
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(PaneCountSelector, { count: 4, onCountChange: () => {} }),
      );
    });
    const group = host.querySelector('[role="radiogroup"]');
    expect(group).not.toBeNull();
    const radios = [...host.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios).toHaveLength(16);
    const checked = radios.filter(
      (radio) => radio.getAttribute("aria-checked") === "true",
    );
    expect(checked).toHaveLength(1);
    expect(checked[0].textContent).toBe("4");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("reports the picked count and moves the selection", async () => {
  const { host, root } = setup();
  const onCountChange = vi.fn();
  try {
    await act(async () => {
      root.render(
        createElement(PaneCountSelector, { count: 4, onCountChange }),
      );
    });
    const nine = [...host.querySelectorAll<HTMLElement>('[role="radio"]')][8];
    await act(async () => {
      nine.click();
    });
    expect(onCountChange).toHaveBeenCalledWith(9);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});
