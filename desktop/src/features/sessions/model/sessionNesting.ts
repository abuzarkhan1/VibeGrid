// FILE: sessionNesting.ts
// Purpose: Multi-level sidebar nesting for agent-created sessions. Port of
//          VibeGrid's Sidebar.logic.ts `nestAgentCreatedThreadEntries` and
//          helpers (PR #2114): a depth-first walk that hangs each created
//          session under its creator in the same project, annotated for
//          stem-guide rendering, with fold, detach and cycle rules.
// Layer: Sessions (pure model)

import { sameProjectPath } from "../../projects/model/recents";
import type { SessionSummary } from "../data/sessionStore";

/**
 * The session among `ids` that started `id` through the app CLI, if any.
 * Legacy topology: launched sessions are named `app-<caller>-<request>`.
 */
export function startedSessionCaller(
  id: string,
  ids: { has(id: string): boolean },
): string | undefined {
  if (!id.startsWith("app-")) return undefined;
  const rest = id.slice("app-".length);
  // The longest listed prefix, since IDs and request IDs both use hyphens.
  for (let index = rest.lastIndexOf("-"); index > 0;) {
    const candidate = rest.slice(0, index);
    if (candidate !== id && ids.has(candidate)) return candidate;
    index = rest.lastIndexOf("-", index - 1);
  }
  return undefined;
}

/**
 * The listed session that created this one: explicit `sourceSessionId`
 * provenance first, the legacy `app-<caller>-<request>` id convention as
 * fallback. Self-links never resolve. Nesting does not gate on
 * `creationSource` — legacy id-convention children carry none.
 */
export function sessionCreatorId(
  session: Pick<SessionSummary, "id" | "sourceSessionId">,
  listedIds: { has(id: string): boolean },
): string | undefined {
  const explicit = session.sourceSessionId;
  if (explicit && explicit !== session.id && listedIds.has(explicit)) {
    return explicit;
  }
  return startedSessionCaller(session.id, listedIds);
}

/** One sidebar row annotated for depth-first rendering, as VibeGrid's SidebarProjectEntry. */
export type NestedSessionEntry = {
  session: SessionSummary;
  /** Nesting level (0 = top level). */
  depth: number;
  /** Direct children, whether or not they are currently visible. */
  childCount?: number;
  childrenCollapsed?: boolean;
  /** Last child under its parent: the parent's stem hooks into this row and ends. Only set at depth > 0. */
  isLastChild?: boolean;
  /** Per ancestor level above the parent's: whether that ancestor's stem runs past this row. Only set at depth > 0. */
  guideContinues?: readonly boolean[];
};

/**
 * Reorders sessions depth-first so each created session sits under the
 * session that created it in the same project. A session whose creator is
 * absent or in another project, or that is in `detachedIds` (such as a pinned
 * session), stays top-level *with its own children*. Collapsed creators hide
 * their whole subtree; hidden subtrees count as visited so the cycle fallback
 * cannot resurrect them. Cycles (A↔B) have no root: any unvisited session
 * surfaces at the top level rather than being lost.
 */
export function nestSessionEntries(
  sessions: readonly SessionSummary[],
  collapsedParentIds: ReadonlySet<string>,
  detachedIds: ReadonlySet<string> = new Set(),
): NestedSessionEntry[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const childrenByParent = new Map<string, SessionSummary[]>();
  const roots: SessionSummary[] = [];
  for (const session of sessions) {
    const creator = sessionCreatorId(session, byId);
    const parent = creator ? byId.get(creator) : undefined;
    if (
      parent &&
      sameProjectPath(parent.cwd, session.cwd) &&
      !detachedIds.has(session.id)
    ) {
      const siblings = childrenByParent.get(parent.id);
      if (siblings) siblings.push(session);
      else childrenByParent.set(parent.id, [session]);
    } else {
      roots.push(session);
    }
  }

  const entries: NestedSessionEntry[] = [];
  const visited = new Set<string>();
  // Hidden subtrees count as visited so the cycle fallback below doesn't resurrect them.
  const markHidden = (session: SessionSummary) => {
    if (visited.has(session.id)) return;
    visited.add(session.id);
    for (const child of childrenByParent.get(session.id) ?? []) {
      markHidden(child);
    }
  };
  const visit = (
    session: SessionSummary,
    depth: number,
    guideContinues: readonly boolean[],
    isLastChild: boolean,
  ) => {
    if (visited.has(session.id)) return;
    visited.add(session.id);
    const children = childrenByParent.get(session.id) ?? [];
    const collapsed = children.length > 0 && collapsedParentIds.has(session.id);
    const entry: NestedSessionEntry = { session, depth };
    if (children.length > 0) {
      entry.childCount = children.length;
      entry.childrenCollapsed = collapsed;
    }
    if (depth > 0) {
      entry.isLastChild = isLastChild;
      entry.guideContinues = guideContinues;
    }
    entries.push(entry);
    if (collapsed) {
      for (const child of children) markHidden(child);
      return;
    }
    const visible = children.filter((child) => !visited.has(child.id));
    // This row's own stem keeps running below it unless it was the last sibling.
    const childGuides = depth > 0 ? [...guideContinues, !isLastChild] : guideContinues;
    visible.forEach((child, index) => {
      visit(child, depth + 1, childGuides, index === visible.length - 1);
    });
  };
  for (const root of roots) {
    visit(root, 0, [], false);
  }
  // Cycles (A↔B) have no root; surface any unvisited session at the top level.
  for (const session of sessions) {
    visit(session, 0, [], false);
  }
  return entries;
}

