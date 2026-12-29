// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DynamicIslandApp } from "../island/DynamicIslandApp";
import { SpringSolver } from "../dock/liquidPhysics";
import { AgentDockApp } from "../dock/AgentDockApp";
import {
  normalizeCropRect,
  ScreenMarkupCanvas,
} from "../screen-ask/ScreenMarkupCanvas";
import { QuitGuardDialog } from "./QuitGuardDialog";
import {
  CrewStartupShell,
  loadCrewLayoutSnapshot,
  saveCrewLayoutSnapshot,
} from "./CrewStartupShell";
import {
  loadCrewAppearance,
  runThemeSweepTransition,
  saveCrewAppearance,
} from "../model/crewAppearance";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Phase 3 (P2) Dynamic Island, Agent Dock, Screen Ask, Reliability & Appearance", () => {
  it("renders DynamicIslandApp across approval state and expands on hover", async () => {
    await act(async () => {
      root.render(
        createElement(DynamicIslandApp, {
          initialRows: [
            {
              id: "s:s-qa",
              quick: true,
              mode: "approval",
              teammateId: "tm-qa",
              title: "QA",
              summary: "Run npm test",
              requestId: 7,
              sessionId: "s-qa",
            },
          ],
        }),
      );
    });
    expect(container.textContent).toContain("Needs approval");
    const wrapper = container.firstElementChild as HTMLElement;
    await act(async () => {
      wrapper.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 170));
    });
    expect(container.textContent).toContain("Approve");
    expect(container.textContent).toContain("Deny");
  });

  it("converges SpringSolver physics and opens inline chat in AgentDockApp", async () => {
    const spring = new SpringSolver(0);
    spring.to(100);
    for (let i = 0; i < 200; i += 1) {
      if (!spring.step(1 / 60)) break;
    }
    expect(Math.round(spring.value)).toBe(100);

    const onSend = vi.fn();
    await act(async () => {
      root.render(
        createElement(AgentDockApp, {
          autoHide: false,
          onSend,
          seats: [
            {
              kind: "channel",
              id: "crew",
              name: "crew",
              unread: true,
            },
          ],
        }),
      );
    });
    const seatBtn = container.querySelector(
      'button[aria-label="Open #crew"]',
    ) as HTMLButtonElement;
    await act(async () => {
      seatBtn.click();
    });
    expect(
      container.querySelector('input[placeholder*="Message crew"]'),
    ).not.toBeNull();
  });

  it("normalizes Screen Ask crop rects and submits prompt from ScreenMarkupCanvas", async () => {
    expect(normalizeCropRect(200, 150, 50, 30)).toEqual({
      x: 50,
      y: 30,
      width: 150,
      height: 120,
    });
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(
        createElement(ScreenMarkupCanvas, {
          teammates: [{ id: "tm-qa", name: "QA" }],
          onSubmit,
          onCancel: vi.fn(),
        }),
      );
    });
    const input = container.querySelector(
      'input[placeholder*="Ask about"]',
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(input, "Why is this button clipped?");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const askBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Ask"),
    ) as HTMLButtonElement;
    await act(async () => {
      askBtn.click();
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        teammateId: "tm-qa",
        prompt: "Why is this button clipped?",
      }),
    );
  });

  it("renders QuitGuardDialog, persists CrewStartupShell layout, and saves appearance prefs", async () => {
    saveCrewLayoutSnapshot({ railWidth: 300, activeId: "tm-qa" });
    expect(loadCrewLayoutSnapshot().railWidth).toBe(300);

    const saved = saveCrewAppearance({
      bubbleStyle: "flat",
      backdrop: "ambient-mesh",
    });
    expect(saved.bubbleStyle).toBe("flat");
    expect(loadCrewAppearance().backdrop).toBe("ambient-mesh");

    const applied = vi.fn();
    runThemeSweepTransition(applied);
    expect(applied).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(CrewStartupShell),
          createElement(QuitGuardDialog, {
            workingNames: ["QA", "Backend"],
            onWait: vi.fn(),
            onQuitAnyway: vi.fn(),
          }),
        ),
      );
    });
    expect(container.querySelector("[data-crew-startup-shell]")).not.toBeNull();
    expect(document.body.textContent).toContain("QA, Backend");
  });
});

it("delivers dock text to the intended channel exactly once even before mount", async () => {
  const { enqueueDockMessage, takeDockMessages } =
    await import("../model/warRoomDelivery");
  enqueueDockMessage("release", "hello");
  enqueueDockMessage("release", "again");
  expect(takeDockMessages("crew")).toEqual([]);
  expect(takeDockMessages("release")).toEqual(["hello", "again"]);
  expect(takeDockMessages("release")).toEqual([]);
});
