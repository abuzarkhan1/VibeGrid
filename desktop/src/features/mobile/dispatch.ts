import type { UserQuestionReply } from "../sessions/model/userQuestion";
import { buildQuestionReply } from "../sessions/model/userQuestion";
import {
  isUserTurnStart,
  sessionDisplayTitle,
  type Block,
  type Session,
} from "../sessions/model/session";
import {
  approvalId,
  approvalPolicy,
  MobileFailure,
  pendingApprovals,
  questionId,
  runIdOf,
  turnRevisionOf,
  wireId,
} from "./snapshot";

export type MobileOperation = { kind: string } & Record<string, unknown>;

export type MobileAction = {
  actionId: string;
  projectPath: string;
  expectedRevision: string;
  op: MobileOperation;
  files: string[];
  context: string[];
  phone: string;
};

export type MobileReceipt = {
  state?: "accepted" | "applied" | "rejected" | "unknown";
  sessionId?: string;
  runId?: string;
  resultId?: string;
  code?: string;
};

export type OwnerPort = {
  find(id: string): Session | undefined;
  open(id: string): Promise<Session | undefined>;
  desktopOnly(session: Session): boolean;
  start(input: {
    actionId: string;
    cwd: string;
    provider: string;
    model: string;
    effort?: string;
    text: string;
    files: string[];
  }): Promise<string | undefined>;
  submit(
    id: string,
    text: string,
    files: string[],
    actionId: string,
    mode: "queue" | "steer",
  ): Promise<boolean>;
  canSteer(session: Session): boolean;
  stop(id: string): unknown;
  approve(id: string, requestId: number, decision: "allow" | "deny"): boolean;
  answer(id: string, requestId: number, reply: UserQuestionReply): boolean;
  editQueued(id: string, messageId: string, text: string): void;
  moveQueued(id: string, messageId: string, step: -1 | 1): void;
  cancelQueued(id: string, messageId: string): void;
  resumeQueue(id: string): void;
  fork(id: string, blockId: string): Promise<string | undefined>;
  regenerate(id: string, blockId: string): Promise<boolean>;
  compact(id: string): boolean;
  rename(id: string, title: string): Promise<unknown>;
  pin(id: string, pinned: boolean): Promise<unknown>;
  archive(id: string, archived: boolean): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  goal(
    id: string,
    action: "set" | "pause" | "resume" | "clear",
    text: string,
  ): Promise<unknown>;
  checkpoint(session: Session): Promise<unknown>;
  restore(session: Session, checkpointId: string): Promise<void>;
  worktree(cwd: string, name: string): Promise<string>;
  delegate(
    actionId: string,
    teammateId: string,
    cwd: string,
    task: string,
  ): Promise<string>;
  skills(cwd: string, ids: string[]): Promise<{ name: string; path: string }[]>;
};

const KEPT = 500;

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const list = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

function fail(code: string): never {
  throw new MobileFailure(code);
}

export function questionReply(
  prompt: NonNullable<Session["pendingQuestion"]>,
  values: readonly string[],
): UserQuestionReply {
  const answers: Record<string, string[]> = {};
  const custom: Record<string, string> = {};
  for (const value of values) {
    const question = prompt.questions.find(
      ({ id }) => value.startsWith(`${id}=`) || value.startsWith(`${id}~`),
    );
    if (!question) fail("invalid_answer");
    const body = value.slice(question.id.length + 1);
    if (value[question.id.length] === "~") {
      if (!question.allowCustom || !body.trim()) fail("invalid_answer");
      custom[question.id] = body;
      continue;
    }
    if (!question.options.some((option) => option.id === body))
      fail("invalid_answer");
    const chosen = (answers[question.id] ??= []);
    if (!chosen.includes(body)) chosen.push(body);
    if (!question.multiSelect && chosen.length > 1) fail("invalid_answer");
  }
  const reply = buildQuestionReply(prompt.questions, answers, custom);
  return reply.kind === "answered" ? reply : fail("invalid_answer");
}

function findBlock(session: Session, id: string): Block {
  return (
    session.blocks.find((block) => wireId(block.id) === id) ?? fail("not_found")
  );
}

