export type TeammateVoicePref = {
  readonly voiceName: string;
  readonly rate: number;
};

export type SpeakingState = {
  readonly speaking: boolean;
  readonly paused: boolean;
  readonly teammateId: string | null;
  readonly label: string;
  readonly rate: number;
};

const VOICE_PREFS_KEY = "vibegrid:crew-voice-prefs:v1";

const listeners = new Set<(state: SpeakingState) => void>();
let currentState: SpeakingState = {
  speaking: false,
  paused: false,
  teammateId: null,
  label: "",
  rate: 1,
};
let lastSpokenPayload: { teammateId: string; label: string; text: string; voiceId?: string } | null = null;

function notify(): void {
  for (const fn of listeners) fn(currentState);
}

export function subscribeSpeakingState(fn: (state: SpeakingState) => void): () => void {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " code snippet omitted ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function loadTeammateVoicePref(teammateId: string): TeammateVoicePref {
  try {
    const raw = localStorage.getItem(VOICE_PREFS_KEY);
    if (raw) {
      const map = JSON.parse(raw) as Record<string, TeammateVoicePref>;
      if (map[teammateId]) return map[teammateId]!;
    }
  } catch {
  }
  return { voiceName: "", rate: 1 };
}

export function saveTeammateVoicePref(
  teammateId: string,
  pref: Partial<TeammateVoicePref>,
): TeammateVoicePref {
  const next = { ...loadTeammateVoicePref(teammateId), ...pref };
  try {
    const raw = localStorage.getItem(VOICE_PREFS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, TeammateVoicePref>) : {};
    map[teammateId] = next;
    localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(map));
  } catch {
  }
  return next;
}

export function speakTeammateMessage({
  teammateId,
  label,
  text,
  voiceId,
  rate,
}: {
  readonly teammateId: string;
  readonly label?: string;
  readonly text: string;
  readonly voiceId?: string;
  readonly rate?: number;
}): boolean {
  const spoken = stripMarkdownForSpeech(text);
  if (!spoken) return false;
  const pref = loadTeammateVoicePref(teammateId);
  const chosenRate = rate ?? pref.rate ?? 1;
  const chosenVoice = voiceId ?? pref.voiceName ?? "";

  lastSpokenPayload = { teammateId, label: label || "Reading message", text: spoken, voiceId: chosenVoice };
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  const UtteranceCtor =
    typeof window !== "undefined" ? window.SpeechSynthesisUtterance : undefined;

  currentState = {
    speaking: true,
    paused: false,
    teammateId,
    label: label || "Reading message",
    rate: chosenRate,
  };
  notify();

  if (synth && UtteranceCtor) {
    try {
      synth.cancel();
      const utt = new UtteranceCtor(spoken);
      utt.rate = chosenRate;
      if (chosenVoice) {
        const match = synth.getVoices().find((v) => v.name === chosenVoice);
        if (match) utt.voice = match;
      }
      utt.onend = () => {
        currentState = { ...currentState, speaking: false, paused: false };
        notify();
      };
      utt.onerror = () => {
        currentState = { ...currentState, speaking: false, paused: false };
        notify();
      };
      synth.speak(utt);
    } catch {
    }
  }
  return true;
}

export function setSpeakingRate(rate: number): void {
  currentState = { ...currentState, rate };
  if (currentState.speaking && lastSpokenPayload) {
    saveTeammateVoicePref(lastSpokenPayload.teammateId, { rate });
    speakTeammateMessage({ ...lastSpokenPayload, rate });
    return;
  }
  notify();
}

export function togglePauseSpeaking(): void {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  if (!currentState.speaking) return;
  if (currentState.paused) {
    synth?.resume();
    currentState = { ...currentState, paused: false };
  } else {
    synth?.pause();
    currentState = { ...currentState, paused: true };
  }
  notify();
}

export function stopSpeaking(): void {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  try {
    synth?.cancel();
  } catch {
  }
  currentState = {
    speaking: false,
    paused: false,
    teammateId: null,
    label: "",
    rate: currentState.rate,
  };
  notify();
}

export type MeetCommandParse =
  | { readonly action: "join"; readonly url: string; readonly requiresConsent: true }
  | { readonly action: "leave" };

export function parseMeetSlashCommand(input: string): MeetCommandParse | null {
  const trimmed = input.trim();
  if (/^\/meet\s+leave$/i.test(trimmed)) {
    return { action: "leave" };
  }
  const m = trimmed.match(/^\/meet\s+(https?:\/\/\S+)$/i);
  if (m) {
    return { action: "join", url: m[1]!, requiresConsent: true };
  }
  return null;
}
