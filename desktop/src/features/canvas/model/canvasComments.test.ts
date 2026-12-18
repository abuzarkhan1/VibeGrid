import { describe, expect, it } from "vitest";
import {
  applyCommentOperationOptimistic,
  buildCommentAgentPrompt,
  buildCreateCommentOperation,
  buildDeleteCommentOperation,
  buildEditCommentOperation,
  buildMarkReadOperation,
  buildMoveCommentOperation,
  buildReplyCommentOperation,
  buildResolveCommentOperation,
  commentThreadCounts,
  findCommentThread,
  lastCommentMessage,
  openCommentThreads,
  resolvedCommentThreads,
  sortThreadsByRecency,
  threadIsUnread,
  threadsForFrame,
  threadsForLayer,
  validateCommentText,
} from "./canvasComments";
import type { CanvasWork } from "./types";
import { CANVAS_LIMITS } from "./types";

function baseWork(): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-1",
    title: "Work",
    createdAt: 1,
    updatedAt: 1,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        comments: [],
        frames: [
          {
            id: "frame-1",
            title: "Frame",
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            revision: 1,
            layers: {
              roots: ["a"],
              nodes: [
                { type: "element", id: "a", tag: "div", attributes: {}, children: [] },
              ],
            },
          },
        ],
      },
    ],
  };
}

function createFirst(work: CanvasWork, text = "First note", layerId: string | null = null) {
  return applyCommentOperationOptimistic(
    work,
    "page-1",
    buildCreateCommentOperation({
      threadId: "thread-1",
      messageId: "msg-1",
      frameId: "frame-1",
      layerId,
      x: 20,
      y: 30,
      text,
    }),
    1_000,
  );
}

describe("validateCommentText", () => {
  it("normalizes and validates comment text", () => {
    expect(validateCommentText("  hello\r\nworld  ")).toEqual({
      ok: true,
      text: "hello\nworld",
    });
    expect(validateCommentText("   ")).toEqual({
      ok: false,
      error: "Comment text must not be empty",
    });
    expect(validateCommentText("bad\u0001char").ok).toBe(false);
    expect(validateCommentText("x".repeat(10_001)).ok).toBe(false);
    expect(validateCommentText("x".repeat(10_000)).ok).toBe(true);
  });
});

describe("operation builders", () => {
  it("builds operations in the wire shape", () => {
    expect(
      buildCreateCommentOperation({
        threadId: "t1",
        messageId: "m1",
        frameId: "f1",
        x: 1,
        y: 2,
        text: " hi ",
      }),
    ).toEqual({
      op: "create",
      threadId: "t1",
      frameId: "f1",
      layerId: null,
      x: 1,
      y: 2,
      messageId: "m1",
      author: "user",
      text: "hi",
    });
    expect(
      buildReplyCommentOperation({ threadId: "t1", messageId: "m2", text: "ok", author: "agent" }),
    ).toEqual({ op: "reply", threadId: "t1", messageId: "m2", author: "agent", text: "ok" });
    expect(
      buildEditCommentOperation({ threadId: "t1", messageId: "m1", text: "edit" }),
    ).toEqual({ op: "edit", threadId: "t1", messageId: "m1", text: "edit" });
    expect(buildDeleteCommentOperation("t1")).toEqual({ op: "delete", threadId: "t1" });
    expect(buildDeleteCommentOperation("t1", "m1")).toEqual({
      op: "delete",
      threadId: "t1",
      messageId: "m1",
    });
    expect(buildResolveCommentOperation("t1", true)).toEqual({ op: "resolve", threadId: "t1" });
    expect(buildResolveCommentOperation("t1", false)).toEqual({ op: "reopen", threadId: "t1" });
    expect(buildMarkReadOperation()).toEqual({ op: "mark_read", threadId: null });
    expect(buildMarkReadOperation("t1")).toEqual({ op: "mark_read", threadId: "t1" });
  });

  it("distinguishes keeping and clearing the layer anchor on move", () => {
    const keep = buildMoveCommentOperation({ threadId: "t1", x: 1, y: 2 });
    expect("layerId" in keep).toBe(false);
    expect(buildMoveCommentOperation({ threadId: "t1", x: 1, y: 2, layerId: null })).toEqual({
      op: "move",
      threadId: "t1",
      x: 1,
      y: 2,
      layerId: null,
    });
    expect(
      buildMoveCommentOperation({ threadId: "t1", x: 1, y: 2, layerId: "a" }),
    ).toMatchObject({ layerId: "a" });
  });
});

