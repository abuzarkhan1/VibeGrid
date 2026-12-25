// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrewHqView } from "./CrewHqView";
import { updateTeammatesState } from "../model/teammatesStore";
import type { Session } from "../../sessions/model/session";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
}));

afterEach(() => {
  updateTeammatesState((prev) => ({
    ...prev,
    profiles: [],
    tasks: [],
    watches: [],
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
});
