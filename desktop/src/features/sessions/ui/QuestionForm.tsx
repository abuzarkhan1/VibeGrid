import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Check } from "../../../shared/ui/icons";
import {
  CUSTOM_OPTION_ID,
  buildQuestionReply,
  isOtherOption,
  questionIsComplete,
  splitRecommendedOptionLabel,
  type UserQuestion,
  type UserQuestionOption,
  type UserQuestionPrompt,
  type UserQuestionReply,
} from "../model/userQuestion";

type Props = {
  prompt: UserQuestionPrompt;
  onReply: (requestId: number, reply: UserQuestionReply) => void;
  onInteraction?: (requestId: number) => void;
  /** "global" listens on the document so digits and Enter work outside the card. */
  keyboardShortcuts?: "global" | "local";
};

const NON_SHORTCUT_TARGET =
  'input, textarea, select, button, a[href], [role="button"], [contenteditable]:not([contenteditable="false"])';
const HIDDEN_CARD = '[inert], [aria-hidden="true"], [hidden]';

export function QuestionForm({
  prompt,
  onReply,
  onInteraction,
  keyboardShortcuts = "local",
}: Props) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (prompt.autoResolveAt == null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [prompt.requestId, prompt.autoResolveAt]);

  const interact = () => {
    if (prompt.autoResolveAt != null) onInteraction?.(prompt.requestId);
  };

  useEffect(() => {
    setStep(0);
    setAnswers({});
    setCustom({});
  }, [prompt.requestId]);

  const questions = prompt.questions;
  const total = questions.length;
  const index = Math.min(step, Math.max(total - 1, 0));
  const question = questions[index];
  const last = index >= total - 1;
  const options = useMemo(
    () => (question ? displayOptions(question) : []),
    [question],
  );
  const ready = useMemo(
    () => (question ? questionIsComplete(question, answers, custom) : false),
    [answers, custom, question],
  );

  const finish = (nextAnswers = answers, nextCustom = custom) => {
    onReply(prompt.requestId, buildQuestionReply(questions, nextAnswers, nextCustom));
  };

  const skipCurrent = () => {
    if (!question) {
      finish();
      return;
    }
    const nextAnswers = { ...answers };
    const nextCustom = { ...custom };
    delete nextAnswers[question.id];
    delete nextCustom[question.id];
    if (last) {
      finish(nextAnswers, nextCustom);
      return;
    }
    setAnswers(nextAnswers);
    setCustom(nextCustom);
    setStep(index + 1);
  };

  const continueCurrent = () => {
    if (!question || !ready) return;
    if (last) {
      finish();
      return;
    }
    setStep(index + 1);
  };

  const goBack = () => {
    if (index > 0) setStep(index - 1);
  };

  const selectOption = (optionId: string) => {
    if (!question) return;
    setAnswers((current) => ({
      ...current,
      [question.id]: nextSelection(
        question,
        current[question.id] ?? [],
        optionId,
      ),
    }));
  };

  const customAnswer = (value: string) => {
    if (!question) return;
    setCustom((current) => ({ ...current, [question.id]: value }));
    setAnswers((current) => {
      const selected = current[question.id] ?? [];
      if (question.multiSelect) {
        const without = selected.filter((id) => !isCustomId(question, id));
        return {
          ...current,
          [question.id]: [...without, customOptionId(question)],
        };
      }
      return {
        ...current,
        [question.id]: [customOptionId(question)],
      };
    });
  };

  // No dependency array: re-registering each render keeps the listener closing
  // over the current step and answers without a mutable mirror.
  useEffect(() => {
    if (keyboardShortcuts !== "global" || !question) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const root = rootRef.current;
      if (!root || !root.isConnected || root.closest(HIDDEN_CARD)) return;
      const target = event.target;
      if (target instanceof Element && target.closest(NON_SHORTCUT_TARGET)) {
        return;
      }

      const digit = Number(event.key);
      if (
        Number.isInteger(digit) &&
        digit >= 1 &&
        digit <= Math.min(options.length, 9)
      ) {
        event.preventDefault();
        selectOption(options[digit - 1].id);
        return;
      }
      if (event.key === "Enter" && ready) {
        event.preventDefault();
        continueCurrent();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  if (!question) return null;

  const hintMax = Math.min(options.length, 9);

  return (
    <div
      ref={rootRef}
      className="px-1.5 pb-1.5"
      data-question-form
      onPointerDownCapture={interact}
      onClickCapture={interact}
      onKeyDownCapture={interact}
      onPasteCapture={interact}
      onChangeCapture={interact}
    >
      <form
        className="overflow-hidden rounded-[var(--composer-radius)] border border-stroke bg-content/3 px-1.5 pt-2.5 pb-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          continueCurrent();
        }}
      >
        <div className="flex items-baseline gap-2 px-2.5">
          <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-content/90">
            {question.prompt}
          </p>
          {total > 1 ? (
            <span className="shrink-0 text-[11px] text-content-muted">
              {index + 1} of {total}
            </span>
          ) : null}
        </div>
        {question.multiSelect ? (
          <p className="mt-0.5 px-2.5 text-[11px] text-content-muted">
            Select all that apply
          </p>
        ) : null}
        <div className="mt-1.5">
          <QuestionFields
            key={question.id}
            question={question}
            options={options}
            selected={answers[question.id] ?? []}
            custom={custom[question.id] ?? ""}
            onSelect={selectOption}
            onCustom={customAnswer}
          />
        </div>
        <div className="mt-1.5 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 px-2.5">
          {keyboardShortcuts === "global" ? (
            <span
              data-question-hints
              aria-hidden
              className="flex items-center gap-1.5 text-[11px] text-content/40"
            >
              {hintMax > 0 ? (
                <>
                  <kbd className="rounded border border-content/15 px-1 font-sans text-[10px] leading-4">
                    1–{hintMax}
                  </kbd>
                  <span>pick</span>
                </>
              ) : null}
              <kbd className="rounded border border-content/15 px-1 font-sans text-[10px] leading-4">
                ↵
              </kbd>
              <span>{last ? "submit" : "next"}</span>
            </span>
          ) : null}
          {prompt.autoResolveAt != null ? (
            <span
              className="text-[11px] text-content-muted"
              title="Interact to keep this question open."
            >
              {prompt.autoResolveAt - now > 60_000
                ? "Optional question"
                : `Continues without an answer in ${Math.max(0, Math.ceil((prompt.autoResolveAt - now) / 1000))}s`}
            </span>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              className="h-6 shrink-0 rounded-md px-1.5 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
              onClick={skipCurrent}
            >
              Skip
            </button>
            {index > 0 ? (
              <button
                type="button"
                className="h-6 shrink-0 rounded-md px-1.5 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
                onClick={goBack}
              >
                Back
              </button>
            ) : null}
            <button
              type="submit"
              disabled={!ready}
              className="h-6 rounded-md bg-content px-2.5 text-[11px] font-medium text-background-base hover:bg-content/80 disabled:opacity-40"
            >
              Continue
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function QuestionFields({
  question,
  options,
  selected,
  custom,
  onSelect,
  onCustom,
}: {
  question: UserQuestion;
  options: UserQuestionOption[];
  selected: string[];
  custom: string;
  onSelect: (optionId: string) => void;
  onCustom: (value: string) => void;
}) {
  const customSelected = selected.some((id) => isCustomId(question, id));
  const customId = customOptionId(question);
  const [highlighted, setHighlighted] = useState(() => {
    const selectedIndex = options.findIndex((option) =>
      selected.includes(option.id),
    );
    return selectedIndex >= 0 ? selectedIndex : 0;
  });
  const optionButtons = useRef<Array<HTMLButtonElement | null>>([]);

  const highlight = (index: number) => {
    setHighlighted(index);
    optionButtons.current[index]?.focus();
  };

  const onOptionKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      highlight((index + offset + options.length) % options.length);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      highlight(event.key === "Home" ? 0 : options.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(options[index].id);
      return;
    }

    const shortcut = Number(event.key);
    if (
      Number.isInteger(shortcut) &&
      shortcut >= 1 &&
      shortcut <= Math.min(options.length, 9)
    ) {
      event.preventDefault();
      const shortcutIndex = shortcut - 1;
      highlight(shortcutIndex);
      onSelect(options[shortcutIndex].id);
    }
  };

  return (
    <fieldset className="min-w-0" aria-label={question.header || question.prompt}>
      {options.length === 0 && question.allowCustom ? (
        <input
          value={custom}
          onChange={(event) => onCustom(event.target.value)}
          placeholder="Type your answer"
          className="mx-2.5 w-[calc(100%-1.25rem)] rounded-md border border-content/15 bg-transparent px-2 py-1 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/30"
        />
      ) : (
        <div
          className="flex max-h-52 flex-col gap-0.5 overflow-y-auto"
          role="group"
        >
          {options.map((option, optionIndex) => {
            const isCustom =
              isOtherOption(option) || option.id === CUSTOM_OPTION_ID;
            const active = selected.includes(option.id);
            const { label, recommended } = splitRecommendedOptionLabel(
              option.label,
            );
            return (
              <div key={option.id}>
                <button
                  ref={(button) => {
                    optionButtons.current[optionIndex] = button;
                  }}
                  type="button"
                  data-question-option={option.id}
                  aria-pressed={active}
                  aria-keyshortcuts={
                    optionIndex < 9 ? String(optionIndex + 1) : undefined
                  }
                  data-highlighted={
                    highlighted === optionIndex ? "true" : undefined
                  }
                  tabIndex={highlighted === optionIndex ? 0 : -1}
                  onFocus={() => setHighlighted(optionIndex)}
                  onKeyDown={(event) => onOptionKeyDown(event, optionIndex)}
                  onClick={() => {
                    setHighlighted(optionIndex);
                    onSelect(option.id);
                  }}
                  className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ${
                    active ? "bg-content/8" : "hover:bg-content/5"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full text-[10px] font-medium leading-none ${
                      active
                        ? "bg-content text-background-base"
                        : "bg-content/8 text-content/45"
                    }`}
                  >
                    {optionIndex + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                      <span className="block text-[12px] leading-snug text-content">
                        {label}
                      </span>
                      {recommended ? (
                        <span
                          data-question-recommended
                          className="rounded-full border border-content/15 px-1.5 text-[10px] leading-4 text-content-muted"
                        >
                          Recommended
                        </span>
                      ) : null}
                    </span>
                    {option.description ? (
                      <span className="mt-0.5 block text-[11px] leading-snug text-content-muted">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                  {active ? (
                    <Check
                      className="mt-0.5 size-3.5 shrink-0 text-content/70"
                      strokeWidth={2.25}
                    />
                  ) : null}
                </button>
                {isCustom && (active || customSelected) ? (
                  <input
                    value={custom}
                    onChange={(event) => onCustom(event.target.value)}
                    placeholder="Type your answer"
                    className="mt-1 ml-2.5 w-[calc(100%-0.625rem)] rounded-md border border-content/15 bg-transparent px-2 py-1 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/30"
                    onClick={(event) => event.stopPropagation()}
                    onFocus={() => {
                      if (!customSelected) onSelect(customId);
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

function displayOptions(question: UserQuestion): UserQuestionOption[] {
  if (question.options.length === 0) return question.options;
  if (question.options.some(isOtherOption) || !question.allowCustom) {
    return question.options;
  }
  return [...question.options, { id: CUSTOM_OPTION_ID, label: "Other" }];
}

function customOptionId(question: UserQuestion): string {
  return question.options.find(isOtherOption)?.id ?? CUSTOM_OPTION_ID;
}

function isCustomId(question: UserQuestion, optionId: string): boolean {
  return optionId === CUSTOM_OPTION_ID || optionId === customOptionId(question);
}

function nextSelection(
  question: UserQuestion,
  current: string[],
  optionId: string,
): string[] {
  if (!question.multiSelect) return [optionId];
  if (current.includes(optionId)) {
    return current.filter((id) => id !== optionId);
  }
  if (isCustomId(question, optionId)) {
    return [...current.filter((id) => !isCustomId(question, id)), optionId];
  }
  return [...current, optionId];
}
