import { useEffect, useRef } from "react";
import type { ControlOutcome } from "../../features/orchestration/model/orchestration";
import {
  newSession,
  type Block,
  type MonoSpawnedSession,
  type Session,
} from "../../features/sessions/model/session";
import {
  findVibe,
  listVibes,
  vibeLook,
} from "../../features/vibes/model/vibe";
import { loadVibeFiles } from "../../features/vibes/model/vibeFiles";
import { getTeammatesState } from "../../features/teammates/model/teammatesStore";
import {
  artifactCards,
  type ArtifactCard,
} from "../../features/artifacts/artifacts";
import {
  afterRun,
  claimHabit,
  clearHabitRun,
  dueHabits,
  HABIT_APPROVAL_WAIT_MS,
  HABIT_RUN_TIMEOUT_MS,
  habitReport,
  habitRunLaunches,
  isRelayed,
  habitRunPrompt,
  loadHabits,
  markHabitRun,
  setHabitRunning,
  subscribeCheckHabitsNow,
  updateHabits,
  type Habit,
} from "../../features/vibes/model/vibeHabits";

const TICK_MS = 60_000;

const OWNER = "__monoHabitsScheduler";
type OwnedWindow = Window & { [OWNER]?: symbol };

export type MonoHabitHost = {
  sessions(): Session[];
  open(sessionId: string): Promise<Session | undefined>;
  add(session: Session): void;
  run(sessionId: string, prompt: string): Promise<ControlOutcome>;
  remove(sessionId: string): Promise<void>;
  post(
    monoSessionId: string,
    habit: Habit,
    text: string,
    title: string,
    artifacts?: ArtifactCard[],
    launches?: MonoSpawnedSession[],
  ): void;
  askApproval(
    monoSessionId: string,
    habit: Habit,
    runId: string,
    block: Block,
  ): void;
  endApprovals(runId: string): void;
};

const POLL_MS = 2_000;

function finalReply(session: Session | undefined): string {
  if (!session) return "";
  for (let i = session.blocks.length - 1; i >= 0; i--) {
    const block = session.blocks[i];
    if (block.role === "user") break;
    if (block.role === "assistant" && !block.tool && block.text.trim())
      return block.text;
  }
  return "";
}

async function watchRun(
  host: MonoHabitHost,
  monoId: string,
  habit: Habit,
  runId: string,
  start: () => Promise<ControlOutcome>,
): Promise<ControlOutcome> {
  let settled: ControlOutcome | undefined;
  const turn = start().then(
    (outcome) => (settled = outcome),
    (error: unknown) =>
      (settled = {
        status: "failed",
        text: "",
        error: error instanceof Error ? error.message : String(error),
      }),
  );
  let working = 0;
  let waiting = 0;
  while (!settled) {
    await Promise.race([turn, new Promise((r) => setTimeout(r, POLL_MS))]);
    if (settled) break;
    const pending =
      host
        .sessions()
        .find((session) => session.id === runId)
        ?.blocks.filter((block) => block.approval && !block.approval.decided) ??
      [];
    for (const block of pending)
      if (!isRelayed(runId, block.approval!.requestId))
        host.askApproval(monoId, habit, runId, block);
    if (pending.length) waiting += POLL_MS;
    else working += POLL_MS;
    if (working >= HABIT_RUN_TIMEOUT_MS || waiting >= HABIT_APPROVAL_WAIT_MS)
      return {
        status: "failed",
        text: "",
        error:
          waiting >= HABIT_APPROVAL_WAIT_MS
            ? "Nobody answered its approval request."
            : "It took too long and was stopped.",
      };
  }
  return settled;
}

