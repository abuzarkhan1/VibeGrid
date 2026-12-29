export type TeammateNotificationLevel = "all" | "needs-me" | "errors-only" | "muted";
export type CrewSoundChoice = "chime" | "pop" | "ping" | "subtle" | "none";
export type TeammateNotifyEventKind =
  | "reply"
  | "approval"
  | "question"
  | "error"
  | "quiet-watch";

const LEVELS_KEY = "vibegrid:crew-notify-levels";
const SOUND_KEY = "vibegrid:crew-notify-sound";

export function loadTeammateNotificationLevels(): Record<string, TeammateNotificationLevel> {
  try {
    const raw = localStorage.getItem(LEVELS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, TeammateNotificationLevel>)
      : {};
  } catch {
    return {};
  }
}

export function getTeammateNotificationLevel(teammateId: string): TeammateNotificationLevel {
  return loadTeammateNotificationLevels()[teammateId] ?? "all";
}

export function setTeammateNotificationLevel(
  teammateId: string,
  level: TeammateNotificationLevel,
): void {
  setNotificationChoices(teammateId,null);
  const all = loadTeammateNotificationLevels();
  if (level === "all") delete all[teammateId];
  else all[teammateId] = level;
  try {
    localStorage.setItem(LEVELS_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent("vibegrid:crew-notify-prefs-changed"));
  } catch {
  }
}

export function loadCrewSoundChoice(): CrewSoundChoice {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    if (raw === "chime" || raw === "pop" || raw === "ping" || raw === "subtle" || raw === "none") {
      return raw;
    }
  } catch {
  }
  return "chime";
}

export function saveCrewSoundChoice(choice: CrewSoundChoice): void {
  try {
    localStorage.setItem(SOUND_KEY, choice);
  } catch {
  }
}

export function shouldNotifyTeammateEvent(
  level: TeammateNotificationLevel,
  kind: TeammateNotifyEventKind,
): boolean {
  if (kind === "quiet-watch") return false;
  if (level === "muted") return false;
  if (level === "errors-only") return kind === "error";
  if (level === "needs-me") {
    return kind === "approval" || kind === "question" || kind === "error";
  }
  return true;
}

export function playCrewSound(choice: CrewSoundChoice = loadCrewSoundChoice()): void {
  if (choice === "none" || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const freqs: Record<Exclude<CrewSoundChoice, "none">, [number, number, number]> = {
      chime: [660, 880, 0.16],
      pop: [420, 560, 0.08],
      ping: [980, 980, 0.14],
      subtle: [520, 580, 0.1],
    };
    const [f1, f2, dur] = freqs[choice];
    osc.type = "sine";
    osc.frequency.setValueAtTime(f1, now);
    if (f2 !== f1) osc.frequency.exponentialRampToValueAtTime(f2, now + dur * 0.6);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
    window.setTimeout(() => void ctx.close().catch(() => {}), Math.ceil((dur + 0.1) * 1000));
  } catch {
  }
}

export const notificationEvents=["reply","approval","question","error"] as const;
export function notificationChoices(id:string){
 const level=getTeammateNotificationLevel(id);
 const defaults=notificationEvents.filter(event=>shouldNotifyTeammateEvent(level,event));
 if(level==="muted")return [];
 try{
   const raw=JSON.parse(localStorage.getItem("crew:events:"+id)??"null");
   return Array.isArray(raw)?notificationEvents.filter(event=>raw.includes(event)):defaults;
 }catch{return defaults;}
}
export function setNotificationChoices(id:string,events:readonly string[]|null){
 try{
   if(events)localStorage.setItem("crew:events:"+id,JSON.stringify(events));
   else localStorage.removeItem("crew:events:"+id);
 }catch{}
}
