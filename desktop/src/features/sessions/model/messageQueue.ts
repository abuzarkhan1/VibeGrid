import { isPreparingHandoff } from "./handoff";
import { sessionNeedsInput, type QueuedMessage, type Session } from "./session";

export function queuedHead(session: Session): QueuedMessage | undefined {
  return session.queuedMessages?.[0];
}

/** Hold auto-dispatch only while the item about to send is being edited. */
export function isEditingQueuedHead(session: Session): boolean {
  const head = queuedHead(session);
  return Boolean(head && session.editingQueuedMessageId === head.id);
}

export function dequeueQueuedMessage(
  session: Session,
  messageId: string,
): Session {
  const queuedMessages = (session.queuedMessages ?? []).filter(
    (message) => message.id !== messageId,
  );
  return {
    ...session,
    queuedMessages: queuedMessages.length > 0 ? queuedMessages : undefined,
    queueStatus: queuedMessages.length > 0 ? session.queueStatus : undefined,
    editingQueuedMessageId:
      session.editingQueuedMessageId === messageId
        ? undefined
        : session.editingQueuedMessageId,
  };
}

/**
 * True when the idle session can send its queued head as a new turn.
 * Busy / paused / resuming / usage-limited / preparing-handoff /
 * editing-the-head all wait.
 */
export function canDispatchQueuedHead(session: Session): boolean {
  if (session.busy) return false;
  if (session.worktreePreparing || session.worktreeRemoved) return false;
  if (session.usageLimit || sessionNeedsInput(session)) return false;
  if (session.queueStatus === "paused" || session.queueStatus === "resuming") {
    return false;
  }
  const head = queuedHead(session);
  if (!head) return false;
  if (isEditingQueuedHead(session)) return false;
  if (isPreparingHandoff(session)) return false;
  return true;
}

/** Monos deliver one waiting follow-up at a time after the provider is ready. */
export function canSteerQueuedHead(session: Session): boolean {
  const head = queuedHead(session);
  return (
    !!head &&
    !head.monoSessionCompletion &&
    !!session.busy &&
    !!session.turnReady &&
    !session.worktreePreparing &&
    !session.worktreeRemoved &&
    !session.pendingSwitch &&
    !session.usageLimit &&
    !(
      session.pendingQuestion && session.pendingQuestion.autoResolveAt == null
    ) &&
    session.queueStatus !== "paused" &&
    session.queueStatus !== "resuming" &&
    !isEditingQueuedHead(session) &&
    !isPreparingHandoff(session) &&
    head.intent !== "plan" &&
    head.intent !== "orchestrate"
  );
}

/** Only a follow-up explicitly submitted as Steer may enter a running Mono turn. */
export function canAutoSteerQueuedHead(session: Session): boolean {
  return (
    queuedHead(session)?.steerWhenReady === true && canSteerQueuedHead(session)
  );
}

/** Resolve a queued row for auto-dispatch (head, idle) or an explicit Steer. */
export function queuedMessageForSubmit(
  session: Session,
  messageId: string,
  mode: "dispatch" | "steer",
): QueuedMessage | undefined {
  const message = session.queuedMessages?.find(
    (entry) => entry.id === messageId,
  );
  if (!message) return undefined;
  if (mode === "steer")
    return message.monoSessionCompletion ? undefined : message;
  if (queuedHead(session)?.id !== messageId) return undefined;
  if (!canDispatchQueuedHead(session)) return undefined;
  return message;
}

/** Move a queued item by one position without mutating the session. */
export function moveQueuedMessage(
  session: Session,
  id: string,
  direction: -1 | 1,
): Session {
  if (session.sendingQueuedMessageId) return session;
  const messages = [...(session.queuedMessages ?? [])];
  const index = messages.findIndex((message) => message.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= messages.length) return session;
  [messages[index], messages[target]] = [messages[target], messages[index]];
  return { ...session, queuedMessages: messages };
}

/** True when a queued entry is user-authored and can be restored to the composer. */
export function isRestorableQueuedMessage(message: QueuedMessage): boolean {
  return !message.monoSessionCompletion && !message.goalContinuation;
}

/** Last user-authored queued message eligible for Alt+Up restore. */
export function lastRestorableQueuedMessage(
  messages: readonly QueuedMessage[] | undefined,
): QueuedMessage | undefined {
  if (!messages || messages.length === 0) return undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const candidate = messages[index];
    if (candidate && isRestorableQueuedMessage(candidate)) return candidate;
  }
  return undefined;
}

/** Merge restored queued text with any existing draft without losing user edits. */
export function mergeRestoredQueuedText(
  queuedText: string,
  currentDraft: string,
): string {
  if (!currentDraft.trim()) return queuedText;
  if (!queuedText.trim()) return currentDraft;
  return `${queuedText}\n${currentDraft}`;
}
