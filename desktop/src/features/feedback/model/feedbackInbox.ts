import { invoke } from "@tauri-apps/api/core";
import { storedAnalyticsIdentity } from "../../telemetry/telemetry";
import { fetchFeedbackReplies, type FeedbackReply } from "./feedback";

export type FeedbackInboxReport = {
  id: string;
  contactConsent: boolean;
  createdAt: string;
};

export type FeedbackInboxState = {
  reports: FeedbackInboxReport[];
  seenReplyIds: string[];
};

export const FEEDBACK_INBOX_CHANGE_EVENT = "vibegrid:feedback-inbox-change";

function emptyState(): FeedbackInboxState {
  return { reports: [], seenReplyIds: [] };
}

export async function loadFeedbackInbox(): Promise<FeedbackInboxState> {
  try {
    const value = await invoke<unknown>("feedback_inbox_load");
    if (!value || typeof value !== "object") return emptyState();
    const raw = value as Record<string, unknown>;
    return {
      reports: Array.isArray(raw.reports)
        ? raw.reports.filter((report): report is FeedbackInboxReport => {
            if (!report || typeof report !== "object") return false;
            const item = report as Record<string, unknown>;
            return typeof item.id === "string" && typeof item.contactConsent === "boolean" && typeof item.createdAt === "string";
          })
        : [],
      seenReplyIds: Array.isArray(raw.seenReplyIds)
        ? raw.seenReplyIds.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return emptyState();
  }
}

export async function rememberFeedbackReport(feedbackId: string, contactConsent: boolean): Promise<void> {
  await invoke("feedback_inbox_remember", { feedbackId, contactConsent });
  window.dispatchEvent(new Event(FEEDBACK_INBOX_CHANGE_EVENT));
}

export async function markFeedbackRepliesSeen(replyIds: string[]): Promise<void> {
  if (!replyIds.length) return;
  await invoke("feedback_inbox_mark_seen", { replyIds });
  window.dispatchEvent(new Event(FEEDBACK_INBOX_CHANGE_EVENT));
}

export async function pollFeedbackInbox(): Promise<{
  replies: FeedbackReply[];
  unread: FeedbackReply[];
  state: FeedbackInboxState;
}> {
  const state = await loadFeedbackInbox();
  const consentedIds = new Set(state.reports.filter((report) => report.contactConsent).map((report) => report.id));
  const identity = storedAnalyticsIdentity();
  if (!consentedIds.size || !identity) return { replies: [], unread: [], state };
  const replies = (await fetchFeedbackReplies(identity)).filter((reply) => consentedIds.has(reply.feedbackId));
  const seen = new Set(state.seenReplyIds);
  return { replies, unread: replies.filter((reply) => !seen.has(reply.id)), state };
}
