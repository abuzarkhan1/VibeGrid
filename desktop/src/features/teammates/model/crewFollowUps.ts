import { invoke, isTauri } from "@tauri-apps/api/core";

export type FollowUpTopic =
  "commitment" | "deadline" | "waiting-reply" | "next-step" | "idea";

export type FollowUpStatus = "open" | "done" | "dismissed";

export type FollowUpItem = {
  readonly id: string;
  readonly topic: FollowUpTopic;
  readonly title: string;
  readonly sourceTeammateId: string;
  readonly sourceMessageId?: string | null | undefined;
  readonly dueAt?: number | null | undefined;
  readonly snoozedUntil?: number | null | undefined;
  readonly status: FollowUpStatus;
  readonly priority: "low" | "normal" | "high";
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type ProactivitySettings = {
  readonly primaryAgentId: string;
  readonly enabledTopics: readonly FollowUpTopic[];
  readonly cadenceMinutes: number;
};

export const ALL_FOLLOWUP_TOPICS: readonly {
  readonly id: FollowUpTopic;
  readonly label: string;
  readonly detail: string;
}[] = [
  {
    id: "commitment",
    label: "Commitments",
    detail: "Promises made to ship or follow up",
  },
  {
    id: "deadline",
    label: "Deadlines",
    detail: "Time-bound dates, releases, and SLAs",
  },
  {
    id: "waiting-reply",
    label: "Waiting replies",
    detail: "Open questions awaiting answers",
  },
  {
    id: "next-step",
    label: "Next steps",
    detail: "Actionable follow-on tasks",
  },
  {
    id: "idea",
    label: "Ideas",
    detail: "Captured improvements to revisit later",
  },
];

const LOCAL_KEY = "vibegrid:crew-followups:v1";
const SETTINGS_KEY = "vibegrid:crew-proactivity-settings:v1";

export function filterDueFollowUps(
  items: readonly FollowUpItem[],
  nowMs = Date.now(),
): FollowUpItem[] {
  return items.filter((item) => {
    if (item.status !== "open") return false;
    if (item.snoozedUntil && item.snoozedUntil > nowMs) return false;
    return true;
  });
}

export function extractFollowUpsFromText(
  text: string,
  sourceTeammateId: string,
  sourceMessageId?: string,
): FollowUpItem[] {
  const now = Date.now();
  const out: FollowUpItem[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const clean = line.replace(/^[-*•]\s*/, "");
    if (/deadline|due by|before \d|by tomorrow|by friday/i.test(clean)) {
      out.push({
        id: `fu-${sourceMessageId || now}-${out.length}`,
        topic: "deadline",
        title: clean.slice(0, 140),
        sourceTeammateId,
        sourceMessageId,
        dueAt: now + 24 * 3_600_000,
        snoozedUntil: null,
        status: "open",
        priority: "high",
        createdAt: now,
        updatedAt: now,
      });
    } else if (
      /i will|i'll|next step|todo:|follow up|waiting (?:for|on)|awaiting (?:a )?(?:response|reply)|^idea:/i.test(
        clean,
      )
    ) {
      out.push({
        id: `fu-${sourceMessageId || now}-${out.length}`,
        topic: /^idea:/i.test(clean)
          ? "idea"
          : /waiting (?:for|on)|awaiting/i.test(clean)
            ? "waiting-reply"
            : /next step|todo:/i.test(clean)
              ? "next-step"
              : "commitment",
        title: clean.slice(0, 140),
        sourceTeammateId,
        sourceMessageId,
        dueAt: null,
        snoozedUntil: null,
        status: "open",
        priority: "normal",
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  return out;
}

export function loadProactivitySettings(): ProactivitySettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw) as ProactivitySettings;
  } catch {}
  return {
    primaryAgentId: "lead",
    enabledTopics: ALL_FOLLOWUP_TOPICS.map((t) => t.id),
    cadenceMinutes: 30,
  };
}

export function saveProactivitySettings(
  patch: Partial<ProactivitySettings>,
): ProactivitySettings {
  const next = { ...loadProactivitySettings(), ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

function readLocal(): FollowUpItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as FollowUpItem[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(items: FollowUpItem[]): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(items));
  } catch {}
}

export async function listFollowUps(): Promise<FollowUpItem[]> {
  if (isTauri()) {
    try {
      const rows = await invoke<FollowUpItem[]>("teammates_followups_list");
      if (Array.isArray(rows)) return rows;
    } catch {}
  }
  return readLocal();
}

export async function upsertFollowUp(
  item: FollowUpItem,
): Promise<FollowUpItem[]> {
  if (isTauri()) {
    try {
      await invoke("teammates_followups_upsert", { item });
      return listFollowUps();
    } catch {}
  }
  const next = [item, ...readLocal().filter((i) => i.id !== item.id)];
  writeLocal(next);
  return next;
}

export async function snoozeFollowUp(
  id: string,
  durationMs: number,
): Promise<FollowUpItem[]> {
  const until = Date.now() + durationMs;
  if (isTauri()) {
    try {
      await invoke("teammates_followups_snooze", { id, snoozedUntil: until });
      return listFollowUps();
    } catch {}
  }
  const next = readLocal().map((i) =>
    i.id === id ? { ...i, snoozedUntil: until, updatedAt: Date.now() } : i,
  );
  writeLocal(next);
  return next;
}

export async function setFollowUpStatus(
  id: string,
  status: FollowUpStatus,
): Promise<FollowUpItem[]> {
  if (isTauri()) {
    try {
      await invoke("teammates_followups_set_status", { id, status });
      return listFollowUps();
    } catch {}
  }
  const next = readLocal().map((i) =>
    i.id === id ? { ...i, status, updatedAt: Date.now() } : i,
  );
  writeLocal(next);
  return next;
}

export function dueReminder(items:readonly FollowUpItem[],prefs:ProactivitySettings,now:number){
  return filterDueFollowUps(items,now).filter(i=>prefs.enabledTopics.includes(i.topic)&&(!i.dueAt||i.dueAt<=now))
    .sort((a,b)=>(a.dueAt??Infinity)-(b.dueAt??Infinity)||a.createdAt-b.createdAt)[0];
}

export async function checkFollowUps(now:number,notify:(item:FollowUpItem,primary:string)=>void){
  const prefs=loadProactivitySettings();
  const key="crew:lastFollowUpCheck";
  if(now-Number(localStorage.getItem(key)||0)<Math.max(1,prefs.cadenceMinutes)*60000)return;
  localStorage.setItem(key,String(now));
  const rows=await listFollowUps();
  window.dispatchEvent(new CustomEvent("crew:followups",{detail:rows}));
  const seen=JSON.parse(localStorage.getItem("crew:followupAlerts")||"{}") as Record<string,number>;
  const next=dueReminder(rows.filter(i=>seen[i.id]!==i.updatedAt),prefs,now);
  if(!next)return;
  notify(next,prefs.primaryAgentId);
  localStorage.setItem("crew:followupAlerts",JSON.stringify(Object.fromEntries(rows.filter(i=>seen[i.id]||i.id===next.id).map(i=>[i.id,i.id===next.id?i.updatedAt:seen[i.id]]))));
}
