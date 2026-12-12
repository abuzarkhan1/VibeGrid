import { describe, expect, it } from "vitest";
import { applyHarnessEvents, RUNAWAY_STATUS_KEY } from "./apply";
import {
  newSession,
  type Session,
} from "../../../features/sessions/model/session";
import { RUNAWAY_REPEATS } from "../../../features/sessions/model/runawayGuard";

/**
 * One finished tool call. The applier keys a tool block by `callId`, so each
 * call needs its own id — that is what a provider sends too.
 */
function call(index: number, title: string, detail: string) {
  const callId = `call-${index}`;
  return [
    { type: "tool.started" as const, callId, title },
    { type: "tool.updated" as const, callId, detail },
  ];
}

function statusLines(session: Session): string[] {
  return session.blocks
    .filter((block) => block.statusKey === RUNAWAY_STATUS_KEY)
    .map((block) => block.text);
}

function repeat(count: number, title = "Read file", detail = "src/app.ts") {
  let session = newSession("codex", "/tmp");
  for (let index = 0; index < count; index++) {
    session = applyHarnessEvents(session, call(index, title, detail));
  }
  return session;
}

describe("runaway guard through the batch applier", () => {
  it("reports one line once the agent repeats the same call", () => {
    // The applier recomposes the title from the call's kind and detail, so the
    // notice names the title the transcript shows rather than the raw one.
    expect(statusLines(repeat(RUNAWAY_REPEATS))).toEqual([
      `Repeated Read ${RUNAWAY_REPEATS} times with the same input. It may be looping.`,
    ]);
  });

  it("keeps one line as the loop continues", () => {
    const lines = statusLines(repeat(RUNAWAY_REPEATS + 3));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`${RUNAWAY_REPEATS + 3} times`);
  });

  it("clears the line when the agent stops repeating", () => {
    const looping = repeat(RUNAWAY_REPEATS);
    expect(statusLines(looping)).toHaveLength(1);
    const stopped = applyHarnessEvents(
      looping,
      call(RUNAWAY_REPEATS, "Edit file", "src/b.ts"),
    );
    expect(statusLines(stopped)).toEqual([]);
  });

  it("says nothing while the calls differ", () => {
    let session = newSession("codex", "/tmp");
    session = applyHarnessEvents(session, call(0, "Read file", "src/a.ts"));
    session = applyHarnessEvents(session, call(1, "Read file", "src/b.ts"));
    session = applyHarnessEvents(session, call(2, "Read file", "src/c.ts"));
    expect(statusLines(session)).toEqual([]);
  });

  it("does not fire on a stream of tokens", () => {
    const session = applyHarnessEvents(newSession("codex", "/tmp"), [
      { type: "message.delta", text: "Reviewing" },
      { type: "message.delta", text: " the build" },
    ]);
    expect(statusLines(session)).toEqual([]);
    expect(
      session.blocks.filter((block) => block.role === "assistant"),
    ).toHaveLength(1);
  });

  it("clears the warning when a trailing tool call fails without repeating detail", () => {
    const looping = repeat(RUNAWAY_REPEATS);
    expect(statusLines(looping)).toHaveLength(1);
    const updated = applyHarnessEvents(looping, [
      {
        type: "tool.updated",
        callId: `call-${RUNAWAY_REPEATS - 1}`,
        status: "failed",
      },
    ]);
    expect(statusLines(updated)).toEqual([]);
  });
});
