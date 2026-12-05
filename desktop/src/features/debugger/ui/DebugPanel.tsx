// FILE: DebugPanel.tsx
// Purpose: The debugger's launch dialog and the contextual debug section
//          under the editor (controls, call stack, variables, watch, console).
// Layer: Debugger UI

import { useEffect, useId, useState, type ReactNode } from "react";
import type { DebugFrame } from "../../../platform/tauri/debugger";
import {
  ArrowDownCircle,
  ArrowUp,
  Check,
  ChevronRight,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  Square,
  X,
} from "../../../shared/ui/icons";
import { Modal } from "../../../shared/ui/Modal";
import { Segmented } from "../../../shared/ui/Segmented";
import { useDebugState, type DebugStore } from "../model/debugStore";

type VariableLike = {
  name: string;
  value: string;
  variablesReference: number;
};

type DebugView = "stack" | "variables" | "watch" | "console";

const DEBUG_VIEWS: readonly { value: DebugView; label: string }[] = [
  { value: "stack", label: "Call Stack" },
  { value: "variables", label: "Variables" },
  { value: "watch", label: "Watch" },
  { value: "console", label: "Console" },
];

const isDebugProgramPath = (path: string) =>
  /\.(?:[cm]?js|[cm]?ts)$/i.test(path);

