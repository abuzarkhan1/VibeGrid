import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { RefreshCw } from "../../../shared/ui/icons";
import type { TeammateProfile, TeammateTask } from "../model/types";

export type MergeRedFlagItem = {
  readonly kind: string;
  readonly file: string;
  readonly detail: string;
};

export type MergeProofData = {
  readonly prNumber: number;
  readonly prUrl: string;
  readonly headSha: string;
  readonly baseBranch: string;
  readonly state: string;
  readonly checks: string;
  readonly failingChecks: readonly string[];
  readonly behind: boolean;
  readonly conflicts: boolean;
  readonly redFlags: readonly MergeRedFlagItem[];
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly ready: boolean;
  readonly checkedAt: string;
};

export function StatusMark({ status }: { readonly status: "ok" | "warn" | "bad" | "pending" }) {
  return (
    <span
      className={`tm-proof__mark tm-dot ${
        status === "ok"
          ? "tm-dot--done"
          : status === "bad"
            ? "tm-dot--bad"
            : status === "warn"
              ? "tm-dot--waiting"
              : "tm-dot--pulse"
      }`}
      aria-hidden="true"
    />
  );
}

const RED_FLAG_LABELS: Record<string, string> = {
  "test-removed": "Test removed",
  "test-skipped": "Test skipped",
  "assertion-removed": "Assertion removed",
  "failure-ignored": "Failure ignored",
  "ci-step-removed": "CI step removed",
  "outside-scope": "Outside scope",
};

