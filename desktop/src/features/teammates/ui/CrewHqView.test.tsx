// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrewHqView } from "./CrewHqView";
import { updateTeammatesState } from "../model/teammatesStore";
import { CREW_LOCALE_OPTIONS, saveCrewLocale, translateCrew } from "../model/crewI18n";
import type { Session } from "../../sessions/model/session";

const invokeMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => []);
const isTauriMock = vi.fn(() => false);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: () => isTauriMock(),
}));

afterEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue([]);
  isTauriMock.mockReturnValue(false);
  saveCrewLocale("en");
  updateTeammatesState((prev) => ({
    ...prev,
    profiles: [],
    tasks: [],
    watches: [],
    watchesPaused: false,
  }));
});

describe("CrewHqView", () => {
  it("renders active worker tasks and pending approvals across teammates", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    updateTeammatesState((prev) => ({
      ...prev,
      profiles: [
        {
          id: "fe",
          kind: "specialist",
          name: "Frontend",
          role: "UI",
          mascot: { shape: "clover", color: "#2fb36b" },
          scope: { projects: "all", paths: [] },
          chatModelSelection: { harness: "codex", model: "gpt-5" },
          autonomy: "auto",
          pinnedSkills: [],
          pinned: true,
          sessionId: "s-fe",
          status: "working",
          revision: 1,
          createdAt: 0,
          updatedAt: 0,
          instructions: "",
          memory: "",
          rules: [],
        },
      ],
      tasks: [
        {
          taskId: "t1",
          teammateId: "fe",
          targetProjectCwd: "/repo",
          workerSessionId: "w1",
          title: "Polish buttons",
          state: "working",
          stoppedByUser: false,
          revision: 1,
          createdAt: 1000,
          updatedAt: 2000,
          progress: { currentStep: "Editing CSS" },
        },
      ],
    }));

    const sessions = [
      {
        id: "w1",
        harness: "codex",
        model: "gpt-5",
        cwd: "/repo",
        blocks: [
          {
            id: "b1",
            role: "tool",
            text: "npm test",
            tool: { kind: "bash", title: "Run shell", detail: '{"command":"npm test"}' },
            approval: { requestId: 42, decided: false },
          },
        ],
      },
    ] as unknown as Session[];

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(CrewHqView, {
          sessions,
          onOpenTeammate: () => {},
          onOpenTask: () => {},
        }),
      );
    });

    expect(host.textContent).toContain("Mission Control");
    expect(host.textContent).toContain("Polish buttons");
    expect(host.textContent).toContain("Needs your approval (1)");
    expect(host.textContent).toContain("npm test");

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("keeps paused work on the desk and hides a failure that was retried", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const now = Date.now();
    const base = {
      teammateId: "fe",
      targetProjectCwd: "/repo",
      stoppedByUser: false,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    };
    updateTeammatesState((prev) => ({
      ...prev,
      tasks: [
        { ...base, taskId: "p", title: "Paused work", state: "idle", progress: { pausedAt: now } },
        { ...base, taskId: "f", title: "Flaky", state: "failed" },
        { ...base, taskId: "g", title: "Broken", state: "failed" },
        { ...base, taskId: "f2", title: "Flaky", state: "queued", createdAt: now + 1 },
      ],
    }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(CrewHqView, {
          sessions: [],
          onOpenTeammate: () => {},
          onOpenTask: () => {},
        }),
      );
    });
    const paused = host.querySelector('[aria-label="Paused"]')!;
    expect(paused.textContent).toContain("Paused work");
    expect(paused.querySelector(".tm-btn")?.textContent).toBe("Resume");
    const failed = host.querySelector('[aria-label="Failed today"]')!;
    expect(failed.textContent).toContain("Broken");
    expect(failed.textContent).not.toContain("Flaky");
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Flaky actions"]')!;
    await act(async () => trigger.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    items[0]!.focus();
    await act(async () => {
      items[0]!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(items[1]);
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("answers a teammate question without leaving Mission Control", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    updateTeammatesState((prev) => ({
      ...prev,
      profiles: [
        {
          id: "qa",
          kind: "specialist",
          name: "QA",
          role: "Tests",
          mascot: { shape: "star", color: "#2fb36b" },
          scope: { projects: "all", paths: [] },
          chatModelSelection: { harness: "codex", model: "gpt-5" },
          autonomy: "auto",
          pinnedSkills: [],
          pinned: true,
          sessionId: "s-qa",
          status: "waiting",
          revision: 1,
          createdAt: 0,
          updatedAt: 0,
          instructions: "",
          memory: "",
          rules: [],
        },
      ],
    }));
    const sessions = [
      {
        id: "s-qa",
        harness: "codex",
        model: "gpt-5",
        cwd: "/repo",
        blocks: [],
        pendingQuestion: {
          requestId: 7,
          questions: [
            {
              id: "q1",
              prompt: "Allow retries in CI?",
              multiSelect: false,
              allowCustom: false,
              options: [
                { id: "yes", label: "Allow retries" },
                { id: "no", label: "Keep it deterministic" },
              ],
            },
          ],
        },
      },
    ] as unknown as Session[];
    const onQuestionReply = vi.fn();
    const onOpenTeammate = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(CrewHqView, {
          sessions,
          onQuestionReply,
          onOpenTeammate,
          onOpenTask: () => {},
        }),
      );
    });
    const section = host.querySelector("#crew-hq-attention");
    expect(section?.textContent).toContain("Needs you");
    expect(section?.textContent).toContain("Allow retries in CI?");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    });
    expect(section?.querySelector('[aria-pressed="true"]')).toBeNull();
    const buttons = () => [...section!.querySelectorAll<HTMLButtonElement>("button")];
    await act(async () => {
      buttons().find((b) => b.textContent?.includes("Keep it deterministic"))!.click();
    });
    const submit = buttons().find((b) => /send|submit|reply|continue/i.test(b.textContent ?? ""));
    if (submit && !onQuestionReply.mock.calls.length)
      await act(async () => {
        submit.click();
      });
    expect(onQuestionReply).toHaveBeenCalledWith("s-qa", 7, expect.anything());
    expect(onOpenTeammate).not.toHaveBeenCalled();

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("shows a localized Watches paused pill with a Resume button and resumes via command", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    isTauriMock.mockReturnValue(true);
    invokeMock.mockImplementation(async (cmd: unknown) => {
      if (cmd === "crew_get_reliability_state") {
        return {
          keepAwake: false,
          keepAwakeOnBattery: false,
          quitGuard: "working",
          launchAtLogin: false,
          watchesPaused: true,
        };
      }
      if (cmd === "crew_set_watches_paused") {
        return {
          keepAwake: false,
          keepAwakeOnBattery: false,
          quitGuard: "working",
          launchAtLogin: false,
          watchesPaused: false,
        };
      }
      return [];
    });

    for (const option of CREW_LOCALE_OPTIONS) {
      expect(translateCrew("crew.hq.watchesPaused", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.hq.resumeWatches", undefined, option.value).length).toBeGreaterThan(0);
    }

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(CrewHqView, {
          sessions: [],
          onOpenTeammate: () => {},
          onOpenTask: () => {},
        }),
      );
      await Promise.resolve();
    });

    const pill = host.querySelector("[data-watches-paused-pill]");
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("Watches paused");

    const resumeBtn = Array.from(pill?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
      (button) => button.textContent?.trim() === "Resume",
    );
    expect(resumeBtn).toBeDefined();

    await act(async () => {
      resumeBtn!.click();
      await Promise.resolve();
    });

    expect(invokeMock).toHaveBeenCalledWith("crew_set_watches_paused", { paused: false });
    expect(host.querySelector("[data-watches-paused-pill]")).toBeNull();

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
