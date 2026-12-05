import { describe, expect, it, vi } from "vitest";
import { runColdResumeChoice } from "./coldResumeChoice";

describe("runColdResumeChoice", () => {
  it("sends straight away on resume and reports an accepted turn", () => {
    const send = vi.fn(() => true);
    const ready = vi.fn();
    const compact = vi.fn((next: () => void) => next());

    runColdResumeChoice({
      choice: "resume",
      send,
      compactThenSend: compact,
      onAccepted: ready,
    });

    expect(send).toHaveBeenCalledOnce();
    expect(compact).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledOnce();
  });

  it("does not report a send the app rejected for another reason", () => {
    const ready = vi.fn();

    runColdResumeChoice({
      choice: "resume",
      send: () => false,
      compactThenSend: vi.fn(),
      onAccepted: ready,
    });

    expect(ready).not.toHaveBeenCalled();
  });

  it("reports an asynchronous acceptance after it resolves", async () => {
    const ready = vi.fn();

    runColdResumeChoice({
      choice: "resume",
      send: () => Promise.resolve(true),
      compactThenSend: vi.fn(),
      onAccepted: ready,
    });

    await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  });

  it("compacts first and reports the send that follows", () => {
    const send = vi.fn(() => true);
    const ready = vi.fn();
    const compact = vi.fn((next: () => void) => next());

    runColdResumeChoice({
      choice: "compact",
      send,
      compactThenSend: compact,
      onAccepted: ready,
    });

    expect(compact).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
  });

  it("does not send while a compaction is still running", () => {
    const send = vi.fn(() => true);
    const ready = vi.fn();

    runColdResumeChoice({
      choice: "compact",
      send,
      compactThenSend: vi.fn(),
      onAccepted: ready,
    });

    expect(send).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it("leaves the draft alone on cancel", () => {
    const send = vi.fn(() => true);
    const compact = vi.fn();

    runColdResumeChoice({
      choice: "cancel",
      send,
      compactThenSend: compact,
      onAccepted: vi.fn(),
    });

    expect(send).not.toHaveBeenCalled();
    expect(compact).not.toHaveBeenCalled();
  });
});
