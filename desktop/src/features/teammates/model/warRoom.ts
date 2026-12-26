import { invoke } from "@tauri-apps/api/core";
import { extractMentionedTeammates } from "./crewComposerTokens";
import type { TeammateProfile } from "./types";

export type WarRoomMessage = {
  readonly id: string;
  readonly channelId?: string | undefined;
  readonly senderKind: "user" | "teammate" | "system";
  readonly teammateId?: string | null;
  readonly senderName: string;
  readonly text: string;
  readonly mentionedIds: readonly string[];
  readonly createdAt: number;
};

const STORAGE_KEY = "vibegrid:crew-warroom-messages";
const MAX_MESSAGES = 200;

export function routeWarRoomTargets(
  text: string,
  profiles: readonly TeammateProfile[],
): TeammateProfile[] {
  const mentioned = extractMentionedTeammates(text, profiles).filter(
    (p) => p.status !== "paused",
  );
  if (mentioned.length > 0) return mentioned;
  const lead = profiles.find((p) => p.kind === "main" && p.status !== "paused");
  if (lead) return [lead];
  const firstActive = profiles.find((p) => p.status !== "paused");
  return firstActive ? [firstActive] : [];
}

export function buildWarRoomPromptForTeammate(input: {
  readonly teammate: TeammateProfile;
  readonly message: string;
  readonly peers: readonly TeammateProfile[];
  readonly history: readonly WarRoomMessage[];
  readonly channelName?: string | undefined;
  readonly channelMemoryMd?: string | undefined;
}): string {
  const chLabel = input.channelName?.trim() || "crew";
  const recent = input.history
    .slice(-10)
    .map((m) => `${m.senderName}: ${m.text.slice(0, 320)}`)
    .join("\n");
  const peerList = input.peers
    .filter((p) => p.id !== input.teammate.id)
    .map((p) => `@${p.name} (${p.role || "teammate"})`)
    .join(", ");
  const mem = input.channelMemoryMd?.trim();
  return [
    `[#${chLabel} Channel message for ${input.teammate.name}]`,
    mem ? `Channel ground rules & memory:\n${mem}` : "",
    peerList ? `Other teammates in this channel: ${peerList}` : "",
    recent ? `Recent #${chLabel} channel context:\n${recent}` : "",
    "",
    `Latest message from user:\n${input.message}`,
    "",
    "Respond concisely from your own role's perspective. If your part requires code changes or checks, handle your slice directly and report back clearly.",
  ]
    .filter(Boolean)
    .join("\n");
}

function channelStorageKey(channelId: string): string {
  return channelId === "crew" ? STORAGE_KEY : `${STORAGE_KEY}:${channelId}`;
}

export function loadWarRoomMessagesLocal(channelId = "crew"): WarRoomMessage[] {
  try {
    const raw = localStorage.getItem(channelStorageKey(channelId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WarRoomMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveWarRoomMessagesLocal(
  messages: readonly WarRoomMessage[],
  channelId = "crew",
): void {
  try {
    localStorage.setItem(channelStorageKey(channelId), JSON.stringify(messages.slice(-MAX_MESSAGES)));
  } catch {
  }
}

export async function loadWarRoomMessages(channelId = "crew"): Promise<WarRoomMessage[]> {
  try {
    const rows = await invoke<WarRoomMessage[]>("teammates_warroom_list", {
      limit: MAX_MESSAGES,
      channelId,
    });
    if (Array.isArray(rows)) {
      saveWarRoomMessagesLocal(rows, channelId);
      return rows;
    }
  } catch {
  }
  return loadWarRoomMessagesLocal(channelId);
}

export async function appendWarRoomMessage(msg: WarRoomMessage): Promise<WarRoomMessage> {
  const ch = msg.channelId || "crew";
  const withCh: WarRoomMessage = { ...msg, channelId: ch };
  const local = loadWarRoomMessagesLocal(ch);
  if (!local.some((m) => m.id === withCh.id)) {
    saveWarRoomMessagesLocal([...local, withCh], ch);
  }
  try {
    return await invoke<WarRoomMessage>("teammates_warroom_post", { message: withCh });
  } catch {
    return withCh;
  }
}
