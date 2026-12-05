import { beforeEach, describe, expect, test, vi } from "vitest";

import { invoke } from "@tauri-apps/api/core";
import {
  loadPinnedMessages,
  peekPinnedMessages,
  pinLabelFor,
  pinMessage,
  setPinnedMessageDone,
  setPinnedMessageLabel,
  subscribePinnedMessages,
  unpinMessage,
  type PinnedMessage,
} from "./pinnedMessages";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function pinned(overrides: Partial<PinnedMessage> = {}): PinnedMessage {
  return {
    sessionId: "session-1",
    messageId: "block-1",
    label: "Pinned reply",
    done: false,
    createdAt: 10,
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
});

describe("pinned message store", () => {
  test("loads pins once and serves later reads from cache", async () => {
    invokeMock.mockResolvedValueOnce([pinned()]);

    await expect(loadPinnedMessages("session-load")).resolves.toEqual([pinned()]);
    await expect(loadPinnedMessages("session-load")).resolves.toEqual([pinned()]);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("pinned_messages_list", {
      sessionId: "session-load",
    });
    expect(peekPinnedMessages("session-load")).toEqual([pinned()]);
  });

  test("shares one request between concurrent loads", async () => {
    let resolveList: (rows: PinnedMessage[]) => void = () => undefined;
    invokeMock.mockReturnValueOnce(
      new Promise<PinnedMessage[]>((resolve) => {
        resolveList = resolve;
      }),
    );

    const first = loadPinnedMessages("session-concurrent");
    const second = loadPinnedMessages("session-concurrent");
    resolveList([pinned()]);

    await expect(Promise.all([first, second])).resolves.toEqual([
      [pinned()],
      [pinned()],
    ]);
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  test("notifies subscribers when pins load", async () => {
    invokeMock.mockResolvedValueOnce([pinned()]);
    const listener = vi.fn();
    const unsubscribe = subscribePinnedMessages(listener);

    await loadPinnedMessages("session-subscribe");
    expect(listener).toHaveBeenCalled();

    unsubscribe();
    invokeMock.mockResolvedValueOnce([]);
    await loadPinnedMessages("session-subscribe-2");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("pins a message and adds it to the cached list", async () => {
    invokeMock.mockResolvedValueOnce([]);
    await loadPinnedMessages("session-pin");
    invokeMock.mockResolvedValueOnce(pinned({ sessionId: "session-pin" }));

    await pinMessage("session-pin", "block-1", "Pinned reply");
    expect(invokeMock).toHaveBeenLastCalledWith("pinned_messages_add", {
      sessionId: "session-pin",
      messageId: "block-1",
      label: "Pinned reply",
    });
    expect(peekPinnedMessages("session-pin")).toEqual([
      pinned({ sessionId: "session-pin" }),
    ]);
  });

  test("updates the done flag in the cached list", async () => {
    invokeMock.mockResolvedValueOnce([pinned({ sessionId: "session-done" })]);
    await loadPinnedMessages("session-done");
    invokeMock.mockResolvedValueOnce(
      pinned({ sessionId: "session-done", done: true }),
    );

    await setPinnedMessageDone("session-done", "block-1", true);
    expect(invokeMock).toHaveBeenLastCalledWith("pinned_messages_set_done", {
      sessionId: "session-done",
      messageId: "block-1",
      done: true,
    });
    expect(peekPinnedMessages("session-done")?.[0].done).toBe(true);
  });

  test("updates a renamed label in the cached list", async () => {
    invokeMock.mockResolvedValueOnce([pinned({ sessionId: "session-label" })]);
    await loadPinnedMessages("session-label");
    invokeMock.mockResolvedValueOnce(
      pinned({ sessionId: "session-label", label: "Renamed" }),
    );

    await setPinnedMessageLabel("session-label", "block-1", "Renamed");
    expect(invokeMock).toHaveBeenLastCalledWith(
      "pinned_messages_set_label",
      { sessionId: "session-label", messageId: "block-1", label: "Renamed" },
    );
    expect(peekPinnedMessages("session-label")?.[0].label).toBe("Renamed");
  });

  test("removes an unpinned message from the cached list", async () => {
    invokeMock.mockResolvedValueOnce([pinned({ sessionId: "session-unpin" })]);
    await loadPinnedMessages("session-unpin");
    invokeMock.mockResolvedValueOnce(undefined);

    await unpinMessage("session-unpin", "block-1");
    expect(invokeMock).toHaveBeenLastCalledWith("pinned_messages_remove", {
      sessionId: "session-unpin",
      messageId: "block-1",
    });
    expect(peekPinnedMessages("session-unpin")).toEqual([]);
  });
});

describe("pin labels", () => {
  test("collapses whitespace into one line", () => {
    expect(pinLabelFor("  first line\n\nsecond   line  ")).toBe(
      "first line second line",
    );
  });

  test("keeps long replies inside a single readable row", () => {
    const label = pinLabelFor("word ".repeat(40));
    expect(label.length).toBeLessThanOrEqual(80);
    expect(label.endsWith("…")).toBe(true);
  });

  test("returns an empty label for empty text", () => {
    expect(pinLabelFor("   ")).toBe("");
  });
});
