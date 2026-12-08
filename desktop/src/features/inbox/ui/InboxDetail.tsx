import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  GitCompare,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Inbox,
  LoaderCircle,
  MessageMultiple,
  MessageSquare,
} from "../../../shared/ui/icons";
import { useEffect, useRef, useState } from "react";
import { useGithubPrChecks } from "../hooks/useGithubPrChecks";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { summarizePrChecks } from "../model/githubPrChecks";
import { copyText } from "../../../platform/tauri/clipboard";
import { playCue } from "../../settings/model/sounds";
import { sameProjectPath } from "../../projects/model/recents";
import { projectName } from "../../../shared/lib/paths";
import { sessionDisplayTitle } from "../../sessions/model/session";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { Popover } from "../../../shared/ui/Popover";
import {
  githubPrAction,
  githubReviewDecisionLabel,
  githubWorkItemComment,
  githubWorkItemDetails,
  githubWorkItemThread,
  githubPrDiff,
  peekGithubPrDiff,
  peekGithubWorkItemDetails,
  peekGithubWorkItemThread,
  GITHUB_WORK_ITEM_FRESH_MS,
  gitlabAttentionLabel,
  inboxItemKey,
  inboxItemRef,
  inboxItemStatus,
  inboxPersonAvatarUrl,
  formatRelativeTime,
  type GithubPrAction,
  type GithubPrDiff,
  type GithubWorkItemDetails,
  type GithubWorkItemThread,
  type InboxItem,
} from "../model/githubTasks";
import {
  azureDevOpsMrDiff,
  azureDevOpsWorkItemComment,
  azureDevOpsWorkItemDetails,
  azureDevOpsWorkItemThread,
  peekAzureDevOpsMrDiff,
  peekAzureDevOpsWorkItemDetails,
  peekAzureDevOpsWorkItemThread,
  type AzureDevOpsWorkItemThread,
} from "../model/azureDevOps";
import {
  gitlabMrDiff,
  gitlabWorkItemComment,
  gitlabWorkItemDetails,
  gitlabWorkItemThread,
  peekGitlabMrDiff,
  peekGitlabWorkItemDetails,
  peekGitlabWorkItemThread,
  type GitlabWorkItemThread,
} from "../model/gitlab";
import {
  jiraIssueComment,
  jiraIssueDetails,
  jiraIssueThread,
  peekJiraIssueDetails,
  peekJiraIssueThread,
  type JiraIssueThread,
} from "../model/jira";
import {
  linearIssueComment,
  linearIssueDetails,
  linearIssueThread,
  peekLinearIssueDetails,
  peekLinearIssueThread,
  type LinearIssueThread,
} from "../model/linear";
import {
  InboxCommentForm,
  InboxComments,
  type InboxReplyTarget,
} from "./InboxComments";
import { InboxPrDiff } from "./InboxPrDiff";
import {
  InboxDescriptionSummary,
  InboxPrChangesGlance,
} from "./InboxPrOverview";
import { InboxPrChecks, PrChecksTab } from "./InboxPrChecks";
import { InboxProviderMark } from "./InboxProviderMark";
import {
  ACTION_FILLED,
  ACTION_GHOST,
  ACTION_OUTLINE,
  ACTION_PANEL_HEADER,
  InboxLabel,
  InboxProjectMark,
  inboxShowsFullFileDiff,
  inboxStatusMark,
  type CiRepairProps,
  type InboxProjectOption,
} from "./InboxShared";

function InboxDetailTab({
  label,
  count,
  selected,
  onSelect,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={`relative flex h-6.5 items-center rounded-sm px-3 text-[12px] font-medium leading-none focus-visible:outline-2 focus-visible:outline-ring ${
        selected
          ? "bg-content/[.045] text-content shadow-raised"
          : "text-content-muted hover:text-content"
      }`}
    >
      {label}
      {count ? (
        <span className="ml-1.5 rounded-full bg-content/10 px-1.5 py-0.5 text-[10px] tabular-nums text-content/60">
          {count}
        </span>
      ) : null}
    </button>
  );
}
export function InboxDetailBody({
  item,
  cwd,
  projects,
  revision = 0,
  relatedSessions,
  onDiscuss,
  onStart,
  repairSessions,
  onRepairChecks,
  onOpenSession,
  onItemChange,
}: {
  item: InboxItem | null;
  cwd: string;
  projects: InboxProjectOption[];
  revision?: number;
  relatedSessions: readonly SessionSummary[];
  onDiscuss?: () => void;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
  repairSessions?: CiRepairProps["repairSessions"];
  onRepairChecks?: CiRepairProps["onRepairChecks"];
  onOpenSession?: (sessionId: string) => void | Promise<void>;
  onItemChange?: (item: InboxItem) => void;
}) {
  if (!item) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <Inbox className="mb-3 size-6 text-content/30" strokeWidth={1.75} />
        <p className="text-[13px] text-content-muted">Select an inbox item</p>
      </div>
    );
  }
  return (
    <InboxDetail
      key={inboxItemKey(item)}
      item={item}
      cwd={cwd}
      projects={projects}
      revision={revision}
      relatedSessions={relatedSessions}
      onDiscuss={onDiscuss}
      onStart={onStart}
      repairSessions={repairSessions}
      onRepairChecks={onRepairChecks}
      onOpenSession={onOpenSession}
      onItemChange={onItemChange}
    />
  );
}
type GithubPrMergeAction = Extract<
  GithubPrAction,
  "merge" | "squash" | "rebase"
>;

const GITHUB_PR_MERGE_OPTIONS: Array<{
  action: GithubPrMergeAction;
  label: string;
  description: string;
}> = [
  {
    action: "merge",
    label: "Create a merge commit",
    description: "Add every commit to the base branch.",
  },
  {
    action: "squash",
    label: "Squash and merge",
    description: "Combine the commits into one.",
  },
  {
    action: "rebase",
    label: "Rebase and merge",
    description: "Add the commits without a merge commit.",
  },
];

