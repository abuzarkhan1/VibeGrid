import { sameProjectPath } from "../../projects/model/recents";
import type { SessionSummary } from "../data/sessionStore";

export function startedSessionCaller(
  id: string,
  ids: { has(id: string): boolean },
): string | undefined {
  if (!id.startsWith("app-")) return undefined;
  const rest = id.slice("app-".length);
  for (let index = rest.lastIndexOf("-"); index > 0;) {
    const candidate = rest.slice(0, index);
    if (candidate !== id && ids.has(candidate)) return candidate;
    index = rest.lastIndexOf("-", index - 1);
  }
  return undefined;
}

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

export type NestedSessionEntry = {
  session: SessionSummary;
  depth: number;
  childCount?: number;
  childrenCollapsed?: boolean;
  isLastChild?: boolean;
  guideContinues?: readonly boolean[];
};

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
    const childGuides = depth > 0 ? [...guideContinues, !isLastChild] : guideContinues;
    visible.forEach((child, index) => {
      visit(child, depth + 1, childGuides, index === visible.length - 1);
    });
  };
  for (const root of roots) {
    visit(root, 0, [], false);
  }
  for (const session of sessions) {
    visit(session, 0, [], false);
  }
  return entries;
}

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

export type ChildThreadsTone = "waiting" | "active" | "quiet";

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
