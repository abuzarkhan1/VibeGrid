import { useEffect, useMemo, useState } from "react";
import { Group, Row, Toggle } from "../../settings/ui/settingsPrimitives";
import { loadWorkspaceHooks, saveWorkspaceHooks } from "../model/hookBackend";
import {
  HOOK_CONFIG_RELATIVE_PATH,
  HOOK_DEFAULT_TIMEOUT_MS,
  HOOK_MAX_TIMEOUT_MS,
  HOOK_MIN_TIMEOUT_MS,
  parseHookConfig,
} from "../model/hookConfig";
import { hookRuntime, useHookRecords } from "../model/hookRuntime";
import { updateHookSettings, useHookSettings } from "../model/hookSettings";
import {
  HOOK_EVENTS,
  type HookDefinition,
  type HookEventName,
  type HookFailurePolicy,
  type HookMode,
} from "../model/types";

const fieldClass =
  "min-w-0 rounded-md border border-content/15 bg-content/5 px-2 py-1 text-[12px] text-content outline-none focus:border-accent";

function newHookId(existing: readonly HookDefinition[]): string {
  const taken = new Set(existing.map((hook) => hook.id));
  let index = existing.length + 1;
  while (taken.has(`hook-${index}`)) index++;
  return `hook-${index}`;
}

