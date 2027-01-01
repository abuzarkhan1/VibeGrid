import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { HARNESS_TITLE, type Block } from "../../sessions/model/session";
import type {
  OrchestrationChoice,
  ProposedTask,
} from "../model/orchestrationPlan";
import { orchestrationWaves, withoutProposedTask } from "../model/orchestrationPlan";
import { orchestrator, type OrchestrationTask } from "../model/orchestration";
import {
  ListField,
  RunProgress,
  TaskFacts,
  TaskState,
  liveTaskState,
  shortDuration,
  useNow,
} from "./OrchestrationTaskParts";
import { resizeComposer } from "../../sessions/model/composerResize";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import {
  findModel,
  mergeModelSettings,
  modelEffortLabel,
  modelEffortSetting,
} from "../../sessions/model/models";
import { LAYER } from "../../../shared/lib/layers";
import { OrchestrationActions } from "./OrchestrationActions";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { Popover } from "../../../shared/ui/Popover";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleHelp,
  MessageMultiple,
  Play,
  Search,
} from "../../../shared/ui/icons";

function AssignmentModel({
  task,
  choices,
  onChange,
}: {
  task: ProposedTask;
  choices: OrchestrationChoice[];
  onChange(
    choice: OrchestrationChoice,
    modelSettings: Record<string, string>,
  ): void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [effortActive, setEffortActive] = useState(0);
  const [inEffort, setInEffort] = useState(false);
  const [activeRow, setActiveRow] = useState<HTMLButtonElement | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listOverscroll = useLockOverscroll<HTMLDivElement>();
  const selected = choices.find(
    (choice) => choice.harness === task.harness && choice.model === task.model,
  );
  const matches = choices.filter((choice) =>
    `${choice.name} ${choice.model} ${HARNESS_TITLE[choice.harness]}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const effortForChoice = (choice: OrchestrationChoice) => {
    const model = findModel(choice.model);
    return model?.harness === choice.harness
      ? modelEffortSetting(model)
      : undefined;
  };
  const activeChoice = matches[active];
  const activeModel = activeChoice ? findModel(activeChoice.model) : undefined;
  const effort = activeChoice ? effortForChoice(activeChoice) : undefined;
  const selectedEffortValue = effort
    ? activeChoice === selected
      ? (task.modelSettings?.[effort.id] ?? effort.value)
      : effort.value
    : undefined;
  const selectedModel = selected ? findModel(selected.model) : undefined;
  const selectedEffortLabel =
    selectedModel && selectedModel.harness === selected?.harness
      ? modelEffortLabel(selectedModel, task.modelSettings)
      : undefined;
  useEffect(() => {
    if (!open) return;
    search.current?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() =>
      search.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [open]);
  useEffect(() => {
    activeRow?.scrollIntoView({ block: "nearest" });
  }, [activeRow]);
  useEffect(() => {
    if (!effort) {
      setEffortActive(0);
      return;
    }
    const index = effort.options.findIndex(
      (option) => option.value === selectedEffortValue,
    );
    setEffortActive(index >= 0 ? index : 0);
  }, [effort, selectedEffortValue]);
  const pick = (
    choice: OrchestrationChoice,
    modelSettings: Record<string, string>,
  ) => {
    onChange(choice, modelSettings);
    setOpen(false);
    setInEffort(false);
    anchor.current?.focus();
  };
  const settingsFor = (choice: OrchestrationChoice, effortValue?: string) => {
    const model = findModel(choice.model);
    if (!model || model.harness !== choice.harness) return {};
    const setting = modelEffortSetting(model);
    return mergeModelSettings(model, {
      ...(choice === selected ? task.modelSettings : undefined),
      ...(setting && effortValue ? { [setting.id]: effortValue } : {}),
    });
  };
  const openEffortOrPick = (choice: OrchestrationChoice) => {
    const model = findModel(choice.model);
    if (
      model?.harness === choice.harness &&
      modelEffortSetting(model)?.options.length
    ) {
      setInEffort(true);
      return;
    }
    pick(choice, settingsFor(choice));
  };
  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (inEffort && effort?.options.length) {
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setEffortActive(
          (index) =>
            (index + direction + effort.options.length) % effort.options.length,
        );
        return;
      }
      if (!matches.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) =>
        Math.min(matches.length - 1, Math.max(0, index + step)),
      );
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      if (effort?.options.length) setInEffort(true);
      return;
    }
    if (event.key === "ArrowLeft" && inEffort) {
      event.preventDefault();
      event.stopPropagation();
      setInEffort(false);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (inEffort) {
        const option = effort?.options[effortActive];
        if (activeChoice && option)
          pick(activeChoice, settingsFor(activeChoice, option.value));
        return;
      }
      if (activeChoice) openEffortOrPick(activeChoice);
    }
  };
  return (
    <div className="relative min-w-0">
      <button
        type="button"
        ref={anchor}
        aria-label={`Model for ${task.title}`}
        aria-expanded={open}
        onClick={() => {
          setQuery("");
          setActive(selected ? choices.indexOf(selected) : 0);
          setInEffort(false);
          setOpen(!open);
        }}
        className="flex h-7 max-w-full items-center gap-1.5 rounded-md bg-content/5 px-2 text-[11px] text-content/60 hover:bg-content/10 hover:text-content"
      >
        <HarnessIcon harness={task.harness} className="size-3.5 shrink-0" />
        <span className="truncate">
          {selected?.name ?? task.model}
          {selectedEffortLabel ? ` · ${selectedEffortLabel}` : ""} ·{" "}
          {HARNESS_TITLE[task.harness]}
        </span>
        <ChevronDown className="size-3 shrink-0" />
      </button>
      {open && (
        <Popover
          anchor={anchor}
          side="bottom"
          align="start"
          width={260}
          maxHeight={320}
          ignore="[data-assignment-model-target]"
          onDismiss={() => {
            setOpen(false);
            setInEffort(false);
          }}
          data-model-picker
          data-assignment-model-target
          className="flex flex-col overflow-hidden"
        >
          <label className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-2.5 text-content-muted">
            <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
            <input
              ref={search}
              type="text"
              aria-label="Search assignment models"
              placeholder="Search models or harnesses…"
              spellCheck={false}
              autoComplete="off"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
                setInEffort(false);
              }}
              onKeyDown={onSearchKey}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
            />
          </label>
          <div
            ref={listOverscroll}
            role="listbox"
            aria-label="Assignment models"
            className="min-h-0 flex-1 overflow-y-auto overscroll-none p-1"
          >
            {matches.map((choice, index) => (
              <button
                key={`${choice.harness}:${choice.model}`}
                ref={index === active ? setActiveRow : undefined}
                type="button"
                role="option"
                aria-selected={choice === selected}
                aria-haspopup={
                  effortForChoice(choice)?.options.length ? "menu" : undefined
                }
                aria-expanded={index === active && inEffort}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => {
                  setActive(index);
                  const model = findModel(choice.model);
                  setInEffort(
                    model?.harness === choice.harness &&
                      !!modelEffortSetting(model)?.options.length,
                  );
                }}
                onClick={() => {
                  setActive(index);
                  openEffortOrPick(choice);
                }}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${
                  index === active ? "bg-selection" : ""
                }`}
              >
                <HarnessIcon
                  harness={choice.harness}
                  className="size-4 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] leading-tight text-content">
                    {choice.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-tight text-content-muted">
                    {HARNESS_TITLE[choice.harness]}
                  </span>
                </span>
                {choice === selected && (
                  <Check
                    className="size-3.5 shrink-0 text-content/55"
                    strokeWidth={2}
                  />
                )}
                {effortForChoice(choice)?.options.length ? (
                  <ChevronRight
                    className="size-3.5 shrink-0 text-content/40"
                    strokeWidth={1.75}
                  />
                ) : null}
              </button>
            ))}
            {!matches.length && (
              <p className="px-2 py-3 text-[12px] text-content-muted">
                No matching models
              </p>
            )}
          </div>
        </Popover>
      )}
      {open &&
      inEffort &&
      activeRow &&
      activeChoice &&
      activeModel?.harness === activeChoice.harness &&
      effort ? (
        <Popover
          anchor={activeRow}
          side="right"
          gap={-4}
          width={200}
          layer={LAYER.submenu}
          role="menu"
          aria-label={`${activeChoice.name} effort`}
          ignore="[data-assignment-model-target]"
          onMouseEnter={() => setInEffort(true)}
          data-assignment-model-target
          className="p-1 font-sans"
        >
          {effort.options.map((option, index) => {
            const highlighted = index === effortActive;
            const selectedOption = option.value === selectedEffortValue;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selectedOption}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setEffortActive(index)}
                onClick={() =>
                  pick(activeChoice, settingsFor(activeChoice, option.value))
                }
                className={`flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] text-content ${
                  highlighted ? "bg-selection" : "hover:bg-content/5"
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {selectedOption ? (
                  <Check
                    className="size-3.5 shrink-0 text-content/50"
                    strokeWidth={2}
                  />
                ) : null}
              </button>
            );
          })}
        </Popover>
      ) : null}
    </div>
  );
}

function WorkerHelp() {
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        ref={anchor}
        aria-label="What parallel workers means"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        className="grid size-4 shrink-0 place-items-center rounded-full text-content/35 hover:text-content/70"
      >
        <CircleHelp className="size-3.5" strokeWidth={1.75} />
      </button>
      {(hovered || open) && (
        <Popover
          anchor={anchor}
          side="top"
          align="start"
          width={250}
          onDismiss={() => setOpen(false)}
          className={`px-2.5 py-2 ${open ? "" : "pointer-events-none"}`}
        >
          <div className="text-[12px] leading-4 text-content">
            How many workers run at once
          </div>
          <div className="mt-1 text-[11px] leading-4 text-content-muted">
            Each worker edits its own copy of the project. Its changes reach
            your folder only after the lead reviews them. Tasks that touch the
            same files take turns.
          </div>
        </Popover>
      )}
    </>
  );
}

function InstructionsField({
  label,
  value,
  className,
  onChange,
}: {
  label: string;
  value: string;
  className: string;
  onChange(value: string): void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const lockOverscroll = useLockOverscroll<HTMLTextAreaElement>();
  useLayoutEffect(() => {
    if (ref.current) resizeComposer(ref.current);
  }, [value]);
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        lockOverscroll(el);
      }}
      rows={1}
      aria-label={label}
      className={`${className} max-h-40 resize-none overscroll-none`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

type TaskRow = { task: ProposedTask; live?: OrchestrationTask };

const RUN_LABEL = {
  active: "Running",
  paused: "Paused",
  stopped: "Stopped",
  finished: "Finished",
} as const;
const VISIBLE_TASKS = 6;

function RevisePlan({
  busy,
  onSend,
}: {
  busy: boolean;
  onSend(feedback: string): boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const send = () => {
    if (text.trim() && onSend(text.trim())) setText("");
  };
  if (!open)
    return (
      <button
        ref={trigger}
        type="button"
        disabled={busy}
        onClick={() => setOpen(true)}
        className="rounded-md px-1.5 py-1 text-[11px] text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-35"
      >
        Ask for changes
      </button>
    );
  return (
    <div className="flex w-full items-end gap-2">
      <textarea
        ref={input}
        rows={2}
        aria-label="What should change in this plan"
        placeholder="For example: keep the API as it is and only change the settings screen"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            send();
          }
        }}
        className="min-w-0 flex-1 resize-none rounded-md border border-content/12 bg-background-base/40 px-2 py-1.5 text-[12px] leading-5 text-content outline-none placeholder:text-content-muted focus:border-content/30"
      />
      <button
        type="button"
        onClick={close}
        className="h-7 rounded-md px-2 text-[11px] text-content-muted hover:bg-content/8 hover:text-content"
      >
        Close
      </button>
      <button
        type="button"
        disabled={busy || !text.trim()}
        onClick={send}
        className="h-7 rounded-md bg-content/12 px-2.5 text-[11px] font-medium text-content hover:bg-content/20 disabled:opacity-35"
      >
        Revise plan
      </button>
    </div>
  );
}

export function OrchestrationPreview({
  block,
  busy,
  superseded,
}: {
  block: Block;
  busy?: boolean;
  superseded?: boolean;
}) {
  const actions = useContext(OrchestrationActions);
  const runs = useSyncExternalStore(
    orchestrator.subscribe,
    orchestrator.snapshot,
    orchestrator.snapshot,
  );
  const proposal = block.orchestration!;
  const run = runs.find(
    (entry) =>
      entry.leadId === proposal.leadId && entry.proposalId === block.id,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  useEffect(() => {
    if (actions)
      void orchestrator
        .hydrate(proposal.leadId)
        .catch((reason: unknown) => setError(String(reason)));
  }, [actions, proposal.leadId]);
  const editable =
    proposal.status === "ready" &&
    !run &&
    !pending &&
    !busy &&
    !superseded &&
    !!actions;
  const planning = proposal.status === "planning";
  const starting = pending || proposal.status === "starting";
  const working = !!run?.tasks.some(
    (task) => task.status === "running" || task.status === "cancelling",
  );
  const now = useNow(run?.status === "active" || working);
  const waves = orchestrationWaves(proposal.tasks);
  const waveOf = new Map(
    waves.flatMap((wave, index) => wave.map((id) => [id, index] as const)),
  );
  const planned: TaskRow[] = waves.flat().map((id) => ({
    task: proposal.tasks.find((task) => task.id === id)!,
    live: run?.tasks.find((task) => task.assignmentId === id),
  }));
  const added: TaskRow[] = (run?.tasks ?? [])
    .filter(
      (task) =>
        !proposal.tasks.some((entry) => entry.id === task.assignmentId) &&
        !proposal.tasks.some((entry) => entry.id === task.id),
    )
    .map((live) => ({ task: live, live }));
  const rows = [...planned, ...added];
  const visible =
    showAll || rows.length <= VISIBLE_TASKS
      ? rows
      : rows.slice(0, VISIBLE_TASKS - 1);
  const stateOf = (live: OrchestrationTask) =>
    liveTaskState(live, run!.status, !!orchestrator.pendingInput(live));
  const elapsedOf = (live: OrchestrationTask) => {
    const dispatch = run?.dispatches?.find(
      (entry) => entry.id === (live.activeDispatchId ?? live.lastDispatchId),
    );
    if (!dispatch) return undefined;
    const end = live.activeDispatchId ? now : dispatch.settledAt;
    return end ? shortDuration(end - dispatch.startedAt) : undefined;
  };
  const resumeBlocker =
    run?.status === "paused"
      ? orchestrator.resumeBlocker(run.leadId)
      : undefined;
  const perform = async (fn: () => Promise<void>) => {
    setPending(true);
    setError(undefined);
    try {
      await fn();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  };
  const change = (id: string, patch: Partial<ProposedTask>) => {
    setError(undefined);
    actions?.update(proposal.leadId, block.id, {
      ...proposal,
      tasks: proposal.tasks.map((task) =>
        task.id === id ? { ...task, ...patch } : task,
      ),
    });
  };
  const secondary =
    "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-35";
  const field =
    "w-full rounded-md border border-content/12 bg-background-base/40 px-2 py-1.5 text-[12px] leading-5 text-content outline-none placeholder:text-content-muted focus:border-content/30";
  const fieldLabel = "mb-1 block text-[11px] leading-tight text-content-muted";
  return (
    <div
      className="mb-2 overflow-hidden rounded-xl border border-content/10 bg-content/3 font-sans"
      aria-label="Orchestration proposal"
      data-orchestration-review
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2.5 px-3 py-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-content/8 text-content/55">
          {planning || proposal.status === "starting" ? (
            <CircleDashed className="size-4 animate-spin" />
          ) : (
            <MessageMultiple className="size-4" strokeWidth={1.75} />
          )}
        </span>
        <div className="min-w-40 flex-1">
          <div className="truncate text-[13px] font-medium leading-tight text-content/90">
            {planning ? "Planning assignments…" : proposal.title}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-tight text-content-muted">
            <HarnessIcon
              harness={proposal.author.harness}
              className="size-3 shrink-0"
            />
            <span
              className="truncate"
              title={HARNESS_TITLE[proposal.author.harness]}
            >
              Lead · {proposal.author.name}
            </span>
            {!!proposal.tasks.length && (
              <span className="shrink-0">
                · {proposal.tasks.length}{" "}
                {proposal.tasks.length === 1 ? "task" : "tasks"}
              </span>
            )}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {!run && proposal.status === "invalid" && (
            <button
              className={secondary}
              disabled={busy || !actions}
              onClick={() => actions?.retry(proposal.leadId, block.id)}
            >
              Try again
            </button>
          )}
          {!run && !superseded && ["ready", "starting"].includes(proposal.status) && (
            <button
              className="flex h-7 items-center gap-1.5 rounded-md bg-content px-2.5 text-[11px] font-medium text-background-base hover:bg-content/80 disabled:opacity-40"
              disabled={!editable}
              onClick={() =>
                void perform(() => actions!.confirm(proposal.leadId, block.id))
              }
            >
              <Play className="size-3" strokeWidth={1.75} />
              {starting ? "Starting…" : "Confirm & start"}
            </button>
          )}
          {run && ["active", "paused"].includes(run.status) && (
            <button
              className={`${secondary} ${confirmStop ? "text-state-danger" : ""}`}
              disabled={pending}
              onBlur={() => setConfirmStop(false)}
              onClick={() => {
                if (!confirmStop) {
                  setConfirmStop(true);
                  return;
                }
                setConfirmStop(false);
                void perform(async () => {
                  await orchestrator.stopForSession(run.leadId);
                });
              }}
            >
              {confirmStop ? "Stop all agents?" : "Stop run"}
            </button>
          )}
          {run?.status === "paused" && (
            <button
              className={secondary}
              disabled={
                pending ||
                working ||
                !!resumeBlocker ||
                orchestrator.resumeLeadBusy(run.leadId)
              }
              title={
                resumeBlocker
                  ? `Stop ${resumeBlocker.title || "the other conversation"} before resuming`
                  : "Continue interrupted and queued work"
              }
              onClick={() =>
                void perform(() =>
                  orchestrator.start(
                    run.leadId,
                    run.allowedHarnesses,
                    run.maxWorkers,
                  ),
                )
              }
            >
              <Play className="size-3" strokeWidth={1.75} />
              Resume
            </button>
          )}
          {run && (
            <button
              className={secondary}
              onClick={() =>
                actions?.openAgents?.(
                  run.tasks.map((task) => ({
                    sessionId: task.sessionId,
                    leadId: run.leadId,
                    title: task.title,
                    harness: task.harness,
                  })),
                )
              }
            >
              View agents
            </button>
          )}
        </div>
      </div>
      {planning && (
        <p className="px-3 pb-2.5 text-[12px] leading-5 text-content-muted">
          {proposal.settings.choices.length
            ? "Your lead is choosing tasks and worker models. Review the assignments here before starting."
            : "Checking available harnesses and models…"}
        </p>
      )}
      {!planning && proposal.summary && (
        <p className="whitespace-pre-wrap px-3 pb-2.5 text-[12px] leading-5 text-content/75">
          {proposal.summary}
        </p>
      )}
      {run && !!rows.length && (
        <RunProgress
          tones={rows.flatMap((row) =>
            row.live ? [stateOf(row.live).tone] : [],
          )}
        />
      )}
      {!!rows.length && (
        <ul className="border-t border-stroke py-1">
          {visible.map(({ task, live }, position) => {
            const index = proposal.tasks.indexOf(task);
            const wave = waveOf.get(task.id);
            const previous = visible[position - 1]?.task.id;
            const heading =
              wave === undefined
                ? index < 0 && (!previous || waveOf.has(previous))
                  ? "Added by the lead"
                  : undefined
                : waves.length > 1 &&
                    (previous === undefined || waveOf.get(previous) !== wave)
                  ? `Step ${wave + 1}${waves[wave].length > 1 ? ` · ${waves[wave].length} tasks side by side` : ""}`
                  : undefined;
            const open = expanded.includes(task.id);
            const taskChoice = proposal.settings.choices.find(
              (choice) =>
                choice.harness === task.harness && choice.model === task.model,
            );
            const taskModel = findModel(task.model);
            const taskEffort =
              taskModel?.harness === task.harness
                ? modelEffortLabel(taskModel, task.modelSettings)
                : undefined;
            return (
              <li key={task.id}>
                {heading && (
                  <div className="px-3 pb-0.5 pt-2 text-[11px] leading-4 text-content-muted">
                    {heading}
                  </div>
                )}
                <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1 hover:bg-content/5">
                  <button
                    type="button"
                    aria-label={`Details for ${task.title}`}
                    aria-expanded={open}
                    onClick={() =>
                      setExpanded((prev) =>
                        open
                          ? prev.filter((id) => id !== task.id)
                          : [...prev, task.id],
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-content/80 hover:text-content"
                  >
                    {open ? (
                      <ChevronDown className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate text-[12px]" title={task.title}>
                      {task.title}
                    </span>
                  </button>
                  <div className="flex max-w-[60%] min-w-0 items-center gap-3">
                    {editable ? (
                      <AssignmentModel
                        task={task}
                        choices={proposal.settings.choices}
                        onChange={(choice, modelSettings) =>
                          change(task.id, {
                            harness: choice.harness,
                            model: choice.model,
                            modelSettings,
                          })
                        }
                      />
                    ) : (
                      <span
                        className="flex min-w-0 items-center gap-1.5 text-[11px] text-content-muted"
                        title={HARNESS_TITLE[task.harness]}
                      >
                        <HarnessIcon
                          harness={task.harness}
                          className="size-3 shrink-0"
                        />
                        <span className="truncate">
                          {taskChoice?.name ?? task.model}
                          {taskEffort ? ` · ${taskEffort}` : ""}
                        </span>
                      </span>
                    )}
                    {live && (
                      <TaskState {...stateOf(live)} elapsed={elapsedOf(live)} />
                    )}
                  </div>
                </div>
                {open && (
                  <div className="space-y-2.5 px-3 pb-3 pl-8 pt-1.5 text-[11px] leading-4 text-content-muted">
                    {editable ? (
                      <>
                        <label className="block">
                          <span className={fieldLabel}>Task</span>
                          <input
                            aria-label={`Title for task ${index + 1}`}
                            className={field}
                            value={task.title}
                            onChange={(event) =>
                              change(task.id, { title: event.target.value })
                            }
                          />
                        </label>
                        <label className="block">
                          <span className={fieldLabel}>Instructions</span>
                          <InstructionsField
                            label={`Instructions for task ${index + 1}`}
                            value={task.prompt}
                            className={field}
                            onChange={(prompt) => change(task.id, { prompt })}
                          />
                        </label>
                        <ListField
                          label="Done when (one per line)"
                          name={`Done when for task ${index + 1}`}
                          placeholder="npm test passes"
                          values={task.acceptance ?? []}
                          className={field}
                          onChange={(acceptance) =>
                            change(task.id, { acceptance })
                          }
                        />
                        <ListField
                          label="May edit (one path per line, . for the whole project)"
                          name={`Files for task ${index + 1}`}
                          placeholder="src/feature"
                          values={task.files}
                          className={`${field} font-mono`}
                          onChange={(files) => change(task.id, { files })}
                        />
                      </>
                    ) : (
                      <TaskFacts
                        task={live ?? task}
                        live={live}
                        waitingFor={
                          live && run
                            ? orchestrator.waitingFor(run, live)
                            : undefined
                        }
                      />
                    )}
                    {!!task.dependsOn.length && (
                      <p>
                        After ·{" "}
                        {task.dependsOn
                          .map(
                            (id) =>
                              rows.find(
                                (entry) =>
                                  entry.task.id === id || entry.live?.id === id,
                              )?.task.title ?? id,
                          )
                          .join(", ")}
                      </p>
                    )}
                    {editable && proposal.tasks.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${task.title}`}
                        onClick={() => {
                          setError(undefined);
                          actions?.update(proposal.leadId, block.id, {
                            ...proposal,
                            tasks: withoutProposedTask(proposal.tasks, task.id),
                          });
                        }}
                        className="-ml-1.5 rounded-md px-1.5 py-1 text-[11px] text-content-muted hover:bg-content/8 hover:text-state-danger"
                      >
                        Remove task
                      </button>
                    )}
                    {live && run && (
                      <div className="-ml-2.5 flex flex-wrap items-center gap-1">
                        {(live.activeDispatchId || live.lastDispatchId) &&
                          actions?.openAgents && (
                            <button
                              type="button"
                              className={secondary}
                              onClick={() =>
                                actions.openAgents?.([
                                  {
                                    sessionId: live.sessionId,
                                    leadId: run.leadId,
                                    title: live.title,
                                    harness: live.harness,
                                  },
                                ])
                              }
                            >
                              Open agent
                            </button>
                          )}
                        {run.status === "active" &&
                          ["queued", "running"].includes(live.status) && (
                            <button
                              type="button"
                              className={secondary}
                              disabled={pending}
                              onClick={() =>
                                void perform(() =>
                                  orchestrator.cancelTask(run.leadId, live.id),
                                )
                              }
                            >
                              Cancel task
                            </button>
                          )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > VISIBLE_TASKS && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
          className="flex h-8 w-full items-center gap-1.5 border-t border-stroke px-3 text-left text-[11px] text-content-muted hover:bg-content/5 hover:text-content"
        >
          {showAll ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
          {showAll
            ? "Show fewer tasks"
            : `Show ${rows.length - VISIBLE_TASKS + 1} more tasks`}
        </button>
      )}
      {run?.status === "paused" && run.error && (
        <p className="px-3 py-2 text-[12px] leading-5 text-state-waiting-fg">
          {run.error}
        </p>
      )}
      {(error || proposal.error) && (
        <p role="alert" className="px-3 py-2 text-[12px] text-state-danger">
          {error ?? proposal.error}
        </p>
      )}
      {!planning && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke px-3 py-2 text-[11px] text-content-muted">
          <div className="flex items-center gap-1.5">
            {editable ? (
              <>
                <span>Parallel workers</span>
                <div
                  role="radiogroup"
                  aria-label="Parallel workers"
                  className="flex items-center gap-0.5 rounded-md bg-content/5 p-0.5"
                >
                  {[1, 2, 3, 4].map((number) => (
                    <button
                      key={number}
                      type="button"
                      role="radio"
                      aria-checked={proposal.settings.maxWorkers === number}
                      onClick={() =>
                        actions?.update(proposal.leadId, block.id, {
                          ...proposal,
                          settings: {
                            ...proposal.settings,
                            maxWorkers: number,
                          },
                        })
                      }
                      className={`grid size-5 place-items-center rounded-[5px] text-[11px] leading-none tabular-nums ${
                        proposal.settings.maxWorkers === number
                          ? "bg-selection-hover font-medium text-content"
                          : "text-content-muted hover:bg-content/8 hover:text-content"
                      }`}
                    >
                      {number}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <span>{proposal.settings.maxWorkers} parallel</span>
            )}
            <WorkerHelp />
          </div>
          <span>
            {run
              ? RUN_LABEL[run.status]
              : superseded
                ? "Replaced by a newer plan"
                : proposal.status === "approved"
                  ? "Started"
                  : proposal.status === "ready"
                    ? "Nothing runs until you confirm"
                    : ""}
          </span>
          {editable && actions?.revise && (
            <RevisePlan
              busy={!editable}
              onSend={(feedback) =>
                actions.revise!(proposal.leadId, block.id, feedback)
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