export function ProofCard({
  task,
  profile,
}: {
  readonly task: TeammateTask;
  readonly profile?: TeammateProfile | undefined;
}) {
  void profile;
  const [proof, setProof] = useState<MergeProofData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [method, setMethod] = useState<"squash" | "merge" | "rebase">("squash");
  const [acting, setActing] = useState(false);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const pollsRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (resetPolls = false) => {
    if (resetPolls) pollsRef.current = 0;
    setError(null);
    try {
      const next = await invoke<MergeProofData>("teammates_merge_proof", { taskId: task.taskId });
      setProof(next);
      setLoading(false);
      if (timerRef.current) clearTimeout(timerRef.current);
      if (next.checks === "pending" && pollsRef.current < 15) {
        pollsRef.current += 1;
        timerRef.current = setTimeout(() => {
          void load(false);
        }, 20_000);
      }
    } catch (err) {
      setLoading(false);
      setError(String(err));
    }
  }, [task.taskId]);

  useEffect(() => {
    setLoading(true);
    pollsRef.current = 0;
    void load(true);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  const updateBranch = async () => {
    if (acting) return;
    setActing(true);
    setError(null);
    setActionNote(null);
    try {
      const result = await invoke<{ updated: boolean; message?: string }>("teammates_update_branch", {
        taskId: task.taskId,
      });
      setActionNote(result.message ?? (result.updated ? "Branch updated." : "Already up to date."));
      await load(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setActing(false);
    }
  };

  const merge = async () => {
    if (!proof || acting) return;
    setActing(true);
    setError(null);
    try {
      const result = await invoke<{ merged: boolean; message?: string }>("teammates_merge", {
        taskId: task.taskId,
        expectedHeadSha: proof.headSha,
        method,
      });
      setConfirmOpen(false);
      setActionNote(result.message ?? (result.merged ? "Merged." : "Merge queued."));
      await load(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="tm-card tm-card--elevated tm-proof my-2" data-proof-card={task.taskId}>
      <div className="tm-card__head">
        <div className="min-w-0 flex-1">
          <div className="tm-card__title-text">
            {proof?.prUrl ? (
              <a href={proof.prUrl} target="_blank" rel="noreferrer" className="underline">
                Merge proof · PR #{proof.prNumber}
              </a>
            ) : (
              "Merge proof"
            )}
          </div>
          {proof ? (
            <div className="tm-card__meta">
              {proof.changedFiles} file{proof.changedFiles === 1 ? "" : "s"} ·{" "}
              <span className="text-[var(--color-state-done)]">+{proof.additions}</span>{" "}
              <span className="text-[var(--color-danger-fg)]">−{proof.deletions}</span> ·{" "}
              <code>{proof.headSha.slice(0, 8)}</code> → {proof.baseBranch}
            </div>
          ) : (
            <div className="tm-card__meta">Checking CI, branch freshness and diff…</div>
          )}
        </div>
        <button
          type="button"
          className="tm-icon-btn"
          title="Refresh merge proof"
          aria-label="Refresh merge proof"
          disabled={loading}
          onClick={() => void load(true)}
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {loading && !proof ? (
        <div className="space-y-2 py-1" data-proof-skeleton="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-4 w-full animate-pulse rounded bg-content/8" />
          ))}
        </div>
      ) : proof ? (
        <div className="space-y-1.5 py-0.5 text-[12.5px]">
          <div className="tm-proof__row flex items-center gap-2">
            <StatusMark status={proof.state === "open" ? "ok" : proof.state === "merged" ? "ok" : "bad"} />
            <span>Pull request {proof.state}</span>
          </div>
          <div className="tm-proof__row flex items-center gap-2">
            <StatusMark
              status={
                proof.checks === "passing"
                  ? "ok"
                  : proof.checks === "pending"
                    ? "pending"
                    : proof.checks === "failing"
                      ? "bad"
                      : "warn"
              }
            />
            <span>
              CI {proof.checks}
              {proof.failingChecks.length > 0 ? ` (${proof.failingChecks.slice(0, 3).join(", ")})` : ""}
            </span>
          </div>
          <div className="tm-proof__row flex items-center gap-2">
            <StatusMark status={proof.behind ? "warn" : "ok"} />
            <span>{proof.behind ? `Behind ${proof.baseBranch}` : `Up to date with ${proof.baseBranch}`}</span>
          </div>
          <div className="tm-proof__row flex items-center gap-2">
            <StatusMark status={proof.conflicts ? "bad" : "ok"} />
            <span>{proof.conflicts ? "Merge conflicts with base branch" : "No merge conflicts"}</span>
          </div>
          <div className="tm-proof__row flex items-center gap-2">
            <StatusMark status={proof.redFlags.length === 0 ? "ok" : "bad"} />
            <span>
              {proof.redFlags.length === 0
                ? "No diff red flags"
                : `${proof.redFlags.length} diff red flag${proof.redFlags.length === 1 ? "" : "s"}`}
            </span>
          </div>
          {proof.redFlags.length > 0 ? (
            <ul className="mt-1 space-y-1 rounded-lg bg-content/5 p-2 text-[11.5px] text-content-muted">
              {proof.redFlags.map((flag, index) => (
                <li key={`${flag.file}-${index}`}>
                  <strong className="text-content">{RED_FLAG_LABELS[flag.kind] ?? flag.kind}</strong>{" "}
                  <code>{flag.file}</code> — {flag.detail}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="tm-banner" role="alert">
          {error}
        </div>
      ) : null}
      {actionNote ? <div className="text-[12px] text-content-muted">{actionNote}</div> : null}

      <div className="tm-card__foot">
        <span className="text-[11px] text-content-muted">
          {proof?.checks === "pending" ? "Auto-checking every 20s while CI runs" : proof?.ready ? "Ready to merge" : "Merge checks locked to exact head SHA"}
        </span>
        <div className="flex items-center gap-1.5">
          <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" disabled={acting} onClick={() => void updateBranch()}>
            Update branch
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary"
            disabled={
              !proof ||
              !proof.ready ||
              proof.state !== "open" ||
              proof.conflicts ||
              proof.behind ||
              acting
            }
            onClick={() => setConfirmOpen(true)}
          >
            Merge
          </button>
        </div>
      </div>

      {confirmOpen && proof ? (
        <Modal
          title={`Merge PR #${proof.prNumber}?`}
          description="Merge proof runs again at merge time and refuses if the head commit changed."
          size="sm"
          onClose={() => setConfirmOpen(false)}
        >
          <div className="tm flex flex-col gap-3.5 px-5 pb-5 pt-1">
            <div className="rounded-xl border border-[var(--tm-border)] p-3 text-[12.5px]">
              <div>Commit: <code>{proof.headSha.slice(0, 12)}</code></div>
              <div>Into: <strong>{proof.baseBranch}</strong></div>
              <div>Red flags: {proof.redFlags.length} · CI: {proof.checks}</div>
            </div>
            {proof.redFlags.length > 0 || !proof.ready ? (
              <div className="tm-banner text-[12px]">
                Proof warnings are present. Review the checklist above before merging.
              </div>
            ) : null}
            <label className="flex items-center justify-between text-[12.5px]">
              <span>Merge method</span>
              <select
                className="tm-select"
                value={method}
                onChange={(e) => setMethod(e.target.value as "squash" | "merge" | "rebase")}
              >
                <option value="squash">Squash</option>
                <option value="merge">Merge commit</option>
                <option value="rebase">Rebase</option>
              </select>
            </label>
            <div className="tm-card__actions justify-end">
              <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => setConfirmOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                disabled={
                  acting ||
                  !proof.ready ||
                  proof.conflicts ||
                  proof.behind
                }
                onClick={() => void merge()}
              >
                {acting ? "Merging…" : "Confirm merge"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export const MergeProofCard = ProofCard;
