import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  loadPinnedSessionsCollapsed,
  loadReminderSessionsCollapsed,
  loadSessionFolders,
  savePinnedSessionsCollapsed,
  saveReminderSessionsCollapsed,
  saveSessionFolders,
  subscribeSessionFolders,
  type SessionFolder,
  type SessionListEntry,
} from "../../features/sessions/model/sessionFolders";
import {
  projectChatEntries,
  type StartedSessions,
} from "../../features/sessions/model/projectChats";
import type { SessionSidebarFilters } from "../../features/sessions/model/sessionFilters";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import type { WorktreeFocus } from "../../features/source-control/model/worktreeFocus";

export type ProjectChatsModel = {
  entries: SessionListEntry[];
  started: StartedSessions;
  folders: SessionFolder[];
  loading: boolean;
  error: boolean;
  hasSessions: boolean;
  hasMore: boolean;
  shown: number;
  ungroupedTotal: number;
  activeSessionId: string | null;
  remindersCollapsed: boolean;
  onChangeFolders: (next: SessionFolder[]) => void;
  onShowMore: () => void;
  onTogglePinned: () => void;
  onToggleReminders: () => void;
};

type Props = {
  path: string;
  sessions: readonly SessionSummary[];
  loaded: boolean;
  failed: boolean;
  filters: SessionSidebarFilters;
  busyIds: ReadonlySet<string>;
  approvalIds: ReadonlySet<string>;
  doneIds: ReadonlySet<string>;
  now: number;
  limit: number;
  reminderSessionIds?: readonly string[];
  worktreeFocus?: WorktreeFocus;
  openSessions?: readonly SessionSummary[];
  activeSessionId: string | null;
  /** Opt-in: nest agent-created sessions under their creator, multi-level. */
  nestChildThreads?: boolean;
  /** Parents whose nested subtree is folded away (shared across sections). */
  collapsedChildParentIds?: ReadonlySet<string>;
  onEnsure: (path: string) => void;
  onShowMore: (path: string) => void;
  render: (path: string, model: ProjectChatsModel) => ReactNode;
};

export function ProjectChats(props: Props) {
  const { path, loaded, onEnsure, onShowMore } = props;
  const [folders, setFolders] = useState<SessionFolder[]>(() =>
    loadSessionFolders(path),
  );
  const [pinnedCollapsed, setPinnedCollapsed] = useState(() =>
    loadPinnedSessionsCollapsed(path),
  );
  const [remindersCollapsed, setRemindersCollapsed] = useState(() =>
    loadReminderSessionsCollapsed(path),
  );
  useEffect(() => {
    setFolders(loadSessionFolders(path));
    setPinnedCollapsed(loadPinnedSessionsCollapsed(path));
    setRemindersCollapsed(loadReminderSessionsCollapsed(path));
    return subscribeSessionFolders(path, () =>
      setFolders(loadSessionFolders(path)),
    );
  }, [path]);
  useEffect(() => {
    if (!loaded) onEnsure(path);
  }, [loaded, onEnsure, path]);
  const result = useMemo(
    () =>
      projectChatEntries({
        path,
        sessions: props.sessions,
        folders,
        filters: props.filters,
        busyIds: props.busyIds,
        approvalIds: props.approvalIds,
        doneIds: props.doneIds,
        now: props.now,
        pinnedCollapsed,
        limit: props.limit,
        reminders: {
          sessionIds: props.reminderSessionIds ?? [],
          collapsed: remindersCollapsed,
        },
        worktreeFocus: props.worktreeFocus,
        openSessions: props.openSessions,
        activeSessionId: props.activeSessionId ?? undefined,
        nestChildThreads: props.nestChildThreads,
        collapsedChildParentIds: props.collapsedChildParentIds,
      }),
    [
      path,
      props.sessions,
      folders,
      props.filters,
      props.busyIds,
      props.approvalIds,
      props.doneIds,
      props.now,
      pinnedCollapsed,
      remindersCollapsed,
      props.limit,
      props.reminderSessionIds,
      props.worktreeFocus,
      props.openSessions,
      props.activeSessionId,
      props.nestChildThreads,
      props.collapsedChildParentIds,
    ],
  );
  const setNextFolders = (next: SessionFolder[]) => {
    setFolders(next);
    saveSessionFolders(path, next);
  };
  const togglePinned = () => {
    const next = !pinnedCollapsed;
    setPinnedCollapsed(next);
    savePinnedSessionsCollapsed(path, next);
  };
  const toggleReminders = () => {
    const next = !remindersCollapsed;
    setRemindersCollapsed(next);
    saveReminderSessionsCollapsed(path, next);
  };
  return props.render(path, {
    ...result,
    folders,
    loading: !loaded && !props.failed,
    error: props.failed,
    activeSessionId: props.activeSessionId,
    remindersCollapsed,
    onChangeFolders: setNextFolders,
    onShowMore: () => onShowMore(path),
    onTogglePinned: togglePinned,
    onToggleReminders: toggleReminders,
  });
}
