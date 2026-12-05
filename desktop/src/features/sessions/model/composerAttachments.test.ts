// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Attachment } from "./session";
import {
  peekPendingComposerAttachments,
  pushPendingComposerAttachments,
  subscribePendingComposerAttachments,
  takePendingComposerAttachments,
} from "./composerAttachments";

function attachment(id: string): Attachment {
  return { id, path: `/tmp/${id}.png`, name: `${id}.png` };
}

describe("composerAttachments bridge", () => {
  it("queues, consumes, and stays stable between changes", () => {
    expect(peekPendingComposerAttachments("s1")).toEqual([]);
    pushPendingComposerAttachments("s1", [attachment("a")]);
    expect(peekPendingComposerAttachments("s1")).toHaveLength(1);
    expect(takePendingComposerAttachments("s1").map((row) => row.id)).toEqual([
      "a",
    ]);
    expect(takePendingComposerAttachments("s1")).toEqual([]);
    expect(peekPendingComposerAttachments(null)).toEqual([]);
  });

  it("accumulates before the composer catches up", () => {
    pushPendingComposerAttachments("s2", [attachment("a")]);
    pushPendingComposerAttachments("s2", [attachment("b")]);
    expect(takePendingComposerAttachments("s2").map((row) => row.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("notifies subscribers once per queue change", () => {
    let calls = 0;
    const unsubscribe = subscribePendingComposerAttachments(() => {
      calls += 1;
    });
    pushPendingComposerAttachments("s3", [attachment("a")]);
    unsubscribe();
    takePendingComposerAttachments("s3");
    expect(calls).toBe(1);
  });
});