/** A scope, variable or watch value: a row that lazily expands its children. */
function VariableRow({
  store,
  variable,
  depth = 0,
  trailing,
}: {
  store: DebugStore;
  variable: VariableLike;
  depth?: number;
  trailing?: ReactNode;
}) {
  const [children, setChildren] = useState<readonly VariableLike[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const expandable = variable.variablesReference > 0 && depth < 8;
  const toggle = () => {
    if (!expandable) return;
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (children) return;
    setBusy(true);
    void store
      .command({
        action: "variables",
        variablesReference: variable.variablesReference,
      })
      .then((result) => setChildren(result.variables ?? []))
      .catch(store.report)
      .finally(() => setBusy(false));
  };
  return (
    <li>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          disabled={busy}
          aria-expanded={expandable ? open : undefined}
          onClick={toggle}
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-[12px] hover:bg-content/5"
          style={{ paddingLeft: 6 + depth * 14 }}
        >
          {expandable ? (
            <ChevronRight
              className={`size-3 shrink-0 text-content/45 transition-transform ${open ? "rotate-90" : ""}`}
              strokeWidth={1.75}
            />
          ) : (
            <span className="size-3 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">
            <span className="text-content">{variable.name}</span>
            {variable.value ? (
              <span className="font-mono text-content-muted">: {variable.value}</span>
            ) : null}
          </span>
        </button>
        {trailing}
      </div>
      {open ? (
        <ul role="none">
          {busy ? (
            <li
              role="status"
              className="py-0.5 text-[11px] text-content-muted"
              style={{ paddingLeft: 6 + (depth + 1) * 14 }}
            >
              Loading…
            </li>
          ) : (
            children?.map((child, index) => (
              <VariableRow
                key={`${child.name}:${index}`}
                store={store}
                variable={child}
                depth={depth + 1}
              />
            ))
          )}
        </ul>
      ) : null}
    </li>
  );
}

export function DebugLaunchDialog({
  store,
  cwd,
  open,
  request,
  program,
  onClose,
}: {
  store: DebugStore;
  cwd: string;
  open: boolean;
  request: "launch" | "attach";
  program: string;
  onClose: () => void;
}) {
  const state = useDebugState(cwd);
  const formId = useId();
  const [mode, setMode] = useState(request);
  const [entry, setEntry] = useState(program);
  const [args, setArgs] = useState("");
  const [port, setPort] = useState("9229");
  const [stopOnEntry, setStopOnEntry] = useState(false);
  useEffect(() => {
    if (!open) return;
    setMode(request);
    setEntry(program);
    store.clearError();
  }, [open, request, program, store]);
  const starting = state.phase === "starting";
  const close = () => {
    store.cancelStart();
    onClose();
  };
  return (
    <Modal
      onClose={close}
      title={mode === "launch" ? "Debug JavaScript" : "Attach to Node.js"}
      description={
        mode === "launch"
          ? "Run a Node entry point under the debugger."
          : "Attach to a Node process waiting on its inspector port."
      }
      size="sm"
    >
      <form
        id={formId}
        className="space-y-3.5 px-4 pb-4 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          const inspectorPort = Number(port);
          if (
            mode === "attach" &&
            (!Number.isInteger(inspectorPort) ||
              inspectorPort < 1 ||
              inspectorPort > 65_535)
          ) {
            store.report(new Error("Enter the inspector port (1–65535)."));
            return;
          }
          void store
            .start(
              {
                request: mode,
                program: entry.trim(),
                args: args ? args.split("\n") : [],
                port: inspectorPort,
                stopOnEntry,
              },
              cwd,
            )
            .then(onClose)
            .catch(() => undefined);
        }}
      >
        <Segmented
          label="Debug connection"
          value={mode}
          onChange={setMode}
          fitContent
          options={[
            { value: "launch", label: "Launch" },
            { value: "attach", label: "Attach" },
          ]}
          optionIdPrefix={`${formId}-mode`}
        />
        {mode === "launch" ? (
          <>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-content/60">
                Entry point
              </span>
              <input
                value={entry}
                disabled={starting}
                onChange={(event) => setEntry(event.currentTarget.value)}
                autoFocus
                className="h-8 w-full rounded-md border border-stroke bg-content/5 px-2.5 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/25"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-content/60">
                Arguments (one per line)
              </span>
              <textarea
                value={args}
                disabled={starting}
                rows={3}
                onChange={(event) => setArgs(event.currentTarget.value)}
                className="w-full resize-none rounded-md border border-stroke bg-content/5 px-2.5 py-1.5 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/25"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-content/70">
              <input
                type="checkbox"
                checked={stopOnEntry}
                disabled={starting}
                onChange={(event) => setStopOnEntry(event.target.checked)}
                className="size-3 accent-current"
              />
              Pause on the first line
            </label>
          </>
        ) : (
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-content/60">
              Inspector port
            </span>
            <input
              type="number"
              min={1}
              max={65_535}
              value={port}
              disabled={starting}
              onChange={(event) => setPort(event.currentTarget.value)}
              autoFocus
              className="h-8 w-full rounded-md border border-stroke bg-content/5 px-2.5 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/25"
            />
          </label>
        )}
        <p className="text-[11px] leading-4 text-content-muted">
          The first launch downloads the Node.js debugger (about 6 MB, verified
          against a pinned checksum).
        </p>
        {state.error ? (
          <p role="alert" className="text-[12px] leading-4 text-state-danger">
            {state.error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={close}
            className="h-7 rounded-md px-2.5 text-[12px] text-content/70 hover:bg-content/10 hover:text-content"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={starting || (mode === "launch" && !entry.trim())}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-selection px-2.5 text-[12px] font-medium text-content hover:bg-selection-hover disabled:opacity-50"
          >
            {starting ? (
              <LoaderCircle className="size-3.5 animate-spin" strokeWidth={1.75} />
            ) : null}
            {starting
              ? "Starting…"
              : mode === "launch"
                ? "Debug"
                : "Attach"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function TargetChips<T extends string | number>({
  label,
  items,
  selected,
  onSelect,
}: {
  label: string;
  items: ReadonlyArray<{ id: T; name: string }>;
  selected: T | null;
  onSelect: (id: T) => void;
}) {
  if (items.length < 2) return null;
  return (
    <div className="mb-1.5 flex flex-wrap gap-1 px-1" aria-label={label}>
      {items.map((item) => (
        <button
          key={String(item.id)}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`h-5 rounded-full px-2 text-[10.5px] font-medium ${
            selected === item.id
              ? "bg-selection text-content"
              : "bg-content/6 text-content/60 hover:bg-content/10 hover:text-content"
          }`}
        >
          {item.name}
        </button>
      ))}
    </div>
  );
}

export function DebugPanel({
  store,
  cwd,
  onReveal,
}: {
  store: DebugStore;
  cwd: string;
  onReveal: (frame: DebugFrame) => void;
}) {
  const state = useDebugState(cwd);
  const [view, setView] = useState<DebugView>("stack");
  const [collapsed, setCollapsed] = useState(false);
  const [expression, setExpression] = useState("");
  const [evaluating, setEvaluating] = useState(false);
  const paused = state.phase === "paused";
  const ended = state.phase === "ended";
  useEffect(() => {
    if (ended) setView("console");
  }, [ended]);
  const title = ended
    ? "Debug ended"
    : paused
      ? "Paused"
      : state.phase === "starting"
        ? "Starting…"
        : "Debugging";
  const tools = [
    {
      label: paused ? "Continue" : "Pause",
      action: paused ? ("continue" as const) : ("pause" as const),
      Icon: paused ? Play : Pause,
      disabled: ended,
    },
    {
      label: "Step over",
      action: "next" as const,
      Icon: ChevronRight,
      disabled: !paused,
    },
    {
      label: "Step into",
      action: "stepIn" as const,
      Icon: ArrowDownCircle,
      disabled: !paused,
    },
    {
      label: "Step out",
      action: "stepOut" as const,
      Icon: ArrowUp,
      disabled: !paused,
    },
  ];
  const targets = state.connections.filter(
    (item) => item.ready && item.id !== "root",
  );
  const frameKey = `${state.connectionId}:${state.pauseVersion}:${state.frameId}`;
  const submitExpression = () => {
    const text = expression.trim();
    if (!text || evaluating) return;
    setEvaluating(true);
    void (view === "watch"
      ? store.addWatch(text)
      : store.console(text)
    )
      .then(() => setExpression(""))
      .catch(store.report)
      .finally(() => setEvaluating(false));
  };
  return (
    <section
      aria-label="Debug session"
      className="flex max-h-80 min-h-0 shrink-0 flex-col border-t border-stroke"
    >
      <div className="flex h-8 shrink-0 items-center gap-1 px-2">
        <button
          type="button"
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] font-medium text-content/80 hover:bg-content/8"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          <ChevronRight
            className={`size-3 text-content/45 transition-transform ${collapsed ? "" : "rotate-90"}`}
            strokeWidth={1.75}
          />
          <span className="truncate">{title}</span>
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {tools.map(({ label, action, Icon, disabled }) => (
            <button
              key={action}
              type="button"
              aria-label={label}
              title={label}
              disabled={disabled || state.busy}
              onClick={() => void store.control(action)}
              className="grid size-6 place-items-center rounded text-content/60 hover:bg-content/10 hover:text-content disabled:opacity-35"
            >
              <Icon className="size-3.5" strokeWidth={1.75} />
            </button>
          ))}
          {!ended ? (
            <button
              type="button"
              aria-label="Stop debugging"
              title="Stop debugging"
              disabled={state.busy}
              onClick={() => void store.stop()}
              className="grid size-6 place-items-center rounded text-content/60 hover:bg-content/10 hover:text-content disabled:opacity-35"
            >
              <Square className="size-3" strokeWidth={1.75} />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Close debug results"
              title="Close debug results"
              onClick={() => store.dismiss()}
              className="grid size-6 place-items-center rounded text-content/60 hover:bg-content/10 hover:text-content"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>
      {state.error ? (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-2 border-t border-stroke px-3 py-1.5"
        >
          <p className="min-w-0 flex-1 truncate text-[11.5px] text-state-danger" title={state.error}>
            {state.error}
          </p>
          <button
            type="button"
            aria-label="Dismiss debugger error"
            onClick={store.clearError}
            className="grid size-5 shrink-0 place-items-center rounded text-content/40 hover:bg-content/10 hover:text-content"
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      {!collapsed ? (
        <>
          <div className="shrink-0 px-3 pb-1.5 pt-0.5">
            <Segmented
              label="Debug details"
              value={view}
              onChange={setView}
              fitContent
              optionIdPrefix="debug-view"
              options={DEBUG_VIEWS}
            />
          </div>
          <div className="min-h-16 min-w-0 flex-1 overflow-auto px-2 pb-2">
            {view === "stack" ? (
              <>
                <TargetChips
                  label="Debug targets"
                  items={targets}
                  selected={state.connectionId}
                  onSelect={(id) =>
                    void store.selectTarget(id).catch(store.report)
                  }
                />
                <TargetChips
                  label="Threads"
                  items={state.threads}
                  selected={state.threadId}
                  onSelect={(id) =>
                    void store.selectThread(id).catch(store.report)
                  }
                />
                {paused ? (
                  <ul>
                    {state.frames.map((frame) => (
                      <li key={frame.id}>
                        <button
                          type="button"
                          className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] ${
                            frame.id === state.frameId
                              ? "bg-selection text-content"
                              : "text-content/70 hover:bg-content/5 hover:text-content"
                          }`}
                          onClick={() => {
                            void store
                              .selectFrame(frame.id)
                              .catch(store.report);
                            if (frame.relativePath) onReveal(frame);
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {frame.name}
                          </span>
                          <span
                            className="shrink-0 truncate font-mono text-[10.5px] text-content-muted"
                            title={`${frame.relativePath ?? frame.sourceName}:${frame.line}`}
                          >
                            {frame.relativePath ?? frame.sourceName}:{frame.line}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <PanelHint>
                    {ended
                      ? "The debug session has ended."
                      : "Pause the program to inspect its call stack."}
                  </PanelHint>
                )}
              </>
            ) : null}
            {view === "variables" ? (
              paused ? (
                <ul key={frameKey}>
                  {state.scopes.map((scope) => (
                    <VariableRow
                      key={scope.variablesReference}
                      store={store}
                      variable={{
                        name: scope.name,
                        value: scope.expensive ? "Expensive — click to expand" : "",
                        variablesReference: scope.variablesReference,
                      }}
                    />
                  ))}
                </ul>
              ) : (
                <PanelHint>
                  Pause the program to inspect its variables.
                </PanelHint>
              )
            ) : null}
            {view === "watch" ? (
              state.watches.length ? (
                <ul key={frameKey}>
                  {state.watches.map((watch) => (
                    <VariableRow
                      key={watch.expression}
                      store={store}
                      variable={{
                        name: watch.expression,
                        value: watch.value,
                        variablesReference: paused
                          ? watch.variablesReference
                          : 0,
                      }}
                      trailing={
                        <button
                          type="button"
                          aria-label={`Remove watch ${watch.expression}`}
                          title="Remove watch"
                          onClick={() => store.removeWatch(watch.expression)}
                          className="grid size-5 shrink-0 place-items-center rounded text-content/40 hover:bg-content/10 hover:text-content"
                        >
                          <X className="size-3" strokeWidth={1.75} />
                        </button>
                      }
                    />
                  ))}
                </ul>
              ) : (
                <PanelHint>
                  Watch expressions re-evaluate on every pause.
                </PanelHint>
              )
            ) : null}
            {view === "console" ? (
              state.output.length ? (
                <pre
                  aria-label="Debug console output"
                  className="px-1 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-content/85"
                >
                  {state.output.join("")}
                </pre>
              ) : (
                <PanelHint>Program output appears here.</PanelHint>
              )
            ) : null}
          </div>
          {view === "watch" || (view === "console" && !ended) ? (
            <form
              className="flex shrink-0 gap-2 border-t border-stroke px-3 py-2"
              onSubmit={(event) => {
                event.preventDefault();
                submitExpression();
              }}
            >
              <input
                aria-label={
                  view === "watch" ? "Watch expression" : "Console expression"
                }
                placeholder={
                  view === "watch"
                    ? "Watch expression"
                    : "Evaluate an expression"
                }
                value={expression}
                onChange={(event) => setExpression(event.currentTarget.value)}
                disabled={evaluating}
                className="h-7 min-w-0 flex-1 rounded-md border border-stroke bg-content/5 px-2.5 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/25"
              />
              <button
                type="submit"
                disabled={evaluating || !expression.trim()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-content/10 px-2.5 text-[12px] text-content hover:bg-content/15 disabled:opacity-50"
              >
                {view === "watch" ? (
                  <>
                    <Plus className="size-3" strokeWidth={1.75} />
                    Add
                  </>
                ) : (
                  <>
                    <Check className="size-3.5" strokeWidth={1.75} />
                    Evaluate
                  </>
                )}
              </button>
            </form>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PanelHint({ children }: { children: ReactNode }) {
  return (
    <p className="px-2 py-3 text-[12px] leading-5 text-content-muted">{children}</p>
  );
}

/** Whether the file can serve as a launch entry point. */
export function canDebugFile(path: string): boolean {
  return isDebugProgramPath(path);
}
