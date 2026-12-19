import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Session } from "./session";
import { collectionPullRequests, type PullRequestLink } from "./threadPullRequests";

export type PullRequestBadge = {
  readonly count: number;
  readonly newestUrl: string | null;
  readonly items: readonly PullRequestLink[];
};

const STORAGE_KEY = "vibegrid.thread-pull-requests.v1";
const CHANGE_EVENT = "vibegrid:thread-pull-requests-changed";
export const EMPTY_PULL_REQUESTS: PullRequestBadge = {
  count: 0,
  newestUrl: null,
  items: [],
};

type Entry = { readonly items: PullRequestLink[]; readonly dismissed: string[] };
type Ledger = Record<string, Entry>;

function readEntry(raw: unknown): Entry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Partial<Entry>;
  if (!Array.isArray(value.items)) return null;
  const items = value.items.filter(
    (item): item is PullRequestLink =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as PullRequestLink).key === "string" &&
      typeof (item as PullRequestLink).url === "string",
  );
  const dismissed = Array.isArray(value.dismissed)
    ? value.dismissed.filter((key): key is string => typeof key === "string")
    : [];
  return { items, dismissed };
}

function read(): Ledger {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const ledger: Ledger = {};
    for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = readEntry(value);
      if (entry) ledger[sessionId] = entry;
    }
    return ledger;
  } catch {
    return {};
  }
}

function write(ledger: Ledger): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger));
  } catch {
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function badgeOf(entry: Entry | undefined): PullRequestBadge {
  if (!entry) return EMPTY_PULL_REQUESTS;
  const items = entry.items.filter((item) => !entry.dismissed.includes(item.key));
  return {
    count: items.length,
    newestUrl: items[items.length - 1]?.url ?? null,
    items,
  };
}

export function threadPullRequestBadge(sessionId: string): PullRequestBadge {
  return badgeOf(read()[sessionId]);
}

const indexed = new Set<string>();

export function indexThreadPullRequests(sessionId: string): void {
  if (indexed.has(sessionId)) return;
  if (read()[sessionId]) return;
  indexed.add(sessionId);
  void readThread(sessionId).then((session) => {
    if (!session) {
      indexed.delete(sessionId);
      return;
    }
    rememberThreadPullRequests(
      sessionId,
      collectionPullRequests(session.blocks),
    );
  });
}

async function readThread(sessionId: string): Promise<Session | null> {
  try {
    const store = await import("../data/sessionStore");
    const read = (
      store as { readSession?: (id: string) => Promise<Session | null> }
    ).readSession;
    if (typeof read !== "function") return null;
    return (await read(sessionId)) ?? null;
  } catch {
    return null;
  }
}

export function threadPullRequests(sessionId: string): readonly PullRequestLink[] {
  return threadPullRequestBadge(sessionId).items;
}

export function rememberThreadPullRequests(
  sessionId: string,
  links: readonly PullRequestLink[],
): void {
  const ledger = read();
  const before = badgeOf(ledger[sessionId]);
  const dismissed = ledger[sessionId]?.dismissed ?? [];
  const next: Entry = { items: [...links], dismissed };
  const after = badgeOf(next);
  if (
    before.count === after.count &&
    before.newestUrl === after.newestUrl &&
    before.items.every((item, index) => item.key === after.items[index]?.key)
  ) {
    return;
  }
  if (next.items.length === 0) delete ledger[sessionId];
  else ledger[sessionId] = next;
  write(ledger);
}

export function dismissThreadPullRequest(sessionId: string, key: string): void {
  const ledger = read();
  const entry = ledger[sessionId];
  if (!entry || entry.dismissed.includes(key)) return;
  ledger[sessionId] = { items: entry.items, dismissed: [...entry.dismissed, key] };
  write(ledger);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useThreadPullRequests(sessionId: string): PullRequestBadge {
  // EXTERNAL(React): React's useSyncExternalStore compares snapshots by reference identity, so
  // returning a newly parsed object each call would trigger infinite re-renders unless backed
  // by a stable serialized snapshot.
  const snapshot = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(threadPullRequestBadge(sessionId)),
    () => JSON.stringify(EMPTY_PULL_REQUESTS),
  );
  const badge = useMemo(
    () => JSON.parse(snapshot) as PullRequestBadge,
    [snapshot],
  );
  useEffect(() => {
    if (badge.count === 0) indexThreadPullRequests(sessionId);
  }, [badge.count, sessionId]);
  return badge;
}

export function useRememberThreadPullRequests(
  sessionId: string,
  blocks: readonly { readonly text?: string; readonly detail?: string }[],
): void {
  useEffect(() => {
    if (blocks.length === 0) return;
    rememberThreadPullRequests(sessionId, collectionPullRequests(blocks));
  }, [sessionId, blocks]);
}
