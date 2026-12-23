import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resetHarnessModelOverlays,
  setHarnessModels,
} from "../../../features/sessions/model/models";
import type { HarnessId } from "../../../features/sessions/model/session";
import {
  HARNESS_IDLE_PARK_MS,
  bindHarnessSession,
  canCompactHarnessContext,
  canRunHarnessTextPrompt,
  cancelHarnessTurn,
  forgetHarnessSession,
  runHarnessTextPrompt,
  canRewindHarnessLastTurn,
  canForkHarnessFromTurnNatively,
  compactHarnessContext,
  configureHarnessIdlePark,
  enforceHarnessIdleLimit,
  forkHarnessFromTurn,
  isLiveHarness,
  listHarnesses,
  refreshHarnessCatalogs,
  registerHarness,
  resetHarnessIdlePark,
  sendHarnessTurn,
  steerHarnessTurn,
  type HarnessAdapter,
} from "./registry";
import type { SendTurnInput, SteerTurnInput } from "./types";
import {
  isHarnessCatalogRefreshing,
  resetHarnessCatalogRefreshState,
} from "./catalogRefreshState";
import { registerBuiltinHarnesses } from "./register";

function stub(
  id: HarnessId,
  extra: Partial<HarnessAdapter> = {},
): HarnessAdapter {
  return {
    id,
    live: true,
    async sendTurn(_input: SendTurnInput) {},
    async steerTurn(_input: SteerTurnInput) {},
    async cancelTurn() {},
    respondApproval() {},
    async stopSession() {},
    async forgetSession() {},
    bindSession() {},
    ...extra,
  };
}

