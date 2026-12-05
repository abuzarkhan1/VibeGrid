import { expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import {
  resolveVibeActivity,
  type VibeActivitySelection,
} from "./vibeActivity";

const blocks: Block[] = [
  { id: "user", role: "user", text: "Inspect" },
  {
    id: "call",
    role: "tool",
    text: "Inspect file",
    tool: { status: "in_progress" },
  },
];
const selection: VibeActivitySelection = {
  sessionId: "mono",
  turnId: "user",
  blocks,
};

it("follows the selected live turn, including new steps and settled tool state", () => {
  const updated: Block[] = [
    blocks[0],
    { ...blocks[1], tool: { status: "completed" } },
    { id: "reply", role: "assistant", text: "Done" },
  ];
  expect(
    resolveVibeActivity(selection, { id: "mono", blocks: updated, busy: true }),
  ).toEqual({
    turnId: "user",
    blocks: updated,
    live: true,
  });
  expect(
    resolveVibeActivity(selection, { id: "mono", blocks: updated, busy: false })
      ?.live,
  ).toBe(false);
  expect(
    resolveVibeActivity(selection, {
      id: "mono",
      blocks: [
        ...updated,
        { id: "next", role: "user", text: "Another request" },
      ],
      busy: true,
    })?.live,
  ).toBe(false);
});

it("retains an archived turn without borrowing another turn or Mono's activity", () => {
  expect(
    resolveVibeActivity(selection, {
      id: "mono",
      blocks: [{ id: "new", role: "user", text: "Latest" }],
      busy: true,
    }),
  ).toEqual({
    turnId: "user",
    blocks,
    live: false,
  });
  expect(
    resolveVibeActivity(selection, { id: "another-mono", blocks }),
  ).toBeNull();
  expect(resolveVibeActivity(selection, undefined)).toBeNull();
  expect(resolveVibeActivity(null, { id: "mono", blocks })).toBeNull();
});

it("keeps completion activity separate from the previous reply before any output arrives", () => {
  const notification: Block = {
    id: "notification",
    role: "user",
    text: "Hidden completion prompt",
    internal: true,
    startedAt: 2_000,
    monoSessionCompletion: {
      sessionId: "worker",
      title: "Review",
      status: "completed",
    },
  };
  const session = { id: "mono", blocks: [...blocks, notification], busy: true };
  expect(resolveVibeActivity(selection, session)?.live).toBe(false);
  const completionSelection = {
    sessionId: "mono",
    turnId: notification.id,
    blocks: [notification],
  };
  const step: Block = {
    id: "check-report",
    role: "tool",
    text: "Read the review session",
    tool: { status: "in_progress" },
  };
  const updated = { ...session, blocks: [...session.blocks, step] };
  expect(resolveVibeActivity(completionSelection, updated)).toEqual({
    turnId: notification.id,
    blocks: [notification, step],
    live: true,
  });
});
