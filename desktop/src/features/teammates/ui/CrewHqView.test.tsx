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
