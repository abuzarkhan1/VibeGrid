import { invoke, isTauri } from "@tauri-apps/api/core";
import type { TeammateProfile, TeammateTask } from "./types";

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

export type ChannelWaitItem = {
  readonly teammateId: string;
  readonly teammateName: string;
  readonly reason: "browser-lock" | "worktree-lock" | "concurrency-cap" | "rate-limit" | "teammate-busy";
  readonly detail: string;
};

const STORAGE_KEY = "vibegrid:crew-channels";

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

export function deriveChannelWaitItems(
  tasks: readonly TeammateTask[],
  profiles: readonly TeammateProfile[],
): ChannelWaitItem[] {
  const nameById = new Map(profiles.map((p) => [p.id, p.name]));
  const out: ChannelWaitItem[] = [];
  for (const task of tasks) {
    if (task.state !== "queued" && task.state !== "waiting") continue;
    const reasonRaw = (task.queueReason ?? task.progress?.attention ?? "").toLowerCase();
    const teammateName = nameById.get(task.teammateId) ?? "Teammate";
    if (reasonRaw.includes("browser")) {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason: "browser-lock",
        detail: `${teammateName} is waiting for browser access (${task.title})`,
      });
    } else if (
      reasonRaw.includes("worktree") ||
      reasonRaw.includes("branch") ||
      reasonRaw.includes("folder") ||
      reasonRaw.includes("link-project")
    ) {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason: "worktree-lock",
        detail: `${teammateName} needs a linked project/worktree (${task.title})`,
      });
    } else if (
      reasonRaw.includes("rate") ||
      reasonRaw.includes("limit") ||
      reasonRaw.includes("cap") ||
      reasonRaw.includes("resume-teammate")
    ) {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason: "rate-limit",
        detail: `${teammateName} is paused or at a quota limit (${task.title})`,
      });
    } else if (reasonRaw.includes("waiting-slot") || task.state === "queued") {
      out.push({
        teammateId: task.teammateId,
        teammateName,
        reason: "concurrency-cap",
        detail: `${teammateName} is waiting for an open parallel slot (${task.title})`,
      });
    }
  }
  return out;
}
