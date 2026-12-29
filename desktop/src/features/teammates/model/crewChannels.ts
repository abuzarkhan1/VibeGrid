import { invoke, isTauri } from "@tauri-apps/api/core";
import { translateCrew, type CrewLocale, type CrewMessageKey } from "./crewI18n";
import type { QueueReasonCode, TeammateProfile, TeammateTask } from "./types";

export type CrewChannelRecord = {
  readonly channelId: string;
  readonly name: string;
  readonly icon: string;
  readonly memberIds: string[];
  readonly projectCwds: string[];
  readonly memoryMd: string;
  readonly archivedAt?: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type BrowserLockHolderInfo = {
  readonly paneId: string;
  readonly sessionId: string;
  readonly teammateId: string;
  readonly profileSlug?: string | null;
};

export type WorktreeLockHolderInfo = {
  readonly path: string;
  readonly removing: boolean;
  readonly teammateId?: string | null;
};

export type ResourceLockSnapshot = {
  readonly browserHolders?: readonly BrowserLockHolderInfo[];
  readonly worktreeHolders?: readonly WorktreeLockHolderInfo[];
};

export type ChannelWaitItem = {
  readonly teammateId: string;
  readonly teammateName: string;
  readonly reason: QueueReasonCode;
  readonly holderTeammateId?: string | undefined;
  readonly holderTeammateName?: string | undefined;
  readonly slotsInUse?: number | undefined;
  readonly maxSlots?: number | undefined;
  readonly taskTitle?: string | undefined;
  readonly detail: string;
};

export type DeriveChannelWaitOptions = {
  readonly maxParallelTasks?: number | undefined;
  readonly locks?: ResourceLockSnapshot | undefined;
  readonly locale?: CrewLocale | undefined;
};

const STORAGE_KEY = "vibegrid:crew-channels";
const ACTIVE_SLOT_STATES = new Set(["starting", "working", "waiting"]);

export const DEFAULT_CREW_CHANNEL: CrewChannelRecord = {
  channelId: "crew",
  name: "crew",
  icon: "hash",
  memberIds: [],
  projectCwds: [],
  memoryMd: "",
  archivedAt: null,
  createdAt: 1,
  updatedAt: 1,
};

function readLocalChannels(): CrewChannelRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [DEFAULT_CREW_CHANNEL];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [DEFAULT_CREW_CHANNEL];
    return parsed as CrewChannelRecord[];
  } catch {
    return [DEFAULT_CREW_CHANNEL];
  }
}

function writeLocalChannels(list: readonly CrewChannelRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent("vibegrid:crew-channels-changed"));
  } catch {
  }
}

export async function listCrewChannels(): Promise<CrewChannelRecord[]> {
  if (isTauri()) {
    try {
      const rows = await invoke<unknown>("teammates_channels_list");
      if (Array.isArray(rows) && rows.length > 0) return rows as CrewChannelRecord[];
    } catch {
    }
  }
  return readLocalChannels();
}

