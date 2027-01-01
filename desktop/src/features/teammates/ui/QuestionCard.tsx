import {CrewBlockCard} from "./CrewBlockCard";
import { useEffect, useRef, useState } from "react";
import "../styles/teammates.css";
import type { UserQuestionPrompt, UserQuestionReply } from "../../sessions/model/userQuestion";

export type QuestionKeyAction =
  | { readonly kind: "option"; readonly index: number }
  | { readonly kind: "submit" };

export function questionKeyAction(input: {
  readonly key: string;
  readonly optionCount: number;
  readonly allAnswered: boolean;
  readonly targetTag?: string | undefined;
  readonly isContentEditable?: boolean | undefined;
  readonly metaKey?: boolean | undefined;
  readonly ctrlKey?: boolean | undefined;
  readonly altKey?: boolean | undefined;
}): QuestionKeyAction | null {
  if (input.metaKey || input.ctrlKey || input.altKey) return null;
  if (input.isContentEditable) return null;
  const tag = (input.targetTag ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return null;

  const key = input.key.toLowerCase();
  if (key.length === 1 && key >= "a" && key <= "z") {
    const idx = key.charCodeAt(0) - 97;
    if (idx < input.optionCount) return { kind: "option", index: idx };
    return null;
  }
  if (input.key === "Enter" && input.allAnswered) {
    if (tag === "BUTTON") return null;
    return { kind: "submit" };
  }
  return null;
}

export function QuestionCard({
  prompt,
  onReply,
  elevated = true,
  inline = false,
}: {
  readonly prompt: UserQuestionPrompt;
  readonly onReply: (requestId: number, reply: UserQuestionReply) => void;
  readonly elevated?: boolean | undefined;
  readonly inline?: boolean | undefined;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const questions = prompt.questions;
  const current = questions[page];

  const isAnswered = (index: number) => {
    const q = questions[index]!;
    return (selected[q.id]?.length ?? 0) > 0 || !!(custom[q.id] ?? "").trim();
  };
  const allAnswered = questions.length > 0 && questions.every((_, i) => isAnswered(i));

  useEffect(() => {
    if (!current) return;
    const currentSelected = selected[current.id] ?? [];
    const toggleLabel = (label: string) => {
      if (current.multiSelect) {
        const next = currentSelected.includes(label)
          ? currentSelected.filter((l) => l !== label)
          : [...currentSelected, label];
        setSelected({ ...selected, [current.id]: next });
        return;
      }
      setSelected({ ...selected, [current.id]: [label] });
      if (questions.length > 1 && page < questions.length - 1) {
        setTimeout(() => setPage((p) => Math.min(questions.length - 1, p + 1)), 120);
      }
    };
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (inline && !(target && rootRef.current?.contains(target))) return;
      if (target?.closest('[role="dialog"], [role="alertdialog"]')) {
        if (!target.closest('[aria-label="Question from teammate"]')) return;
      }
      const action = questionKeyAction({
        key: e.key,
        optionCount: current.options.length,
        allAnswered,
        targetTag: target?.tagName,
        isContentEditable: target?.isContentEditable,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
      });
      if (!action) return;
      if (action.kind === "option") {
        e.preventDefault();
        const option = current.options[action.index];
        if (option) toggleLabel(option.label);
        return;
      }
      e.preventDefault();
      onReply(prompt.requestId, {
        kind: "answered",
        answers: selected,
        ...(Object.values(custom).some((v) => v.trim()) ? { custom } : {}),
      });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  if (!current) return null;

  const currentSelected = selected[current.id] ?? [];
  const currentCustom = custom[current.id] ?? "";

  const toggleOption = (label: string) => {
    if (current.multiSelect) {
      const next = currentSelected.includes(label)
        ? currentSelected.filter((l) => l !== label)
        : [...currentSelected, label];
      setSelected({ ...selected, [current.id]: next });
      return;
    }
    setSelected({ ...selected, [current.id]: [label] });
    if (questions.length > 1 && page < questions.length - 1) {
      setTimeout(() => setPage((p) => Math.min(questions.length - 1, p + 1)), 120);
    }
  };

  const submit = () => {
    if (!allAnswered) return;
    onReply(prompt.requestId, {
      kind: "answered",
      answers: selected,
      ...(Object.values(custom).some((v) => v.trim()) ? { custom } : {}),
    });
  };

  return (
    <div ref={rootRef} className="contents">
    <CrewBlockCard title={prompt.title || current.header || "Question"} icon="?" tone="accent" elevated={!!elevated} ariaLabel="Question from teammate">
      {questions.length > 1 ? (
        <span className="tm-card__meta">Question {page + 1} of {questions.length}</span>
      ) : null}

      {questions.length > 1 ? (
        <div className="tm-question__dots" role="tablist" aria-label="Question pages">
          {questions.map((q, index) => (
            <button
              key={q.id}
              type="button"
              className="tm-question__dot"
              data-active={index === page ? "true" : "false"}
              aria-label={`Go to question ${index + 1}`}
              onClick={() => setPage(index)}
            />
          ))}
        </div>
      ) : null}

      <p className="m-0 text-[13px]">{current.prompt}</p>

      <div className={`tm-question__options ${current.options.length === 2 && !current.multiSelect ? "tm-question__options--pair" : ""}`}>
        {current.options.map((option, index) => {
          const isSel = currentSelected.includes(option.label);
          return (
            <button
              key={option.label}
              type="button"
              className="tm-question__opt"
              aria-pressed={isSel}
              title={option.description}
              onClick={() => toggleOption(option.label)}
            >
              <span className="tm-question__key">{String.fromCharCode(65 + index)}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{option.label}</span>
                {option.description ? (
                  <span className="mt-0.5 block text-[11.5px] text-content-muted">{option.description}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      {current.allowCustom ? (
        <input
          className="tm-input"
          placeholder="Or type a custom answer…"
          aria-label="Custom answer"
          value={currentCustom}
          onChange={(e) => setCustom({ ...custom, [current.id]: e.target.value })}
        />
      ) : null}

      <div className="tm-card__foot">
        {inline ? null : (
          <span className="text-[11px] text-content-muted">You can also just type your answer below.</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            className="tm-btn tm-btn--ghost tm-btn--sm"
            onClick={() => onReply(prompt.requestId, { kind: "skipped" })}
          >
            Skip
          </button>
          {page > 0 ? (
            <button type="button" className="tm-btn tm-btn--sm" onClick={() => setPage((p) => p - 1)}>
              Back
            </button>
          ) : null}
          <button
            type="button"
            className="tm-btn tm-btn--primary tm-btn--sm"
            disabled={!allAnswered}
            onClick={submit}
          >
            Send answer
          </button>
        </div>
      </div>
    </CrewBlockCard>
    </div>
  );
}
