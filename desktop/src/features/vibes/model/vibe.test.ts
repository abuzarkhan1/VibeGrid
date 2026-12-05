import { expect, it } from "vitest";
import {
  defaultVibeName,
  monoMessagePage,
  monoMessages,
  monoReply,
  vibeState,
} from "./vibe";
import type { Block } from "../../sessions/model/session";

it("is idle between turns", () => {
  expect(vibeState({ blocks: [], busy: false })).toEqual({
    status: "idle",
  });
});

it("needs the user when a provider usage limit stops the conversation", () => {
  expect(vibeState({ blocks: [], busy: false, usageLimit: { resetsAt: 1000 } }))
    .toEqual({ status: "needs-you", activity: "Usage limit reached" });
  expect(vibeState({ blocks: [], busy: false, worktreeRemoved: true, usageLimit: {} }))
    .toEqual({ status: "idle" });
});

it("names the step it is on while working", () => {
  expect(
    vibeState({
      busy: true,
      blocks: [
        {
          id: "1",
          role: "assistant",
          text: "",
          tool: { title: "Read old.ts" },
        },
        { id: "2", role: "user", text: "check CI" },
        {
          id: "3",
          role: "assistant",
          text: "",
          tool: { title: "Bash: `gh pr checks`" },
        },
      ],
    }),
  ).toEqual({ status: "working", activity: "Bash: gh pr checks" });
});

it("is thinking before the current turn has a step", () => {
  expect(
    vibeState({
      busy: true,
      blocks: [
        {
          id: "1",
          role: "assistant",
          text: "",
          tool: { title: "Read old.ts" },
        },
        { id: "2", role: "user", text: "check CI" },
      ],
    }),
  ).toEqual({ status: "working", activity: "Thinking" });
});

it("says what it needs from you", () => {
  expect(
    vibeState({
      busy: true,
      blocks: [
        {
          id: "1",
          role: "assistant",
          text: "",
          tool: { title: "git push" },
          approval: { requestId: 1 },
        },
      ],
    }),
  ).toEqual({ status: "needs-you", activity: "Approve git push" });
});

it("is idle when no turn is running", () => {
  expect(vibeState({ blocks: [], busy: false })).toEqual({
    status: "idle",
  });
});

it("reports the current turn's step while working", () => {
  expect(
    vibeState({
      busy: true,
      blocks: [
        { id: "0", role: "assistant", text: "", tool: { title: "Old step" } },
        { id: "1", role: "user", text: "check CI" },
        {
          id: "2",
          role: "assistant",
          text: "",
          tool: { title: "`gh pr checks 688`" },
        },
      ],
    }),
  ).toEqual({ status: "working", activity: "gh pr checks 688" });
  expect(
    vibeState({
      busy: true,
      blocks: [
        { id: "0", role: "assistant", text: "", tool: { title: "Old step" } },
        { id: "1", role: "user", text: "hi" },
      ],
    }),
  ).toEqual({ status: "working", activity: "Thinking" });
});

it("says what it needs from you", () => {
  expect(
    vibeState({
      busy: true,
      blocks: [
        {
          id: "1",
          role: "assistant",
          text: "",
          tool: { title: "git push" },
          approval: { requestId: 1 },
        },
      ],
    }),
  ).toEqual({ status: "needs-you", activity: "Approve git push" });
});

it("names an unnamed Mono after its color", () => {
  expect(defaultVibeName("hsl(211 92% 62%)")).toBe("VibeBlue");
  expect(defaultVibeName("hsl(12 80% 58%)")).toBe("VibeCoral");
});
