// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { gateTeammateTurn } from "./teammateTurnGate";
import { resetTeammatesStoreForTests, updateTeammatesState } from "./teammatesStore";
import type { HarnessId, RuntimeMode } from "../../sessions/model/session";
import type { TeammateProfile, TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => true,
}));

const OPEN = {
  canWriteFiles: true,
  canRunShell: true,
  canUseBrowser: true,
  canGitPush: false,
  enforcePathScope: false,
};

function backend(input: {
  spent?: number;
  limit?: number | null;
  autoPause?: boolean;
  caps?: Partial<typeof OPEN>;
}) {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "teammates_usage_summary") {
      return [
        {
          teammateId: "tm-1",
          spentTodayUsd: input.spent ?? 0,
          runsTotal: 1,
          runsSucceeded: 1,
          avgDurationMs: 1,
          dailyLimitUsd: input.limit ?? null,
          autoPause: input.autoPause ?? true,
        },
      ];
    }
    if (command === "teammates_get_capabilities") return { ...OPEN, ...input.caps };
    return null;
  });
}

const turn = (id: string, runtimeMode: RuntimeMode = "auto", harness: HarnessId = "claude") =>
  gateTeammateTurn({ id, harness, runtimeMode });

beforeEach(() => {
  resetTeammatesStoreForTests();
  vi.mocked(invoke).mockReset();
  updateTeammatesState((s) => ({
    ...s,
    profiles: [
      {
        id: "tm-1",
        name: "Docs",
        sessionId: "chat",
        status: "idle",
        scope: { projects: "all", paths: ["docs/**"] },
      } as unknown as TeammateProfile,
    ],
    tasks: [{ taskId: "t", teammateId: "tm-1", workerSessionId: "worker" } as unknown as TeammateTask],
  }));
});

describe("gateTeammateTurn", () => {
  it("refuses chat and worker turns over the cap and pauses the teammate", async () => {
    backend({ spent: 5, limit: 5 });
    for (const id of ["chat", "worker"]) {
      expect((await turn(id)).refused).toMatch(/Daily spend cap reached \(\$5\.00 \/ \$5\.00\)/);
    }
    expect(invoke).toHaveBeenCalledWith("teammates_set_status", { id: "tm-1", status: "paused" });
  });

  it("lets turns run under the cap, without auto-pause, and for other sessions", async () => {
    backend({ spent: 4.9, limit: 5 });
    expect(await turn("chat")).toEqual({ runtimeMode: "auto" });
    backend({ spent: 50, limit: 5, autoPause: false });
    expect(await turn("chat")).toEqual({ runtimeMode: "auto" });
    backend({ spent: 50, limit: 5 });
    expect(await turn("unrelated")).toEqual({ runtimeMode: "auto" });
  });

  it("lowers the permission mode so restricted actions have to ask", async () => {
    backend({ caps: { canWriteFiles: false } });
    expect((await turn("chat", "full-access")).runtimeMode).toBe("supervised");
    backend({ caps: { enforcePathScope: true } });
    expect((await turn("worker")).runtimeMode).toBe("supervised");
    backend({ caps: { canRunShell: false } });
    expect((await turn("chat")).runtimeMode).toBe("auto-accept-edits");
    expect((await turn("chat", "supervised")).runtimeMode).toBe("supervised");
  });

  it("refuses a restricted teammate on a provider that never asks", async () => {
    backend({ caps: { canRunShell: false } });
    expect((await turn("chat", "auto", "pi")).refused).toMatch(/cannot enforce Docs's guardrails/);
    backend({});
    expect((await turn("chat", "auto", "pi")).refused).toBeUndefined();
  });
});
