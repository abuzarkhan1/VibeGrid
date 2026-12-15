import type { UserQuestion, UserQuestionReply } from "../../../features/sessions/model/userQuestion";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;

/** Kimi, Command Code, and MiniMax Code send actual choices over the ACP permission channel. */
export function acpChoiceQuestion(params: unknown): { question: UserQuestion; callId?: string; skipId?: string } | undefined {
  const input = record(params);
  const tool = record(input?.toolCall) ?? record(input?.tool_call);
  const raw = record(tool?.rawInput) ?? record(tool?.raw_input);
  const options = Array.isArray(input?.options) ? input.options.flatMap((value) => {
    const option = record(value);
    const id = option?.optionId ?? option?.option_id;
    const label = option?.name ?? option?.label;
    return typeof id === "string" && typeof label === "string" ? [{ id, label }] : [];
  }) : [];
  const kimi = options.some(({ id }) => /^q\d+_opt_\d+$/.test(id));
  const command = typeof raw?.question === "string" && Array.isArray(raw?.options)
    && options.some(({ id }) => /^option_\d+$/.test(id));
  // MiniMax Code's questionnaire uses the permission channel with option IDs
  // prefixed by `questionnaire:<requestId>:` (or `:<stepId>:` for multi-step
  // forms) and a `...:cancel` rejection option.
  const minimaxCancel = !kimi && !command
    ? options.find(({ id }) => /^questionnaire:.+:cancel$/.test(id))
    : undefined;
  const minimaxPrefix = minimaxCancel?.id.slice(0, -":cancel".length);
  const minimax = minimaxCancel !== undefined && minimaxPrefix !== undefined
    && options.every(({ id }) =>
      id === minimaxCancel.id
      || (id !== minimaxCancel.id && id.startsWith(`${minimaxPrefix}:`)));
  if (!kimi && !command && !minimax) return undefined;
  const choices = minimax
    ? options.filter(({ id }) => id !== minimaxCancel!.id)
    : options.filter(({ id }) => kimi ? /^q\d+_opt_\d+$/.test(id) : /^option_\d+$/.test(id));
  if (!choices.length) return undefined;
  const prompt = typeof raw?.question === "string" ? raw.question : typeof tool?.title === "string" ? tool.title : "Choose an answer";
  const callId = typeof tool?.toolCallId === "string" ? tool.toolCallId : undefined;
  return { question: { id: "acp-choice", prompt, multiSelect: false, allowCustom: false, options: choices },
    ...(callId ? { callId } : {}),
    skipId: minimax ? minimaxCancel!.id : options.find(({ id }) => /^q\d+_skip$/.test(id))?.id };
}

export function acpChoiceResponse(question: UserQuestion, reply: UserQuestionReply, skipId?: string) {
  const selected = reply.kind === "answered" ? reply.answers[question.id]?.[0] : undefined;
  const optionId = question.options.some((item) => item.id === selected) ? selected : skipId;
  return { outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" } };
}
