// FILE: EnvironmentPanel.tsx
// Purpose: The project-tools environment card: workspace facts now, per-thread
//          sections (notes, pins, recap, scripts, servers) as they land.
// Layer: Environment panel UI

import {
  useCallback,
  useEffect,
  useSyncExternalStore,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";
import { projectName } from "../../../shared/lib/paths";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Code,
  ExternalLink,
  File,
  FileDiff,
  FolderGit,
  GitPullRequest,
  Globe,
  Laptop,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Terminal,
  Wrench,
  X,
} from "../../../shared/ui/icons";
import { BranchPicker } from "../../source-control/ui/BranchPicker";
import { useProjectDiffStats } from "../../source-control/hooks/useProjectDiffStats";
import {
  PROJECT_ACTION_COMMAND_MAX_LENGTH,
  PROJECT_ACTION_ICONS,
  PROJECT_ACTION_NAME_MAX_LENGTH,
  canRunProjectActions,
  deleteProjectAction,
  loadProjectActions,
  normalizeProjectActionName,
  projectActionCapReached,
  subscribeProjectActions,
  upsertProjectAction,
  validateProjectAction,
  type ProjectAction,
  type ProjectActionIcon,
} from "../model/projectActions";
import {
  buildLocalServerRows,
  localServerRowTitle,
  type LocalServerRow,
} from "../model/localServers";
import {
  listLocalServers,
  stopLocalServer,
} from "../../../platform/tauri/localServers";
import {
  SESSION_NOTE_MAX_LENGTH,
  loadSessionNote,
  saveSessionNote,
} from "../../sessions/model/sessionNotes";
import {
  setPinnedMessageDone,
  setPinnedMessageLabel,
  unpinMessage,
  usePinnedMessages,
  type PinnedMessage,
  PINNED_LABEL_MAX_LENGTH,
} from "../../sessions/model/pinnedMessages";
import { requestTranscriptJump } from "../../sessions/model/transcriptJump";
import { sessionBtwThreads } from "../../sessions/model/btw";
import {
  isSubagentBlock,
  subagentName,
  toolCallState,
} from "../../sessions/model/transcriptActivity";
import { useThreadRecapView } from "../../sessions/ui/useThreadRecap";
import {
  registerRecapSurface,
  unregisterRecapSurface,
} from "../../sessions/model/threadRecapStore";
import {
  environmentSections,
  loadEnvironmentSectionVisibility,
  requestOpenDockTab,
  setEnvironmentSectionVisible,
  visibleEnvironmentSections,
} from "../model/environmentPanel";
import {
  countBackgroundTasks,
  normalizeBackgroundTasks,
  type BackgroundTaskInfo,
} from "../../sessions/model/backgroundTasks";
import { useExternalEditors } from "../../../platform/tauri/externalEditors";
import { openInExternalEditor } from "../../../platform/tauri/fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { githubRepo } from "../../inbox/model/githubTasks";
import {
  formatResetCountdown,
  formatUsagePercent,
  formatWindowLabel,
  type RateLimitProvider,
  type RateLimitWindow,
} from "../../providers/model/rateLimits";
import {
  loadRateLimits,
  useCachedRateLimits,
} from "../../providers/model/rateLimitsCache";
import {
  artifactCards,
  artifactLabel,
} from "../../artifacts/artifacts";
import {
  ArtifactContent,
  useArtifact,
} from "../../artifacts/ui/ArtifactContent";
import { useGithubPrChecks } from "../../inbox/hooks/useGithubPrChecks";
import {
  checkDuration,
  checkStateLabel,
  isHttpUrl,
  sortChecks,
  summarizePrChecks,
} from "../../inbox/model/githubPrChecks";
import {
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  loadProjectInstructions,
  saveProjectInstructions,
  subscribeProjectInstructions,
} from "../../projects/model/projectInstructions";
import type {
  Block,
  HarnessId,
  LinkedWorkItem,
} from "../../sessions/model/session";

export type EnvironmentPanelContext = {
  cwd: string;
  session: {
    id: string;
    title: string;
    branch?: string;
    additions?: number;
    deletions?: number;
    harness?: HarnessId;
    providerAccountId?: string;
    linkedWorkItem?: LinkedWorkItem;
    blocks?: Block[];
    /** Running + settled background work (A3); the one-row summary reads it. */
    backgroundTaskInfos?: BackgroundTaskInfo[];
  } | null;
};

const ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-ui font-normal text-content outline-none hover:bg-content/8 focus-visible:bg-content/8 disabled:pointer-events-none disabled:opacity-50";

function RowBody({
  icon,
  label,
  trailing,
}: {
  icon: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing ? (
        <span className="flex shrink-0 items-center gap-1 tabular-nums">
          {trailing}
        </span>
      ) : null}
    </>
  );
}

function RowChevron() {
  return (
    <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={1.75} />
  );
}

function SectionDivider() {
  return <div className="my-1 border-t border-stroke" />;
}

function LabeledSection({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <SectionDivider />
      <section aria-label={label} className="flex flex-col gap-0.5">
        <p className="px-2 py-1 text-ui-sm text-content-muted">{label}</p>
        {children}
      </section>
    </>
  );
}

