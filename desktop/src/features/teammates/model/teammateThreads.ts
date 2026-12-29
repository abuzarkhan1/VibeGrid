import { invoke, isTauri } from "@tauri-apps/api/core";

export type TeammateSideThread = {
  readonly threadId: string;
  readonly teammateId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly sortOrder: number;
  readonly archivedAt?: number | null;
  readonly modelOverrideJson?: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
};

const threadOwners=new Map<string,string>();
export function sideThreadOwner(sessionId:string):string|undefined{
  return threadOwners.get(sessionId);
}
function rememberThread(thread:TeammateSideThread){
  threadOwners.set(thread.sessionId,thread.teammateId);
  return thread;
}
const STORAGE_KEY = "vibegrid:crew-side-threads";

function readLocal(): Record<string, TeammateSideThread[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, TeammateSideThread[]>)
      : {};
  } catch {
    return {};
  }
}

function writeLocal(data: Record<string, TeammateSideThread[]>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
  }
}

export async function listTeammateSideThreads(
  teammateId: string,
): Promise<TeammateSideThread[]> {
  if (isTauri()) {
    try {
      const rows = await invoke<unknown>("teammates_threads_list", { teammateId });
      if (Array.isArray(rows)) return (rows as TeammateSideThread[]).map(rememberThread);
    } catch {
    }
  }
  return [...(readLocal()[teammateId] ?? [])].map(rememberThread).sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function createTeammateSideThread(
  teammateId: string,
  title = "New thread",
): Promise<TeammateSideThread> {
  if (isTauri()) {
    try {
      const created = await invoke<TeammateSideThread>("teammates_threads_create", {
        teammateId,
        title,
      });
      if (created?.threadId) return rememberThread(created);
    } catch {
    }
  }
  const all = readLocal();
  const list = all[teammateId] ?? [];
  const now = Date.now();
  const id = `thr-${Math.random().toString(36).slice(2, 10)}`;
  const next: TeammateSideThread = {
    threadId: id,
    teammateId,
    sessionId: `tm-side-${teammateId}-${id}`,
    title: title.trim() || "New thread",
    sortOrder: list.length,
    archivedAt: null,
    modelOverrideJson: null,
    createdAt: now,
    updatedAt: now,
  };
  all[teammateId] = [...list, next];
  writeLocal(all);
  return rememberThread(next);
}

export async function renameTeammateSideThread(
  teammateId: string,
  threadId: string,
  title: string,
): Promise<void> {
  const clean = title.trim().slice(0, 80);
  if (!clean) return;
  if (isTauri()) {
    try {
      await invoke("teammates_threads_rename", { threadId, title: clean });
      return;
    } catch {
    }
  }
  const all = readLocal();
  all[teammateId] = (all[teammateId] ?? []).map((t) =>
    t.threadId === threadId ? { ...t, title: clean, updatedAt: Date.now() } : t,
  );
  writeLocal(all);
}

export async function reorderTeammateSideThreads(
  teammateId: string,
  threadIds: readonly string[],
): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("teammates_threads_reorder", { teammateId, threadIds: [...threadIds] });
      return;
    } catch {
    }
  }
  const all = readLocal();
  const order = new Map(threadIds.map((id, idx) => [id, idx]));
  all[teammateId] = (all[teammateId] ?? [])
    .map((t) => ({ ...t, sortOrder: order.get(t.threadId) ?? t.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  writeLocal(all);
}

export async function archiveTeammateSideThread(
  teammateId: string,
  threadId: string,
  archived: boolean,
): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("teammates_threads_archive", { threadId, archived });
      return;
    } catch {
    }
  }
  const all = readLocal();
  all[teammateId] = (all[teammateId] ?? []).map((t) =>
    t.threadId === threadId
      ? { ...t, archivedAt: archived ? Date.now() : null, updatedAt: Date.now() }
      : t,
  );
  writeLocal(all);
}

export async function setTeammateSideThreadModel(
  teammateId: string,
  threadId: string,
  modelOverrideJson: string | null,
): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("teammates_threads_set_model", { threadId, modelOverrideJson });
      return;
    } catch {
    }
  }
  const all = readLocal();
  all[teammateId] = (all[teammateId] ?? []).map((t) =>
    t.threadId === threadId
      ? { ...t, modelOverrideJson, updatedAt: Date.now() }
      : t,
  );
  writeLocal(all);
}
