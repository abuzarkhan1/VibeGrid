// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HARNESSES } from "../../sessions/model/session";
// The probe shells out through Tauri; tests seed availability directly, so
// the mount probe becomes a no-op.
vi.mock(
  "../../../integrations/harness/core/availability",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../integrations/harness/core/availability")
      >();
    return { ...actual, probeHarnessAvailability: vi.fn(async () => {}) };
  },
);
// The non-mac header shell reads Tauri window metadata, absent in tests.
vi.mock("../../../app/shell/WindowControls", () => ({
  WindowControls: () => null,
}));
import {
  markHarnessAvailabilityProbed,
  setHarnessAvailability,
} from "../../../integrations/harness/core/availabilityState";
import { AgentsView } from "./AgentsView";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
  vi.clearAllMocks();
});

/** The pane picker and permissions reveal after the 900ms preparing beat. */
const revealBeat = () =>
  act(async () => {
    vi.advanceTimersByTime(900);
  });

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  return { host, root: createRoot(host) };
}

function allInstalled(): void {
  setHarnessAvailability(Object.fromEntries(HARNESSES.map((id) => [id, true])));
  markHarnessAvailabilityProbed();
}

function findButton(host: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === text,
    ) ?? null
  );
}

async function renderView(
  host: HTMLDivElement,
  root: ReturnType<typeof createRoot>,
  onLaunchFleet = vi.fn(),
) {
  await act(async () => {
    root.render(
      createElement(AgentsView, {
        cwd: "/tmp/vibegrid",
        onClose: () => {},
        onLaunchFleet,
      }),
    );
  });
  return onLaunchFleet;
}

it("shows skeleton cards until availability has been probed", async () => {
  // Runs before any test marks availability probed; module state is fresh.
  const { host, root } = setup();
  try {
    await renderView(host, root);
    expect(
      host.querySelector('[role="status"][aria-busy="true"]'),
    ).not.toBeNull();
    expect(host.querySelectorAll("[aria-pressed]")).toHaveLength(0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("offers every harness and gates the CTA on an installed pick", async () => {
  const { host, root } = setup();
  try {
    allInstalled();
    await renderView(host, root);
    expect(host.querySelectorAll("[aria-pressed]")).toHaveLength(
      HARNESSES.length,
    );
    const cta = findButton(host, "Select an installed harness to launch");
    expect(cta?.disabled).toBe(true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("picks a count and launches the fleet", async () => {
  const { host, root } = setup();
  try {
    allInstalled();
    const onLaunchFleet = await renderView(host, root);
    const claude = host.querySelector<HTMLButtonElement>("[aria-pressed]");
    expect(claude?.textContent).toContain("Claude Code");
    expect(host.textContent).toContain(
      "Launch coding agents in terminal panes",
    );
    await act(async () => {
      claude?.click();
    });
    // Orca rule: the CTA stays disabled until the picker has revealed.
    expect(findButton(host, "Launch 4× Claude Code")?.disabled).toBe(true);
    await revealBeat();
    expect(host.textContent).toContain(
      "The CLI starts with its normal permission settings in every pane.",
    );
    const cta = findButton(host, "Launch 4× Claude Code");
    expect(cta?.disabled).toBe(false);
    await act(async () => {
      cta?.click();
    });
    expect(onLaunchFleet).toHaveBeenCalledWith({
      harnessId: "claude",
      paneCount: 4,
      autonomous: false,
    });
    const eight = [...host.querySelectorAll<HTMLElement>('[role="radio"]')][7];
    await act(async () => {
      eight.click();
    });
    expect(findButton(host, "Launch 8× Claude Code")).not.toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("keeps the autonomy switch sticky per harness", async () => {
  const { host, root } = setup();
  try {
    allInstalled();
    const onLaunchFleet = await renderView(host, root);
    const claude = host.querySelector<HTMLButtonElement>("[aria-pressed]");
    await act(async () => {
      claude?.click();
    });
    await revealBeat();
    const switchFor = () =>
      host.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(switchFor()?.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      switchFor()?.click();
    });
    expect(switchFor()?.getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain(
      "The CLI starts with its permission prompts disabled in every pane.",
    );
    const cta = findButton(host, "Launch 4× Claude Code");
    await act(async () => {
      cta?.click();
    });
    expect(onLaunchFleet).toHaveBeenLastCalledWith({
      harnessId: "claude",
      paneCount: 4,
      autonomous: true,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("renders always-autonomous harnesses with the switch on and locked", async () => {
  const { host, root } = setup();
  try {
    allInstalled();
    await renderView(host, root);
    const pi = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Pi"),
    );
    await act(async () => {
      pi?.click();
    });
    await revealBeat();
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    expect(toggle?.disabled).toBe(true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("launches unverified harnesses with their default permission settings", async () => {
  const { host, root } = setup();
  try {
    allInstalled();
    const onLaunchFleet = await renderView(host, root);
    const omp = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("omp"),
    );
    await act(async () => {
      omp?.click();
    });
    await revealBeat();
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle?.disabled).toBe(true);
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain(
      "omp starts with its default permission settings.",
    );
    await act(async () => {
      findButton(host, "Launch 4× omp")?.click();
    });
    expect(onLaunchFleet).toHaveBeenLastCalledWith(
      expect.objectContaining({ harnessId: "omp", autonomous: false }),
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});