const PR_ACTION_PRESS =
  "transition-[background-color,color,border-color,transform] duration-[120ms] ease-[var(--motion-ease-out)] active:scale-[0.97] motion-reduce:transition-none";

function githubPrActionCopy(
  action: GithubPrAction,
  baseRef: string,
  headRef: string,
): { title: string; detail: string; confirm: string; progress: string } {
  const source = headRef ? `“${headRef}”` : "this branch";
  const destination = baseRef ? `“${baseRef}”` : "the base branch";
  switch (action) {
    case "merge":
      return {
        title: "Merge this pull request?",
        detail: `Every commit from ${source} will be added to ${destination} with a merge commit.`,
        confirm: "Merge pull request",
        progress: "Merging…",
      };
    case "squash":
      return {
        title: "Squash and merge?",
        detail: `The commits from ${source} will be combined into one commit on ${destination}.`,
        confirm: "Squash and merge",
        progress: "Merging…",
      };
    case "rebase":
      return {
        title: "Rebase and merge?",
        detail: `The commits from ${source} will be rebased individually onto ${destination}.`,
        confirm: "Rebase and merge",
        progress: "Merging…",
      };
    case "draft":
      return {
        title: "Convert to draft?",
        detail:
          "Reviewers will see that this pull request is not ready to merge.",
        confirm: "Convert to draft",
        progress: "Converting…",
      };
    case "ready":
      return {
        title: "Mark as ready for review?",
        detail:
          "Reviewers will see that this pull request is ready for feedback.",
        confirm: "Ready for review",
        progress: "Updating…",
      };
    case "close":
      return {
        title: "Close this pull request?",
        detail:
          "The pull request will close without merging. You can reopen it later.",
        confirm: "Close pull request",
        progress: "Closing…",
      };
    case "reopen":
      return {
        title: "Reopen this pull request?",
        detail: "The pull request will return to the open state.",
        confirm: "Reopen pull request",
        progress: "Reopening…",
      };
  }
}
export function GithubPrActions({
  item,
  baseRef,
  headRef,
  onChange,
}: {
  item: InboxItem;
  baseRef: string;
  headRef: string;
  onChange?: (item: InboxItem) => void;
}) {
  const mergeGroup = useRef<HTMLDivElement>(null);
  const [mergeAction, setMergeAction] = useState<GithubPrMergeAction>("merge");
  const [mergeMenuOpen, setMergeMenuOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    action: GithubPrAction;
    anchor: HTMLElement;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const state = item.state.trim().toLowerCase();
  const selectedMerge =
    GITHUB_PR_MERGE_OPTIONS.find((option) => option.action === mergeAction) ??
    GITHUB_PR_MERGE_OPTIONS[0];

  const askToRun = (action: GithubPrAction, anchor: HTMLElement) => {
    setMergeMenuOpen(false);
    setActionError(null);
    setNotice(null);
    setConfirmation({ action, anchor });
  };

  const dismissConfirmation = () => {
    if (busy) return;
    setConfirmation(null);
    setActionError(null);
  };

  const runAction = async () => {
    if (!confirmation || busy) return;
    const action = confirmation.action;
    setBusy(true);
    setActionError(null);
    try {
      const result = await githubPrAction(
        item.projectPath,
        item.repo,
        item.number,
        action,
      );
      setConfirmation(null);
      const merging =
        action === "merge" || action === "squash" || action === "rebase";
      const says: string[] = [];
      if (merging && result.outcome === "merged") says.push("Merged.");
      if (result.outcome === "enqueued")
        says.push("Queued for merging. GitHub merges it when the queue allows.");
      // The action landed; only the fresh state is missing. Saying so keeps a
      // merge from being retried because a later read was refused.
      if (result.warning)
        says.push(`${result.warning} Refresh to see its new state.`);
      setNotice(says.length ? says.join(" ") : null);
      if (result.item) {
        onChange?.({
          ...item,
          ...result.item,
          projectPath: item.projectPath,
          provider: "github",
        });
      }
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmCopy = confirmation
    ? githubPrActionCopy(confirmation.action, baseRef, headRef)
    : null;
  const stateButton = `${ACTION_OUTLINE} ${PR_ACTION_PRESS} disabled:cursor-default disabled:opacity-40`;

  return (
    <>
      {state === "open" && !item.draft ? (
        <div
          ref={mergeGroup}
          role="group"
          aria-label="Merge pull request"
          className="inline-flex h-7 overflow-hidden rounded-md bg-content text-background-base"
        >
          <button
            type="button"
            disabled={busy}
            onClick={(event) => askToRun(mergeAction, event.currentTarget)}
            className={`inline-flex items-center gap-1.5 px-3 text-[12px] font-medium hover:bg-background-base/10 disabled:cursor-default disabled:opacity-40 ${PR_ACTION_PRESS}`}
          >
            <GitMerge className="size-3.5" strokeWidth={1.75} />
            {selectedMerge?.action === "merge"
              ? "Merge pull request"
              : selectedMerge?.label}
          </button>
          <button
            type="button"
            title="Merge options"
            aria-label="Merge options"
            aria-haspopup="menu"
            aria-expanded={mergeMenuOpen}
            disabled={busy}
            onClick={() => setMergeMenuOpen((open) => !open)}
            className={`grid w-7 place-items-center border-l border-background-base/20 hover:bg-background-base/10 disabled:cursor-default disabled:opacity-40 ${PR_ACTION_PRESS}`}
          >
            <ChevronDown className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      {state === "open" && item.draft ? (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => askToRun("ready", event.currentTarget)}
          className={stateButton}
        >
          <GitPullRequest className="size-3.5" strokeWidth={1.75} />
          Ready for review
        </button>
      ) : null}
      {state === "open" && !item.draft ? (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => askToRun("draft", event.currentTarget)}
          className={stateButton}
        >
          <GitPullRequestDraft className="size-3.5" strokeWidth={1.75} />
          Convert to draft
        </button>
      ) : null}
      {state === "open" ? (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => askToRun("close", event.currentTarget)}
          className={`${stateButton} hover:text-state-danger`}
        >
          <GitPullRequestClosed className="size-3.5" strokeWidth={1.75} />
          Close pull request
        </button>
      ) : null}
      {state === "closed" ? (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => askToRun("reopen", event.currentTarget)}
          className={stateButton}
        >
          <GitPullRequest className="size-3.5" strokeWidth={1.75} />
          Reopen pull request
        </button>
      ) : null}
      {notice ? (
        <span role="status" className="text-[11px] text-content-muted">
          {notice}
        </span>
      ) : null}
      {mergeMenuOpen && state === "open" && !item.draft ? (
        <Popover
          anchor={mergeGroup}
          gap={4}
          width={260}
          autoFocus
          onDismiss={() => setMergeMenuOpen(false)}
          role="menu"
          tabIndex={-1}
          aria-label="Merge method"
          className="p-1"
        >
          {GITHUB_PR_MERGE_OPTIONS.map((option) => (
            <button
              key={option.action}
              type="button"
              role="menuitemradio"
              aria-checked={option.action === mergeAction}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setMergeAction(option.action);
                setMergeMenuOpen(false);
              }}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left hover:bg-content/8 ${
                option.action === mergeAction
                  ? "bg-selection text-content"
                  : "text-content/75"
              }`}
            >
              <span
                aria-hidden
                className={`mt-1 size-1.5 shrink-0 rounded-full ${
                  option.action === mergeAction
                    ? "bg-state-done"
                    : "bg-content/20"
                }`}
              />
              <span className="min-w-0">
                <span className="block text-[12px] font-medium leading-tight">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-content-muted">
                  {option.description}
                </span>
              </span>
            </button>
          ))}
        </Popover>
      ) : null}
      {confirmation && confirmCopy ? (
        <Popover
          anchor={confirmation.anchor}
          gap={5}
          width={320}
          autoFocus
          onDismiss={busy ? undefined : dismissConfirmation}
          role="dialog"
          tabIndex={-1}
          aria-label={confirmCopy.title}
          className="p-3"
        >
          <div className="flex flex-col gap-1">
            <h2 className="text-[13px] font-medium text-content">
              {confirmCopy.title}
            </h2>
            <p className="text-[12px] leading-snug text-content-muted">
              {confirmCopy.detail}
            </p>
          </div>
          {actionError ? (
            <p
              role="alert"
              className="mt-2 break-words text-[11px] leading-snug text-state-danger"
            >
              {actionError}
            </p>
          ) : null}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={dismissConfirmation}
              className={`h-7 rounded-md px-3 text-[12px] text-content/65 hover:bg-content/8 hover:text-content disabled:cursor-default disabled:opacity-40 ${PR_ACTION_PRESS}`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction()}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium disabled:cursor-default disabled:opacity-60 ${
                confirmation.action === "close"
                  ? "bg-state-danger/20 text-state-danger hover:bg-state-danger/30"
                  : confirmation.action === "merge" ||
                      confirmation.action === "squash" ||
                      confirmation.action === "rebase"
                    ? "bg-state-done/20 text-state-done hover:bg-state-done/30 dark:text-state-done"
                    : "bg-content text-background-base hover:bg-content/80"
              } ${PR_ACTION_PRESS}`}
            >
              {busy ? (
                <LoaderCircle
                  className="size-3.5 animate-spin"
                  strokeWidth={1.75}
                />
              ) : null}
              {busy ? confirmCopy.progress : confirmCopy.confirm}
            </button>
          </div>
        </Popover>
      ) : null}
    </>
  );
}
export function InboxDetail({
  item,
  cwd,
  projects,
  revision,
  relatedSessions,
  mode = "inbox",
  visible = true,
  onDiscuss,
  onStart,
  repairSessions,
  onRepairChecks,
  onOpenSession,
  onItemChange,
}: {
  item: InboxItem;
  cwd: string;
  projects: InboxProjectOption[];
  revision: number;
  relatedSessions: readonly SessionSummary[];
  mode?: "inbox" | "panel";
  visible?: boolean;
  onDiscuss?: () => void;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
  repairSessions?: CiRepairProps["repairSessions"];
  onRepairChecks?: CiRepairProps["onRepairChecks"];
  onOpenSession?: (sessionId: string) => void | Promise<void>;
  onItemChange?: (item: InboxItem) => void;
}) {
  const detailLock = useLockOverscroll<HTMLDivElement>();
  const panel = mode === "panel";
  const linear = item.provider === "linear";
  const jira = item.provider === "jira";
  const tracker = linear || jira;
  const jiraKey = jira ? (item.identifier ?? "") : "";
  const gitlab = item.provider === "gitlab";
  const azuredevops = item.provider === "azuredevops";
  const isPr = !tracker && item.kind === "pr";
  const githubKind =
    item.provider === "github" && (item.kind === "issue" || item.kind === "pr")
      ? item.kind
      : null;
  const externalActionLabel =
    item.kind === "pr"
      ? gitlab
        ? "Review on GitLab"
        : azuredevops
          ? "Review on ADO"
          : "Review on GitHub"
      : linear
        ? "Open in Linear"
        : jira
          ? "Open in Jira"
          : gitlab
            ? "Open on GitLab"
            : azuredevops
              ? "Open on ADO"
              : "Open on GitHub";
  const gitlabKind =
    gitlab && (item.kind === "issue" || item.kind === "pr") ? item.kind : null;
  const azureDevOpsKind =
    azuredevops && (item.kind === "issue" || item.kind === "pr")
      ? item.kind
      : null;
  const cached = linear
    ? peekLinearIssueDetails(item.id ?? "")
    : jira
      ? peekJiraIssueDetails(jiraKey)
      : gitlabKind
        ? peekGitlabWorkItemDetails(item.repo, gitlabKind, item.number)
        : azureDevOpsKind
          ? peekAzureDevOpsWorkItemDetails(
              item.repo,
              azureDevOpsKind,
              item.number,
            )
          : githubKind
            ? peekGithubWorkItemDetails(item.repo, githubKind, item.number)
            : null;
  const cachedDiff = isPr
    ? gitlab
      ? peekGitlabMrDiff(item.repo, item.number)
      : azuredevops
        ? peekAzureDevOpsMrDiff(item.repo, item.number)
        : peekGithubPrDiff(item.repo, item.number)
    : null;
  const cachedThread = linear
    ? peekLinearIssueThread(item.id ?? "")
    : jira
      ? peekJiraIssueThread(jiraKey)
      : gitlabKind
        ? peekGitlabWorkItemThread(item.repo, gitlabKind, item.number)
        : azureDevOpsKind
          ? peekAzureDevOpsWorkItemThread(
              item.repo,
              azureDevOpsKind,
              item.number,
            )
          : githubKind
            ? peekGithubWorkItemThread(item.repo, githubKind, item.number)
            : null;
  const [details, setDetails] = useState<GithubWorkItemDetails | null>(cached);
  const [loading, setLoading] = useState(cached == null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"summary" | "code" | "checks">("summary");
  const [diffMode, setDiffMode] = useState<"hunks" | "full">("hunks");
  // Reopening the side panel reuses recent GitHub data. Inbox keeps refetching
  // so its explicit refresh stays live.
  const panelMaxAge = panel ? GITHUB_WORK_ITEM_FRESH_MS : undefined;
  const [diffFocusPath, setDiffFocusPath] = useState<string | undefined>();
  // The panel summary lists changed files, so it shares the Code tab's fetch.
  const diffWanted = tab === "code" || (panel && tab === "summary");
  const fullFile = inboxShowsFullFileDiff(item) && diffMode === "full";
  const [prDiff, setPrDiff] = useState<GithubPrDiff | null>(cachedDiff);
  const [diffLoading, setDiffLoading] = useState(isPr && cachedDiff == null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [thread, setThread] = useState<
    | GithubWorkItemThread
    | LinearIssueThread
    | JiraIssueThread
    | GitlabWorkItemThread
    | AzureDevOpsWorkItemThread
    | null
  >(cachedThread);
  const [threadLoading, setThreadLoading] = useState(cachedThread == null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<InboxReplyTarget | null>(null);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const defaultProject =
    projects.find((project) => sameProjectPath(project.path, cwd))?.path ??
    projects[0]?.path ??
    cwd;
  const [startProject, setStartProject] = useState(defaultProject);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const chooseStartProject =
    tracker || ((gitlab || azuredevops) && !item.projectPath);
  const status = tracker
    ? item.state || inboxItemStatus(item)
    : inboxItemStatus(item);
  const statusMark = inboxStatusMark(item);

  const source = tracker
    ? item.teamName || item.repo
    : item.repo || projectName(item.projectPath);
  const attentionLabel =
    gitlab || azuredevops
      ? gitlabAttentionLabel(item.attentionReason ?? "")
      : "";
  const markdownCwd = chooseStartProject
    ? startProject || cwd
    : item.projectPath || cwd;
  const authorName = details?.author?.trim() ?? "";
  const extraAssignees = item.assignees.filter(
    (person) =>
      !authorName ||
      person.login.trim().toLowerCase() !== authorName.toLowerCase(),
  );
  const showAssignment =
    extraAssignees.length > 0 || item.assignees.length === 0;
  const reviewDecision =
    details?.reviewDecision?.trim() || thread?.reviewDecision?.trim() || "";
  const reviewLabel = githubReviewDecisionLabel(reviewDecision);
  const reviewClass =
    reviewDecision.toUpperCase() === "APPROVED"
      ? "text-state-done/90"
      : reviewDecision.toUpperCase() === "CHANGES_REQUESTED"
        ? "text-state-danger/90"
        : "text-content-muted";
  const baseRef =
    details?.baseRefName?.trim() || thread?.baseRefName?.trim() || "";
  const headRef =
    details?.headRefName?.trim() || thread?.headRefName?.trim() || "";

  // Checks load as soon as a GitHub PR is open, whatever tab is active. The
  // panel passes revision 0, so its loads ride on mount and the identity key.
  const prChecksEnabled = githubKind === "pr";
  const prChecksView = useGithubPrChecks({
    cwd: item.projectPath || cwd,
    repo: item.repo,
    number: item.number,
    enabled: prChecksEnabled,
    open: isPr && item.state.trim().toLowerCase() === "open",
    poll: visible && tab === "checks",
    revision,
  });
  const prChecksOverall = prChecksEnabled
    ? summarizePrChecks({
        loading: prChecksView.loading,
        error: prChecksView.error,
        checks: prChecksView.checks?.checks ?? null,
      })
    : null;

  useEffect(() => {
    let cancelled = false;
    const cachedDetails = linear
      ? peekLinearIssueDetails(item.id ?? "")
      : jira
        ? peekJiraIssueDetails(jiraKey)
        : gitlabKind
          ? peekGitlabWorkItemDetails(item.repo, gitlabKind, item.number)
          : azureDevOpsKind
            ? peekAzureDevOpsWorkItemDetails(
                item.repo,
                azureDevOpsKind,
                item.number,
              )
            : githubKind
              ? peekGithubWorkItemDetails(item.repo, githubKind, item.number)
              : null;
    if (cachedDetails) {
      setDetails(cachedDetails);
      setLoading(false);
      setError(null);
    } else {
      setLoading(true);
      setError(null);
      setDetails(null);
    }
    const pending = linear
      ? item.id
        ? linearIssueDetails(item.id)
        : Promise.reject(new Error("Missing Linear issue"))
      : jira
        ? jiraKey
          ? jiraIssueDetails(jiraKey)
          : Promise.reject(new Error("Missing Jira issue"))
        : gitlabKind
          ? gitlabWorkItemDetails(item.repo, gitlabKind, item.number)
          : azureDevOpsKind
            ? azureDevOpsWorkItemDetails(
                item.repo,
                azureDevOpsKind,
                item.number,
              )
            : githubKind
              ? githubWorkItemDetails(
                  item.projectPath,
                  item.repo,
                  githubKind,
                  item.number,
                  { maxAgeMs: panelMaxAge },
                )
              : Promise.reject(new Error("Unknown inbox item"));
    void pending
      .then((next) => {
        if (cancelled) return;
        setDetails(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (cachedDetails) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    azureDevOpsKind,
    githubKind,
    gitlabKind,
    item.id,
    item.number,
    item.projectPath,
    item.repo,
    jira,
    jiraKey,
    linear,
    panelMaxAge,
    revision,
  ]);

  useEffect(() => {
    let cancelled = false;
    if (linear) {
      const id = item.id ?? "";
      const cachedThread = peekLinearIssueThread(id);
      if (cachedThread) {
        setThread(cachedThread);
        setThreadLoading(false);
        setThreadError(null);
      } else {
        setThreadLoading(true);
        setThreadError(null);
        setThread(null);
      }
      void linearIssueThread(id)
        .then((next) => {
          if (cancelled) return;
          setThread(next);
          setThreadError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (cachedThread) return;
          setThreadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setThreadLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    if (jira) {
      const cachedThread = peekJiraIssueThread(jiraKey);
      if (cachedThread) {
        setThread(cachedThread);
        setThreadLoading(false);
        setThreadError(null);
      } else {
        setThreadLoading(true);
        setThreadError(null);
        setThread(null);
      }
      void jiraIssueThread(jiraKey)
        .then((next) => {
          if (cancelled) return;
          setThread(next);
          setThreadError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (cachedThread) return;
          setThreadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setThreadLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    if (gitlabKind) {
      const cachedThread = peekGitlabWorkItemThread(
        item.repo,
        gitlabKind,
        item.number,
      );
      if (cachedThread) {
        setThread(cachedThread);
        setThreadLoading(false);
        setThreadError(null);
      } else {
        setThreadLoading(true);
        setThreadError(null);
        setThread(null);
      }
      void gitlabWorkItemThread(item.repo, gitlabKind, item.number)
        .then((next) => {
          if (cancelled) return;
          setThread(next);
          setThreadError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (cachedThread) return;
          setThreadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setThreadLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    if (azureDevOpsKind) {
      const cachedThread = peekAzureDevOpsWorkItemThread(
        item.repo,
        azureDevOpsKind,
        item.number,
      );
      if (cachedThread) {
        setThread(cachedThread);
        setThreadLoading(false);
        setThreadError(null);
      } else {
        setThreadLoading(true);
        setThreadError(null);
        setThread(null);
      }
      void azureDevOpsWorkItemThread(item.repo, azureDevOpsKind, item.number)
        .then((next) => {
          if (cancelled) return;
          setThread(next);
          setThreadError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (cachedThread) return;
          setThreadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setThreadLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    if (!githubKind) return;
    const cachedThread = peekGithubWorkItemThread(
      item.repo,
      githubKind,
      item.number,
    );
    if (cachedThread) {
      setThread(cachedThread);
      setThreadLoading(false);
      setThreadError(null);
    } else {
      setThreadLoading(true);
      setThreadError(null);
      setThread(null);
    }
    void githubWorkItemThread(
      item.projectPath,
      item.repo,
      githubKind,
      item.number,
      { maxAgeMs: panelMaxAge },
    )
      .then((next) => {
        if (cancelled) return;
        setThread(next);
        setThreadError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (cachedThread) return;
        setThreadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setThreadLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    azureDevOpsKind,
    githubKind,
    gitlabKind,
    item.id,
    item.number,
    item.projectPath,
    item.repo,
    jira,
    jiraKey,
    linear,
    panelMaxAge,
    revision,
  ]);

  useEffect(() => {
    if (!isPr || !diffWanted) return;
    let cancelled = false;
    const cachedDiff = gitlab
      ? peekGitlabMrDiff(item.repo, item.number)
      : azuredevops
        ? peekAzureDevOpsMrDiff(item.repo, item.number)
        : peekGithubPrDiff(item.repo, item.number, fullFile);
    if (cachedDiff) {
      setPrDiff(cachedDiff);
      setDiffLoading(false);
      setDiffError(null);
    } else {
      setDiffLoading(true);
      setDiffError(null);
      setPrDiff(null);
    }
    const pending = gitlab
      ? gitlabMrDiff(item.repo, item.number)
      : azuredevops
        ? azureDevOpsMrDiff(item.repo, item.number)
        : githubPrDiff(item.projectPath, item.repo, item.number, {
            fullContext: fullFile,
            maxAgeMs: panelMaxAge,
          });
    void pending
      .then((next) => {
        if (cancelled) return;
        setPrDiff(next);
        setDiffError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (cachedDiff) return;
        setDiffError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    azuredevops,
    diffWanted,
    fullFile,
    gitlab,
    isPr,
    item.number,
    item.projectPath,
    item.repo,
    panelMaxAge,
    revision,
  ]);

  // The side panel reveals its overview in one piece rather than letting the
  // description, files and activity land and reshuffle one after another.
  const overviewSettling =
    panel && (loading || threadLoading || (isPr && diffLoading));

  const postComment = async (body: string) => {
    setPosting(true);
    setPostError(null);
    try {
      if (linear) {
        const id = item.id ?? "";
        await linearIssueComment(id, body, { parentId: replyTo?.id });
        setReplyTo(null);
        try {
          setThread(await linearIssueThread(id, { force: true }));
        } catch (err: unknown) {
          setPostError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (jira) {
        await jiraIssueComment({ id: item.id ?? "", key: jiraKey }, body);
        setReplyTo(null);
        try {
          setThread(await jiraIssueThread(jiraKey, { force: true }));
        } catch (err: unknown) {
          setPostError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (gitlabKind) {
        await gitlabWorkItemComment(item.repo, gitlabKind, item.number, body);
        setReplyTo(null);
        try {
          setThread(
            await gitlabWorkItemThread(item.repo, gitlabKind, item.number, {
              force: true,
            }),
          );
        } catch (err: unknown) {
          setPostError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (azureDevOpsKind) {
        await azureDevOpsWorkItemComment(
          item.repo,
          azureDevOpsKind,
          item.number,
          body,
        );
        setReplyTo(null);
        try {
          setThread(
            await azureDevOpsWorkItemThread(
              item.repo,
              azureDevOpsKind,
              item.number,
              {
                force: true,
              },
            ),
          );
        } catch (err: unknown) {
          setPostError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (!githubKind) throw new Error("Unknown inbox item");
      await githubWorkItemComment(
        item.projectPath,
        item.repo,
        githubKind,
        item.number,
        body,
        { inReplyTo: replyTo?.threadId },
      );
      setReplyTo(null);
      try {
        setThread(
          await githubWorkItemThread(
            item.projectPath,
            item.repo,
            githubKind,
            item.number,
            {
              force: true,
            },
          ),
        );
      } catch (err: unknown) {
        setPostError(err instanceof Error ? err.message : String(err));
      }
    } catch (err: unknown) {
      setPostError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setPosting(false);
    }
  };

  const identityRow = (
    <div
      data-inbox-detail-identity
      data-inbox-detail-fixed-header={panel ? "" : undefined}
      className={`flex min-w-0 items-center gap-2 text-[12px] text-content-muted ${
        panel ? "h-9 shrink-0 border-b border-stroke px-4 pr-[34px]" : ""
      }`}
    >
      <InboxProviderMark
        provider={item.provider}
        className="size-3.5 shrink-0"
      />
      <span className="shrink-0">
        {item.kind === "pr"
          ? gitlab
            ? "Merge request"
            : "Pull request"
          : "Issue"}
      </span>
      <span className="shrink-0 tabular-nums">{inboxItemRef(item)}</span>
      <span
        className={`flex shrink-0 items-center gap-1 ${statusMark.className}`}
      >
        <statusMark.Icon className="size-3.5" strokeWidth={1.75} />
        {status}
      </span>
      {attentionLabel ? (
        <span className="shrink-0 text-state-waiting-fg">{attentionLabel}</span>
      ) : null}
      {source ? <span className="min-w-0 truncate">{source}</span> : null}
      {panel ? (
        <button
          type="button"
          title={item.url ? externalActionLabel : "No link available"}
          aria-label={externalActionLabel}
          disabled={!item.url}
          onClick={() => void openUrl(item.url)}
          className={`${ACTION_PANEL_HEADER} ml-auto shrink-0 disabled:opacity-40`}
        >
          <ExternalLink className="size-3.5" strokeWidth={1.75} />
          <span className="@max-[420px]/linked:hidden">
            {externalActionLabel}
          </span>
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {panel ? identityRow : null}
      <div
        ref={panel ? detailLock : undefined}
        data-inbox-detail-scroll={panel ? "" : undefined}
        className={
          panel
            ? "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-none"
            : "contents"
        }
      >
        <div
          data-inbox-detail-header
          className={`relative border-b border-stroke ${
            panel ? "" : "z-10 shrink-0"
          }`}
        >
          <div
            className={`mx-auto flex w-full max-w-5xl flex-col ${
              panel ? "gap-2 px-4 pt-4" : "gap-2.5 px-8 pt-5"
            } ${isPr ? "" : panel ? "pb-4" : "pb-5"}`}
          >
            <header className={`flex flex-col ${panel ? "gap-2" : "gap-2.5"}`}>
              {panel ? null : identityRow}
              <h1
                title={item.title}
                className={`line-clamp-2 font-semibold leading-tight text-content ${
                  panel ? "text-[18px]" : "text-[20px]"
                }`}
              >
                {item.title}
              </h1>
              <div className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-[12px] text-content-muted">
                {authorName ? (
                  <InboxPerson
                    name={authorName}
                    avatarUrl={inboxPersonAvatarUrl(
                      item.provider,
                      authorName,
                      details?.authorAvatarUrl,
                    )}
                    size={16}
                  />
                ) : null}
                {showAssignment ? (
                  <>
                    {authorName ? <span aria-hidden>·</span> : null}
                    {extraAssignees.length > 0 ? (
                      <span className="flex min-w-0 items-center gap-2 overflow-hidden">
                        {extraAssignees.map((person) => (
                          <InboxPerson
                            key={person.login}
                            name={person.login}
                            avatarUrl={inboxPersonAvatarUrl(
                              item.provider,
                              person.login,
                              person.avatarUrl,
                            )}
                            size={16}
                          />
                        ))}
                      </span>
                    ) : (
                      <span>Unassigned</span>
                    )}
                  </>
                ) : null}
                {item.createdAt && formatRelativeTime(item.createdAt) ? (
                  <>
                    <span aria-hidden>·</span>
                    <time
                      dateTime={item.createdAt}
                      title={new Date(item.createdAt).toLocaleString()}
                    >
                      Created {formatRelativeTime(item.createdAt)}
                    </time>
                  </>
                ) : null}
                {formatRelativeTime(item.updatedAt) ? (
                  <>
                    <span aria-hidden>·</span>
                    <span>Updated {formatRelativeTime(item.updatedAt)}</span>
                  </>
                ) : null}
                {baseRef && headRef ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="inline-flex min-w-0 items-center gap-1">
                      <GitCompare
                        className="size-3 shrink-0"
                        strokeWidth={1.75}
                      />
                      <span className="min-w-0 truncate">
                        {baseRef} ← {headRef}
                      </span>
                      <CopyBranchNameButton branch={headRef} />
                    </span>
                  </>
                ) : null}
                {reviewLabel ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className={reviewClass}>{reviewLabel}</span>
                  </>
                ) : null}
              </div>
              {!panel && relatedSessions.length > 0 ? (
                <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                  <span className="mr-0.5 inline-flex shrink-0 items-center gap-1 text-[11px] text-content-muted">
                    <MessageMultiple className="size-3.5" strokeWidth={1.75} />
                    Related{" "}
                    {relatedSessions.length === 1 ? "thread" : "threads"}
                  </span>
                  {relatedSessions.map((session) => {
                    const title = sessionDisplayTitle(
                      session.title,
                      session.harness,
                    );
                    return (
                      <button
                        key={session.id}
                        type="button"
                        title={`Open thread: ${title}`}
                        onClick={() => void onOpenSession?.(session.id)}
                        className="inline-flex min-w-0 max-w-64 items-center gap-1 rounded-md bg-content/5 px-2 py-1 text-[11px] text-content/70 hover:bg-content/10 hover:text-content"
                      >
                        <span className="truncate">{title}</span>
                        {session.archived ? (
                          <span className="shrink-0 text-content-muted">
                            Archived
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {onStart && item.kind !== "pr" ? (
                  <>
                    <button
                      type="button"
                      disabled={
                        starting ||
                        (chooseStartProject &&
                          (projects.length === 0 ||
                            !startProject ||
                            loading ||
                            !!error))
                      }
                      onClick={() => {
                        if (starting) return;
                        setStarting(true);
                        setStartError(null);
                        const next = chooseStartProject
                          ? { ...item, projectPath: startProject }
                          : item;
                        void Promise.resolve(
                          onStart(next, tracker ? details?.body : undefined),
                        )
                          .catch((err: unknown) => {
                            setStartError(
                              err instanceof Error ? err.message : String(err),
                            );
                          })
                          .finally(() => setStarting(false));
                      }}
                      className={`${ACTION_FILLED} disabled:cursor-default disabled:opacity-40`}
                    >
                      {starting ? "Sending..." : "Send to agent"}
                    </button>
                    {chooseStartProject ? (
                      <InboxProjectPicker
                        projects={projects}
                        value={startProject}
                        onChange={setStartProject}
                      />
                    ) : null}
                  </>
                ) : null}
                {githubKind === "pr" ? (
                  <GithubPrActions
                    item={item}
                    baseRef={baseRef}
                    headRef={headRef}
                    onChange={onItemChange}
                  />
                ) : null}
                {onDiscuss ? (
                  <button
                    type="button"
                    onClick={onDiscuss}
                    className={ACTION_OUTLINE}
                  >
                    <MessageSquare className="size-3.5" strokeWidth={1.75} />{" "}
                    Ask
                  </button>
                ) : null}
                {panel ? null : (
                  <button
                    type="button"
                    title={item.url ? externalActionLabel : "No link available"}
                    disabled={!item.url}
                    onClick={() => void openUrl(item.url)}
                    className={`${ACTION_GHOST} disabled:opacity-40`}
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                    {externalActionLabel}
                  </button>
                )}
              </div>
              {startError ? (
                <p className="text-[12px] text-state-danger/90">{startError}</p>
              ) : null}
            </header>
            {isPr ? (
              <div className="flex h-9 items-center gap-4">
                <div
                  role="tablist"
                  aria-label={
                    gitlab ? "Merge request sections" : "Pull request sections"
                  }
                  className="inline-flex items-center gap-0.5 rounded-md bg-surface p-[3px]"
                >
                  <InboxDetailTab
                    label="Summary"
                    selected={tab === "summary"}
                    onSelect={() => setTab("summary")}
                  />
                  <InboxDetailTab
                    label="Code"
                    count={panel ? prDiff?.files.length : undefined}
                    selected={tab === "code"}
                    onSelect={() => {
                      setDiffFocusPath(undefined);
                      setTab("code");
                    }}
                  />
                  {prChecksOverall ? (
                    <PrChecksTab
                      overall={prChecksOverall}
                      selected={tab === "checks"}
                      onSelect={() => setTab("checks")}
                    />
                  ) : null}
                </div>
                {tab === "code" && inboxShowsFullFileDiff(item) ? (
                  <div
                    role="group"
                    aria-label="Diff context"
                    className="ml-auto flex items-center self-center rounded-md border border-content/10 bg-content/[0.03] p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={diffMode === "hunks"}
                      onClick={() => setDiffMode("hunks")}
                      className={`rounded px-2.5 py-1 text-[11px] leading-none ${
                        diffMode === "hunks"
                          ? "bg-selection text-content"
                          : "text-content-muted hover:text-content/70"
                      }`}
                    >
                      Hunks
                    </button>
                    <button
                      type="button"
                      aria-pressed={diffMode === "full"}
                      onClick={() => setDiffMode("full")}
                      className={`rounded px-2.5 py-1 text-[11px] leading-none ${
                        diffMode === "full"
                          ? "bg-selection text-content"
                          : "text-content-muted hover:text-content/70"
                      }`}
                    >
                      Full file
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div
          ref={panel ? undefined : detailLock}
          data-inbox-detail-scroll={panel ? undefined : ""}
          className={
            panel
              ? "min-w-0"
              : "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-none"
          }
        >
          <div
            className={`mx-auto flex w-full max-w-5xl flex-col ${
              panel ? "gap-6 px-4 py-5" : "gap-5 px-8 py-5"
            }`}
          >
            {item.labels.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {item.labels.map((label) => (
                  <InboxLabel key={label.name} label={label} />
                ))}
              </div>
            ) : null}
            {isPr && tab === "code" ? (
              diffLoading ? (
                <div className="flex justify-center py-10 text-content/40">
                  <LoaderCircle
                    className="size-4 animate-spin"
                    strokeWidth={1.75}
                  />
                </div>
              ) : diffError ? (
                <p className="text-[13px] text-content-muted">{diffError}</p>
              ) : prDiff ? (
                <InboxPrDiff
                  key={`${item.projectPath}:${item.number}:${revision}:${diffMode}`}
                  diff={prDiff}
                  fullFile={fullFile}
                  focusPath={diffFocusPath}
                />
              ) : (
                <p className="text-[13px] text-content-muted">No file changes</p>
              )
            ) : isPr && tab === "checks" ? (
              <InboxPrChecks
                view={prChecksView}
                onRefresh={prChecksView.refresh}
                cwd={item.projectPath || cwd}
                repo={item.repo}
                repair={
                  onRepairChecks &&
                  item.provider === "github" &&
                  item.projectPath
                    ? {
                        number: item.number,
                        onOpenSession,
                        sessions: (repairSessions ?? []).filter(
                          (session) =>
                            !session.archived &&
                            !session.orchestrationLeadId &&
                            sameProjectPath(session.cwd, item.projectPath),
                        ),
                        onStart: (request, sessionId) =>
                          onRepairChecks(item, request, sessionId),
                      }
                    : undefined
                }
              />
            ) : loading || overviewSettling ? (
              <div className="flex justify-center py-10 text-content/40">
                <LoaderCircle
                  className="size-4 animate-spin"
                  strokeWidth={1.75}
                />
              </div>
            ) : error ? (
              <p className="text-[13px] text-content-muted">{error}</p>
            ) : (
              <>
                {panel ? (
                  <InboxDescriptionSummary
                    body={details?.body ?? ""}
                    cwd={markdownCwd}
                  />
                ) : details?.body.trim() ? (
                  <AgentMarkdown
                    text={details.body}
                    cwd={markdownCwd}
                    allowRemoteMedia
                  />
                ) : (
                  <p className="text-[13px] text-content-muted">No description</p>
                )}
                {panel && isPr ? (
                  <InboxPrChangesGlance
                    diff={prDiff}
                    loading={diffLoading}
                    error={diffError}
                    onOpenFile={(path) => {
                      setDiffFocusPath(path);
                      setTab("code");
                    }}
                  />
                ) : null}
                <InboxComments
                  thread={thread}
                  loading={threadLoading}
                  error={threadError}
                  cwd={markdownCwd}
                  provider={item.provider}
                  replyMode={
                    linear
                      ? "parent"
                      : jira || gitlab || azuredevops
                        ? undefined
                        : "thread"
                  }
                  onReply={setReplyTo}
                />
                <InboxCommentForm
                  replyTo={replyTo}
                  posting={posting}
                  error={postError}
                  onCancelReply={() => {
                    setReplyTo(null);
                    setPostError(null);
                  }}
                  onSubmit={postComment}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
function CopyBranchNameButton({ branch }: { branch: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    };
  }, [branch]);

  return (
    <button
      type="button"
      title={copied ? "Copied" : "Copy branch name"}
      aria-label={copied ? "Copied" : "Copy branch name"}
      className="shrink-0 rounded p-0.5 text-content/40 hover:bg-content/8 hover:text-content/70"
      onClick={() => {
        void copyText(branch).then(
          () => {
            playCue("copy");
            setCopied(true);
            if (timer.current != null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 2000);
          },
          () => {},
        );
      }}
    >
      {copied ? (
        <Check className="size-3" strokeWidth={1.75} />
      ) : (
        <Copy className="size-3" strokeWidth={1.75} />
      )}
    </button>
  );
}
function InboxPerson({
  name,
  avatarUrl,
  size = 20,
  className = "",
}: {
  name: string;
  avatarUrl?: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(!avatarUrl);
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  useEffect(() => {
    setFailed(!avatarUrl);
  }, [avatarUrl]);

  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`}>
      {avatarUrl && !failed ? (
        <img
          src={avatarUrl}
          alt=""
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
          className="shrink-0 rounded-full bg-content/10 object-cover"
          style={{ width: size, height: size }}
        />
      ) : (
        <span
          aria-hidden
          className="grid shrink-0 place-items-center rounded-full bg-content/12 font-medium text-content/55"
          style={{
            width: size,
            height: size,
            fontSize: Math.max(9, Math.round(size * 0.45)),
          }}
        >
          {initial}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}
function InboxProjectPicker({
  projects,
  value,
  onChange,
}: {
  projects: InboxProjectOption[];
  value: string;
  onChange: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const selected =
    projects.find((project) => sameProjectPath(project.path, value)) ??
    projects[0] ??
    null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (button.current?.contains(target) || menu.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        disabled={projects.length === 0}
        onClick={() => setOpen((next) => !next)}
        className="inline-flex h-7 max-w-48 items-center gap-1.5 rounded-md border border-content/10 bg-content/5 px-2 text-[12px] text-content/80 hover:bg-content/10 hover:text-content disabled:cursor-default disabled:opacity-40"
      >
        {selected ? <InboxProjectMark project={selected} /> : null}
        <span className="min-w-0 truncate">
          {selected?.name ?? "Choose project"}
        </span>
        <ChevronDown
          className="size-3 shrink-0 text-content/45"
          strokeWidth={1.75}
        />
      </button>
      {open ? (
        <div
          ref={menu}
          role="listbox"
          className="absolute left-0 top-full z-30 mt-1 max-h-64 min-w-full max-w-64 overflow-y-auto rounded-lg border border-content/10 bg-surface p-1 shadow-xl outline-none"
        >
          {projects.map((project) => {
            const active = selected
              ? sameProjectPath(project.path, selected.path)
              : false;
            return (
              <button
                key={project.path}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(project.path);
                  setOpen(false);
                }}
                className={`flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] ${
                  active
                    ? "bg-selection text-content"
                    : "text-content/80 hover:bg-content/5 hover:text-content"
                }`}
              >
                <InboxProjectMark project={project} />
                <span className="min-w-0 truncate">{project.name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
