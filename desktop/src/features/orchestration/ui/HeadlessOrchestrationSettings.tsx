import { useCallback, useEffect, useState } from "react";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Group, Row, Toggle } from "../../settings/ui/settingsPrimitives";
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
    <>
      {error ? (
        <p role="alert" className="mt-4 text-[12px] text-state-danger">
          {error}
        </p>
      ) : null}

      <Group
        title="New headless run"
        description="Create a scoped credential for CI or automation. The token stays confined to the chosen project and its worktrees until it finishes, expires, or is revoked."
      >
        <Row
          label="Project folder"
          description="Workspace root that this headless run can access."
        >
          <input
            aria-label="Headless project folder"
            className="h-8 w-64 max-w-full rounded-md border border-stroke bg-content/[0.04] px-2.5 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-accent"
            value={folder}
            onChange={(event) => setFolder(event.target.value)}
            placeholder="/path/to/project"
          />
        </Row>
        <Row
          label="Allowed worker harnesses"
          description="Installed provider CLIs that workers in this run may launch."
        >
          {available.length ? (
            <div className="flex flex-wrap justify-end gap-3 text-[12px] text-content">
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
          ) : (
            <span className="text-[12px] text-content-muted">
              No worker harness is installed yet. Install a provider CLI first.
            </span>
          )}
        </Row>
        <Row label="Workers" description="Maximum concurrent workers (1 to 4).">
          <input
            aria-label="Headless max workers"
            type="number"
            min={1}
            max={4}
            className="h-8 w-28 rounded-md border border-stroke bg-content/[0.04] px-2.5 text-right text-[12px] tabular-nums text-content outline-none focus:border-accent"
            value={maxWorkers}
            onChange={(event) => setMaxWorkers(event.target.value)}
          />
        </Row>
        <Row
          label="Credential lifetime"
          description="Seconds before the run token expires automatically."
        >
          <input
            aria-label="Headless timeout seconds"
            type="number"
            min={1}
            max={86400}
            className="h-8 w-28 rounded-md border border-stroke bg-content/[0.04] px-2.5 text-right text-[12px] tabular-nums text-content outline-none focus:border-accent"
            value={timeoutSeconds}
            onChange={(event) => setTimeoutSeconds(event.target.value)}
          />
        </Row>
        <Row
          label="Read-only actions"
          description="Limit the token to list, get, and wait actions."
        >
          <Toggle
            label="Read-only actions"
            on={readOnly}
            onChange={setReadOnly}
          />
        </Row>
        <div className="flex justify-end px-3 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="flex h-8 shrink-0 items-center rounded-lg bg-accent px-3 text-ui font-medium text-accent-foreground transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-40"
          >
            {busy ? "Working…" : "Create headless run"}
          </button>
        </div>
      </Group>

      {grant ? (
        <Group
          title="Headless credential ready"
          description="Export VIBEGRID_HEADLESS_ENDPOINT and VIBEGRID_HEADLESS_TOKEN in CI, then run the control CLI with --headless. Never commit the token."
          action={
            <SecondaryButton onClick={() => void copyToken()}>
              {copied ? "Copied" : "Copy token"}
            </SecondaryButton>
          }
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-3 py-3.5 text-[12px]">
            <dt className="text-content-muted">Run ID</dt>
            <dd className="font-mono text-content">{grant.runId}</dd>
            <dt className="text-content-muted">Endpoint</dt>
            <dd className="font-mono text-content">{grant.endpoint}</dd>
            <dt className="text-content-muted">Token</dt>
            <dd className="break-all font-mono text-content">{grant.token}</dd>
            <dt className="text-content-muted">Workspace</dt>
            <dd className="font-mono text-content">{grant.workspaceRoot}</dd>
            <dt className="text-content-muted">Actions</dt>
            <dd className="font-mono text-content">
              {grant.actions.join(", ")}
            </dd>
          </dl>
        </Group>
      ) : null}

      <Group
        title="Active headless runs"
        description="Running credentials and their remaining lifetimes."
        action={
          <SecondaryButton onClick={() => void refresh()}>
            Refresh
          </SecondaryButton>
        }
      >
        {runs.length ? (
          <ul className="divide-y divide-stroke">
            {runs.map((run) => (
              <li
                key={run.runId}
                className="settings-row flex flex-wrap items-center justify-between gap-3 px-3 py-3.5 text-[12px] transition-colors"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-mono text-[13px] font-medium text-content">
                    {run.runId}
                  </span>
                  <span className="mt-0.5 truncate text-content-muted">
                    {run.workspaceRoot} · {run.actions.join(", ")} ·{" "}
                    {run.workers.length} worker
                    {run.workers.length === 1 ? "" : "s"} ·{" "}
                    {run.remainingSeconds}s left
                  </span>
                </div>
                <SecondaryButton
                  danger
                  disabled={busy}
                  onClick={() => void revoke(run.runId)}
                >
                  Revoke
                </SecondaryButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-3 py-3.5 text-[12px] text-content-muted">
            No active headless runs.
          </p>
        )}
      </Group>
    </>
  );
}