function HookEditor({
  hook,
  onChange,
  onRemove,
}: {
  hook: HookDefinition;
  onChange: (next: HookDefinition) => void;
  onRemove: () => void;
}) {
  const patch = (change: Partial<HookDefinition>) =>
    onChange({ ...hook, ...change });
  return (
    <div
      data-hook-id={hook.id}
      className="flex flex-col gap-2 border-b border-content/8 px-3 py-3 last:border-b-0"
    >
      <div className="flex items-center gap-3">
        <Toggle
          label={`Enable ${hook.id}`}
          on={hook.enabled !== false}
          onChange={(enabled) => patch({ enabled })}
        />
        <input
          aria-label="Hook id"
          className={`${fieldClass} w-40`}
          value={hook.id}
          onChange={(event) => patch({ id: event.target.value })}
        />
        <select
          aria-label="Hook event"
          className={fieldClass}
          value={hook.event}
          onChange={(event) =>
            patch({ event: event.target.value as HookEventName })
          }
        >
          {HOOK_EVENTS.map((event) => (
            <option key={event} value={event}>
              {event}
            </option>
          ))}
        </select>
        <select
          aria-label="Hook mode"
          className={fieldClass}
          value={hook.mode ?? "observe"}
          onChange={(event) => patch({ mode: event.target.value as HookMode })}
        >
          <option value="observe">observe</option>
          <option value="gate">gate</option>
        </select>
        <button
          type="button"
          aria-label={`Remove hook ${hook.id}`}
          className="ml-auto rounded-md px-2 py-1 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
      <input
        aria-label="Hook command"
        className={`${fieldClass} font-mono`}
        placeholder="Shell command (receives JSON on stdin)"
        value={hook.command}
        onChange={(event) => patch({ command: event.target.value })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Hook matcher"
          className={`${fieldClass} w-44`}
          placeholder="Matcher (glob, e.g. edit|write)"
          value={hook.matcher ?? ""}
          onChange={(event) =>
            patch({ matcher: event.target.value || undefined })
          }
        />
        <input
          aria-label="Hook timeout (ms)"
          type="number"
          min={HOOK_MIN_TIMEOUT_MS}
          max={HOOK_MAX_TIMEOUT_MS}
          step={100}
          className={`${fieldClass} w-32`}
          value={hook.timeoutMs ?? HOOK_DEFAULT_TIMEOUT_MS}
          onChange={(event) => {
            const value = Number(event.target.value);
            patch({
              timeoutMs: Number.isFinite(value) ? value : HOOK_DEFAULT_TIMEOUT_MS,
            });
          }}
        />
        <label className="flex items-center gap-1.5 text-[12px] text-content-muted">
          <span>On failure</span>
          <select
            aria-label="Hook failure policy"
            className={fieldClass}
            value={hook.onFailure ?? "continue"}
            onChange={(event) =>
              patch({
                onFailure: event.target.value as HookFailurePolicy,
              })
            }
          >
            <option value="continue">continue</option>
            <option value="block">block</option>
          </select>
        </label>
      </div>
    </div>
  );
}

export function HooksPage({ cwd }: { cwd: string }) {
  const settings = useHookSettings();
  const records = useHookRecords();
  const [hooks, setHooks] = useState<HookDefinition[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [loadedCwd, setLoadedCwd] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadedCwd(null);
    setSaveError(null);
    setSavedAt(null);
    setDirty(false);
    if (!cwd) {
      setHooks([]);
      setIssues([]);
      setLoadedCwd("");
      return;
    }
    void loadWorkspaceHooks(cwd).then((result) => {
      if (!active) return;
      setHooks(result.config.hooks);
      setIssues(result.issues);
      setLoadedCwd(cwd);
    });
    return () => {
      active = false;
    };
  }, [cwd]);

  const errors = useMemo(
    () =>
      records.filter(
        (record) =>
          record.status === "failed" ||
          record.status === "timeout" ||
          record.status === "vetoed",
      ),
    [records],
  );

  const updateHook = (index: number, next: HookDefinition) => {
    setHooks((current) =>
      current.map((hook, position) => (position === index ? next : hook)),
    );
    setDirty(true);
    setSavedAt(null);
  };

  const addHook = () => {
    setHooks((current) => [
      ...current,
      {
        id: newHookId(current),
        event: "turn.after",
        command: "echo hook ran",
        mode: "observe",
        enabled: true,
      },
    ]);
    setDirty(true);
    setSavedAt(null);
  };

  const removeHook = (index: number) => {
    setHooks((current) => current.filter((_, position) => position !== index));
    setDirty(true);
    setSavedAt(null);
  };

  const save = async () => {
    if (!cwd) return;
    const parsed = parseHookConfig({ version: 1, hooks });
    if (parsed.issues.length > 0) {
      setIssues(parsed.issues);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await saveWorkspaceHooks(cwd, parsed.config);
      setHooks(parsed.config.hooks);
      setIssues([]);
      setDirty(false);
      setSavedAt(Date.now());
      hookRuntime.invalidateWorkspace(cwd);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Group
        title="Workspace hooks"
        description="Run user-configured shell commands on lifecycle events. Hooks are observe-only unless a hook is set to gate mode."
      >
        <Row
          id="hooks-enabled"
          label="Enable hooks"
          description="Master switch for workspace and app hooks."
        >
          <Toggle
            label="Enable hooks"
            on={settings.enabled}
            onChange={(enabled) => updateHookSettings({ enabled })}
          />
        </Row>
        <Row
          id="hooks-trust-workspace"
          label="Trust workspace hooks file"
          description={`Allow hooks from ${HOOK_CONFIG_RELATIVE_PATH} in the open project to run.`}
        >
          <Toggle
            label="Trust workspace hooks file"
            on={settings.trustWorkspaceConfig}
            onChange={(trustWorkspaceConfig) =>
              updateHookSettings({ trustWorkspaceConfig })
            }
          />
        </Row>
      </Group>

      <Group
        id="hooks-config"
        title="Workspace hook file"
        description={`${HOOK_CONFIG_RELATIVE_PATH} in the current project. Hooks run in declaration order.`}
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-md border border-content/15 px-2.5 py-1 text-[12px] text-content hover:bg-content/10"
              onClick={addHook}
              disabled={!cwd}
            >
              Add hook
            </button>
            <button
              type="button"
              className="rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-accent-foreground disabled:opacity-40"
              onClick={() => void save()}
              disabled={!cwd || saving || !dirty}
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        }
      >
        <div className="px-3 py-3 text-[12px] text-content-muted">
          {!cwd ? (
            <p>Open a project to edit its workspace hooks.</p>
          ) : loadedCwd !== cwd ? (
            <p>Loading workspace hooks...</p>
          ) : (
            <>
              <p className="font-mono text-[11px] text-content-muted">
                {cwd}/{HOOK_CONFIG_RELATIVE_PATH}
              </p>
              {savedAt ? (
                <p role="status" className="mt-1 text-content-muted">
                  Saved workspace hooks.
                </p>
              ) : null}
              {saveError ? (
                <p role="alert" className="mt-1 text-red-400">
                  {saveError}
                </p>
              ) : null}
              {issues.length > 0 ? (
                <ul
                  aria-label="Hook config issues"
                  className="mt-2 list-disc pl-4 text-red-400"
                >
                  {issues.map((issue, index) => (
                    <li key={`${issue}-${index}`}>{issue}</li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
        {loadedCwd === cwd && cwd ? (
          hooks.length === 0 ? (
            <p className="px-3 pb-3 text-[12px] text-content-muted">
              No workspace hooks yet. Add a hook to run a command on session,
              turn, or tool events.
            </p>
          ) : (
            <div>
              {hooks.map((hook, index) => (
                <HookEditor
                  key={`${index}-${hook.id}`}
                  hook={hook}
                  onChange={(next) => updateHook(index, next)}
                  onRemove={() => removeHook(index)}
                />
              ))}
            </div>
          )
        ) : null}
      </Group>

      <Group
        id="hooks-errors"
        title="Recent hook errors"
        description="Failures, timeouts, and gate vetoes from the current app session."
        action={
          errors.length > 0 ? (
            <button
              type="button"
              className="rounded-md px-2 py-1 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
              onClick={() => hookRuntime.clearRecords()}
            >
              Clear
            </button>
          ) : null
        }
      >
        {errors.length === 0 ? (
          <p className="px-3 py-3 text-[12px] text-content-muted">
            No hook errors recorded.
          </p>
        ) : (
          <ul aria-label="Hook errors" className="divide-y divide-content/8">
            {errors.map((record) => (
              <li key={record.id} className="px-3 py-2 text-[12px]">
                <div className="flex items-center gap-2 text-content">
                  <span className="font-medium">{record.hookId}</span>
                  <span className="text-content-muted">{record.event}</span>
                  <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] text-red-400">
                    {record.status}
                  </span>
                  <span className="ml-auto text-[11px] text-content-muted">
                    {new Date(record.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {record.message ? (
                  <p className="mt-1 whitespace-pre-wrap text-content-muted">
                    {record.message}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Group>
    </>
  );
}