describe("harness registry", () => {
  afterEach(() => {
    resetHarnessModelOverlays();
    resetHarnessIdlePark();
    vi.useRealTimers();
  });

  it("tracks live adapters", () => {
    registerHarness(stub("cursor"));
    registerHarness(stub("codex"));
    registerHarness(stub("claude"));
    expect(isLiveHarness("cursor")).toBe(true);
    expect(isLiveHarness("codex")).toBe(true);
    expect(isLiveHarness("claude")).toBe(true);
    expect(
      listHarnesses()
        .map((a) => a.id)
        .filter((id) => id === "claude" || id === "codex" || id === "cursor")
        .sort(),
    ).toEqual(["claude", "codex", "cursor"]);
  });

  it("announces readiness when the provider accepts, while preserving the caller's acceptance callback", async () => {
    let accepted!: () => void;
    let finish!: () => void;
    registerHarness(
      stub("codex", {
        async sendTurn(input) {
          accepted = () => input.onAccepted?.();
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        },
      }),
    );
    const onEvent = vi.fn();
    const onAccepted = vi.fn();
    const sending = sendHarnessTurn({
      harness: "codex",
      sessionId: "readiness",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      text: "Hello",
      onEvent,
      onAccepted,
    });
    await vi.waitFor(() => expect(accepted).toBeDefined());
    expect(onEvent).not.toHaveBeenCalled();
    accepted();
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: "turn.ready" });
    expect(onAccepted).toHaveBeenCalledOnce();
    finish();
    await sending;
  });

  it("skips a queued send cancelled before provider dispatch", async () => {
    let release!: () => void;
    const sendTurn = vi.fn(async (input: SendTurnInput) => {
      if (input.sessionId === "first") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    });
    registerHarness(stub("codex", { sendTurn }));

    const first = sendHarnessTurn({
      harness: "codex",
      sessionId: "first",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      text: "First",
      onEvent: () => undefined,
    });
    await vi.waitFor(() => expect(sendTurn).toHaveBeenCalledOnce());

    let current = true;
    const cancelled = sendHarnessTurn({
      harness: "codex",
      sessionId: "first",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      text: "Cancelled",
      onEvent: () => undefined,
      isCurrent: () => current,
    });
    current = false;
    release();
    const results = await Promise.all([first, cancelled]);

    expect(results).toEqual([{ dispatched: true }, { dispatched: false }]);
    expect(sendTurn).toHaveBeenCalledOnce();
    expect(sendTurn.mock.calls[0][0].text).toBe("First");
  });

  it("invalidates a queued send cancelled while the adapter is disconnected", async () => {
    const sendTurn = vi.fn(async () => undefined);
    const cancelTurn = vi.fn(async () => undefined);
    const adapter = stub("codex", { live: false, sendTurn, cancelTurn });
    registerHarness(adapter);

    const queued = sendHarnessTurn({
      harness: "codex",
      sessionId: "disconnected-cancel",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      text: "Cancelled",
      onEvent: () => undefined,
    });
    const cancellation = cancelHarnessTurn("codex", "disconnected-cancel");
    adapter.live = true;
    await cancellation;

    await expect(queued).resolves.toEqual({ dispatched: false });
    expect(sendTurn).not.toHaveBeenCalled();
    expect(cancelTurn).not.toHaveBeenCalled();
  });

  it("skips steering cancelled before provider dispatch", async () => {
    const steerTurn = vi.fn(async () => undefined);
    registerHarness(stub("claude", { steerTurn }));

    const result = await steerHarnessTurn({
      harness: "claude",
      sessionId: "steer",
      cwd: "/tmp",
      model: "claude:sonnet",
      text: "Cancelled",
      isCurrent: () => false,
    });

    expect(result).toEqual({ dispatched: false });
    expect(steerTurn).not.toHaveBeenCalled();
  });

  it("aborts an active provider send when the turn is cancelled", async () => {
    let signal: AbortSignal | undefined;
    const sendTurn = vi.fn(async (input: SendTurnInput) => {
      signal = input.signal;
      await new Promise<void>((resolve) => {
        input.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
    });
    const cancelTurn = vi.fn(async () => undefined);
    registerHarness(stub("codex", { sendTurn, cancelTurn }));

    const sending = sendHarnessTurn({
      harness: "codex",
      sessionId: "active",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      text: "Hello",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });
    await vi.waitFor(() => expect(signal).toBeDefined());
    await cancelHarnessTurn("codex", "active");

    await expect(sending).resolves.toEqual({ dispatched: false });
    expect(signal?.aborted).toBe(true);
    expect(cancelTurn).toHaveBeenCalledWith("active");
  });

  it("starts a fresh lifecycle for sends registered during cancellation", async () => {
    let finishCancellation!: () => void;
    const sendTurn = vi.fn(async (input: SendTurnInput) => {
      if (input.text !== "Active") return;
      await new Promise<void>((resolve) => {
        input.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
    });
    registerHarness(
      stub("codex", {
        sendTurn,
        cancelTurn: () =>
          new Promise<void>((resolve) => {
            finishCancellation = resolve;
          }),
      }),
    );
    const turn = (text: string) =>
      sendHarnessTurn({
        harness: "codex",
        sessionId: "cancelling",
        cwd: "/tmp",
        model: "codex:gpt-5.4",
        runtimeMode: "supervised",
        text,
        onEvent: () => undefined,
      });

    const active = turn("Active");
    await vi.waitFor(() => expect(sendTurn).toHaveBeenCalledOnce());
    const queued = turn("Queued");
    const cancellation = cancelHarnessTurn("codex", "cancelling");
    const replacement = turn("Replacement");
    await vi.waitFor(() => expect(sendTurn).toHaveBeenCalledTimes(2));
    finishCancellation();

    await expect(
      Promise.all([active, queued, cancellation, replacement]),
    ).resolves.toEqual([
      { dispatched: false },
      { dispatched: false },
      undefined,
      { dispatched: true },
    ]);
    expect(sendTurn.mock.calls.map(([input]) => input.text)).toEqual([
      "Active",
      "Replacement",
    ]);
  });

  it("invalidates active and queued sends when a session is forgotten", async () => {
    const sendTurn = vi.fn(async (input: SendTurnInput) => {
      await new Promise<void>((resolve) => {
        input.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
    });
    const forgetSession = vi.fn(async () => undefined);
    registerHarness(stub("claude", { sendTurn, forgetSession }));
    const turn = (text: string) =>
      sendHarnessTurn({
        harness: "claude",
        sessionId: "forgotten",
        cwd: "/tmp",
        model: "claude:sonnet",
        text,
        runtimeMode: "supervised",
        onEvent: () => undefined,
      });

    const active = turn("Active");
    await vi.waitFor(() => expect(sendTurn).toHaveBeenCalledOnce());
    const queued = turn("Queued");
    await forgetHarnessSession("claude", "forgotten");

    await expect(Promise.all([active, queued])).resolves.toEqual([
      { dispatched: false },
      { dispatched: false },
    ]);
    expect(sendTurn).toHaveBeenCalledOnce();
    expect(forgetSession).toHaveBeenCalledWith("forgotten");
  });

  it("advertises isolated text prompt support by harness", () => {
    registerBuiltinHarnesses();
    const ids: HarnessId[] = [
      "claude",
      "codex",
      "cursor",
      "grok",
      "opencode",
      "pi",
      "omp",
      "fx",
      "hermes",
      "antigravity",
    ];

    expect(
      Object.fromEntries(ids.map((id) => [id, canRunHarnessTextPrompt(id)])),
    ).toEqual({
      claude: true,
      codex: true,
      cursor: true,
      grok: true,
      opencode: true,
      pi: true,
      omp: true,
      fx: false,
      hermes: false,
      antigravity: false,
    });
  });

  it("exposes the native compaction support matrix", () => {
    registerBuiltinHarnesses();
    const ids: HarnessId[] = [
      "claude",
      "codex",
      "cursor",
      "grok",
      "opencode",
      "pi",
      "omp",
      "fx",
      "antigravity",
    ];

    expect(
      Object.fromEntries(ids.map((id) => [id, canCompactHarnessContext(id)])),
    ).toEqual({
      claude: true,
      codex: true,
      cursor: false,
      grok: true,
      opencode: true,
      pi: true,
      omp: true,
      fx: false,
      antigravity: false,
    });
  });
  it("advertises and dispatches compaction only when an adapter supports it", async () => {
    const compactContext = vi.fn(async () => undefined);
    registerHarness(stub("codex", { compactContext }));
    registerHarness(stub("claude"));

    expect(canCompactHarnessContext("codex")).toBe(true);
    expect(canCompactHarnessContext("claude")).toBe(false);

    await compactHarnessContext({
      harness: "codex",
      sessionId: "compact-1",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });

    expect(compactContext).toHaveBeenCalledOnce();
    await expect(
      compactHarnessContext({
        harness: "claude",
        sessionId: "compact-2",
        cwd: "/tmp",
        model: "claude:sonnet",
        runtimeMode: "supervised",
        onEvent: () => undefined,
      }),
    ).rejects.toThrow("does not support manual compaction");
  });
  it("cancels an isolated text prompt through the adapter lifecycle", async () => {
    const runTextPrompt = vi.fn(() => new Promise<string>(() => undefined));
    const stopTextPrompt = vi.fn(async () => undefined);
    registerHarness(stub("claude", { runTextPrompt, stopTextPrompt }));
    const controller = new AbortController();
    const request = runHarnessTextPrompt({
      harness: "claude",
      cwd: "/tmp",
      prompt: "read-only question",
      signal: controller.signal,
    });

    controller.abort();

    await expect(request).rejects.toThrow("By-the-way request cancelled");
    expect(runTextPrompt).toHaveBeenCalledOnce();
    expect(stopTextPrompt).not.toHaveBeenCalled();
  });

  it("does not stop the shared text backend while another prompt is active", async () => {
    const runTextPrompt = vi.fn(() => new Promise<string>(() => undefined));
    const stopTextPrompt = vi.fn(async () => undefined);
    registerHarness(stub("claude", { runTextPrompt, stopTextPrompt }));
    const first = new AbortController();
    const second = new AbortController();
    const firstRequest = runHarnessTextPrompt({
      harness: "claude",
      cwd: "/tmp",
      prompt: "first",
      signal: first.signal,
    });
    const secondRequest = runHarnessTextPrompt({
      harness: "claude",
      cwd: "/tmp",
      prompt: "second",
      signal: second.signal,
    });
    first.abort();
    await expect(firstRequest).rejects.toThrow("By-the-way request cancelled");
    expect(stopTextPrompt).not.toHaveBeenCalled();
    second.abort();
    await expect(secondRequest).rejects.toThrow("By-the-way request cancelled");
    expect(stopTextPrompt).not.toHaveBeenCalled();
  });

  it("exposes the edit-last-turn support matrix", () => {
    registerBuiltinHarnesses();
    const ids: HarnessId[] = [
      "claude",
      "codex",
      "cursor",
      "grok",
      "opencode",
      "pi",
      "omp",
      "fx",
    ];

    expect(
      Object.fromEntries(ids.map((id) => [id, canRewindHarnessLastTurn(id)])),
    ).toEqual({
      claude: false,
      codex: true,
      cursor: false,
      grok: false,
      opencode: true,
      pi: true,
      omp: true,
      fx: false,
    });
  });

  it("enables forking only for adapters that implement forkFromTurn", () => {
    const forkFromTurn = vi.fn(async () => ({ providerSessionId: "forked" }));
    registerHarness(stub("pi", { forkFromTurn }));
    registerHarness(stub("codex"));
    expect(canForkHarnessFromTurnNatively("pi")).toBe(true);
    expect(canForkHarnessFromTurnNatively("codex")).toBe(false);
  });

  it("dispatches a fork through the adapter and returns the new binding", async () => {
    const forkFromTurn = vi.fn(async () => ({ providerSessionId: "forked-9" }));
    registerHarness(stub("pi", { forkFromTurn }));
    const result = await forkHarnessFromTurn({
      harness: "pi",
      sessionId: "fork-session",
      cwd: "/tmp",
      model: "pi:default",
      runtimeMode: "supervised",
      turnText: "build the app",
      onEvent: vi.fn(),
    });
    expect(result).toEqual({ providerSessionId: "forked-9" });
    expect(forkFromTurn).toHaveBeenCalledOnce();
    expect(forkFromTurn.mock.calls[0][0].turnText).toBe("build the app");
  });

  it("rejects a fork on an adapter without forkFromTurn", async () => {
    registerHarness(stub("codex"));
    await expect(
      forkHarnessFromTurn({
        harness: "codex",
        sessionId: "fork-session",
        cwd: "/tmp",
        model: "codex:gpt-5.4",
        runtimeMode: "supervised",
        turnText: "build the app",
        onEvent: vi.fn(),
      }),
    ).rejects.toThrow("codex does not support forking a turn");
  });

  it("registers Antigravity as a live fx-tier harness", () => {
    registerBuiltinHarnesses();
    expect(isLiveHarness("antigravity")).toBe(true);
    const adapter = listHarnesses().find(
      (adapter) => adapter.id === "antigravity",
    )!;
    expect(adapter.canSteer).toBe(false);
    expect(adapter.bindSession).toBeTypeOf("function");
    expect(adapter.refreshCatalog).toBeTypeOf("function");
    expect(adapter.generateTitle).toBeUndefined();
    expect(adapter.generateCommitMessage).toBeUndefined();
  });

  it("refreshes only the requested catalogs", async () => {
    const pi = vi.fn(async () => undefined);
    const claude = vi.fn(async () => undefined);
    registerHarness(stub("pi", { refreshCatalog: pi }));
    registerHarness(stub("claude", { refreshCatalog: claude }));

    await refreshHarnessCatalogs(["claude"]);

    expect(claude).toHaveBeenCalledOnce();
    expect(pi).not.toHaveBeenCalled();
  });

  it("does not spawn a catalog probe twice after a live list lands", async () => {
    const pi = vi.fn(async () => {
      setHarnessModels("pi", [
        {
          id: "pi:opus",
          harness: "pi",
          name: "Opus",
          nativeId: "anthropic/opus",
        },
      ]);
    });
    registerHarness(stub("pi", { refreshCatalog: pi }));

    await refreshHarnessCatalogs(["pi"]);
    await refreshHarnessCatalogs(["pi"]);

    expect(pi).toHaveBeenCalledOnce();
  });

  it("forces a catalog probe past the live-list skip on request", async () => {
    const pi = vi.fn(async () => {
      setHarnessModels("pi", [
        {
          id: "pi:opus",
          harness: "pi",
          name: "Opus",
          nativeId: "anthropic/opus",
        },
      ]);
    });
    registerHarness(stub("pi", { refreshCatalog: pi }));

    await refreshHarnessCatalogs(["pi"]);
    await refreshHarnessCatalogs(["pi"], { force: true });

    expect(pi).toHaveBeenCalledTimes(2);
  });

  it("skips catalog refresh when no harness is in use", async () => {
    const pi = vi.fn(async () => undefined);
    registerHarness(stub("pi", { refreshCatalog: pi }));
    await refreshHarnessCatalogs([]);
    expect(pi).not.toHaveBeenCalled();
  });

  it("tracks in-flight catalog refreshes and clears state on completion", async () => {
    resetHarnessCatalogRefreshState();
    let resolveProbe!: () => void;
    const probe = new Promise<void>((resolve) => {
      resolveProbe = resolve;
    });
    registerHarness(
      stub("alysis", {
        refreshCatalog: () => probe,
      }),
    );

    const pending = refreshHarnessCatalogs(["alysis"]);
    expect(isHarnessCatalogRefreshing("alysis")).toBe(true);
    resolveProbe();
    await pending;
    expect(isHarnessCatalogRefreshing("alysis")).toBe(false);
  });

  it("parks a live child a few minutes after the turn settles", async () => {
    vi.useFakeTimers();
    const stopSession = vi.fn(async () => undefined);
    registerHarness(stub("cursor", { stopSession }));

    await sendHarnessTurn({
      harness: "cursor",
      sessionId: "s1",
      cwd: "/tmp",
      model: "cursor:composer-2.5",
      text: "hi",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });

    expect(stopSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(HARNESS_IDLE_PARK_MS - 1);
    expect(stopSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stopSession).toHaveBeenCalledWith("s1");
  });
  describe("idle limit", () => {
    const turn = (sessionId: string) =>
      sendHarnessTurn({
        harness: "cursor",
        sessionId,
        cwd: "/tmp",
        model: "cursor:composer-2.5",
        text: "hi",
        runtimeMode: "supervised",
        onEvent: () => undefined,
      });

    it("parks the longest-idle child once too many are warm", async () => {
      vi.useFakeTimers();
      const stopSession = vi.fn(async () => undefined);
      registerHarness(stub("cursor", { stopSession }));
      configureHarnessIdlePark({ limit: () => 2, keep: () => false });

      for (const id of ["s1", "s2", "s3"]) await turn(id);
      await vi.advanceTimersByTimeAsync(0);
      expect(stopSession.mock.calls).toEqual([["s1"]]);

      await vi.advanceTimersByTimeAsync(HARNESS_IDLE_PARK_MS);
      expect(stopSession.mock.calls.flat().sort()).toEqual(["s1", "s2", "s3"]);
    });

    it("spares the conversation on screen and never counts a running turn", async () => {
      vi.useFakeTimers();
      const stopSession = vi.fn(async () => undefined);
      let finishRunning!: () => void;
      registerHarness(
        stub("cursor", {
          stopSession,
          async sendTurn(input) {
            if (input.sessionId !== "running") return;
            await new Promise<void>((resolve) => {
              finishRunning = resolve;
            });
          },
        }),
      );
      configureHarnessIdlePark({
        limit: () => 1,
        keep: (id) => id === "viewed",
      });

      const running = turn("running");
      await turn("viewed");
      await turn("other");
      await vi.advanceTimersByTimeAsync(0);
      expect(stopSession.mock.calls).toEqual([["other"]]);

      finishRunning();
      await running;
      await vi.advanceTimersByTimeAsync(0);
      expect(stopSession.mock.calls).toEqual([["other"], ["running"]]);
    });

    it("parks every idle child at a limit of zero, including the one on screen", async () => {
      vi.useFakeTimers();
      const stopSession = vi.fn(async () => undefined);
      registerHarness(stub("cursor", { stopSession }));
      configureHarnessIdlePark({ limit: () => 0, keep: () => true });

      await turn("viewed");
      await vi.advanceTimersByTimeAsync(0);
      expect(stopSession).toHaveBeenCalledWith("viewed");
    });

    it("applies a lowered limit straight away", async () => {
      vi.useFakeTimers();
      const stopSession = vi.fn(async () => undefined);
      registerHarness(stub("cursor", { stopSession }));
      let limit = 3;
      configureHarnessIdlePark({ limit: () => limit, keep: () => false });

      for (const id of ["s1", "s2", "s3"]) await turn(id);
      await vi.advanceTimersByTimeAsync(0);
      expect(stopSession).not.toHaveBeenCalled();

      limit = 1;
      enforceHarnessIdleLimit();
      expect(stopSession.mock.calls).toEqual([["s1"], ["s2"]]);
    });
  });

  it("serializes provider-state operations per session", async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const compactContext = vi.fn(async (input: { sessionId: string }) => {
      order.push(`start:${input.sessionId}`);
      if (input.sessionId === "s1") {
        markFirstStarted();
        await firstGate;
      }
      order.push(`end:${input.sessionId}`);
    });
    registerHarness(stub("codex", { compactContext }));

    const compact1 = compactHarnessContext({
      harness: "codex",
      sessionId: "s1",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });
    await firstStarted;
    const compact2 = compactHarnessContext({
      harness: "codex",
      sessionId: "s1",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });
    const independent = compactHarnessContext({
      harness: "codex",
      sessionId: "s2",
      cwd: "/tmp",
      model: "codex:gpt-5.4",
      runtimeMode: "supervised",
      onEvent: () => undefined,
    });

    await independent;
    expect(order).toEqual(["start:s1", "start:s2", "end:s2"]);
    releaseFirst();
    await Promise.all([compact1, compact2]);
    expect(order).toEqual([
      "start:s1",
      "start:s2",
      "end:s2",
      "end:s1",
      "start:s1",
      "end:s1",
    ]);
  });

  it("binds a restored session and forwards its task panels", () => {
    const bindSession = vi.fn();
    const restoreTaskLists = vi.fn();
    registerHarness(stub("claude", { bindSession, restoreTaskLists }));
    const taskList = {
      key: "claude-tasks",
      items: [{ id: "1", text: "Write tests", status: "pending" as const }],
    };

    bindHarnessSession("claude", "s1", "sess_1", "/repo", "work", [
      { id: "b1", role: "user", text: "go" },
      { id: "b2", role: "tasks", text: "Write tests", taskList },
    ]);
    bindHarnessSession("claude", "s2", "sess_2", "/repo");

    expect(bindSession).toHaveBeenCalledWith("s1", "sess_1", "/repo", "work");
    expect(bindSession).toHaveBeenCalledWith(
      "s2",
      "sess_2",
      "/repo",
      undefined,
    );
    expect(restoreTaskLists).toHaveBeenCalledTimes(1);
    expect(restoreTaskLists).toHaveBeenCalledWith("s1", [taskList]);
  });
});
