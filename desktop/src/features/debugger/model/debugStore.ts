// FILE: debugStore.ts
// Purpose: Per-project Node.js debug state: launch/attach, the event poll
//          loop, stack/variable selection, breakpoints and watches. One store
//          per cwd survives editor surface changes without a new process.
// Layer: Debugger (external store)

import { useSyncExternalStore } from "react";
import {
  debugAction,
  debugPoll,
  debugStart,
  type DebugAction,
  type DebugBreakpoint,
  type DebugFrame,
  type DebugSnapshot,
  type DebugStartInput,
  type DebugActionResult,
} from "../../../platform/tauri/debugger";

export type DebugPhase = "idle" | "starting" | "running" | "paused" | "ended";

type Watch = { expression: string; value: string; variablesReference: number };
type TargetExecutionState = { phase: "running" | "paused"; threadId?: number };

export type DebugState = {
  phase: DebugPhase;
  sessionId: string | null;
  connectionId: string | null;
  threadId: number | null;
  frameId: number | null;
  connections: DebugSnapshot["connections"];
  threads: NonNullable<DebugActionResult["threads"]>;
  frames: readonly DebugFrame[];
  scopes: NonNullable<DebugActionResult["scopes"]>;
  watches: readonly Watch[];
  output: readonly string[];
  breakpoints: readonly DebugBreakpoint[];
  error: string | null;
  busy: boolean;
  pauseVersion: number;
};

const EMPTY_CONNECTIONS: DebugSnapshot["connections"] = [];
const EMPTY_THREADS: NonNullable<DebugActionResult["threads"]> = [];
const EMPTY_SCOPES: NonNullable<DebugActionResult["scopes"]> = [];
const EMPTY_FRAMES: readonly DebugFrame[] = [];
const EMPTY_OUTPUT: readonly string[] = [];
const EMPTY_BREAKPOINTS: readonly DebugBreakpoint[] = [];
const EMPTY_WATCHES: readonly Watch[] = [];

// The empty constants above keep useSyncExternalStore callers stable: a fresh
// `[]` per call re-renders forever.

const initial = (): DebugState => ({
  phase: "idle",
  sessionId: null,
  connectionId: null,
  threadId: null,
  frameId: null,
  connections: EMPTY_CONNECTIONS,
  threads: EMPTY_THREADS,
  frames: EMPTY_FRAMES,
  scopes: EMPTY_SCOPES,
  watches: EMPTY_WATCHES,
  output: EMPTY_OUTPUT,
  breakpoints: EMPTY_BREAKPOINTS,
  error: null,
  busy: false,
  pauseVersion: 0,
});

export class DebugStore {
  private state: DebugState = initial();
  private listeners = new Set<() => void>();
  private pollTimer: number | undefined;
  private generation = 0;
  private frameGeneration = 0;
  private sequence = 0;
  private pollFailures = 0;
  private targetStates = new Map<string, TargetExecutionState>();

  getSnapshot = (): DebugState => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<DebugState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  report = (error: unknown) =>
    this.update({
      error:
        error instanceof Error ? error.message : "Debugger operation failed.",
    });
  clearError = () => this.update({ error: null });

