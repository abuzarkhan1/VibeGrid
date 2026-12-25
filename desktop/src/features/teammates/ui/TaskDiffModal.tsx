import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { FileDiff } from "../../../shared/ui/icons";
import type { TeammateTask } from "../model/types";

export type TaskDiffFile = {
  readonly path: string;
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
};

export type TaskDiffSummary = {
  readonly baseRef: string;
  readonly branch: string;
  readonly files: readonly TaskDiffFile[];
  readonly totalAdditions: number;
  readonly totalDeletions: number;
};

function diffLineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) return "text-content-muted font-medium";
  if (line.startsWith("@@")) return "text-[var(--tm-accent-text)] bg-content/5";
  if (line.startsWith("+")) return "bg-[var(--color-diff-add-bg)] text-[var(--color-diff-add-fg)]";
  if (line.startsWith("-")) return "bg-[var(--color-diff-del-bg)] text-[var(--color-diff-del-fg)]";
  return "text-content/85";
}

export function TaskDiffModal({
  task,
  onClose,
}: {
  readonly task: TeammateTask;
  readonly onClose: () => void;
}) {
  const [summary, setSummary] = useState<TaskDiffSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<string>("");
  const [diffLoading, setDiffLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    invoke<TaskDiffSummary>("teammates_task_diff_summary", { taskId: task.taskId })
      .then((res) => {
        if (cancelled) return;
        setSummary(res);
        setSelectedPath(res.files[0]?.path ?? null);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err instanceof Error ? err.message : err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [task.taskId]);

  useEffect(() => {
    if (!selectedPath) {
      setFileDiff("");
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    invoke<string>("teammates_task_file_diff", {
      taskId: task.taskId,
      path: selectedPath,
    })
      .then((patch) => {
        if (!cancelled) setFileDiff(patch);
      })
      .catch((err) => {
        if (!cancelled) setFileDiff(`Could not load diff: ${String(err)}`);
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [task.taskId, selectedPath]);

  return (
    <Modal
      onClose={onClose}
      title={`Changes · ${task.title}`}
      description={
        summary
          ? `${summary.files.length} file${summary.files.length === 1 ? "" : "s"} · +${summary.totalAdditions} -${summary.totalDeletions} (${summary.branch} vs ${summary.baseRef})`
          : task.branch || "Task diff"
      }
      size="lg"
      className="tm tm-dialog h-[min(640px,calc(100dvh-80px))]"
      fitViewport
    >
      <div className="tm flex min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="grid flex-1 place-items-center p-6 text-[13px] text-content-muted">
            Loading git diff…
          </div>
        ) : error ? (
          <div className="p-6 text-[13px] text-danger-fg" role="alert">
            {error}
          </div>
        ) : !summary || summary.files.length === 0 ? (
          <div className="grid flex-1 place-items-center p-6 text-[13px] text-content-muted">
            No file changes found on this task branch yet.
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <aside className="w-60 shrink-0 overflow-y-auto border-r border-[var(--tm-border)] p-2.5">
              <div className="space-y-1">
                {summary.files.map((file) => {
                  const active = file.path === selectedPath;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedPath(file.path)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] transition-colors ${
                        active
                          ? "bg-content/12 text-content font-medium"
                          : "text-content-muted hover:bg-content/6 hover:text-content"
                      }`}
                    >
                      <FileDiff className="size-3.5 shrink-0 opacity-75" />
                      <span className="min-w-0 flex-1 truncate" title={file.path}>
                        {file.path.split("/").pop()}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                        <span className="text-[var(--color-diff-add-fg)]">+{file.additions}</span>{" "}
                        <span className="text-[var(--color-diff-del-fg)]">-{file.deletions}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>
            <div className="min-w-0 flex-1 overflow-auto p-3">
              {selectedPath ? (
                <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px] text-content-muted">
                  <code className="truncate">{selectedPath}</code>
                </div>
              ) : null}
              {diffLoading ? (
                <div className="py-6 text-[12px] text-content-muted">Loading file patch…</div>
              ) : fileDiff.trim() ? (
                <pre className="m-0 overflow-x-auto rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-2 font-mono text-[11.5px] leading-5">
                  {fileDiff.split("\n").map((line, index) => (
                    <div key={index} className={`px-2 ${diffLineClass(line)}`}>
                      {line || " "}
                    </div>
                  ))}
                </pre>
              ) : (
                <div className="py-6 text-[12px] text-content-muted">
                  No textual diff available for this file (binary or empty change).
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="tm tm-dialog__footer">
        <span className="text-[11.5px] text-content-muted">
          {task.worktreeCwd ? `Worktree: ${task.worktreeCwd}` : task.targetProjectCwd}
        </span>
        <button type="button" className="tm-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
