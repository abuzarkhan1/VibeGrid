import { useEffect, useRef, useState } from "react";
import type { OrchestrationTask } from "../model/orchestrationState";
import type { ProposedTask } from "../model/orchestrationPlan";
import { TerminalSpinner } from "../../sessions/ui/TerminalSpinner";
import { Check, CircleAlert, CircleDashed, X } from "../../../shared/ui/icons";

export type TaskTone = "idle" | "working" | "review" | "done" | "needs" | "failed" | "off";

export function liveTaskState(
  task: OrchestrationTask,
  runStatus: string,
  needsInput: boolean,
): { tone: TaskTone; label: string } {
  if (needsInput) return { tone: "needs", label: "Asking the lead" };
  switch (task.status) {
    case "running":
      return { tone: "working", label: "Working" };
    case "cancelling":
      return { tone: "off", label: "Stopping" };
    case "completed":
      if (task.accepted) return { tone: "done", label: "Accepted" };
      return runStatus === "active" || runStatus === "paused"
        ? { tone: "review", label: "In review" }
        : { tone: "off", label: "Not reviewed" };
    case "failed":
      return { tone: "failed", label: "Failed" };
    case "blocked":
      return { tone: "needs", label: "Stopped for review" };
    case "interrupted":
      return { tone: "needs", label: "Interrupted" };
    case "cancelled":
      return { tone: "off", label: "Cancelled" };
    case "queued":
      return { tone: "idle", label: runStatus === "paused" ? "Paused" : "Queued" };
  }
}

const TEXT: Record<TaskTone, string> = {
  idle: "text-content-muted",
  working: "text-state-working",
  review: "text-content/80",
  done: "text-state-done",
  needs: "text-state-waiting-fg",
  failed: "text-state-danger",
  off: "text-content-muted",
};
const FILL: Record<TaskTone, string> = {
  idle: "bg-content/12",
  working: "bg-state-working",
  review: "bg-state-done/45",
  done: "bg-state-done",
  needs: "bg-state-waiting-fg",
  failed: "bg-state-danger",
  off: "bg-content/25",
};

export function TaskState({
  tone,
  label,
  elapsed,
}: {
  tone: TaskTone;
  label: string;
  elapsed?: string;
}) {
  return (
    <span
      data-task-tone={tone}
      className={`flex shrink-0 items-center gap-1 text-[11px] ${TEXT[tone]}`}
    >
      {tone === "working" ? (
        <TerminalSpinner className="inline-block w-3 select-none text-center text-[11px] leading-none" />
      ) : tone === "done" ? (
        <Check className="size-3" strokeWidth={2.25} />
      ) : tone === "off" ? (
        <X className="size-3" strokeWidth={1.75} />
      ) : tone === "idle" || tone === "review" ? (
        <CircleDashed className="size-3" strokeWidth={1.75} />
      ) : (
        <CircleAlert className="size-3" strokeWidth={1.75} />
      )}
      <span>{label}</span>
      {elapsed && (
        <span className="tabular-nums text-content-muted">{elapsed}</span>
      )}
    </span>
  );
}

export function RunProgress({ tones }: { tones: TaskTone[] }) {
  const counted = tones.filter((tone) => tone !== "off");
  const count = (...wanted: TaskTone[]) =>
    tones.filter((tone) => wanted.includes(tone)).length;
  const parts = [
    `${count("done")} of ${counted.length} accepted`,
    count("working") ? `${count("working")} working` : "",
    count("review") ? `${count("review")} in review` : "",
    count("needs", "failed")
      ? `${count("needs", "failed")} ${count("needs", "failed") === 1 ? "needs" : "need"} attention`
      : "",
    count("idle") ? `${count("idle")} waiting` : "",
  ].filter(Boolean);
  return (
    <div className="px-3 pb-2.5" data-run-progress>
      <div
        role="progressbar"
        aria-label="Accepted tasks"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, counted.length)}
        aria-valuenow={count("done")}
        aria-valuetext={parts.join(", ")}
        className="flex h-1 gap-0.5"
      >
        {counted.map((tone, index) => (
          <span
            key={index}
            className={`min-w-0 flex-1 rounded-full transition-colors duration-300 motion-reduce:transition-none ${FILL[tone]}`}
          />
        ))}
      </div>
      <p className="mt-1.5 text-[11px] leading-4 tabular-nums text-content-muted">
        {parts.join(" · ")}
      </p>
    </div>
  );
}

export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export function shortDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function ListField({
  label,
  name,
  placeholder,
  values,
  className,
  onChange,
}: {
  label: string;
  name: string;
  placeholder: string;
  values: string[];
  className: string;
  onChange(values: string[]): void;
}) {
  const saved = values.join("\n");
  const [draft, setDraft] = useState(saved);
  const last = useRef(saved);
  useEffect(() => {
    if (saved === last.current) return;
    last.current = saved;
    setDraft(saved);
  }, [saved]);
  const change = (text: string) => {
    setDraft(text);
    const next = [
      ...new Set(
        text
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      ),
    ];
    last.current = next.join("\n");
    if (last.current !== saved) onChange(next);
  };
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] leading-tight text-content-muted">
        {label}
      </span>
      <textarea
        aria-label={name}
        rows={Math.min(6, Math.max(1, draft.split("\n").length))}
        placeholder={placeholder}
        spellCheck={false}
        value={draft}
        onChange={(event) => change(event.target.value)}
        className={`${className} resize-none`}
      />
    </label>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-0.5 text-[11px] leading-tight text-content-muted">
        {label}
      </div>
      <div className="text-[12px] leading-5 text-content/75">{children}</div>
    </div>
  );
}

const FileList = ({ files }: { files: string[] }) => (
  <ul className="font-mono text-[11px] leading-5">
    {files.slice(0, 12).map((file) => (
      <li key={file} className="truncate" title={file}>
        {file === "." ? "Whole project" : file}
      </li>
    ))}
    {files.length > 12 && (
      <li className="text-content-muted">and {files.length - 12} more</li>
    )}
  </ul>
);

export function TaskFacts({
  task,
  live,
  waitingFor,
}: {
  task: Pick<ProposedTask, "prompt" | "acceptance" | "files">;
  live?: OrchestrationTask;
  waitingFor?: string;
}) {
  return (
    <>
      {waitingFor && <p className="text-[12px] text-content/75">{waitingFor}</p>}
      {live?.error && (
        <p role="alert" className="text-[12px] leading-5 text-state-danger">
          {live.error}
        </p>
      )}
      {live?.evidence && <Detail label="How the lead checked it">{live.evidence}</Detail>}
      {live?.changedFiles && (
        <Detail label="Changed files">
          {live.changedFiles.length ? (
            <FileList files={live.changedFiles} />
          ) : (
            "No files changed"
          )}
        </Detail>
      )}
      {!!task.acceptance?.length && (
        <Detail label="Done when">
          <ul className="list-disc pl-4">
            {task.acceptance.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Detail>
      )}
      <Detail label="Instructions">
        <p className="whitespace-pre-wrap">{task.prompt}</p>
      </Detail>
      {!!task.files.length && (
        <Detail label="May edit">
          <FileList files={task.files} />
        </Detail>
      )}
    </>
  );
}
