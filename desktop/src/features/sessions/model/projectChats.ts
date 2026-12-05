// FILE: projectChats.ts
// Purpose: One project's chats for the rail: filters, folders, pins, reminders
//          and app-started children, independent of which project is selected.
// Layer: Sessions (pure model)

import { listWindowSize } from "../../../shared/lib/listWindow";
import { isVibeSession } from "../../vibes/model/vibe";
import { isHabitRun } from "../../vibes/model/vibeHabits";
import { sameProjectPath } from "../../projects/model/recents";
import {
  inWorktreeFocus,
  type WorktreeFocus,
} from "../../source-control/model/worktreeFocus";
import {
  compareSessionSummaries,
  filterSessionsByArchive,
} from "../data/sessionHistory";
import type { SessionSummary } from "../data/sessionStore";
import {
  groupSessionChildren,
  groupSessionFamilies,
  nestSessionEntries,
  sessionAncestorIds,
  startedSessionCaller,
  type NestedSessionEntry,
} from "./sessionNesting";
import {
  filterSessionsByHarness,
  filterSessionsByStatus,
  filterSessionsByTime,
  type SessionSidebarFilters,
} from "./sessionFilters";
import {
  buildSessionList,
  mergeFolderSessionSummaries,
  ungroupedSessions,
  type SessionFolder,
  type SessionListEntry,
} from "./sessionFolders";

export type StartedSessions = {
  byParent: ReadonlyMap<string, SessionSummary[]>;
  childIds: ReadonlySet<string>;
  /** Multi-level DFS nesting, present only while nestChildThreads is on. */
  nesting?: {
    /** Visible DFS entry per listed session (roots and shown descendants). */
    byId: ReadonlyMap<string, NestedSessionEntry>;
    /** Each root's visible descendant run, in DFS order. */
    descendantsByRoot: ReadonlyMap<string, NestedSessionEntry[]>;
    /** All direct creator→child links, for chip counts and urgency tones. */
    childrenByParent: ReadonlyMap<string, SessionSummary[]>;
  };
};

export const NO_STARTED_SESSIONS: StartedSessions = {
  byParent: new Map(),
  childIds: new Set(),
};

// Moved to sessionNesting.ts with the DFS nester; re-exported for callers
// that resolve the legacy id convention on its own.
export { startedSessionCaller };

/**
 * Sessions started through the app CLI are named `app-<caller>-<request>`, so
 * each finds its caller among the listed sessions. One a started session
 * started in turn joins the same top-level session. Sessions whose caller is
 * not listed, such as a Mono's, stay where they are.
 */
export function groupStartedSessions<T extends { id: string }>(
  sessions: readonly T[],
): { byParent: ReadonlyMap<string, T[]>; childIds: ReadonlySet<string> } {
  const ids = new Set(sessions.map((session) => session.id));
  const callerOf = (id: string) => startedSessionCaller(id, ids);
  const byParent = new Map<string, T[]>();
  const childIds = new Set<string>();
  for (const session of sessions) {
    let root = callerOf(session.id);
    if (!root) continue;
    const seen = new Set([session.id]);
    for (let up = callerOf(root); up && !seen.has(up); up = callerOf(up)) {
      seen.add(root);
      root = up;
    }
    childIds.add(session.id);
    const list = byParent.get(root);
    if (list) list.push(session);
    else byParent.set(root, [session]);
  }
  return { byParent, childIds };
}

export type ProjectChatsInput = {
  path: string;
  sessions: readonly SessionSummary[];
  folders: SessionFolder[];
  filters: SessionSidebarFilters;
  busyIds: ReadonlySet<string>;
  approvalIds: ReadonlySet<string>;
  doneIds: ReadonlySet<string>;
  now: number;
  pinnedCollapsed: boolean;
  limit: number;
  reminders?: { sessionIds: readonly string[]; collapsed: boolean };
  worktreeFocus?: WorktreeFocus;
  openSessions?: readonly SessionSummary[];
  activeSessionId?: string;
  /** Opt-in: nest agent-created sessions under their creator, multi-level. */
  nestChildThreads?: boolean;
  /** Parents whose nested subtree is folded away (shared across sections). */
  collapsedChildParentIds?: ReadonlySet<string>;
};