export function useMonoHabits(host: MonoHabitHost, enabled = true) {
  const hostRef = useRef(host);
  hostRef.current = host;

  useEffect(() => {
    if (!enabled) return;
    const owner = Symbol("mono-habits");
    (window as OwnedWindow)[OWNER] = owner;
    let stopped = false;
    let running = false;
    let checkAgain = false;

    const runHabit = async (
      monoId: string,
      monoSessionId: string,
      habitId: string,
    ) => {
      const host = hostRef.current;
      const mono = await host.open(monoSessionId);
      if (!mono || stopped || !findVibe(monoId)) return;
      const files = await loadVibeFiles(monoId);
      if (stopped || !findVibe(monoId)) return;
      const now = Date.now();
      const habit = await claimHabit(monoId, habitId, now);
      const record = findVibe(monoId);
      if (!habit || stopped || !record) return;
      const look = vibeLook(record);
      const run: Session = {
        ...newSession(
          mono.harness,
          mono.cwd,
          mono.model,
          "full-access",
          mono.modelSettings,
        ),
        title: `${look.name} · ${habit.name}`,
        ephemeral: true,
      };
      markHabitRun(run.id, monoId);
      setHabitRunning(habit.id, now);
      host.add(run);
      let outcome: ControlOutcome;
      try {
        const prompt = `/operator ${habitRunPrompt(look, files, habit, now)}`;
        outcome = await watchRun(host, mono.id, habit, run.id, () =>
          host.run(run.id, prompt),
        );
      } catch (error) {
        outcome = {
          status: "failed",
          text: "",
          error: error instanceof Error ? error.message : String(error),
        };
      }
      const reply =
        finalReply(host.sessions().find((s) => s.id === run.id)) ||
        outcome.text;
      const artifacts = artifactCards(
        host.sessions().find((s) => s.id === run.id)?.blocks ?? [],
      );
      const launches = habitRunLaunches(run.id);
      host.endApprovals(run.id);
      await host.remove(run.id).catch(() => undefined);
      clearHabitRun(run.id);
      setHabitRunning(habit.id);

      const report =
        outcome.status === "completed" ? habitReport(reply) : undefined;
      if (report || launches.length)
        host.post(
          monoSessionId,
          habit,
          report ??
            (launches.length === 1
              ? "Started a session."
              : `Started ${launches.length} sessions.`),
          look.name,
          artifacts,
          launches,
        );
      await updateHabits(monoId, (habits) => ({
        habits: habits.map((entry) =>
          entry.id === habit.id
            ? afterRun(entry, Date.now(), {
                kind:
                  outcome.status !== "completed"
                    ? "failed"
                    : report
                      ? "posted"
                      : "quiet",
                ...(outcome.status !== "completed"
                  ? { error: outcome.error ?? "The run did not finish." }
                  : {}),
                ...(report ? { report } : {}),
                startedAt: now,
              })
            : entry,
        ),
        result: undefined,
      }));
    };

    const tick = async () => {
      if ((window as OwnedWindow)[OWNER] !== owner) stopped = true;
      if (stopped) return;
      if (running) {
        checkAgain = true;
        return;
      }
      running = true;
      checkAgain = false;
      try {
        const crew = getTeammatesState();
        const crewIds = new Set(crew.profiles.map((p) => p.id));
        const crewSessionIds = new Set(crew.profiles.map((p) => p.sessionId));
        for (const { id, sessionId } of listVibes()) {
          if (stopped) return;
          if (!sessionId) continue;
          if (crewIds.has(id) || crewSessionIds.has(sessionId)) continue;
          const now = Date.now();
          const { run, skipped } = dueHabits(await loadHabits(id), now);
          if (!run.length && !skipped.length) continue;
          if (skipped.length) {
            await updateHabits(id, (habits) => {
              const stale = new Set(
                dueHabits(habits, Date.now()).skipped.map((habit) => habit.id),
              );
              return {
                habits: habits.map((habit) =>
                  stale.has(habit.id) ? afterRun(habit, Date.now()) : habit,
                ),
                result: undefined,
              };
            });
          }
          for (const habit of run) {
            if (stopped) return;
            await runHabit(id, sessionId, habit.id).catch((error) =>
              console.warn(`Habit "${habit.name}" could not run`, error),
            );
          }
        }
      } catch (error) {
        console.warn("Could not check Vibe habits", error);
      } finally {
        running = false;
        if (checkAgain && !stopped) void tick();
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), TICK_MS);
    const stopChecks = subscribeCheckHabitsNow(() => void tick());
    return () => {
      stopped = true;
      window.clearInterval(timer);
      stopChecks();
      if ((window as OwnedWindow)[OWNER] === owner)
        delete (window as OwnedWindow)[OWNER];
    };
  }, [enabled]);
}
