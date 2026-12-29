import { useState } from "react";
import type { TeammateTask } from "../model/types";
import { taskEvents } from "../model/crewTasks";
import {
  sessionCheckpointStatus,
  undoSessionChanges,
  notifyReviewChanged,
  type CheckpointFile,
} from "../../sessions/model/checkpoint";
import { Modal } from "../../../shared/ui/Modal";

export function CrewTaskHistory({ task }: { task: TeammateTask }) {
  const [files, setFiles] = useState<CheckpointFile[]>([]);
  const [restore, setRestore] = useState<CheckpointFile>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const session = task.workerSessionId;
  const cwd = task.worktreeCwd || task.targetProjectCwd;
  const canReview =
    session &&
    cwd &&
    !task.progress?.worktreeCleanedAt &&
    !task.progress?.appliedLocalAt &&
    ["completed", "cancelled", "failed"].includes(task.state);
  const check = async (file?: CheckpointFile) => {
    if (!canReview || busy || !session) return;
    setBusy(true);
    try {
      const status = file
        ? await undoSessionChanges(session, cwd, file.relative)
        : await sessionCheckpointStatus(session, cwd);
      if (!Array.isArray(status?.files))
        throw new Error("No checkpoint information available.");
      setFiles(status.files);
      if (file) notifyReviewChanged(session);
      setMessage(
        file
          ? "Restored " + file.relative
          : status.files.length
            ? ""
            : "No changes in this checkpoint.",
      );
    } catch (err) {
      setMessage(String(err));
    } finally {
      setRestore(undefined);
      setBusy(false);
    }
  };
  return (
    <details className="crew-history">
      <summary>
        Execution history · {task.progress?.currentStep || task.state}
      </summary>
      {taskEvents(task).map((event) => (
        <div key={event.label}>
          <time>{new Date(event.at).toLocaleString()}</time> · {event.label}
        </div>
      ))}
      {task.progress?.steps?.map((s, i) => (
        <div key={i}>
          {s.done ? "✓" : "○"} {s.text}
        </div>
      ))}
      {task.progress?.brief && (
        <p className="whitespace-pre-wrap">{task.progress.brief}</p>
      )}
      {canReview && (
        <button
          disabled={busy}
          className="tm-btn tm-btn--sm"
          onClick={() => void check()}
        >
          Check file snapshots
        </button>
      )}
      {message && <p role="status">{message}</p>}
      {canReview &&
        files.map((f) => (
          <div key={f.relative}>
            {f.relative} +{f.additions} −{f.deletions}{" "}
            {f.exact && f.undoable && (
              <button
                className="tm-btn tm-btn--sm"
                disabled={busy}
                onClick={() => setRestore(f)}
              >
                Restore file
              </button>
            )}
          </div>
        ))}
      {restore && canReview && (
        <Modal
          title="Restore checkpoint?"
          onClose={() => setRestore(undefined)}
        >
          <div className="tm px-5 pb-5">
            <p>
              This will undo changes to {restore.relative} in {cwd}. Later edits
              to this file may be lost.
            </p>
            <button
              className="tm-btn"
              disabled={busy}
              onClick={() => setRestore(undefined)}
            >
              Cancel
            </button>
            <button
              className="tm-btn"
              disabled={busy}
              onClick={() => void check(restore)}
            >
              Undo file changes
            </button>
          </div>
        </Modal>
      )}
    </details>
  );
}
