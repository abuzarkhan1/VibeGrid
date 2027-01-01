import {
  newSession,
  type Attachment,
  type Block,
  type Session,
} from "../../src/features/sessions/model/session";
import type { SessionSummary } from "../../src/features/sessions/data/sessionStore";
import type { MobileHost } from "../../src/features/mobile/sessionActions";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createEngine(changed: () => void) {
  const ref: { current: Session[] } = { current: [] };
  const flags = new Map<string, { pinned?: boolean; archived?: boolean }>();
  const answers = new Map<string, (value: unknown) => void>();
  const runs = new Map<string, number>();
  let requests = 0;

  const find = (id: string) => ref.current.find((entry) => entry.id === id);
  const patch = (id: string, change: (session: Session) => Partial<Session>) => {
    ref.current = ref.current.map((entry) =>
      entry.id === id ? { ...entry, ...change(entry) } : entry,
    );
    changed();
  };
  const block = (id: string, blockId: string, change: Partial<Block>) =>
    patch(id, (session) => ({
      blocks: session.blocks.map((entry) =>
        entry.id === blockId ? { ...entry, ...change } : entry,
      ),
    }));
  const add = (id: string, entry: Partial<Block> & Pick<Block, "role">) => {
    const made: Block = {
      id: crypto.randomUUID(),
      text: "",
      startedAt: Date.now(),
      ...entry,
    };
    patch(id, (session) => ({ blocks: [...session.blocks, made] }));
    return made.id;
  };

  async function run(id: string, prompt: string) {
    const turn = (runs.get(id) ?? 0) + 1;
    runs.set(id, turn);
    const live = () => runs.get(id) === turn && !!find(id);
    await wait(250);
    if (!live()) return;
    if (prompt.includes("approve")) {
      const requestId = (requests += 1);
      const asked = add(id, {
        role: "tool",
        text: "npm test",
        tool: { title: "npm test", kind: "execute", detail: "npm test" },
        approval: { requestId },
      });
      const choice = await new Promise<unknown>((resolve) =>
        answers.set(`${id}:approval:${requestId}`, resolve),
      );
      if (!live()) return;
      block(id, asked, {
        approval: { requestId, decided: choice as "allow" | "deny" },
        tool: { title: "npm test", kind: "execute", status: "completed", detail: "12 passed" },
      });
    }
    if (prompt.includes("question")) {
      const requestId = (requests += 1);
      patch(id, () => ({
        pendingQuestion: {
          requestId,
          questions: [
            {
              id: "db",
              prompt: "Which database?",
              multiSelect: false,
              allowCustom: true,
              options: [
                { id: "pg", label: "Postgres" },
                { id: "lite", label: "SQLite" },
              ],
            },
          ],
        },
      }));
      const reply = await new Promise((resolve) =>
        answers.set(`${id}:question:${requestId}`, resolve),
      );
      if (!live()) return;
      add(id, { role: "assistant", text: `Answer: ${JSON.stringify(reply)}` });
    }
    const words = `Done with: ${prompt.slice(0, 200)}\n\n- Read \`cart.ts\`\n- Fixed the total`.split(" ");
    const said = add(id, { role: "assistant", streaming: true });
    for (let at = 1; at <= words.length; at += 1) {
      await wait(prompt.includes("slow") ? 700 : 40);
      if (!live()) return;
      block(id, said, { text: words.slice(0, at).join(" ") });
    }
    block(id, said, { streaming: false, durationMs: 900 });
    finish(id, "completed");
  }

  function finish(id: string, turnState: Session["turnState"]) {
    patch(id, () => ({ busy: false, turnState, turnStateAt: Date.now(), pendingQuestion: undefined }));
    const [next, ...rest] = find(id)?.queuedMessages ?? [];
    if (!next || find(id)?.queueStatus === "paused") return;
    patch(id, () => ({ queuedMessages: rest }));
    begin(id, next.text, next.attachments, next.id);
  }

  function begin(id: string, text: string, attachments: Attachment[], action?: string) {
    patch(id, (session) => ({
      busy: true,
      turnState: undefined,
      providerSessionId: session.providerSessionId ?? "provider-1",
      title:
        session.blocks.length === 0 ? text.split("\n")[0].slice(0, 60) : session.title,
    }));
    add(id, {
      role: "user",
      text,
      attachments,
      sentAt: Date.now(),
      ...(action ? { appRequestId: action } : {}),
    });
    void run(id, text);
  }

  const settle = (key: string, value: unknown) => {
    const answer = answers.get(key);
    answers.delete(key);
    answer?.(value);
    return !!answer;
  };

  const host: MobileHost = {
    sessionsRef: ref,
    setSessions: (next) => {
      ref.current = typeof next === "function" ? next(ref.current) : next;
      changed();
    },
    ensureOpenSession: async (id) => find(id) ?? null,
    onSubmit: async (id, text, attachments = [], options) => {
      const session = find(id);
      if (!session) return false;
      const action = options?.appRequestId;
      if (options?.resendEdited) {
        const at = session.blocks.map((entry) => entry.role).lastIndexOf("user");
        patch(id, () => ({ blocks: session.blocks.slice(0, at) }));
      } else if (session.busy && options?.followUpBehavior === "steer") {
        add(id, { role: "user", text, attachments, appRequestId: action });
        return true;
      } else if (session.busy) {
        patch(id, () => ({
          queuedMessages: [
            ...(session.queuedMessages ?? []),
            { id: action ?? crypto.randomUUID(), text, attachments },
          ],
        }));
        return true;
      }
      begin(id, text, attachments, action);
      return true;
    },
    onStop: (id) => {
      runs.set(id, (runs.get(id) ?? 0) + 1);
      patch(id, (session) => ({
        busy: false,
        turnState: "interrupted",
        turnStateAt: Date.now(),
        pendingQuestion: undefined,
        ...(session.queuedMessages?.length ? { queueStatus: "paused" as const } : {}),
        blocks: session.blocks.map((entry) => ({
          ...entry,
          streaming: false,
          ...(entry.approval && !entry.approval.decided
            ? { approval: { ...entry.approval, decided: "cancelled" as const } }
            : {}),
        })),
      }));
    },
    onApproval: (id, requestId, decision) =>
      settle(`${id}:approval:${requestId}`, decision),
    onQuestionReply: (id, requestId, reply) => {
      patch(id, () => ({ pendingQuestion: undefined }));
      return settle(`${id}:question:${requestId}`, reply);
    },
    onEditQueuedMessage: (id, messageId, text) =>
      patch(id, (session) => ({
        queuedMessages: session.queuedMessages?.map((entry) =>
          entry.id === messageId ? { ...entry, text } : entry,
        ),
      })),
    onMoveQueuedMessage: (id, messageId, step) =>
      patch(id, (session) => {
        const list = [...(session.queuedMessages ?? [])];
        const at = list.findIndex((entry) => entry.id === messageId);
        const [moved] = list.splice(at, 1);
        list.splice(at + step, 0, moved);
        return { queuedMessages: list };
      }),
    onDeleteQueuedMessage: (id, messageId) =>
      patch(id, (session) => ({
        queuedMessages: session.queuedMessages?.filter(
          (entry) => entry.id !== messageId,
        ),
      })),
    onResumeQueue: (id) => {
      patch(id, () => ({ queueStatus: "active" }));
      finish(id, find(id)?.turnState);
    },
    onForkFromTurn: async (id, blockId) => {
      const from = find(id);
      if (!from) return undefined;
      const end = from.blocks.findIndex((entry) => entry.id === blockId);
      const made = {
        ...newSession(from.harness, from.cwd, from.model, from.runtimeMode),
        title: from.title,
        providerSessionId: "provider-2",
        blocks: from.blocks.slice(0, end + 1),
      };
      ref.current = [...ref.current, made];
      changed();
      return made.id;
    },
    onCompactContext: (id) => {
      add(id, { role: "system", text: "Context compacted" });
      return true;
    },
    onRenameHistorySession: async (id, title) => patch(id, () => ({ title })),
    onPinHistorySession: async (id, pinned) => {
      flags.set(id, { ...flags.get(id), pinned });
      changed();
    },
    onArchiveHistorySession: async (id, archived) => {
      flags.set(id, { ...flags.get(id), archived });
      changed();
      return true;
    },
    onRemoveHistorySession: async (id, mode) => {
      if (mode === "archive") flags.set(id, { ...flags.get(id), archived: true });
      else ref.current = ref.current.filter((entry) => entry.id !== id);
      changed();
      return true;
    },
  };

  const summary = (session: Session): SessionSummary => ({
    id: session.id,
    cwd: session.cwd,
    harness: session.harness,
    model: session.model,
    runtimeMode: session.runtimeMode,
    title: session.title,
    createdAt: 1,
    updatedAt: session.turnStateAt ?? 1,
    ...flags.get(session.id),
    ...(session.turnState ? { turnState: session.turnState } : {}),
  });

  return {
    host,
    seed(cwd: string, title: string, prompts: string[]) {
      const made = newSession("claude", cwd);
      made.title = title;
      made.providerSessionId = "provider-0";
      made.turnState = "completed";
      made.turnStateAt = Date.now() - 3_600_000;
      made.blocks = prompts.flatMap((text, index): Block[] => [
        { id: `${made.id}-u${index}`, role: "user", text, startedAt: made.turnStateAt! + index },
        { id: `${made.id}-a${index}`, role: "assistant", text: `Reply to **${text}**` },
      ]);
      ref.current = [...ref.current, made];
      return made.id;
    },
    open: () => ref.current.filter((entry) => !flags.get(entry.id)?.archived),
    read: async (id: string) => find(id) ?? null,
    stored: () => ref.current.map(summary),
  };
}