  async start(
    input: Omit<DebugStartInput, "cwd" | "breakpoints">,
    cwd: string,
  ) {
    if (!["idle", "ended"].includes(this.state.phase))
      throw new Error("A debug session is already running.");
    ++this.frameGeneration;
    this.targetStates.clear();
    this.update({
      phase: "starting",
      busy: false,
      sessionId: null,
      error: null,
      output: EMPTY_OUTPUT,
      frames: EMPTY_FRAMES,
      scopes: EMPTY_SCOPES,
      frameId: null,
      threadId: null,
    });
    const generation = ++this.generation;
    try {
      // The debuggee runs the on-disk file; unsaved editor drafts are not
      // visible to the adapter (VibeGrid autosave persists them by default).
      const { sessionId } = await debugStart({
        ...input,
        cwd,
        breakpoints: [...this.state.breakpoints],
      });
      if (generation !== this.generation) {
        void debugAction({ sessionId, action: "disconnect" }).catch(
          () => undefined,
        );
        return;
      }
      this.sequence = 0;
      this.pollFailures = 0;
      this.update({
        sessionId,
        phase: "running",
        connectionId: null,
        connections: EMPTY_CONNECTIONS,
      });
      void this.poll(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({ phase: "ended" });
      this.report(error);
      throw error;
    }
  }

  cancelStart() {
    if (this.state.phase !== "starting") return;
    ++this.generation;
    this.targetStates.clear();
    this.update({ phase: "ended", error: null });
  }

  private async poll(generation: number) {
    const sessionId = this.state.sessionId;
    if (generation !== this.generation || !sessionId) return;
    let snapshot: DebugSnapshot | null = null;
    try {
      snapshot = await debugPoll(sessionId, this.sequence);
      if (generation !== this.generation) return;
      this.sequence = snapshot.sequence;
      this.pollFailures = 0;
    } catch (error) {
      if (generation !== this.generation) return;
      this.report(error);
      if (++this.pollFailures >= 4) {
        ++this.frameGeneration;
        this.update({
          phase: "ended",
          frames: EMPTY_FRAMES,
          scopes: EMPTY_SCOPES,
          frameId: null,
          error:
            "Lost the debug connection. The adapter is stopped after its two-minute idle lease; launch-owned processes are stopped, attached processes are left running.",
        });
        return;
      }
    }
    if (snapshot) this.absorb(snapshot);
    if (generation !== this.generation) return;
    // A terminated snapshot ends the session; polling on would only keep the
    // dead server-side session fresh (its touch lease) forever.
    if (snapshot?.terminated) return;
    this.pollTimer = window.setTimeout(
      () => void this.poll(generation),
      this.pollFailures ? 1_000 : 300,
    );
  }

  /** Applies one snapshot's events to the visible state. */
  private absorb(snapshot: DebugSnapshot) {
    // A target can stop before its launch handshake finishes becoming ready.
    const trackedTargets = new Set(snapshot.connections.map((item) => item.id));
    for (const id of this.targetStates.keys())
      if (!trackedTargets.has(id)) this.targetStates.delete(id);
    const output = [...this.state.output];
    let stopped: { connectionId: string; threadId?: number } | undefined;
    const patch: Partial<DebugState> = { connections: snapshot.connections };
    for (const event of snapshot.events) {
      if (trackedTargets.has(event.connectionId)) {
        if (event.event === "stopped")
          this.targetStates.set(event.connectionId, {
            phase: "paused",
            ...(event.threadId === undefined ? {} : { threadId: event.threadId }),
          });
        if (event.event === "continued")
          this.targetStates.set(event.connectionId, { phase: "running" });
      }
      if (event.event === "terminated") this.targetStates.delete(event.connectionId);
      if (event.event === "output" || event.event === "exited")
        output.push(
          event.event === "exited"
            ? `Program exited (${event.exitCode ?? "unknown"}).\n`
            : event.text,
        );
      if (event.event === "error") patch.error = event.text;
      if (event.event === "stopped") {
        stopped = {
          connectionId: event.connectionId,
          ...(event.threadId === undefined ? {} : { threadId: event.threadId }),
        };
        patch.phase = "paused";
        patch.connectionId = event.connectionId;
        patch.pauseVersion = this.state.pauseVersion + 1;
      }
      if (
        event.event === "continued" &&
        event.connectionId === (stopped?.connectionId ?? this.state.connectionId)
      ) {
        stopped = undefined;
        this.frameGeneration++;
        patch.phase = "running";
        patch.frames = EMPTY_FRAMES;
        patch.scopes = EMPTY_SCOPES;
        patch.frameId = null;
      }
    }
    const selectedConnection = patch.connectionId ?? this.state.connectionId;
    if (
      !snapshot.connections.some(
        (item) => item.id === selectedConnection && item.ready,
      )
    ) {
      patch.connectionId =
        snapshot.connections.find((item) => item.ready && item.id !== "root")
          ?.id ?? null;
      if (selectedConnection || patch.connectionId) {
        ++this.frameGeneration;
        stopped = undefined;
        const execution = this.targetStates.get(patch.connectionId ?? "");
        patch.phase = execution?.phase ?? "running";
        if (execution?.phase === "paused" && patch.connectionId) {
          stopped = { connectionId: patch.connectionId, ...execution };
        }
        patch.frames = EMPTY_FRAMES;
        patch.scopes = EMPTY_SCOPES;
        patch.threads = EMPTY_THREADS;
        patch.frameId = null;
        patch.threadId = null;
      }
    }
    while (
      output.length > 500 ||
      output.reduce((sum, text) => sum + text.length, 0) > 256_000
    )
      output.shift();
    patch.output = output;
    if (snapshot.terminated) {
      this.targetStates.clear();
      patch.phase = "ended";
      patch.frames = EMPTY_FRAMES;
      patch.scopes = EMPTY_SCOPES;
      patch.frameId = null;
      this.frameGeneration++;
    }
    this.update(patch);
    if (stopped && !snapshot.terminated)
      void this.selectTarget(stopped.connectionId, stopped.threadId).catch(
        this.report,
      );
  }

  async command(
    input: Omit<DebugAction, "sessionId">,
  ): Promise<DebugActionResult> {
    if (!this.state.sessionId) throw new Error("Start a debug session first.");
    return debugAction({
      ...input,
      sessionId: this.state.sessionId,
      ...(input.connectionId || !this.state.connectionId
        ? {}
        : { connectionId: this.state.connectionId }),
    });
  }

  async control(action: "continue" | "pause" | "next" | "stepIn" | "stepOut") {
    if (this.state.busy) return;
    const generation = this.generation;
    const pauseVersion = this.state.pauseVersion;
    const connectionId = this.state.connectionId;
    const execution = connectionId
      ? this.targetStates.get(connectionId)
      : undefined;
    this.update({ busy: true, error: null });
    try {
      let threadId = this.state.threadId;
      if (threadId === null)
        threadId =
          (
            await this.command({
              action: "threads",
              ...(connectionId ? { connectionId } : {}),
            })
          ).threads?.[0]?.id ?? null;
      if (generation !== this.generation) return;
      if (threadId === null)
        throw new Error("The debug target has no active thread yet.");
      await this.command({
        action,
        threadId,
        ...(connectionId ? { connectionId } : {}),
      });
      if (
        action !== "pause" &&
        generation === this.generation &&
        connectionId &&
        execution &&
        this.state.connections.some(
          (item) => item.id === connectionId && item.ready,
        ) &&
        this.targetStates.get(connectionId) === execution
      )
        this.targetStates.set(connectionId, { phase: "running" });
      // Polling can deliver the next stop (or termination) before the control
      // response. That newer state must remain authoritative.
      if (
        generation === this.generation &&
        connectionId === this.state.connectionId &&
        pauseVersion === this.state.pauseVersion &&
        this.state.phase !== "ended" &&
        action !== "pause"
      ) {
        this.frameGeneration++;
        this.update({
          phase: "running",
          frames: EMPTY_FRAMES,
          scopes: EMPTY_SCOPES,
          frameId: null,
        });
      }
    } catch (error) {
      if (generation === this.generation) this.report(error);
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }

  async stop() {
    ++this.generation;
    ++this.frameGeneration;
    window.clearTimeout(this.pollTimer);
    if (!this.state.sessionId) return;
    this.update({ busy: true });
    try {
      await this.command({ action: "disconnect" });
      this.targetStates.clear();
      this.update({
        phase: "ended",
        frameId: null,
        frames: EMPTY_FRAMES,
        scopes: EMPTY_SCOPES,
        connectionId: null,
      });
    } catch (error) {
      this.report(error);
    } finally {
      this.update({ busy: false });
    }
  }

  dismiss() {
    if (["running", "paused", "starting"].includes(this.state.phase)) return;
    ++this.generation;
    window.clearTimeout(this.pollTimer);
    this.targetStates.clear();
    this.update({
      ...initial(),
      breakpoints: this.state.breakpoints,
      watches: this.state.watches,
    });
  }

  async selectTarget(connectionId: string, preferredThread?: number) {
    if (
      !["running", "paused"].includes(this.state.phase) ||
      !this.state.connections.some(
        (item) => item.id === connectionId && item.ready,
      )
    )
      return;
    const generation = ++this.frameGeneration;
    const execution = this.targetStates.get(connectionId);
    this.update({
      connectionId,
      phase: execution?.phase ?? "running",
      frames: EMPTY_FRAMES,
      scopes: EMPTY_SCOPES,
      frameId: null,
      threads: EMPTY_THREADS,
      threadId: null,
    });
    const { threads = EMPTY_THREADS } = await this.command({
      action: "threads",
      connectionId,
    });
    if (generation !== this.frameGeneration) return;
    const threadId = preferredThread ?? execution?.threadId ?? threads[0]?.id ?? null;
    this.update({ threads, threadId });
    if (threadId !== null && this.state.phase === "paused")
      await this.selectThread(threadId);
  }

  async selectThread(threadId: number) {
    const generation = ++this.frameGeneration;
    this.update({ threadId, frames: EMPTY_FRAMES, scopes: EMPTY_SCOPES, frameId: null });
    const { frames = EMPTY_FRAMES } = await this.command({
      action: "stackTrace",
      threadId,
    });
    if (generation !== this.frameGeneration) return;
    this.update({ frames });
    if (frames[0]) await this.selectFrame(frames[0].id);
  }

  async selectFrame(frameId: number) {
    const generation = ++this.frameGeneration;
    this.update({ frameId, scopes: EMPTY_SCOPES });
    const { scopes = EMPTY_SCOPES } = await this.command({
      action: "scopes",
      frameId,
    });
    if (generation !== this.frameGeneration) return;
    this.update({ scopes });
    await this.refreshWatches(generation);
  }

  async replaceBreakpoints(
    relativePath: string,
    breakpoints: readonly DebugBreakpoint[],
  ) {
    if (
      JSON.stringify(
        this.state.breakpoints.filter((item) => item.relativePath === relativePath),
      ) === JSON.stringify(breakpoints)
    )
      return;
    this.update({
      breakpoints: [
        ...this.state.breakpoints.filter(
          (item) => item.relativePath !== relativePath,
        ),
        ...breakpoints,
      ],
    });
    if (!this.state.sessionId || !["running", "paused"].includes(this.state.phase))
      return;
    try {
      const result = await this.command({
        action: "setBreakpoints",
        relativePath,
        breakpoints: [...breakpoints],
      });
      const pending = result.breakpoints?.find(
        (item) => !item.verified && item.message,
      );
      if (pending) this.update({ error: pending.message });
    } catch (error) {
      this.report(error);
    }
  }

  toggleBreakpoint(relativePath: string, line: number) {
    const existing = this.state.breakpoints.filter(
      (item) => item.relativePath === relativePath,
    );
    return this.replaceBreakpoints(
      relativePath,
      existing.some((item) => item.line === line)
        ? existing.filter((item) => item.line !== line)
        : [...existing, { relativePath, line }].sort((a, b) => a.line - b.line),
    );
  }

  async evaluate(expression: string, context: "watch" | "repl") {
    return (
      await this.command({
        action: "evaluate",
        expression,
        context,
        ...(this.state.frameId === null ? {} : { frameId: this.state.frameId }),
      })
    ).evaluation;
  }

  async console(expression: string) {
    const result = await this.evaluate(expression, "repl");
    this.update({
      output: [
        ...this.state.output.slice(-498),
        `> ${expression}\n`,
        `${result?.value ?? "undefined"}\n`,
      ],
    });
  }

  async addWatch(expression: string) {
    if (
      !expression.trim() ||
      this.state.watches.some((item) => item.expression === expression)
    )
      return;
    if (this.state.watches.length >= 32)
      throw new Error("A session supports at most 32 watch expressions.");
    this.update({
      watches: [
        ...this.state.watches,
        { expression, value: "Not evaluated", variablesReference: 0 },
      ],
    });
    if (this.state.phase === "paused")
      await this.refreshWatches(this.frameGeneration);
  }

  removeWatch(expression: string) {
    this.update({
      watches: this.state.watches.filter((item) => item.expression !== expression),
    });
  }

  private async refreshWatches(generation: number) {
    const originals = this.state.watches;
    const watches = await Promise.all(
      originals.map(async (watch) => {
        try {
          const result = await this.evaluate(watch.expression, "watch");
          return {
            ...watch,
            value: result?.value ?? "undefined",
            variablesReference: result?.variablesReference ?? 0,
          };
        } catch (error) {
          return {
            ...watch,
            value: error instanceof Error ? error.message : "Unavailable",
            variablesReference: 0,
          };
        }
      }),
    );
    if (generation === this.frameGeneration) {
      const refreshed = new Map(
        originals.map((watch, index) => [watch, watches[index]!]),
      );
      this.update({
        watches: this.state.watches.map((watch) => refreshed.get(watch) ?? watch),
      });
    }
  }
}

/** One debug session per project directory, shared by every editor on it. */
const registries = new Map<string, DebugStore>();

export function getDebugStore(cwd: string): DebugStore {
  let store = registries.get(cwd);
  if (!store) {
    store = new DebugStore();
    registries.set(cwd, store);
  }
  return store;
}

/** React binding: the per-project debug state snapshot. */
export function useDebugState(cwd: string): DebugState {
  const store = getDebugStore(cwd);
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}

/** Test/refresh hook: drop every per-project store. */
export function resetDebugStores(): void {
  registries.clear();
}
