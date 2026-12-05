// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  PANES_REVEAL_DELAY_MS,
  usePaneSectionReveal,
} from "./usePaneSectionReveal";

let latest: boolean | undefined;

function Probe({ selected }: { selected: boolean }) {
  latest = usePaneSectionReveal(selected);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (selected: boolean) =>
    act(async () => {
      root.render(createElement(Probe, { selected }));
    });
  return { render, unmount: () => act(async () => root.unmount()), host };
}

it("reveals the picker only after the preparing beat", async () => {
  const { render, unmount, host } = setup();
  try {
    await render(false);
    expect(latest).toBe(false);
    await render(true);
    expect(latest).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(PANES_REVEAL_DELAY_MS - 1);
    });
    expect(latest).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(latest).toBe(true);
  } finally {
    await unmount();
    host.remove();
  }
});

it("rewinds on deselect and replays on the next pick", async () => {
  const { render, unmount, host } = setup();
  try {
    await render(true);
    await act(async () => {
      vi.advanceTimersByTime(PANES_REVEAL_DELAY_MS);
    });
    expect(latest).toBe(true);
    await render(false);
    expect(latest).toBe(false);
    await render(true);
    expect(latest).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(PANES_REVEAL_DELAY_MS);
    });
    expect(latest).toBe(true);
  } finally {
    await unmount();
    host.remove();
  }
});

it("does not restart while the picker is shown", async () => {
  const { render, unmount, host } = setup();
  try {
    await render(true);
    await act(async () => {
      vi.advanceTimersByTime(PANES_REVEAL_DELAY_MS);
    });
    expect(latest).toBe(true);
    // Picking a different harness keeps the section mounted and ready —
    // no timers pending, so no beat replay is possible.
    await render(true);
    expect(latest).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(PANES_REVEAL_DELAY_MS);
    });
    expect(latest).toBe(true);
  } finally {
    await unmount();
    host.remove();
  }
});
