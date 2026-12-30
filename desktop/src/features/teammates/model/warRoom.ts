import { trackFeatureAction } from "../../telemetry/telemetry";
import { invoke } from "@tauri-apps/api/core";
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

export function resolveWarRoomRecipients(
  text: string,
  profiles: readonly TeammateProfile[],
  allProfiles: readonly TeammateProfile[] = profiles,
) {
  const targets = new Map<string, TeammateProfile>();
  const blocked = new Map<string, string>();
  const paused = new Map<string, TeammateProfile>();
  const members = new Set(profiles.map((p) => p.id));
  const names = [...allProfiles].sort((a, b) => b.name.length - a.name.length);
  const body = text
    .replace(/^[ \t]*>.*$/gm, "")
    .replace(/```[\s\S]*?```|`[^`\n]*`/g, "");
  const tokens = /(?:^|[\s([{"',])@([^\s@]+)/gu;
  for (let token; (token = tokens.exec(body));) {
    const raw = token[1]!;
    const start = tokens.lastIndex - raw.length;
    const tail = body.slice(start).toLowerCase();
    const match = names.find(
      (p) =>
        p.name &&
        tail.startsWith(p.name.toLowerCase()) &&
        /^[\s.,!?;:)\]}"']/.test(tail[p.name.length] ?? " "),
    );
    if (!match) {
      if (raw.includes("/") || /\.\w+$/.test(raw)) continue;
      const name = raw.replace(/[.,!?;:)\]}"']+$/, "");
      blocked.set(name, `@${name} is unavailable in this channel`);
      continue;
    }
    tokens.lastIndex = start + match.name.length;
    if (
      names.some(
        (p) =>
          p.id !== match.id &&
          p.name.toLowerCase() === match.name.toLowerCase(),
      )
    ) {
      blocked.set(match.name, `More than one teammate is named @${match.name}`);
    } else if (!members.has(match.id)) {
      blocked.set(match.id, `@${match.name} is outside this channel`);
    } else if (match.status === "paused") {
      paused.set(match.id, match);
      blocked.set(match.id, `@${match.name} is paused`);
    } else {
      targets.set(match.id, match);
    }
  }
  if (!targets.size && !blocked.size) {
    const active = profiles.filter((p) => p.status !== "paused");
    const fallback = active.find((p) => p.kind === "main") ?? active[0];
    if (fallback) targets.set(fallback.id, fallback);
    else blocked.set("empty", "No available teammates in this channel");
  }
  return {
    targets: [...targets.values()],
    issues: [...blocked.values()],
    paused: [...paused.values()],
  };
}

export function routeWarRoomTargets(
  text: string,
  profiles: readonly TeammateProfile[],
): TeammateProfile[] {
  return resolveWarRoomRecipients(text, profiles).targets;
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
    localStorage.setItem(
      channelStorageKey(channelId),
      JSON.stringify(messages.slice(-MAX_MESSAGES)),
    );
  } catch {}
}

export async function loadWarRoomMessages(
  channelId = "crew",
): Promise<WarRoomMessage[]> {
  try {
    const rows = await invoke<WarRoomMessage[]>("teammates_warroom_list", {
      limit: MAX_MESSAGES,
      channelId,
    });
    if (Array.isArray(rows)) {
      saveWarRoomMessagesLocal(rows, channelId);
      return rows;
    }
  } catch {}
  return loadWarRoomMessagesLocal(channelId);
}

export async function appendWarRoomMessage(
  msg: WarRoomMessage,
): Promise<WarRoomMessage> {
  const ch = msg.channelId || "crew";
  const withCh: WarRoomMessage = { ...msg, channelId: ch };
  const local = loadWarRoomMessagesLocal(ch);
  if (!local.some((m) => m.id === withCh.id)) {
    saveWarRoomMessagesLocal([...local, withCh], ch);
  }
  try {
    const posted = await invoke<WarRoomMessage>("teammates_warroom_post", {
      message: withCh,
    });
    trackFeatureAction("warroom", "warroom_message_posted");
    return posted;
  } catch {
    return withCh;
  }
}
