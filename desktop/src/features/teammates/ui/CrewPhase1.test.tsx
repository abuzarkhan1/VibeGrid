// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import type { TeammateTask } from "../model/types";
import { estimateCrewContextCategories } from "../model/crewContextBreakdown";
import {
  listPinnedMessages,
  removePinnedMessage,
  togglePinnedMessage,
} from "../model/pinnedMessages";
import {
  getTeammateNotificationLevel,
  setTeammateNotificationLevel,
  shouldNotifyTeammateEvent,
} from "../model/teammateNotifyPrefs";
import { CrewScrollRail } from "./CrewScrollRail";
import { CrewRunDock } from "./CrewRunDock";
import { CrewBlockCard } from "./CrewBlockCard";
import { CrewHoldButton } from "./CrewHoldButton";
import { ComposerStackCard } from "./ComposerStackCard";
import { parseGuardrailSettingTarget, SettingLinkCard } from "./SettingLinkCard";
import { TEAMMATE_EDIT_DIALOG_EVENT } from "../model/teammateUiBus";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Phase 1 (P0) High-Craft UI & Chat Wiring", () => {
  it("renders CrewScrollRail ticks and jumps when clicked", async () => {
    const onJump = vi.fn();
    const scrollRef = { current: document.createElement("div") };
    await act(async () => {
      root.render(
        createElement(CrewScrollRail, {
          anchors: [
            { id: "m1", prompt: "Audit auth flow", replyPreview: "Checked tokens." },
            { id: "m2", prompt: "Fix CSS alignment", replyPreview: "Updated grid." },
          ],
          scrollContainerRef: scrollRef,
          onJump,
        }),
      );
    });
    const buttons = container.querySelectorAll(".tm-scroll-rail__tick-btn");
    expect(buttons.length).toBe(2);
    await act(async () => {
      (buttons[1] as HTMLButtonElement).click();
    });
    expect(onJump).toHaveBeenCalledWith("m2");
  });

  it("renders CrewRunDock prioritizing waiting tasks over working tasks", async () => {
    const onOpenTask = vi.fn();
    const baseTask: TeammateTask = {
      taskId: "t-work",
      teammateId: "tm-qa",
      targetProjectCwd: "/repo",
      title: "Run smoke tests",
      state: "working",
      stoppedByUser: false,
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const waitingTask: TeammateTask = {
      ...baseTask,
      taskId: "t-wait",
      title: "Approve migration",
      state: "waiting",
    };

    await act(async () => {
      root.render(
        createElement(CrewRunDock, {
          activeTasks: [baseTask, waitingTask],
          activeDelegations: [],
          onOpenTask,
        }),
      );
    });

    expect(container.textContent).toContain("Needs approval");
    expect(container.textContent).toContain("2 active");
    const pill = container.querySelector(".tm-run-dock__pill") as HTMLButtonElement;
    await act(async () => {
      pill.click();
    });
    expect(document.body.textContent).toContain("Approve migration");
    expect(document.body.textContent).toContain("Run smoke tests");
  });

  it("toggles, lists, and removes pinned messages in local fallback mode", async () => {
    const first = await togglePinnedMessage({
      scopeKey: "dm:tm-qa",
      messageId: "b-1",
      snippet: "Ship checklist ready",
      authorName: "QA",
    });
    expect(first.pinned).toBe(true);
    expect(first.list).toHaveLength(1);

    const listed = await listPinnedMessages("dm:tm-qa");
    expect(listed[0]?.messageId).toBe("b-1");

    const afterRemove = await removePinnedMessage("dm:tm-qa", "b-1");
    expect(afterRemove).toHaveLength(0);
  });

  it("estimates Crew context breakdown across all 5 categories", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "Please audit the checkout route and run tests." },
      {
        id: "t1",
        role: "assistant",
        text: "Ran vitest suite: 12 passed",
        tool: { callId: "c1", kind: "execute", title: "npm test", status: "done" },
      },
      { id: "a1", role: "assistant", text: "Everything is green and verified." },
    ];
    const result = estimateCrewContextCategories({
      instructions: "Always run unit tests before reporting completion.",
      memory: "- Use strict TypeScript\n- Never modify mascots",
      pinnedSkills: [{ name: "verification", path: "/skills/verification/SKILL.md" }],
      blocks,
      reportedTokens: 2000,
    });
    expect(result.categories).toHaveLength(5);
    expect(result.totalEstimated).toBeGreaterThan(1900);
    expect(result.totalEstimated).toBeLessThan(2100);
  });

  it("enforces per-teammate notification matrix levels", () => {
    expect(shouldNotifyTeammateEvent("muted", "approval")).toBe(false);
    expect(shouldNotifyTeammateEvent("errors-only", "reply")).toBe(false);
    expect(shouldNotifyTeammateEvent("errors-only", "error")).toBe(true);
    expect(shouldNotifyTeammateEvent("needs-me", "reply")).toBe(false);
    expect(shouldNotifyTeammateEvent("needs-me", "approval")).toBe(true);
    expect(shouldNotifyTeammateEvent("all", "quiet-watch")).toBe(false);

    setTeammateNotificationLevel("tm-qa", "needs-me");
    expect(getTeammateNotificationLevel("tm-qa")).toBe("needs-me");
  });

  it("collapses resolved CrewBlockCard to 1-line expandable pill and enforces CrewHoldButton duration", async () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(
            CrewBlockCard,
            {
              icon: createElement("span", null, "!"),
              title: "Approved",
              resolved: { status: "approved", summary: "npm test" },
            },
            createElement("pre", null, "npm test -- --run"),
          ),
          createElement(CrewHoldButton, {
            label: "Hold to clean",
            holdMs: 500,
            onConfirm,
          }),
          createElement(ComposerStackCard, {
            open: true,
            children: createElement("div", null, "Queued item"),
          }),
        ),
      );
    });

    const pill = container.querySelector(".tm-block-pill") as HTMLButtonElement;
    expect(pill).not.toBeNull();
    expect(container.textContent).not.toContain("npm test -- --run");
    await act(async () => {
      pill.click();
    });
    expect(container.textContent).toContain("npm test -- --run");

    const holdBtn = container.querySelector(".tm-hold-btn") as HTMLButtonElement;
    await act(async () => {
      holdBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
      vi.advanceTimersByTime(200);
      holdBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      holdBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
      vi.advanceTimersByTime(550);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Queued item");
  });

  it("parses guardrail messages into clickable SettingLinkCard targeting exact TeammateSheet row", async () => {
    const parsed = parseGuardrailSettingTarget(
      "tm-qa",
      "Guardrail held approval: Shell commands are disabled for this teammate.",
    );
    expect(parsed?.target).toEqual({ tab: "guardrails", rowId: "can-run-shell" });

    const listener = vi.fn();
    window.addEventListener(TEAMMATE_EDIT_DIALOG_EVENT, listener);
    await act(async () => {
      root.render(
        createElement(SettingLinkCard, {
          teammateId: "tm-qa",
          title: "Guardrail blocked action",
          detail: "Shell commands disabled",
          target: parsed!.target,
          buttonLabel: parsed!.buttonLabel,
        }),
      );
    });
    const btn = container.querySelector("button") as HTMLButtonElement;
    await act(async () => {
      btn.click();
    });
    expect(listener).toHaveBeenCalledTimes(1);
    const detail = (listener.mock.calls[0]![0] as CustomEvent).detail;
    expect(detail).toEqual({
      teammateId: "tm-qa",
      initialTab: "guardrails",
      highlightRowId: "can-run-shell",
    });
    window.removeEventListener(TEAMMATE_EDIT_DIALOG_EVENT, listener);
  });
});