describe("applyCommentOperationOptimistic", () => {
  it("creates, replies, edits, resolves, reopens and deletes", () => {
    const created = createFirst(baseWork(), "  First note  ", "a");
    expect(created.applied).toBe(true);
    const thread = created.work.pages[0].comments[0];
    expect(thread).toMatchObject({
      id: "thread-1",
      frameId: "frame-1",
      layerId: "a",
      x: 20,
      y: 30,
      status: "open",
      createdAt: 1_000,
      updatedAt: 1_000,
      messages: [{ id: "msg-1", author: "user", text: "First note", createdAt: 1_000 }],
    });
    // The original work is untouched.
    expect(baseWork().pages[0].comments).toHaveLength(0);
    expect(created.work.pages[0].comments).not.toBe(baseWork().pages[0].comments);

    const replied = applyCommentOperationOptimistic(
      created.work,
      "page-1",
      buildReplyCommentOperation({
        threadId: "thread-1",
        messageId: "msg-2",
        text: "Agent reply",
        author: "agent",
      }),
      2_000,
    );
    expect(replied.applied).toBe(true);
    const afterReply = replied.work.pages[0].comments[0];
    expect(afterReply.messages).toHaveLength(2);
    expect(afterReply.messages[1]).toMatchObject({ author: "agent", text: "Agent reply" });
    expect(afterReply.updatedAt).toBe(2_000);
    expect(threadIsUnread(afterReply)).toBe(true);

    const edited = applyCommentOperationOptimistic(
      replied.work,
      "page-1",
      buildEditCommentOperation({ threadId: "thread-1", messageId: "msg-1", text: "Edited" }),
      3_000,
    );
    expect(edited.work.pages[0].comments[0].messages[0].text).toBe("Edited");

    const resolved = applyCommentOperationOptimistic(
      edited.work,
      "page-1",
      buildResolveCommentOperation("thread-1", true),
      4_000,
    );
    expect(resolved.work.pages[0].comments[0].status).toBe("resolved");

    const reopened = applyCommentOperationOptimistic(
      resolved.work,
      "page-1",
      buildResolveCommentOperation("thread-1", false),
      5_000,
    );
    expect(reopened.work.pages[0].comments[0].status).toBe("open");

    const read = applyCommentOperationOptimistic(
      reopened.work,
      "page-1",
      buildMarkReadOperation("thread-1"),
      6_000,
    );
    expect(read.work.pages[0].comments[0].readAt).toBe(6_000);
    expect(threadIsUnread(read.work.pages[0].comments[0])).toBe(false);

    const messageDeleted = applyCommentOperationOptimistic(
      read.work,
      "page-1",
      buildDeleteCommentOperation("thread-1", "msg-1"),
      7_000,
    );
    expect(messageDeleted.work.pages[0].comments[0].messages.map((m) => m.id)).toEqual(["msg-2"]);

    const threadDeleted = applyCommentOperationOptimistic(
      messageDeleted.work,
      "page-1",
      buildDeleteCommentOperation("thread-1"),
      8_000,
    );
    expect(threadDeleted.work.pages[0].comments).toHaveLength(0);
  });

  it("removes a thread when its last message is deleted", () => {
    const created = createFirst(baseWork());
    const deleted = applyCommentOperationOptimistic(
      created.work,
      "page-1",
      buildDeleteCommentOperation("thread-1", "msg-1"),
    );
    expect(deleted.applied).toBe(true);
    expect(deleted.work.pages[0].comments).toHaveLength(0);
  });

  it("moves pins and updates the layer anchor with the double-option rules", () => {
    const created = createFirst(baseWork(), "note", "a");
    const movedKeep = applyCommentOperationOptimistic(
      created.work,
      "page-1",
      buildMoveCommentOperation({ threadId: "thread-1", x: 60, y: 70 }),
      2_000,
    );
    expect(movedKeep.work.pages[0].comments[0]).toMatchObject({
      x: 60,
      y: 70,
      layerId: "a",
      updatedAt: 2_000,
    });
    const movedDetach = applyCommentOperationOptimistic(
      movedKeep.work,
      "page-1",
      buildMoveCommentOperation({ threadId: "thread-1", x: 61, y: 71, layerId: null }),
    );
    expect(movedDetach.work.pages[0].comments[0].layerId).toBeUndefined();
    const movedAttach = applyCommentOperationOptimistic(
      movedDetach.work,
      "page-1",
      buildMoveCommentOperation({ threadId: "thread-1", x: 61, y: 71, layerId: "a" }),
    );
    expect(movedAttach.work.pages[0].comments[0].layerId).toBe("a");
    const badLayer = applyCommentOperationOptimistic(
      movedAttach.work,
      "page-1",
      buildMoveCommentOperation({ threadId: "thread-1", x: 1, y: 1, layerId: "ghost" }),
    );
    expect(badLayer.applied).toBe(false);
  });

  it("rejects invalid operations without touching the work", () => {
    const work = baseWork();
    expect(
      applyCommentOperationOptimistic(
        work,
        "page-1",
        buildCreateCommentOperation({
          threadId: "t",
          messageId: "m",
          frameId: "missing",
          x: 0,
          y: 0,
          text: "x",
        }),
      ).applied,
    ).toBe(false);
    expect(
      applyCommentOperationOptimistic(
        work,
        "page-1",
        buildCreateCommentOperation({
          threadId: "t",
          messageId: "m",
          frameId: "frame-1",
          layerId: "ghost",
          x: 0,
          y: 0,
          text: "x",
        }),
      ).applied,
    ).toBe(false);
    expect(
      applyCommentOperationOptimistic(
        work,
        "page-1",
        buildCreateCommentOperation({
          threadId: "t",
          messageId: "m",
          frameId: "frame-1",
          x: Number.NaN,
          y: 0,
          text: "x",
        }),
      ).applied,
    ).toBe(false);
    expect(
      applyCommentOperationOptimistic(
        work,
        "page-1",
        buildCreateCommentOperation({
          threadId: "t",
          messageId: "m",
          frameId: "frame-1",
          x: 0,
          y: 0,
          text: "   ",
        }),
      ).applied,
    ).toBe(false);
    expect(
      applyCommentOperationOptimistic(
        work,
        "missing-page",
        buildMarkReadOperation(),
      ).applied,
    ).toBe(false);

    const created = createFirst(work);
    expect(
      applyCommentOperationOptimistic(
        created.work,
        "page-1",
        buildReplyCommentOperation({ threadId: "ghost", messageId: "m2", text: "x" }),
      ).applied,
    ).toBe(false);
    expect(
      applyCommentOperationOptimistic(
        created.work,
        "page-1",
        buildReplyCommentOperation({ threadId: "thread-1", messageId: "msg-1", text: "x" }),
      ).applied,
    ).toBe(false);
  });

  it("enforces thread and message limits", () => {
    const threads = Array.from({ length: CANVAS_LIMITS.commentThreadsPerPage }, (_, index) => ({
      id: `t-${index}`,
      frameId: "frame-1",
      x: 0,
      y: 0,
      status: "open" as const,
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: `m-${index}`, author: "user" as const, text: "x", createdAt: 1 }],
    }));
    const work = baseWork();
    work.pages[0].comments = threads;
    expect(
      applyCommentOperationOptimistic(
        work,
        "page-1",
        buildCreateCommentOperation({
          threadId: "new",
          messageId: "new-msg",
          frameId: "frame-1",
          x: 0,
          y: 0,
          text: "x",
        }),
      ).applied,
    ).toBe(false);

    const busy = createFirst(baseWork());
    const thread = busy.work.pages[0].comments[0];
    thread.messages = Array.from({ length: CANVAS_LIMITS.commentMessagesPerThread }, (_, index) => ({
      id: `m-${index}`,
      author: "user" as const,
      text: "x",
      createdAt: 1,
    }));
    expect(
      applyCommentOperationOptimistic(
        busy.work,
        "page-1",
        buildReplyCommentOperation({ threadId: "thread-1", messageId: "extra", text: "x" }),
      ).applied,
    ).toBe(false);
  });

  it("marks every thread read when no thread id is given", () => {
    const created = createFirst(baseWork());
    const withTwo = applyCommentOperationOptimistic(
      created.work,
      "page-1",
      buildCreateCommentOperation({
        threadId: "thread-2",
        messageId: "msg-2",
        frameId: "frame-1",
        x: 5,
        y: 5,
        text: "Second",
      }),
      1_500,
    );
    const readAll = applyCommentOperationOptimistic(
      withTwo.work,
      "page-1",
      buildMarkReadOperation(),
      9_000,
    );
    expect(readAll.work.pages[0].comments.every((thread) => thread.readAt === 9_000)).toBe(true);
  });
});