/** Splits nested entries into runs of a top-level row plus its visible descendants. */
export function groupSessionFamilies(
  entries: readonly NestedSessionEntry[],
): NestedSessionEntry[][] {
  const families: NestedSessionEntry[][] = [];
  for (const entry of entries) {
    const family = families[families.length - 1];
    if (family && entry.depth > 0) {
      family.push(entry);
    } else {
      families.push([entry]);
    }
  }
  return families;
}

/**
 * Direct created children per creator, in input order, for chip counts and
 * urgency tones. Same-project, non-self links only; detached (pinned)
 * children still count here — they keep their own children.
 */
export function groupSessionChildren(
  sessions: readonly SessionSummary[],
): Map<string, SessionSummary[]> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const children = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const creator = sessionCreatorId(session, byId);
    const parent = creator ? byId.get(creator) : undefined;
    if (!parent || !sameProjectPath(parent.cwd, session.cwd)) continue;
    const siblings = children.get(parent.id);
    if (siblings) siblings.push(session);
    else children.set(parent.id, [session]);
  }
  return children;
}

/** Every created descendant of a session, nearest first; stops at cycles. */
export function collectSessionDescendants(
  sessionId: string,
  childrenByParent: ReadonlyMap<string, readonly SessionSummary[]> | null,
): SessionSummary[] {
  const descendants: SessionSummary[] = [];
  if (!childrenByParent) return descendants;
  const seen = new Set<string>([sessionId]);
  const queue = [...(childrenByParent.get(sessionId) ?? [])];
  for (let index = 0; index < queue.length; index += 1) {
    const session = queue[index]!;
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    descendants.push(session);
    queue.push(...(childrenByParent.get(session.id) ?? []));
  }
  return descendants;
}

/** Creator chain of a session, nearest first; stops at cycles and absent creators. */
export function sessionAncestorIds(
  sessionId: string,
  sessions: readonly SessionSummary[],
): string[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const ancestors: string[] = [];
  let current = byId.get(sessionId);
  while (current) {
    const creator = sessionCreatorId(current, byId);
    if (!creator || creator === sessionId || ancestors.includes(creator)) break;
    ancestors.push(creator);
    current = byId.get(creator);
  }
  return ancestors;
}

/** A folded parent's chip tint: a child waits on the user, a child has news, or all quiet. */
export type ChildThreadsTone = "waiting" | "active" | "quiet";

/**
 * The most urgent state among a parent's descendants: approval waits outrank
 * working or unseen-finished news, which outrank an all-quiet subtree.
 */
export function resolveChildThreadsTone(
  descendantIds: readonly string[],
  stateIds: {
    busyIds: ReadonlySet<string>;
    approvalIds: ReadonlySet<string>;
    doneIds: ReadonlySet<string>;
  },
): ChildThreadsTone {
  let tone: ChildThreadsTone = "quiet";
  for (const id of descendantIds) {
    if (stateIds.approvalIds.has(id)) return "waiting";
    if (stateIds.busyIds.has(id) || stateIds.doneIds.has(id)) tone = "active";
  }
  return tone;
}
