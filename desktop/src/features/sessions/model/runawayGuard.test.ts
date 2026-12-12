import { describe, expect, it } from "vitest";
import { newSession, type Block, type Session } from "./session";
import {
  RUNAWAY_REPEATS,
  runawayNotice,
  runawayVerdict,
} from "./runawayGuard";

function toolCall(id: string, title: string, detail?: string): Block {
  return {
    id,
    role: "tool",
    text: "",
    tool: { title, detail },
  };
}

function withTools(blocks: Block[]): Session {
  const session = newSession("codex", "/tmp");
  session.blocks = blocks;
  return session;
}

function repeat(count: number, title = "Read file", detail = "src/app.ts") {
  return Array.from({ length: count }, (_, index) =>
    toolCall(`t${index}`, title, detail),
  );
}

describe("runawayVerdict", () => {
  it("reports a trailing run of identical calls", () => {
    const verdict = runawayVerdict(withTools(repeat(RUNAWAY_REPEATS)));
    expect(verdict).toEqual({
      repeats: RUNAWAY_REPEATS,
      title: "Read file",
      key: "Read file\u0000src/app.ts",
    });
  });

  it("counts every repeat, not only the threshold", () => {
    expect(runawayVerdict(withTools(repeat(6)))?.repeats).toBe(6);
  });

  it("stays quiet below the threshold", () => {
    expect(runawayVerdict(withTools(repeat(RUNAWAY_REPEATS - 1)))).toBeNull();
  });

  it("stays quiet when the same tool reads different files", () => {
    const blocks = repeat(RUNAWAY_REPEATS).map((block, index) => ({
      ...block,
      tool: { ...block.tool, detail: `src/file-${index}.ts` },
    }));
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("counts only the trailing run, so earlier work does not hide a loop", () => {
    const blocks = [
      toolCall("a", "Run tests", "pnpm test"),
      ...repeat(5),
    ];
    expect(runawayVerdict(withTools(blocks))?.repeats).toBe(5);
  });

  it("does not flag a loop that already stopped", () => {
    const blocks = [
      ...repeat(5),
      toolCall("after", "Edit file", "src/app.ts"),
    ];
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("ignores a retried failure", () => {
    const blocks = repeat(RUNAWAY_REPEATS).map((block) => ({
      ...block,
      tool: { ...block.tool, status: "failed" },
    }));
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("ignores a bare title with no arguments to compare", () => {
    const blocks = Array.from({ length: RUNAWAY_REPEATS }, (_, index) =>
      toolCall(`t${index}`, "Read file"),
    );
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("ignores a background tool the agent is waiting on", () => {
    const blocks = repeat(RUNAWAY_REPEATS).map((block) => ({
      ...block,
      tool: { ...block.tool, background: true },
    }));
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("stays quiet on a conversation with no tool calls", () => {
    expect(
      runawayVerdict(
        withTools([{ id: "u", role: "user", text: "Fix the build" }]),
      ),
    ).toBeNull();
  });

  it("resets at each user turn so earlier calls do not bleed across turns", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "Check app" },
      ...repeat(RUNAWAY_REPEATS - 1),
      { id: "u2", role: "user", text: "Check app again" },
      ...repeat(RUNAWAY_REPEATS - 1),
    ];
    expect(runawayVerdict(withTools(blocks))).toBeNull();
  });

  it("compares structured command or path previews when detail is omitted", () => {
    const blocks: Block[] = Array.from({ length: RUNAWAY_REPEATS }, (_, index) => ({
      id: `cmd-${index}`,
      role: "tool",
      text: "",
      tool: {
        title: "Shell",
        preview: { kind: "shell", title: "npm test" },
      },
    }));
    expect(runawayVerdict(withTools(blocks))).toEqual({
      repeats: RUNAWAY_REPEATS,
      title: "Shell",
      key: "Shell\u0000npm test",
    });
  });
});

describe("runawayNotice", () => {
  it("names the tool and the count", () => {
    const verdict = runawayVerdict(withTools(repeat(5)));
    expect(verdict && runawayNotice(verdict)).toBe(
      "Repeated Read file 5 times with the same input. It may be looping.",
    );
  });
});