function turnStart(session: Session, blockId: string): Block {
  const at = session.blocks.findIndex((block) => wireId(block.id) === blockId);
  for (let index = at; index >= 0; index -= 1) {
    const block = session.blocks[index];
    if (isUserTurnStart(block, session.queuedMessages)) return block;
  }
  return fail("not_found");
}

function queued(session: Session, id: string) {
  const messages = session.queuedMessages ?? [];
  const index = messages.findIndex((message) => wireId(message.id) === id);
  const message = messages[index] ?? fail("already_sent");
  if (session.sendingQueuedMessageId === message.id) fail("already_sent");
  return { message, index, count: messages.length };
}

const received = (session: Session, actionId: string): boolean =>
  session.blocks.some((block) => block.appRequestId === actionId) ||
  !!session.queuedMessages?.some((message) => message.id === actionId);

async function promptText(
  port: OwnerPort,
  action: MobileAction,
  session?: Session,
): Promise<string> {
  const { op } = action;
  const parts: string[] = [];
  if (session && op.replyBlockId) {
    const quoted = findBlock(session, text(op.replyBlockId)).text.slice(0, 600);
    parts.push(
      quoted
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
  }
  parts.push(text(op.text) || text(op.prompt));
  if (action.context.length > 0)
    parts.push(
      `Files to look at:\n${action.context.map((path) => `- @${path}`).join("\n")}`,
    );
  const ids = list(op.skillIds);
  if (ids.length > 0) {
    const skills = await port.skills(action.projectPath, ids);
    if (skills.length !== ids.length) fail("skill_missing");
    parts.push(
      `Use these skills:\n${skills.map((skill) => `- ${skill.name} (${skill.path})`).join("\n")}`,
    );
  }
  return parts.join("\n\n");
}

async function perform(
  port: OwnerPort,
  action: MobileAction,
): Promise<MobileReceipt> {
  const { op, actionId, projectPath } = action;
  if (op.kind === "create") {
    const sessionId = await port.start({
      actionId,
      cwd: projectPath,
      provider: text(op.provider),
      model: text(op.model),
      ...(op.effort ? { effort: text(op.effort) } : {}),
      text: await promptText(port, action),
      files: action.files,
    });
    if (!sessionId) fail("not_accepted");
    const started = port.find(sessionId);
    return { sessionId, ...(started ? { runId: runIdOf(started) } : {}) };
  }
  if (op.kind === "createWorktree")
    return { resultId: wireId(await port.worktree(projectPath, text(op.name))) };
  if (op.kind === "delegate")
    return {
      resultId: await port.delegate(
        actionId,
        text(op.teammateId),
        projectPath,
        text(op.task),
      ),
    };

  const id = text(op.sessionId);
  const live = port.find(id);
  if (op.kind === "restoreSession" || op.kind === "pin") {
    if (live && port.desktopOnly(live)) fail("desktop_only");
    if (op.kind === "pin") await port.pin(id, op.pinned === true);
    else if (!(await port.archive(id, false))) fail("not_accepted");
    return { sessionId: id };
  }
  const session = live ?? (await port.open(id)) ?? fail("not_found");
  if (session.cwd !== projectPath) fail("not_found");
  if (port.desktopOnly(session)) fail("desktop_only");
  const done = (extra: MobileReceipt = {}): MobileReceipt => ({
    sessionId: id,
    ...extra,
  });
  const unchanged = () => {
    if (live && action.expectedRevision !== turnRevisionOf(session))
      fail("stale_revision");
  };

  switch (op.kind) {
    case "send":
    case "steer": {
      const steering = op.kind === "steer";
      if (!received(session, actionId)) {
        if (steering) {
          if (runIdOf(session) !== op.runId || !session.busy)
            fail("stale_revision");
          if (!port.canSteer(session)) fail("steer_unsupported");
        } else unchanged();
        const body = await promptText(port, action, session);
        const mode = steering ? "steer" : "queue";
        if (!(await port.submit(id, body, action.files, actionId, mode)))
          fail("not_accepted");
      }
      return done({ runId: runIdOf(port.find(id) ?? session) });
    }
    case "stop":
      if (runIdOf(session) !== op.runId || !session.busy) fail("stale_revision");
      await port.stop(id);
      return done({ runId: text(op.runId) });
    case "decide": {
      const block = pendingApprovals(session).find(
        (entry) => approvalId(entry) === op.decisionId,
      );
      if (!block?.approval) return fail("already_resolved");
      if (!approvalPolicy(block).decidable) fail("desktop_only");
      const decision = op.answer === "once" ? "allow" : "deny";
      if (!port.approve(id, block.approval.requestId, decision))
        fail("already_resolved");
      return done({ runId: text(op.runId) });
    }
    case "answer": {
      const prompt = session.pendingQuestion;
      if (!prompt || questionId(session) !== op.questionId)
        return fail("already_resolved");
      const reply = questionReply(prompt, list(op.values));
      if (!port.answer(id, prompt.requestId, reply)) fail("already_resolved");
      return done({ runId: text(op.runId) });
    }
    case "queueEdit":
      port.editQueued(
        id,
        queued(session, text(op.messageId)).message.id,
        text(op.text),
      );
      return done();
    case "queueCancel":
      port.cancelQueued(id, queued(session, text(op.messageId)).message.id);
      return done();
    case "queueMove": {
      const { message, index, count } = queued(session, text(op.messageId));
      const target = Math.min(Math.max(0, Number(op.toIndex) || 0), count - 1);
      const step = target > index ? 1 : -1;
      for (let at = index; at !== target; at += step)
        port.moveQueued(id, message.id, step);
      return done();
    }
    case "queueResume":
      if (session.queueStatus !== "paused") fail("stale_revision");
      port.resumeQueue(id);
      return done();
    case "fork": {
      unchanged();
      const block = turnStart(session, text(op.blockId));
      const forked = (await port.fork(id, block.id)) ?? fail("fork_unsupported");
      if (op.title) await port.rename(forked, text(op.title));
      return { sessionId: forked, resultId: wireId(forked) };
    }
    case "regenerate": {
      unchanged();
      if (session.busy) fail("stale_revision");
      const block = turnStart(session, text(op.blockId));
      if (!(await port.regenerate(id, block.id))) fail("regenerate_unsupported");
      return done({ runId: runIdOf(port.find(id) ?? session) });
    }
    case "compact":
      if (session.busy) fail("stale_revision");
      if (!port.compact(id)) fail("compact_unsupported");
      return done();
    case "rename":
      await port.rename(id, text(op.title).trim() || fail("invalid"));
      return done();
    case "archive":
      if (!(await port.archive(id, true))) fail("not_accepted");
      return done();
    case "deleteSession":
      if (
        op.confirmTitle !== sessionDisplayTitle(session.title, session.harness)
      )
        fail("title_mismatch");
      if (!(await port.remove(id))) fail("not_accepted");
      return done();
    case "updateGoal": {
      const change = text(op.goalAction);
      if (
        change !== "set" &&
        change !== "pause" &&
        change !== "resume" &&
        change !== "clear"
      )
        return fail("invalid");
      if (change === "set" && !text(op.goal).trim()) fail("invalid");
      await port.goal(id, change, text(op.goal).trim());
      return done();
    }
    case "createCheckpoint":
      if (session.busy) fail("stale_revision");
      await port.checkpoint(session);
      return done();
    case "restoreCheckpoint":
      if (session.busy) fail("stale_revision");
      await port.restore(session, text(op.checkpointId));
      return done();
    default:
      return fail("unsupported");
  }
}

export function createDispatcher(port: OwnerPort) {
  const seen = new Map<string, Promise<MobileReceipt>>();
  return (action: MobileAction): Promise<MobileReceipt> => {
    const known = seen.get(action.actionId);
    if (known) return known;
    const result = perform(port, action);
    seen.set(action.actionId, result);
    if (seen.size > KEPT) {
      const oldest = seen.keys().next().value;
      if (oldest) seen.delete(oldest);
    }
    return result;
  };
}
