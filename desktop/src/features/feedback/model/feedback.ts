import { invoke } from "@tauri-apps/api/core";
import { pendingApprovalForSession } from "../../notifications/model/approvalToast";
import type { Session } from "../../sessions/model/session";

export const FEEDBACK_CATEGORIES = [
  { value: "bug", label: "Bug" },
  { value: "session", label: "Session" },
  { value: "ui", label: "UI" },
  { value: "performance", label: "Performance" },
  { value: "idea", label: "Idea" },
  { value: "other", label: "Other" },
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]["value"];

export type FeedbackThreadContext = {
  provider?: string;
  model?: string;
  environmentMode?: string;
  runtimeMode?: string;
  interactionMode?: string;
  sessionStatus?: string;
  latestTurnState?: string;
  messageCount?: number;
  activityCount?: number;
  hasPendingApproval?: boolean;
  hasPendingUserInput?: boolean;
  hasThreadError?: boolean;
};

export type FeedbackClient = {
  userAgent?: string;
  platform?: string;
  language?: string;
  viewport?: string;
};

export function threadContextFor(session: Session | null): FeedbackThreadContext {
  if (!session) {
    return {
      hasPendingApproval: false,
      hasPendingUserInput: false,
      hasThreadError: false,
    };
  }
  const blocks = session.blocks.filter((block) => !block.internal);
  const last = blocks.length > 0 ? blocks[blocks.length - 1] : undefined;
  const failed = last?.notice === "error";
  const pending = pendingApprovalForSession(session);
  let intent: FeedbackThreadContext["interactionMode"];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block.role === "user" && block.intent) {
      intent = block.intent;
      break;
    }
  }
  return {
    provider: session.harness,
    model: session.model || undefined,
    environmentMode: session.worktreeCwd ? "worktree" : "local",
    runtimeMode: session.runtimeMode,
    interactionMode: intent,
    sessionStatus: pending
      ? "waiting"
      : session.queueStatus === "paused"
        ? "paused"
        : session.busy
          ? "running"
          : "idle",
    latestTurnState: failed ? "failed" : session.busy ? "running" : "settled",
    messageCount: blocks.filter(
      (block) => block.role === "user" || block.role === "assistant",
    ).length,
    activityCount: blocks.filter((block) => block.tool || block.agentRun).length,
    hasPendingApproval: pending?.kind === "approval",
    hasPendingUserInput: pending?.kind === "question",
    hasThreadError: failed,
  };
}

export function clientInfo(): FeedbackClient {
  if (typeof window === "undefined") return {};
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
  };
}

export type FeedbackReply = {
  id: string;
  feedbackId: string;
  body: string;
  createdAt: string;
};

export async function fetchFeedbackReplies(installation: {
  installationId: string;
  installationKey: string;
}): Promise<FeedbackReply[]> {
  const messages = await invoke<unknown>("feedback_replies", { installation });
  if (!Array.isArray(messages)) return [];
  const replies: FeedbackReply[] = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const value = message as Record<string, unknown>;
    if (typeof value.id !== "string" || value.id.length > 64) continue;
    if (typeof value.feedbackId !== "string" || !/^[0-9a-f-]{36}$/i.test(value.feedbackId)) continue;
    if (typeof value.body !== "string" || value.body.length === 0 || value.body.length > 4000) continue;
    if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) continue;
    if (replies.some((reply) => reply.id === value.id)) continue;
    replies.push({ id: value.id, feedbackId: value.feedbackId, body: value.body, createdAt: value.createdAt });
  }
  return replies.slice(0, 20);
}

export async function submitFeedback(input: {
  category: FeedbackCategory | null;
  details: string;
  context: FeedbackThreadContext;
  installation?: { installationId: string; installationKey: string };
  contactConsent?: boolean;
}): Promise<string | null> {
  const id = await invoke<unknown>("feedback_submit", {
    category: input.category,
    details: input.details,
    context: input.context,
    client: clientInfo(),
    ...(input.installation ? { installation: input.installation } : {}),
    ...(input.contactConsent ? { contactConsent: true } : {}),
  });
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id
    : null;
}

export async function uploadFeedbackAttachment(input: {
  installation: { installationId: string; installationKey: string };
  feedbackId: string;
  filename: string;
  content: string;
}): Promise<void> {
  await invoke("feedback_attachment_upload", {
    installation: input.installation,
    feedbackId: input.feedbackId,
    filename: input.filename,
    content: input.content,
  });
}