describe("selectors and prompt seeding", () => {
  function seededWork(): CanvasWork {
    let work = createFirst(baseWork(), "First", "a").work;
    work = applyCommentOperationOptimistic(
      work,
      "page-1",
      buildCreateCommentOperation({
        threadId: "thread-2",
        messageId: "msg-2",
        frameId: "frame-1",
        x: 50,
        y: 50,
        text: "Second",
      }),
      2_000,
    ).work;
    work = applyCommentOperationOptimistic(
      work,
      "page-1",
      buildResolveCommentOperation("thread-2", true),
      3_000,
    ).work;
    work = applyCommentOperationOptimistic(
      work,
      "page-1",
      buildReplyCommentOperation({
        threadId: "thread-1",
        messageId: "msg-3",
        text: "Agent answer",
        author: "agent",
      }),
      4_000,
    ).work;
    return work;
  }

  it("filters, sorts and counts threads", () => {
    const page = seededWork().pages[0];
    expect(threadsForFrame(page, "frame-1")).toHaveLength(2);
    expect(threadsForLayer(page, "frame-1", "a")).toHaveLength(1);
    expect(findCommentThread(page, "thread-2")?.status).toBe("resolved");
    expect(openCommentThreads(page.comments).map((t) => t.id)).toEqual(["thread-1"]);
    expect(resolvedCommentThreads(page.comments).map((t) => t.id)).toEqual(["thread-2"]);
    expect(sortThreadsByRecency(page.comments).map((t) => t.id)).toEqual([
      "thread-1",
      "thread-2",
    ]);
    expect(commentThreadCounts(page.comments)).toEqual({
      total: 2,
      open: 1,
      resolved: 1,
      unread: 1,
    });
    expect(lastCommentMessage(page.comments[0])?.text).toBe("Agent answer");
    expect(findCommentThread(page, "missing")).toBeUndefined();
    expect(threadsForFrame(undefined, "frame-1")).toEqual([]);
  });

  it("builds an agent prompt quoting the thread", () => {
    const thread = seededWork().pages[0].comments[0];
    const prompt = buildCommentAgentPrompt(thread, {
      workTitle: "Work",
      frameTitle: "Frame",
      layerLabel: "div.card",
    });
    expect(prompt).toContain('Address this design comment on canvas "Work", frame "Frame", layer div.card:');
    expect(prompt).toContain("Reviewer:\n> First");
    expect(prompt).toContain("Agent:\n> Agent answer");
    expect(prompt).toContain("Update the design to resolve the comment");
    const custom = buildCommentAgentPrompt(thread, { instruction: "Make it pop." });
    expect(custom.startsWith("Address this design comment:")).toBe(true);
    expect(custom.endsWith("Make it pop.")).toBe(true);
  });
});