export async function saveCrewChannel(
  channel: Partial<CrewChannelRecord> & { readonly name: string },
): Promise<CrewChannelRecord> {
  const now = Date.now();
  const payload: CrewChannelRecord = {
    channelId: channel.channelId?.trim() || `ch-${Math.random().toString(36).slice(2, 10)}`,
    name: channel.name.trim().replace(/^#+/, "").slice(0, 40) || "channel",
    icon: channel.icon || "hash",
    memberIds: channel.memberIds ?? [],
    projectCwds: channel.projectCwds ?? [],
    memoryMd: channel.memoryMd ?? "",
    archivedAt: channel.archivedAt ?? null,
    createdAt: channel.createdAt ?? now,
    updatedAt: now,
  };
  if (isTauri()) {
    try {
      const saved = await invoke<CrewChannelRecord>("teammates_channels_save", { channel: payload });
      if (saved?.channelId) {
        window.dispatchEvent(new CustomEvent("vibegrid:crew-channels-changed"));
        return saved;
      }
    } catch {
    }
  }
  const existing = readLocalChannels();
  const found = existing.some((c) => c.channelId === payload.channelId);
  const next = found
    ? existing.map((c) => (c.channelId === payload.channelId ? payload : c))
    : [...existing, payload];
  writeLocalChannels(next);
  return payload;
}

export async function archiveCrewChannel(channelId: string, archived: boolean): Promise<void> {
  if (channelId === "crew") return;
  if (isTauri()) {
    try {
      await invoke("teammates_channels_archive", { channelId, archived });
      window.dispatchEvent(new CustomEvent("vibegrid:crew-channels-changed"));
      return;
    } catch {
    }
  }
  const next = readLocalChannels().map((c) =>
    c.channelId === channelId ? { ...c, archivedAt: archived ? Date.now() : null, updatedAt: Date.now() } : c,
  );
  writeLocalChannels(next);
}

export async function loadResourceLockHolders(): Promise<ResourceLockSnapshot> {
  if (!isTauri()) return { browserHolders: [], worktreeHolders: [] };
  try {
    const res = await invoke<ResourceLockSnapshot>("teammates_resource_lock_holders");
    if (res && typeof res === "object") {
      return {
        browserHolders: Array.isArray(res.browserHolders) ? res.browserHolders : [],
        worktreeHolders: Array.isArray(res.worktreeHolders) ? res.worktreeHolders : [],
      };
    }
  } catch {
  }
  return { browserHolders: [], worktreeHolders: [] };
}

export function inferQueueReasonCode(
  queueReason?: string | null,
  attention?: string | null,
  taskState?: TeammateTask["state"],
): QueueReasonCode | undefined {
  const raw = (queueReason ?? attention ?? "").toLowerCase();
  if (raw.includes("browser")) return "browser-lock";
  if (
    raw.includes("worktree") ||
    raw.includes("working copy") ||
    raw.includes("branch") ||
    raw.includes("folder") ||
    raw.includes("link-project")
  ) {
    return "worktree-lock";
  }
  if (
    raw.includes("rate") ||
    raw.includes("limit") ||
    raw.includes("cap") ||
    raw.includes("quota") ||
    raw.includes("resume-teammate")
  ) {
    return "rate-limit";
  }
  if (raw.includes("busy")) return "teammate-busy";
  if (raw.includes("waiting-slot") || taskState === "queued") return "concurrency-cap";
  return undefined;
}

export function waitReasonLabelKey(reason: QueueReasonCode): CrewMessageKey {
  switch (reason) {
    case "browser-lock":
      return "crew.wait.reason.browserLock";
    case "worktree-lock":
      return "crew.wait.reason.worktreeLock";
    case "concurrency-cap":
      return "crew.wait.reason.concurrencyCap";
    case "rate-limit":
      return "crew.wait.reason.rateLimit";
    case "teammate-busy":
      return "crew.wait.reason.teammateBusy";
  }
}

function normalizePathForMatch(p: string | undefined): string {
  return (p ?? "").trim().replace(/\/+$/u, "");
}

function pathsOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function resolveHolderTeammateId(
  task: TeammateTask,
  reason: QueueReasonCode,
  allTasks: readonly TeammateTask[],
  locks: ResourceLockSnapshot | undefined,
): string | undefined {
  if (reason === "concurrency-cap") return undefined;
  if (task.holderTeammateId?.trim()) return task.holderTeammateId.trim();

  if (reason === "browser-lock") {
    const holders = locks?.browserHolders ?? [];
    const peer = holders.find((h) => h.teammateId && h.teammateId !== task.teammateId);
    if (peer) return peer.teammateId;
    return holders[0]?.teammateId;
  }

  if (reason === "worktree-lock") {
    const taskPath = normalizePathForMatch(task.worktreeCwd || task.targetProjectCwd);
    const wtHolders = locks?.worktreeHolders ?? [];
    const matchedLock = wtHolders.find((h) => {
      if (!h.teammateId) return false;
      return !taskPath || pathsOverlap(normalizePathForMatch(h.path), taskPath);
    });
    if (matchedLock?.teammateId) return matchedLock.teammateId;
    if (taskPath) {
      const peerTask = allTasks.find(
        (other) =>
          other.taskId !== task.taskId &&
          other.teammateId !== task.teammateId &&
          ACTIVE_SLOT_STATES.has(other.state) &&
          pathsOverlap(
            normalizePathForMatch(other.worktreeCwd || other.targetProjectCwd),
            taskPath,
          ),
      );
      if (peerTask) return peerTask.teammateId;
    }
    return undefined;
  }

  if (reason === "teammate-busy") {
    return task.teammateId;
  }

  return undefined;
}

export function deriveChannelWaitItems(
  tasks: readonly TeammateTask[],
  profiles: readonly TeammateProfile[],
  options?: DeriveChannelWaitOptions,
): ChannelWaitItem[] {
  const locale = options?.locale;
  const t = (key: CrewMessageKey, vars?: Record<string, string | number>) =>
    translateCrew(key, vars, locale);
  const nameById = new Map(profiles.map((p) => [p.id, p.name]));
  const slotsInUse = tasks.filter((item) => ACTIVE_SLOT_STATES.has(item.state)).length;
  const maxSlots =
    typeof options?.maxParallelTasks === "number" &&
    Number.isFinite(options.maxParallelTasks) &&
    options.maxParallelTasks > 0
      ? Math.round(options.maxParallelTasks)
      : 8;

  const out: ChannelWaitItem[] = [];
  for (const task of tasks) {
    if (task.state !== "queued" && task.state !== "waiting") continue;
    const reason =
      task.queueReasonCode ??
      inferQueueReasonCode(task.queueReason, task.progress?.attention, task.state);
    if (!reason) continue;

    const teammateName = nameById.get(task.teammateId) ?? t("crew.common.teammate");
    const holderTeammateId = resolveHolderTeammateId(task, reason, tasks, options?.locks);
    const holderTeammateName = holderTeammateId
      ? (nameById.get(holderTeammateId) ?? holderTeammateId)
      : undefined;

    if (reason === "concurrency-cap") {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason,
        slotsInUse,
        maxSlots,
        taskTitle: task.title,
        detail: t("crew.wait.concurrencySlots", {
          waiter: teammateName,
          used: slotsInUse,
          max: maxSlots,
        }),
      });
      continue;
    }

    if (holderTeammateId && holderTeammateName) {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason,
        holderTeammateId,
        holderTeammateName,
        taskTitle: task.title,
        detail: t("crew.wait.waitingForHolder", {
          holder: holderTeammateName,
          reason: t(waitReasonLabelKey(reason)),
        }),
      });
      continue;
    }

    const fallbackKey: CrewMessageKey =
      reason === "browser-lock"
        ? "crew.wait.browserNoHolder"
        : reason === "worktree-lock"
          ? "crew.wait.worktreeNoHolder"
          : reason === "rate-limit"
            ? "crew.wait.rateLimit"
            : "crew.wait.teammateBusyNoHolder";

    out.push({
      teammateId: task.teammateId,
      teammateName,
      reason,
      taskTitle: task.title,
      detail: t(fallbackKey, { waiter: teammateName, task: task.title }),
    });
  }
  return out;
}
