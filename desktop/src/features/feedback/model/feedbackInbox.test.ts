// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../../telemetry/telemetry", () => ({
  storedAnalyticsIdentity: () => ({
    installationId: "11111111-1111-4111-8111-111111111111",
    installationKey: "a".repeat(64),
  }),
}));
vi.mock("./feedback", () => ({
  fetchFeedbackReplies: vi.fn(async () => [
    { id: "reply-1", feedbackId: "22222222-2222-4222-8222-222222222222", body: "Fixed", createdAt: "2026-12-29T10:00:00Z" },
    { id: "reply-2", feedbackId: "33333333-3333-4333-8333-333333333333", body: "Other report", createdAt: "2026-12-29T10:01:00Z" },
  ]),
}));

import { markFeedbackRepliesSeen, pollFeedbackInbox, rememberFeedbackReport } from "./feedbackInbox";

describe("feedback inbox", () => {
  beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
  });

  it("polls only reports with reply consent and groups by feedbackId", async () => {
    invoke.mockImplementation(async (name: string) => {
      if (name === "feedback_inbox_load") return {
        reports: [
          { id: "22222222-2222-4222-8222-222222222222", contactConsent: true, createdAt: "2026-12-29" },
          { id: "33333333-3333-4333-8333-333333333333", contactConsent: false, createdAt: "2026-12-29" },
        ],
        seenReplyIds: [],
      };
      return undefined;
    });
    const result = await pollFeedbackInbox();
    expect(result.replies.map((reply) => reply.feedbackId)).toEqual(["22222222-2222-4222-8222-222222222222"]);
    expect(result.unread.map((reply) => reply.id)).toEqual(["reply-1"]);
  });

  it("persists report consent and seen reply ids through native commands", async () => {
    invoke.mockResolvedValue(undefined);
    await rememberFeedbackReport("22222222-2222-4222-8222-222222222222", true);
    expect(invoke).toHaveBeenCalledWith("feedback_inbox_remember", {
      feedbackId: "22222222-2222-4222-8222-222222222222",
      contactConsent: true,
    });
    await markFeedbackRepliesSeen(["reply-1"]);
    expect(invoke).toHaveBeenCalledWith("feedback_inbox_mark_seen", { replyIds: ["reply-1"] });
  });
});