export type ProjectChatsResult = {
  entries: SessionListEntry[];
  started: StartedSessions;
  total: number;
  hasSessions: boolean;
  shown: number;
  ungroupedTotal: number;
  hasMore: boolean;
};

export function projectChatEntries(input: ProjectChatsInput): ProjectChatsResult {
  const mine = input.sessions.filter((session) =>
    sameProjectPath(session.cwd, input.path),
  );
  const merged = mergeFolderSessionSummaries(
    mine,
    input.openSessions ?? [],
    input.folders,
  );
  const listable = merged.filter(
    (session) =>
      !isVibeSession(session.id) &&
      !("ephemeral" in session && session.ephemeral) &&
      !isHabitRun(session.id) &&
      !session.orchestrationLeadId &&
      inWorktreeFocus(session, input.worktreeFocus),
  );
  const shownIds = new Set(
    listable
      .filter((session) => !session.sidebarHidden)
      .map((session) => session.id),
  );
  const listed = listable.filter(
    (session) =>
      !session.sidebarHidden ||
      !!startedSessionCaller(session.id, shownIds) ||
      (!!session.sourceSessionId && shownIds.has(session.sourceSessionId)),
  );
  const visible = [
    ...filterSessionsByStatus(
      filterSessionsByTime(
        filterSessionsByHarness(
          filterSessionsByArchive(listed, input.filters.showArchived),
          input.filters.hiddenHarnesses,
        ),
        input.filters.time,
        input.now,
      ),
      input.filters.status,
      input.busyIds,
      input.approvalIds,
      input.doneIds,
    ),
  ].sort(compareSessionSummaries);
  let started: StartedSessions;
  if (input.nestChildThreads) {
    // Pinned sessions detach from their creator's rail but keep their own
    // children, as VibeGrid's detachedIds do for pinned threads.
    const detachedIds = new Set(
      visible.filter((session) => session.pinned).map((session) => session.id),
    );
    const entries = nestSessionEntries(
      visible,
      input.collapsedChildParentIds ?? new Set(),
      detachedIds,
    );
    const childrenByParent = groupSessionChildren(visible);
    // Every nested id leaves the flat list — including subtrees hidden by a
    // fold, so a collapsed parent's children never re-list at the top.
    const childIds = new Set<string>();
    for (const children of childrenByParent.values()) {
      for (const child of children) {
        if (!detachedIds.has(child.id)) childIds.add(child.id);
      }
    }
    const byId = new Map(entries.map((entry) => [entry.session.id, entry]));
    const descendantsByRoot = new Map<string, NestedSessionEntry[]>();
    for (const family of groupSessionFamilies(entries)) {
      const [root, ...descendants] = family;
      if (root && descendants.length > 0) {
        descendantsByRoot.set(root.session.id, descendants);
      }
    }
    started = {
      byParent: childrenByParent,
      childIds,
      nesting: { byId, descendantsByRoot, childrenByParent },
    };
  } else {
    started = groupStartedSessions(visible);
  }
  const listedVisible = started.childIds.size
    ? visible.filter((session) => !started.childIds.has(session.id))
    : visible;
  const reminderIds = new Set(input.reminders?.sessionIds ?? []);
  const ungrouped = ungroupedSessions(listedVisible, input.folders).filter(
    (session) => !reminderIds.has(session.id),
  );
  // Keep the active row visible past the page cap — and, when it is nested,
  // its creator chain's topmost listed ancestor, whose rail carries it.
  let requiredId = input.activeSessionId;
  if (requiredId && started.nesting && !ungrouped.some((s) => s.id === requiredId)) {
    const chain = sessionAncestorIds(requiredId, visible);
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const ancestor = chain[index]!;
      if (ungrouped.some((session) => session.id === ancestor)) {
        requiredId = ancestor;
        break;
      }
    }
  }
  const activeIndex = requiredId
    ? ungrouped.findIndex((session) => session.id === requiredId)
    : -1;
  const shown = listWindowSize(ungrouped.length, input.limit, activeIndex);
  const entries = buildSessionList(
    listedVisible,
    input.folders,
    ungrouped.slice(0, shown),
    input.pinnedCollapsed,
    input.reminders,
  );
  return {
    entries,
    started,
    total: visible.length,
    hasSessions: listed.length > 0,
    shown,
    ungroupedTotal: ungrouped.length,
    hasMore: shown < ungrouped.length,
  };
}
