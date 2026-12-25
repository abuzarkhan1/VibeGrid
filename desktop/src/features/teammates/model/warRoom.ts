import { invoke } from "@tauri-apps/api/core";
import { extractMentionedTeammates } from "./crewComposerTokens";
import type { TeammateProfile } from "./types";

export type WarRoomMessage = {
  readonly id: string;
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
}): string {
  const recent = input.history
    .slice(-10)
    .map((m) => `${m.senderName}: ${m.text.slice(0, 320)}`)
    .join("\n");
  const peerList = input.peers
    .filter((p) => p.id !== input.teammate.id)
    .map((p) => `@${p.name} (${p.role || "teammate"})`)
    .join(", ");
  return [
    `[#crew War Room message for ${input.teammate.name}]`,
    peerList ? `Other teammates in this channel: ${peerList}` : "",
    recent ? `Recent #crew channel context:\n${recent}` : "",
    "",
    `Latest message from user:\n${input.message}`,
    "",
    "Respond concisely from your own role's perspective. If your part requires code changes or checks, handle your slice directly and report back clearly.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function loadWarRoomMessagesLocal(): WarRoomMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WarRoomMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveWarRoomMessagesLocal(messages: readonly WarRoomMessage[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_MESSAGES)));
  } catch {
  }
}

export async function loadWarRoomMessages(): Promise<WarRoomMessage[]> {
  try {
    const rows = await invoke<WarRoomMessage[]>("teammates_warroom_list", { limit: MAX_MESSAGES });
    if (Array.isArray(rows)) {
      saveWarRoomMessagesLocal(rows);
      return rows;
    }
  } catch {
  }
  return loadWarRoomMessagesLocal();
}

export async function appendWarRoomMessage(msg: WarRoomMessage): Promise<WarRoomMessage> {
  const local = loadWarRoomMessagesLocal();
  if (!local.some((m) => m.id === msg.id)) {
    saveWarRoomMessagesLocal([...local, msg]);
  }
  try {
    return await invoke<WarRoomMessage>("teammates_warroom_post", { message: msg });
  } catch {
    return msg;
  }
}
