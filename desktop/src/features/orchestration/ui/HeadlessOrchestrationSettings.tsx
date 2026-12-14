// FILE: features/orchestration/ui/HeadlessOrchestrationSettings.tsx
// Purpose: Settings panel that creates, lists and revokes scoped headless
//          orchestration credentials for CI/automation.
// Layer: Orchestration UI
// Exports: HeadlessOrchestrationSettings

import { useCallback, useEffect, useState } from "react";
import { isHarnessAvailable } from "../../../integrations/harness/core/availability";
import { copyText } from "../../../platform/tauri/clipboard";
import { HARNESSES, HARNESS_LABEL, type HarnessId } from "../../sessions/model/session";
import {
  createHeadlessRun,
  HEADLESS_READ_ONLY_ACTIONS,
  listHeadlessRuns,
  revokeHeadlessRun,
  type HeadlessGrantInfo,
  type HeadlessStatus,
} from "../model/headlessOrchestration";

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function HeadlessOrchestrationSettings({ cwd = "" }: { cwd?: string }) {
  const available = HARNESSES.filter(isHarnessAvailable);
  const [folder, setFolder] = useState(cwd);
  const [harnesses, setHarnesses] = useState<HarnessId[]>(available);
  const [maxWorkers, setMaxWorkers] = useState("2");
  const [readOnly, setReadOnly] = useState(false);
  const [timeoutSeconds, setTimeoutSeconds] = useState("3600");
  const [runs, setRuns] = useState<HeadlessStatus[]>([]);
  const [grant, setGrant] = useState<HeadlessGrantInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setRuns(await listHeadlessRuns());
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (cwd) setFolder(cwd);
  }, [cwd]);

  const toggleHarness = (harness: HarnessId, selected: boolean) => {
    setHarnesses((current) =>
      selected
        ? [...new Set([...current, harness])]
        : current.filter((entry) => entry !== harness),
    );
  };

  const create = async () => {
    setError(null);
    setCopied(false);
    const root = folder.trim();
    if (!root) {
      setError("Choose a project folder first.");
      return;
    }
    const workers = Number(maxWorkers);
    if (!Number.isInteger(workers) || workers < 1 || workers > 4) {
      setError("Choose 1 to 4 workers.");
      return;
    }
    const timeout = Number(timeoutSeconds);
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 86_400) {
      setError("Timeout must be an integer from 1 to 86400 seconds.");
      return;
    }
    if (!harnesses.length) {
      setError("Choose at least one installed worker harness.");
      return;
    }
    setBusy(true);
    try {
      const info = await createHeadlessRun({
        cwd: root,
        allowedHarnesses: harnesses,
        maxWorkers: workers,
        actions: readOnly ? [...HEADLESS_READ_ONLY_ACTIONS] : undefined,
        timeoutSeconds: timeout,
      });
      setGrant(info);
      await refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (runId: string) => {
    setError(null);
    setBusy(true);
    try {
      await revokeHeadlessRun(runId);
      if (grant?.runId === runId) setGrant(null);
      await refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async () => {
    if (!grant) return;
    try {
      await copyText(grant.token);
      setCopied(true);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  return (
    <div className="flex flex-col gap-6 text-[12px]">
      <p className="max-w-3xl leading-relaxed text-content/60">
        Create a scoped credential for CI or automation. The token accepts only
        orchestration actions for one run, stays confined to the chosen project
        and its worktrees, and is revoked when the run finishes, when it
        expires, or when you revoke it here.
      </p>

      <section className="flex flex-col gap-3 rounded-lg border border-stroke p-4">
        <label className="flex flex-col gap-1">
          <span className="font-medium text-content">Project folder</span>
          <input
            aria-label="Headless project folder"
            className="rounded-md border border-stroke bg-transparent px-2.5 py-1.5 text-content outline-none focus:border-accent"
            value={folder}
            onChange={(event) => setFolder(event.target.value)}
            placeholder="/path/to/project"
          />
        </label>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 font-medium text-content">
            Allowed worker harnesses
          </legend>
          <div className="flex flex-wrap gap-3">
            {available.map((harness) => (
              <label key={harness} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={harnesses.includes(harness)}
                  onChange={(event) =>
                    toggleHarness(harness, event.target.checked)
                  }
                />
                <span>{HARNESS_LABEL[harness] ?? harness}</span>
              </label>
            ))}
          </div>
          {!available.length ? (
            <span className="text-content-muted">
              No worker harness is installed yet. Install a provider CLI first.
            </span>
          ) : null}
        </fieldset>
        <div className="flex flex-wrap gap-4">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-content">Workers</span>
            <input
              aria-label="Headless max workers"
              type="number"
              min={1}
              max={4}
              className="w-24 rounded-md border border-stroke bg-transparent px-2.5 py-1.5 text-content outline-none focus:border-accent"
              value={maxWorkers}
              onChange={(event) => setMaxWorkers(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-content">
              Credential lifetime (seconds)
            </span>
            <input
              aria-label="Headless timeout seconds"
              type="number"
              min={1}
              max={86400}
              className="w-32 rounded-md border border-stroke bg-transparent px-2.5 py-1.5 text-content outline-none focus:border-accent"
              value={timeoutSeconds}
              onChange={(event) => setTimeoutSeconds(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 self-end pb-1.5">
            <input
              type="checkbox"
              checked={readOnly}
              onChange={(event) => setReadOnly(event.target.checked)}
            />
            <span>Read-only actions (list, get, wait)</span>
          </label>
        </div>
        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="rounded-md bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50"
          >
            {busy ? "Working…" : "Create headless run"}
          </button>
        </div>
      </section>

      {error ? (
        <p role="alert" className="text-state-danger">
          {error}
        </p>
      ) : null}

      {grant ? (
        <section className="flex flex-col gap-2 rounded-lg border border-stroke p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-content">
              Headless credential ready
            </h3>
            <button
              type="button"
              onClick={() => void copyToken()}
              className="rounded-md border border-stroke px-2 py-1 text-content/80 hover:bg-content/10"
            >
              {copied ? "Copied" : "Copy token"}
            </button>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-content-muted">Run ID</dt>
            <dd className="font-mono">{grant.runId}</dd>
            <dt className="text-content-muted">Endpoint</dt>
            <dd className="font-mono">{grant.endpoint}</dd>
            <dt className="text-content-muted">Token</dt>
            <dd className="break-all font-mono">{grant.token}</dd>
            <dt className="text-content-muted">Workspace</dt>
            <dd className="font-mono">{grant.workspaceRoot}</dd>
            <dt className="text-content-muted">Actions</dt>
            <dd className="font-mono">{grant.actions.join(", ")}</dd>
          </dl>
          <p className="text-content-muted">
            Export VIBEGRID_HEADLESS_ENDPOINT and VIBEGRID_HEADLESS_TOKEN in CI,
            then run the control CLI with --headless. Never commit the token.
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-2 rounded-lg border border-stroke p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-content">
            Active headless runs
          </h3>
          <button
            type="button"
            onClick={() => void refresh()}
            className="rounded-md border border-stroke px-2 py-1 text-content/80 hover:bg-content/10"
          >
            Refresh
          </button>
        </div>
        {runs.length ? (
          <ul className="flex flex-col gap-2">
            {runs.map((run) => (
              <li
                key={run.runId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-stroke px-3 py-2"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="font-mono">{run.runId}</span>
                  <span className="truncate text-content-muted">
                    {run.workspaceRoot} · {run.actions.join(", ")} ·{" "}
                    {run.workers.length} worker
                    {run.workers.length === 1 ? "" : "s"} ·{" "}
                    {run.remainingSeconds}s left
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void revoke(run.runId)}
                  className="rounded-md border border-stroke px-2 py-1 text-state-danger hover:bg-content/10 disabled:opacity-50"
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-content-muted">No active headless runs.</p>
        )}
      </section>
    </div>
  );
}