function CollapsibleSection({
  label,
  defaultOpen = true,
  icon,
  trailing,
  variant = "label",
  divider = true,
  children,
}: {
  label: string;
  defaultOpen?: boolean;
  icon?: ReactNode;
  trailing?: ReactNode;
  /** "row" renders the full row skin (white label, down caret) like the servers header. */
  variant?: "label" | "row";
  divider?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const row = variant === "row";
  return (
    <>
      {divider ? <SectionDivider /> : null}
      <section aria-label={label} className="flex flex-col">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className={
            row
              ? ROW_CLASS
              : "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left outline-none hover:bg-content/8 focus-visible:bg-content/8"
          }
        >
          {icon ? (
            <span className="flex size-4 shrink-0 items-center justify-center">
              {icon}
            </span>
          ) : null}
          <span
            className={`min-w-0 flex-1 truncate ${
              row ? "text-ui text-content" : "text-ui-sm text-content-muted"
            }`}
          >
            {label}
          </span>
          {trailing}
          {row ? (
            <ChevronDown
              className={`size-3 shrink-0 opacity-60 transition-transform ${
                open ? "rotate-180" : ""
              }`}
              strokeWidth={1.75}
            />
          ) : (
            <ChevronRight
              className={`size-3 shrink-0 text-content/45 transition-transform ${
                open ? "rotate-90" : ""
              }`}
              strokeWidth={1.75}
            />
          )}
        </button>
        {open ? <div className="flex flex-col pt-0.5">{children}</div> : null}
      </section>
    </>
  );
}

export function EnvironmentPanel({
  context,
  onRunAction,
  onOpenDiff,
  onCommitChanges,
  onBranchChange,
  worktree = false,
}: {
  context: EnvironmentPanelContext;
  /** Open a project dock terminal and run the command. Omitted = cannot run. */
  onRunAction?: (cwd: string, action: ProjectAction) => void;
  /** Open this session's working-copy diff. Omitted = the row is disabled. */
  onOpenDiff?: (
    path?: string,
    session?: { sessionId: string; cwd: string },
  ) => void;
  /** Offer the commit flow for this session. Omitted = the row is disabled. */
  onCommitChanges?: (session: { sessionId: string; cwd: string }) => void;
  /** Refresh the session after a branch switch from the card. */
  onBranchChange?: (sessionId: string) => void;
  /** The session checks out a worktree; the environment row reads "Worktree". */
  worktree?: boolean;
}) {
  const [visibility, setVisibility] = useState(loadEnvironmentSectionVisibility);
  const [managerOpen, setManagerOpen] = useState(false);
  const sections = visibleEnvironmentSections(visibility);

  return (
    <section
      aria-label="Environment"
      data-environment-panel
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-stroke bg-surface shadow-xl"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
        <div className="flex items-center justify-between gap-2 px-2 pb-0.5 pt-0.5">
          <p className="min-w-0 flex-1 truncate text-ui text-content-muted">
            Environment
          </p>
          <button
            type="button"
            aria-label="Choose sections"
            aria-expanded={managerOpen}
            onClick={() => setManagerOpen((open) => !open)}
            className={`grid size-6 shrink-0 place-items-center rounded-md ${
              managerOpen
                ? "bg-selection text-content"
                : "text-content/45 hover:bg-content/5 hover:text-content"
            }`}
          >
            <Settings className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
        {managerOpen ? (
          <div
            role="group"
            aria-label="Environment sections"
            className="flex flex-col px-1 pb-1"
          >
            {environmentSections.map((section) => {
              const checked = visibility[section.id];
              return (
                <button
                  key={section.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() =>
                    setVisibility(
                      setEnvironmentSectionVisible(section.id, !checked),
                    )
                  }
                  className="flex h-7 w-full items-center gap-2 rounded-lg px-1.5 text-left text-ui-sm text-content hover:bg-content/8"
                >
                  <span
                    aria-hidden
                    className={`grid size-3.5 shrink-0 place-items-center rounded-[3px] border ${
                      checked
                        ? "border-content/60 bg-content/60 text-surface"
                        : "border-content/25"
                    }`}
                  >
                    {checked ? (
                      <svg
                        viewBox="0 0 12 12"
                        className="size-2.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path d="m2.5 6 2.5 2.5 4.5-5" />
                      </svg>
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {section.label}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        {context.session ? (
          <EnvironmentTopBlock
            cwd={context.cwd}
            session={context.session}
            worktree={worktree}
            onOpenDiff={onOpenDiff}
            onCommitChanges={onCommitChanges}
            onBranchChange={onBranchChange}
          />
        ) : null}
        {sections.length === 0 ? (
          <p className="px-2 py-1 text-ui-sm text-content-muted">
            No sections enabled
          </p>
        ) : null}
        {sections.map((section) => {
          switch (section.id) {
            case "actions":
              return (
                <ActionsSection
                  key={`${section.id}:${context.cwd}`}
                  cwd={context.cwd}
                  canRun={onRunAction != null && canRunProjectActions(context.cwd)}
                  onRun={(action) => onRunAction?.(context.cwd, action)}
                />
              );
            case "servers":
              return <ServersSection key={section.id} />;
            case "sidechats":
              return (
                <SidechatsSection
                  key={section.id}
                  label={section.label}
                  session={context.session}
                />
              );
            case "subagents":
              return (
                <SubagentsSection
                  key={section.id}
                  label={section.label}
                  session={context.session}
                />
              );
            case "backgroundTasks":
              return (
                <BackgroundTasksSection
                  key={section.id}
                  label={section.label}
                  session={context.session}
                />
              );
            case "usage":
              return (
                <UsageSection
                  key={section.id}
                  label={section.label}
                  session={context.session}
                />
              );
            case "repository":
              return (
                <RepositorySection
                  key={section.id}
                  label={section.label}
                  cwd={context.cwd}
                />
              );
            case "pr":
              return (
                <PullRequestSection
                  key={section.id}
                  label={section.label}
                  cwd={context.cwd}
                  session={context.session}
                />
              );
            case "outputs":
              return (
                <OutputsSection
                  key={section.id}
                  label={section.label}
                  session={context.session}
                />
              );
            case "editor":
              return (
                <EditorSection
                  key={section.id}
                  label={section.label}
                  cwd={context.cwd}
                />
              );
            case "recap":
              return (
                <RecapSection
                  key={section.id}
                  label={section.label}
                  sessionId={context.session?.id ?? null}
                />
              );
            case "pinned":
              return (
                <PinnedSection
                  key={section.id}
                  label={section.label}
                  sessionId={context.session?.id ?? null}
                />
              );
            case "instructions":
              return (
                <InstructionsSection
                  key={`${section.id}:${context.cwd}`}
                  label={section.label}
                  cwd={context.cwd}
                />
              );
            case "notes":
              return (
                <NotesSection
                  key={section.id}
                  label={section.label}
                  sessionId={context.session?.id ?? null}
                />
              );
          }
        })}
      </div>
    </section>
  );
}

function EnvironmentTopBlock({
  cwd,
  session,
  worktree,
  onOpenDiff,
  onCommitChanges,
  onBranchChange,
}: {
  cwd: string;
  session: NonNullable<EnvironmentPanelContext["session"]>;
  worktree: boolean;
  onOpenDiff?: (
    path?: string,
    session?: { sessionId: string; cwd: string },
  ) => void;
  onCommitChanges?: (session: { sessionId: string; cwd: string }) => void;
  onBranchChange?: (sessionId: string) => void;
}) {
  const stats = useProjectDiffStats(cwd, true);
  const target = { sessionId: session.id, cwd };

  return (
    <>
      <button
        type="button"
        aria-label="Open changes"
        disabled={!onOpenDiff}
        onClick={() => onOpenDiff?.(undefined, target)}
        className={ROW_CLASS}
      >
        <RowBody
          icon={<FileDiff className="size-4" strokeWidth={1.75} />}
          label="Changes"
          trailing={
            <DiffNumbers
              additions={stats?.additions ?? 0}
              deletions={stats?.deletions ?? 0}
            />
          }
        />
      </button>
      <div className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-ui font-normal text-content">
        <RowBody
          icon={
            worktree ? (
              <FolderGit className="size-4" strokeWidth={1.75} />
            ) : (
              <Laptop className="size-4" strokeWidth={1.75} />
            )
          }
          label={worktree ? "Worktree" : "Local"}
        />
      </div>
      <BranchPicker
        variant="panel"
        cwd={cwd}
        branch={session.branch}
        worktree={worktree}
        enabled={Boolean(cwd) && cwd !== "~"}
        onChange={() => onBranchChange?.(session.id)}
        popoverSide="bottom"
      />
      <button
        type="button"
        aria-label="Commit and Push"
        disabled={!onCommitChanges}
        onClick={() => onCommitChanges?.(target)}
        className={ROW_CLASS}
      >
        <RowBody
          icon={<CloudUpload className="size-4" strokeWidth={1.75} />}
          label="Commit and Push"
          trailing={<RowChevron />}
        />
      </button>
    </>
  );
}

const ACTION_ICONS: Record<ProjectActionIcon, typeof Play> = {
  play: Play,
  test: Check,
  lint: Wrench,
  configure: Settings,
  build: Terminal,
  debug: Bot,
};

function ActionsSection({
  cwd,
  canRun,
  onRun,
}: {
  cwd: string;
  canRun: boolean;
  onRun: (action: ProjectAction) => void;
}) {
  const store = useSyncExternalStore(
    subscribeProjectActions,
    () => loadProjectActions(cwd),
    () => loadProjectActions(cwd),
  );
  const [editing, setEditing] = useState<ProjectAction | "new" | null>(null);

  // Mounted with key={cwd}; a project switch remounts this section.

  return (
    <CollapsibleSection label="Actions" defaultOpen={false}>
      <div className="flex justify-end pr-2">
        <button
          type="button"
          aria-label="Add action"
          title="Add action"
          onClick={() => setEditing("new")}
          className="grid size-6 place-items-center rounded-md text-content/55 hover:bg-content/8 hover:text-content"
        >
          <Plus className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      {store.length === 0 ? (
        <p className="px-2 pb-1 text-ui-sm leading-snug text-content-muted">
          No saved actions yet
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {store.map((action) => {
            const Icon = ACTION_ICONS[action.icon] ?? Play;
            return (
              <li key={action.id} className="group flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  aria-label={`Run ${action.name}`}
                  disabled={!canRun}
                  title={canRun ? action.command : "Actions run in local projects"}
                  onClick={() => onRun(action)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left text-ui-sm text-content outline-none hover:bg-content/8 focus-visible:bg-content/8 disabled:pointer-events-none disabled:opacity-50"
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <Icon className="size-4" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{action.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Edit ${action.name}`}
                  title="Edit"
                  onClick={() => setEditing(action)}
                  className="rounded p-0.5 text-content/30 opacity-0 hover:bg-content/8 hover:text-content/70 group-hover:opacity-100 focus:opacity-100"
                >
                  <Pencil className="size-3" strokeWidth={1.75} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editing ? (
        <ProjectActionDialog
          cwd={cwd}
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </CollapsibleSection>
  );
}

function ServersSection() {
  const [rows, setRows] = useState<LocalServerRow[]>([]);
  const [stoppedRows, setStoppedRows] = useState<LocalServerRow[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [stoppingPid, setStoppingPid] = useState<number | null>(null);
  const [stopMessage, setStopMessage] = useState<
    "still-running" | "already-stopped" | null
  >(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setStopMessage(null);
    listLocalServers()
      .then((candidates) => {
        if (cancelled) return;
        setRows(buildLocalServerRows(candidates));
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  function stop(row: LocalServerRow) {
    setStopMessage(null);
    setStoppingPid(row.pid);
    stopLocalServer(row.pid, row.ports[0] ?? 0)
      .then((result) => {
        setStoppingPid(null);
        if (result.terminated && !result.alive) {
          setRows((prev) => prev.filter((entry) => entry.pid !== row.pid));
          setStoppedRows((prev) => [
            ...prev.filter((entry) => entry.pid !== row.pid),
            row,
          ]);
          return;
        }
        if (!result.terminated && !result.alive) {
          setRows((prev) => prev.filter((entry) => entry.pid !== row.pid));
          setStopMessage("already-stopped");
          return;
        }
        setStopMessage("still-running");
      })
      .catch(() => {
        setStoppingPid(null);
        setStopMessage("still-running");
      });
  }

  return (
    <CollapsibleSection
      label="Local Servers"
      defaultOpen={false}
      icon={<Globe className="size-4" strokeWidth={1.75} />}
      variant="row"
      divider={false}
      trailing={
        status === "loading" ? (
          <span
            aria-hidden
            className="size-3 shrink-0 animate-spin rounded-full border border-content/30 border-t-content/70"
          />
        ) : (
          <span className="flex shrink-0 items-center gap-1.5 text-ui-sm tabular-nums text-content-muted">
            {rows.length > 0 ? (
              <span aria-hidden className="size-1.5 rounded-full bg-diff-add-fg" />
            ) : null}
            {rows.length}
          </span>
        )
      }
    >
      {status === "loading" ? (
        <p className="px-2 py-1 text-ui-sm text-content-muted">Scanning ports…</p>
      ) : null}
      {status === "error" ? (
        <p className="px-2 py-1 text-ui-sm text-content-muted">
          Couldn't scan for servers
        </p>
      ) : null}
      {status === "ready" && rows.length === 0 ? (
        <p className="px-2 py-1 text-ui-sm text-content-muted">
          No local dev servers
        </p>
      ) : null}
      {status === "ready" && rows.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {rows.map((row) => (
            <li key={row.id} className="group flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate px-2 py-1 text-ui-sm text-content">
                {localServerRowTitle(row)}
                {row.cwd ? (
                  <span className="text-content-muted"> · {projectName(row.cwd)}</span>
                ) : null}
              </span>
              <button
                type="button"
                aria-label={`Stop server on port ${row.port}`}
                disabled={stoppingPid != null}
                onClick={() => stop(row)}
                className="grid size-6 shrink-0 place-items-center rounded text-content/45 hover:bg-state-danger/15 hover:text-state-danger disabled:opacity-40"
              >
                {stoppingPid === row.pid ? (
                  <span
                    aria-hidden
                    className="size-3 animate-spin rounded-full border border-content/30 border-t-content/70"
                  />
                ) : (
                  <X className="size-3" strokeWidth={1.75} />
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {status === "ready" && stoppedRows.length > 0 ? (
        <div className="mt-1 flex flex-col gap-0.5">
          <span className="px-2 text-ui-2xs uppercase tracking-wide text-content-muted">
            Stopped
          </span>
          <ul aria-label="Stopped servers" className="flex flex-col gap-0.5">
            {stoppedRows.map((row) => (
              <li key={row.id} className="flex min-w-0 items-center gap-1.5 px-2 py-0.5">
                <span className="min-w-0 flex-1 truncate text-ui-sm text-content-muted line-through">
                  {localServerRowTitle(row)}
                  {row.cwd ? (
                    <span className="text-content-muted"> · {projectName(row.cwd)}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {stopMessage ? (
        <p role="alert" className="px-2 pt-0.5 text-ui-sm text-content-muted">
          {stopMessage === "already-stopped"
            ? "The server was already stopped."
            : "Stop signal sent — the process is still shutting down"}
        </p>
      ) : null}
      <button
        type="button"
        aria-label="Refresh servers"
        onClick={() => {
          setStoppedRows([]);
          setReloadToken((token) => token + 1);
        }}
        className="mt-0.5 flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-ui-sm text-content-muted hover:bg-content/8 hover:text-content"
      >
        <RotateCcw className="size-3" strokeWidth={1.75} />
        Refresh
      </button>
    </CollapsibleSection>
  );
}

function PullRequestSection({
  label,
  cwd,
  session,
}: {
  label: string;
  cwd: string;
  session: EnvironmentPanelContext["session"];
}) {
  if (!session) return null;
  const item = session.linkedWorkItem;
  if (!item || item.kind !== "pr") return null;
  return (
    <LabeledSection label={label}>
      <PullRequestChecks cwd={cwd} item={item} />
    </LabeledSection>
  );
}

function PullRequestChecks({
  cwd,
  item,
}: {
  cwd: string;
  item: LinkedWorkItem;
}) {
  const [open, setOpen] = useState(true);
  const view = useGithubPrChecks({
    cwd,
    repo: item.repo,
    number: item.number,
    enabled: true,
    open,
  });

  useEffect(() => {
    if (view.checks) setOpen(view.checks.state === "open");
  }, [view.checks]);

  const summary = summarizePrChecks({
    loading: view.loading,
    error: view.error,
    checks: view.checks?.checks ?? null,
  });
  const checks = sortChecks(view.checks?.checks ?? []);

  return (
    <div className="flex flex-col pb-1">
      <button
        type="button"
        aria-label={`Open pull request #${item.number}`}
        title={item.url}
        onClick={() => void openUrl(item.url)}
        className={ROW_CLASS}
      >
        <RowBody
          icon={<GitPullRequest className="size-4" strokeWidth={1.75} />}
          label={`#${item.number} ${item.repo}`}
          trailing={<ExternalLink className="size-3" strokeWidth={1.75} />}
        />
      </button>
      <p
        role="status"
        className={`px-1 py-0.5 text-ui-xs ${
          summary.kind === "fail"
            ? "text-state-danger"
            : summary.kind === "pass"
              ? "text-diff-add-fg"
              : "text-content-muted"
        }`}
      >
        {summary.description}
      </p>
      {checks.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {checks.map((check) => {
            const duration = checkDuration(
              check.startedAt,
              check.completedAt,
            );
            const url = isHttpUrl(check.url) ? check.url : null;
            const label = `${check.name} · ${checkStateLabel(check.state)}${
              duration ? ` · ${duration}` : ""
            }`;
            return (
              <li key={`${check.workflow}:${check.name}`} className="flex min-w-0">
                {url ? (
                  <button
                    type="button"
                    aria-label={`Open check: ${check.name}`}
                    title={label}
                    onClick={() => void openUrl(url)}
                    className="min-w-0 flex-1 truncate rounded-lg px-2 py-1 text-left text-ui-sm text-content/60 hover:bg-content/8 hover:text-content"
                  >
                    {label}
                  </button>
                ) : (
                  <span
                    title={label}
                    className="min-w-0 flex-1 truncate px-2 py-1 text-ui-sm text-content/60"
                  >
                    {label}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <button
        type="button"
        aria-label="Refresh pull request"
        disabled={view.refreshing}
        onClick={view.refresh}
        className="mt-0.5 flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-ui-sm text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-40"
      >
        <RotateCcw
          className={`size-3 ${view.refreshing ? "animate-spin" : ""}`}
          strokeWidth={1.75}
        />
        Refresh
      </button>
    </div>
  );
}

function OutputsSection({
  label,
  session,
}: {
  label: string;
  session: EnvironmentPanelContext["session"];
}) {
  const [openId, setOpenId] = useState<string | null>(null);

  if (!session) return null;
  const cards = artifactCards(session.blocks ?? []);
  if (cards.length === 0) return null;
  return (
    <LabeledSection label={label}>
      <div className="pb-1">
        <ul className="flex flex-col gap-0.5">
          {cards.map((card) => (
            <li key={card.id} className="flex min-w-0">
              <button
                type="button"
                aria-label={`Open output: ${card.title}`}
                title={card.summary ?? card.title}
                onClick={() => setOpenId(card.id)}
                className={ROW_CLASS}
              >
                <RowBody
                  icon={<File className="size-4" strokeWidth={1.75} />}
                  label={card.title}
                  trailing={
                    <span className="text-ui-xs text-content-muted">
                      {artifactLabel(card.kind)}
                    </span>
                  }
                />
              </button>
            </li>
          ))}
        </ul>
        {openId ? (
          <OutputDialog id={openId} onClose={() => setOpenId(null)} />
        ) : null}
      </div>
    </LabeledSection>
  );
}

function OutputDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { artifact, loaded, error } = useArtifact(id);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={artifact?.title ?? "Output"}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute left-1/2 top-[8%] z-[1] flex max-h-[80vh] w-[min(720px,calc(100vw-24px))] -translate-x-1/2 flex-col rounded-lg border border-content/10 bg-background-base shadow-xl dark:bg-surface"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-stroke px-4 py-2.5">
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-content">
            {artifact?.title ?? "Output"}
          </h2>
          <button
            type="button"
            aria-label="Close output"
            onClick={onClose}
            className="grid size-6 shrink-0 place-items-center rounded text-content/45 hover:bg-content/8 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error ? (
            <p role="alert" className="text-ui-sm text-content-muted">
              {error}
            </p>
          ) : !loaded ? (
            <p className="text-ui-sm text-content-muted">Loading…</p>
          ) : artifact ? (
            <ArtifactContent artifact={artifact} />
          ) : (
            <p className="text-ui-sm text-content-muted">
              This output was deleted.
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const USAGE_PROVIDERS: Partial<Record<HarnessId, RateLimitProvider>> = {
  claude: "claude",
  codex: "codex",
  opencode: "opencode",
  devin: "devin",
};

function UsageSection({
  label,
  session,
}: {
  label: string;
  session: EnvironmentPanelContext["session"];
}) {
  if (!session) return null;
  const provider = session.harness ? USAGE_PROVIDERS[session.harness] : undefined;
  if (!provider) return null;
  return (
    <UsageProviderRows
      label={label}
      provider={provider}
      accountId={session.providerAccountId ?? "default"}
    />
  );
}

function UsageProviderRows({
  label,
  provider,
  accountId,
}: {
  label: string;
  provider: RateLimitProvider;
  accountId: string;
}) {
  const limits = useCachedRateLimits(provider, accountId);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (limits.status === "idle") void loadRateLimits(provider, accountId);
  }, [provider, accountId, limits.status]);

  const windows = [limits.session, limits.weekly, limits.monthly].filter(
    (window): window is RateLimitWindow => window != null,
  );

  // No account usage to show — the section disappears, like the reference card.
  if (
    windows.length === 0 &&
    (limits.status === "unavailable" || limits.status === "error")
  ) {
    return null;
  }

  const emptyLabel =
    limits.status === "idle" || limits.status === "fetching"
      ? "Checking usage…"
      : limits.status === "unavailable"
        ? "Usage unavailable"
        : "Couldn't load usage";

  return (
    <LabeledSection label={label}>
      <div className="flex flex-col pb-1">
      {windows.length === 0 ? (
        <p className="px-1 py-1 text-ui-sm text-content-muted">{emptyLabel}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {windows.map((window) => (
            <li
              key={window.windowMinutes}
              className="flex min-w-0 items-baseline gap-2 px-2 py-1 text-ui-sm"
            >
              <span className="w-8 shrink-0 font-mono text-ui-xs text-content-muted">
                {formatWindowLabel(window.windowMinutes)}
              </span>
              <span className="min-w-0 flex-1 truncate tabular-nums text-content/75">
                {formatUsagePercent(window.usedPercent)} used
              </span>
              {window.resetsAt != null ? (
                <span className="shrink-0 text-ui-xs text-content-muted">
                  {formatResetCountdown(window.resetsAt - Date.now())}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {limits.error && windows.length > 0 ? (
        <p role="status" className="px-1 pt-0.5 text-ui-xs text-content-muted">
          Couldn't refresh usage
        </p>
      ) : null}
      <button
        type="button"
        aria-label="Refresh usage"
        disabled={refreshing}
        onClick={() => {
          setRefreshing(true);
          void loadRateLimits(provider, accountId, true).finally(() =>
            setRefreshing(false),
          );
        }}
        className="mt-0.5 flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-ui-sm text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-40"
      >
        <RotateCcw
          className={`size-3 ${refreshing ? "animate-spin" : ""}`}
          strokeWidth={1.75}
        />
        Refresh
      </button>
      </div>
    </LabeledSection>
  );
}

function SidechatsSection({
  label,
  session,
}: {
  label: string;
  session: EnvironmentPanelContext["session"];
}) {
  if (!session) return null;
  const threads = sessionBtwThreads(session.blocks ?? []);
  if (threads.length === 0) return null;
  return (
    <LabeledSection label={label}>
      <div className="pb-1">
        <ul className="flex flex-col gap-0.5">
          {threads.map(({ thread }) => {
            const question = thread.messages.find(
              (message) => message.role === "user",
            )?.text;
            const title = question?.trim().split("\n")[0]?.trim() || "Side chat";
            return (
              <li key={thread.id} className="flex min-w-0">
                <button
                  type="button"
                  aria-label={`Show sidechat: ${title}`}
                  title={question ?? title}
                  onClick={() =>
                    requestTranscriptJump(session.id, thread.sourceEndBlockId)
                  }
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left text-ui-sm text-content hover:bg-content/8"
                >
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                  {thread.status !== "ready" ? (
                    <span
                      className={`shrink-0 text-ui-xs ${
                        thread.status === "error"
                          ? "text-state-danger"
                          : "text-content/40"
                      }`}
                    >
                      {thread.status === "error" ? "Failed" : "Running"}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </LabeledSection>
  );
}

function SubagentsSection({
  label,
  session,
}: {
  label: string;
  session: EnvironmentPanelContext["session"];
}) {
  if (!session) return null;
  const runs = (session.blocks ?? []).filter(isSubagentBlock);
  if (runs.length === 0) return null;
  return (
    <LabeledSection label={label}>
      <div className="pb-1">
        <ul className="flex flex-col gap-0.5">
          {runs.map((block) => {
            const name = subagentName(block);
            const state = toolCallState(block);
            return (
              <li key={block.id} className="flex min-w-0">
                <button
                  type="button"
                  aria-label={`Show subagent: ${name}`}
                  title={name}
                  onClick={() => requestTranscriptJump(session.id, block.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left text-ui-sm text-content hover:bg-content/8"
                >
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span
                    className={`shrink-0 text-ui-xs ${
                      state === "rejected"
                        ? "text-state-danger"
                        : state === "accepted"
                          ? "text-content/40"
                          : "text-state-warning"
                    }`}
                  >
                    {state === "rejected"
                      ? "Failed"
                      : state === "accepted"
                        ? "Done"
                        : "Running"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </LabeledSection>
  );
}

function BackgroundTasksSection({
  label,
  session,
}: {
  label: string;
  session: EnvironmentPanelContext["session"];
}) {
  if (!session) return null;
  const tasks = normalizeBackgroundTasks(session.backgroundTaskInfos);
  // No background work yet: hide the whole section instead of an empty row.
  if (tasks.length === 0) return null;
  const { running, settled, failed } = countBackgroundTasks(tasks);
  const rowLabel = running > 0 ? `${running} running` : `${settled} done`;
  const failedLabel = failed > 0 ? `${failed} failed` : null;
  return (
    <LabeledSection label={label}>
      <div className="pb-1">
        <button
          type="button"
          aria-label={`Open background tasks: ${[rowLabel, failedLabel]
            .filter(Boolean)
            .join(", ")}`}
          title="Open background tasks"
          onClick={() => requestOpenDockTab("background")}
          className={ROW_CLASS}
        >
          <RowBody
            icon={<Terminal className="size-4" strokeWidth={1.75} />}
            label={rowLabel}
            trailing={
              failedLabel ? (
                <span className="text-state-danger">{failedLabel}</span>
              ) : null
            }
          />
        </button>
      </div>
    </LabeledSection>
  );
}

function RepositorySection({ label, cwd }: { label: string; cwd: string }) {
  const [repo, setRepo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRepo(null);
    githubRepo(cwd)
      .then((next) => {
        if (cancelled) return;
        setRepo(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  // Nothing linked (or still being discovered) — the section disappears.
  if (!repo) return null;
  return (
    <LabeledSection label={label}>
      <div className="pb-1">
        <button
          type="button"
          aria-label={`Open ${repo} on GitHub`}
          title="Open on GitHub"
          onClick={() => void openUrl(`https://github.com/${repo}`)}
          className={ROW_CLASS}
        >
          <RowBody
            icon={
              <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="currentColor">
                <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
              </svg>
            }
            label={repo}
            trailing={
              <ExternalLink className="size-3" strokeWidth={1.75} />
            }
          />
        </button>
      </div>
    </LabeledSection>
  );
}

function EditorSection({ label, cwd }: { label: string; cwd: string }) {
  const editors = useExternalEditors();
  const [failed, setFailed] = useState(false);

  // Still discovering, or nothing installed — the section disappears.
  if (editors === null || editors.length === 0) return null;
  return (
    <LabeledSection label={label}>
      <div className="flex flex-col pb-1">
        <ul className="flex flex-col gap-0.5">
          {editors.map((editor) => (
            <li key={editor.id} className="flex min-w-0">
              <button
                type="button"
                aria-label={`Open in ${editor.name}`}
                title={cwd}
                onClick={() => {
                  setFailed(false);
                  void openInExternalEditor(editor.id, cwd).catch(() =>
                    setFailed(true),
                  );
                }}
                className={ROW_CLASS}
              >
                <RowBody
                  icon={<Code className="size-4" strokeWidth={1.75} />}
                  label={`Open in ${editor.name}`}
                />
              </button>
            </li>
          ))}
        </ul>
        {failed ? (
          <p role="alert" className="px-1 pt-0.5 text-ui-xs text-content-muted">
            Couldn't open the editor
          </p>
        ) : null}
      </div>
    </LabeledSection>
  );
}

function ProjectActionDialog({
  cwd,
  initial,
  onClose,
}: {
  cwd: string;
  initial: ProjectAction | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [command, setCommand] = useState(initial?.command ?? "");
  const [icon, setIcon] = useState<ProjectActionIcon>(initial?.icon ?? "play");
  const [error, setError] = useState<"name" | "command" | "count" | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  function save() {
    // Store the same collapsed form the validator accepts: embedded
    // newlines would execute line-by-line once written to the terminal.
    const action: ProjectAction = {
      id: initial?.id ?? crypto.randomUUID(),
      name: normalizeProjectActionName(name),
      command: command.trim().replace(/\s+/g, " "),
      icon,
    };
    const invalid = validateProjectAction(action);
    if (invalid === "name" || invalid === "command" || invalid === "count") {
      setError(invalid);
      return;
    }
    if (projectActionCapReached(cwd)) {
      setError("count");
      return;
    }
    upsertProjectAction(cwd, action);
    onClose();
  }

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={initial ? "Edit action" : "Add action"}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[24%] flex w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base p-4 shadow-xl dark:bg-surface"
      >
        <h2 className="text-[13px] font-medium leading-tight text-content">
          {initial ? "Edit action" : "Add action"}
        </h2>
        <label className="flex flex-col gap-1">
          <span className="text-ui-xs text-content-muted">Name</span>
          <input
            ref={nameRef}
            value={name}
            maxLength={PROJECT_ACTION_NAME_MAX_LENGTH}
            placeholder="Dev server"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
            }}
            className="rounded-md border border-stroke bg-transparent px-2 py-1.5 text-[12.5px] text-content placeholder:text-content-muted focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ui-xs text-content-muted">Command</span>
          <textarea
            value={command}
            rows={2}
            maxLength={PROJECT_ACTION_COMMAND_MAX_LENGTH}
            placeholder="npm run dev"
            onChange={(event) => {
              setCommand(event.target.value);
              setError(null);
            }}
            className="resize-y rounded-md border border-stroke bg-transparent px-2 py-1.5 font-mono text-ui-sm text-content placeholder:text-content-muted focus:outline-none"
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-ui-xs text-content-muted">Icon</span>
          <div className="flex gap-1" role="radiogroup" aria-label="Action icon">
            {PROJECT_ACTION_ICONS.map((id) => {
              const Icon = ACTION_ICONS[id];
              const selected = icon === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`Icon ${id}`}
                  onClick={() => setIcon(id)}
                  className={`grid size-7 place-items-center rounded-md border ${
                    selected
                      ? "border-content/50 bg-selection text-content"
                      : "border-stroke text-content/50 hover:text-content"
                  }`}
                >
                  <Icon className="size-3.5" strokeWidth={1.75} />
                </button>
              );
            })}
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-ui-sm text-state-danger">
            {error === "name"
              ? "Give the action a name."
              : error === "count"
                ? "This project already has 20 actions — remove one first."
                : "Give the action a command."}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          {initial ? (
            <button
              type="button"
              onClick={() => {
                deleteProjectAction(cwd, initial.id);
                onClose();
              }}
              className="rounded-md px-2 py-1.5 text-ui-sm text-state-danger hover:bg-state-danger/15"
            >
              Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-ui-sm text-content/70 hover:bg-content/8 hover:text-content"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              className="rounded-md bg-selection px-3 py-1.5 text-ui-sm font-medium text-content hover:bg-content/15"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const NOTE_SAVE_DELAY_MS = 600;
const SAVE_LABELS = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Couldn't save",
} as const;

type NoteSaveStatus = keyof typeof SAVE_LABELS;

function NotesSection({
  label,
  sessionId,
}: {
  label: string;
  sessionId: string | null;
}) {
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<NoteSaveStatus>("idle");
  const sessionIdRef = useRef(sessionId);
  const pending = useRef<{ sessionId: string; body: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  sessionIdRef.current = sessionId;

  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const job = pending.current;
    pending.current = null;
    if (!job) return;
    setStatus("saving");
    saveSessionNote(job.sessionId, job.body)
      .then(() => {
        if (sessionIdRef.current === job.sessionId) setStatus("saved");
      })
      .catch(() => {
        if (sessionIdRef.current === job.sessionId) setStatus("error");
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBody("");
    setStatus("idle");
    if (!sessionId) return () => void (cancelled = true);
    loadSessionNote(sessionId)
      .then((note) => {
        if (!cancelled) setBody(note?.body ?? "");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Switching threads or closing the panel must not drop the last keystrokes.
  useEffect(() => () => flush(), [flush, sessionId]);

  function update(next: string) {
    setBody(next);
    setStatus("idle");
    if (!sessionId) return;
    pending.current = { sessionId, body: next };
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, NOTE_SAVE_DELAY_MS);
  }

  if (!sessionId) {
    return (
      <CollapsibleSection label={label}>
        <p className="px-2 py-0.5 text-ui-sm text-content-muted">
          No session selected
        </p>
      </CollapsibleSection>
    );
  }

  return (
    <CollapsibleSection label={label}>
      <div className="flex flex-col">
        <textarea
          aria-label="Session notes"
          value={body}
          maxLength={SESSION_NOTE_MAX_LENGTH}
          placeholder="Jot a note for this thread"
          onChange={(event) => update(event.target.value)}
          onBlur={flush}
          className="min-h-24 w-full resize-y bg-transparent px-2 pb-1 text-ui-sm leading-relaxed text-content placeholder:text-content-muted focus:outline-none"
        />
        <p
          role="status"
          className="min-h-4 px-2 pb-1.5 text-ui-xs leading-none text-content-muted"
        >
          {SAVE_LABELS[status]}
        </p>
      </div>
    </CollapsibleSection>
  );
}

function InstructionsSection({
  label,
  cwd,
}: {
  label: string;
  cwd: string;
}) {
  const text = useSyncExternalStore(
    subscribeProjectInstructions,
    () => loadProjectInstructions(cwd),
    () => "",
  );
  const count = [...text].length;

  return (
    <CollapsibleSection label={label}>
      <div className="flex flex-col">
        <textarea
          aria-label="Project instructions"
          value={text}
          maxLength={PROJECT_INSTRUCTIONS_MAX_LENGTH}
          placeholder="Instructions for every thread in this project"
          onChange={(event) => saveProjectInstructions(cwd, event.target.value)}
          className="min-h-24 w-full resize-y bg-transparent px-2 pb-1 text-ui-sm leading-relaxed text-content placeholder:text-content-muted focus:outline-none"
        />
        <p className="min-h-4 px-2 pb-1.5 text-ui-xs leading-none text-content-muted">
          {count}/{PROJECT_INSTRUCTIONS_MAX_LENGTH}
        </p>
      </div>
    </CollapsibleSection>
  );
}

function RecapSection({
  label,
  sessionId,
}: {
  label: string;
  sessionId: string | null;
}) {
  const recap = useThreadRecapView(sessionId);
  useEffect(() => {
    if (!sessionId) return;
    registerRecapSurface(sessionId);
    return () => unregisterRecapSurface(sessionId);
  }, [sessionId]);
  if (!sessionId) return null;
  if (!recap.text && recap.status === "pending") {
    return (
      <CollapsibleSection label={label}>
        <p
          role="status"
          className="animate-pulse px-2 pb-1 text-ui-sm text-content-muted"
        >
          Writing recap…
        </p>
      </CollapsibleSection>
    );
  }
  if (!recap.text) {
    if (recap.status !== "error") return null;
    return (
      <CollapsibleSection label={label}>
        <p className="px-2 py-0.5 text-ui-sm text-content-muted">
          Couldn't write a recap
        </p>
      </CollapsibleSection>
    );
  }
  return (
    <CollapsibleSection label={label}>
      <div className="px-2 pb-1">
        <p className="text-ui-sm leading-relaxed text-content/75">
          {recap.text}
        </p>
        {recap.status === "error" ? (
          <p
            role="status"
            className="pt-1 text-ui-xs leading-none text-content-muted"
          >
            Couldn't refresh the recap
          </p>
        ) : null}
      </div>
    </CollapsibleSection>
  );
}

function PinnedSection({
  label,
  sessionId,
}: {
  label: string;
  sessionId: string | null;
}) {
  const pins = usePinnedMessages(sessionId);
  const [renaming, setRenaming] = useState<{
    messageId: string;
    value: string;
  } | null>(null);
  const [error, setError] = useState(false);

  if (!sessionId) return null;
  if (pins.length === 0) return null;
  const activeSessionId = sessionId;

  function updateDone(row: PinnedMessage) {
    setError(false);
    setPinnedMessageDone(
      activeSessionId,
      row.messageId,
      !row.done,
    ).catch(() => setError(true));
  }

  function beginRename(row: PinnedMessage) {
    setError(false);
    setRenaming({ messageId: row.messageId, value: row.label });
  }

  function commitRename(row: PinnedMessage) {
    if (!renaming || renaming.messageId !== row.messageId) return;
    const label = renaming.value.trim();
    setRenaming(null);
    if (!label || label === row.label) return;
    setPinnedMessageLabel(activeSessionId, row.messageId, label).catch(() =>
      setError(true),
    );
  }

  function remove(row: PinnedMessage) {
    setError(false);
    unpinMessage(activeSessionId, row.messageId).catch(() => setError(true));
  }

  return (
    <CollapsibleSection label={label}>
      <ul className="flex flex-col gap-0.5 px-1 pb-1">
        {pins.map((row) => {
        const rename = renaming?.messageId === row.messageId ? renaming : null;
        return (
          <li
            key={row.messageId}
            className="group flex min-w-0 items-center gap-1"
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={row.done}
              aria-label={
                row.done
                  ? `Mark not done: ${row.label}`
                  : `Mark done: ${row.label}`
              }
              onClick={() => updateDone(row)}
              className={`grid size-3.5 shrink-0 place-items-center rounded-[3px] border ${
                row.done
                  ? "border-content/60 bg-content/60 text-surface"
                  : "border-content/25 text-transparent hover:border-content/40"
              }`}
            >
              <Check className="size-2.5" strokeWidth={2} />
            </button>
            {rename ? (
              <input
                autoFocus
                aria-label="Pinned message label"
                maxLength={PINNED_LABEL_MAX_LENGTH}
                value={rename.value}
                onChange={(event) =>
                  setRenaming({
                    messageId: row.messageId,
                    value: event.target.value,
                  })
                }
                onBlur={() => commitRename(row)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitRename(row);
                  if (event.key === "Escape") setRenaming(null);
                }}
                className="min-w-0 flex-1 rounded bg-content/8 px-1 py-0.5 text-ui-sm text-content focus:outline-none"
              />
            ) : (
              <button
                type="button"
                aria-label={`Show pinned message: ${row.label}`}
                title={row.label}
                onClick={() =>
                  requestTranscriptJump(activeSessionId, row.messageId)
                }
                className={`min-w-0 flex-1 truncate text-left text-ui-sm ${
                  row.done
                    ? "text-content-muted line-through"
                    : "text-content/75 hover:text-content"
                }`}
              >
                {row.label}
              </button>
            )}
            <button
              type="button"
              aria-label={`Rename pinned message: ${row.label}`}
              title="Rename"
              onClick={() => beginRename(row)}
              className="rounded p-0.5 text-content/30 opacity-0 hover:bg-content/8 hover:text-content/70 group-hover:opacity-100 focus:opacity-100"
            >
              <Pencil className="size-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={`Unpin message: ${row.label}`}
              title="Unpin"
              onClick={() => remove(row)}
              className="rounded p-0.5 text-content/30 opacity-0 hover:bg-content/8 hover:text-content/70 group-hover:opacity-100 focus:opacity-100"
            >
              <X className="size-3" strokeWidth={1.75} />
            </button>
          </li>
        );
      })}
      {error ? (
        <li role="alert" className="px-1 pt-0.5 text-ui-xs text-content-muted">
          Couldn't update pins
        </li>
      ) : null}
      </ul>
    </CollapsibleSection>
  );
}

function DiffNumbers({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  if (additions <= 0 && deletions <= 0) {
    return <span className="text-content-muted">None</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-ui-xs tabular-nums">
      {additions > 0 ? (
        <span className="text-diff-add-fg">+{additions}</span>
      ) : null}
      {deletions > 0 ? (
        <span className="text-diff-del-fg">-{deletions}</span>
      ) : null}
    </span>
  );
}
