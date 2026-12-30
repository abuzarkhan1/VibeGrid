import { play, setEnabled, setVolume, type SoundName } from "cuelume";
import type { LinkedWorkItemUpdateCard } from "../../inbox/model/linkedWorkItemActivity";
import {
  allowsProjectNotification,
  type NotificationSubject,
} from "../../notifications/model/notificationPreferences";
import { inboxNotificationProject } from "../../notifications/model/notificationProjects";

const KEY = "vibegrid.sounds";
const ENABLED_AT_KEY = "vibegrid.soundsEnabledAt";

export const SOUNDS_DEFAULT = true;

export const SOUNDS_VOLUME = 0.55;

export const SOUNDS_CHANGE_EVENT = "vibegrid:sounds-change";

export type SoundCue =
  | "messageSent"
  | "recordStart"
  | "recordStop"
  | "turnFailed"
  | "turnFinished"
  | "inputRequested"
  | "inboxUnseen"
  | "linkedActivity"
  | "updateAvailable"
  | "switch"
  | "copy";

const CUES: Record<SoundCue, SoundName> = {
  messageSent: "droplet",
  recordStart: "press",
  recordStop: "release",
  turnFinished: "success",
  turnFailed: "error",
  inputRequested: "arrival",
  inboxUnseen: "bloom",
  linkedActivity: "chime",
  updateAvailable: "arrival",
  switch: "toggle",
  copy: "scan",
};

export function loadSoundsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null) return SOUNDS_DEFAULT;
    return raw === "1" || raw === "true";
  } catch {
    return SOUNDS_DEFAULT;
  }
}

export function saveSoundsEnabled(value: boolean) {
  const resuming = value && !loadSoundsEnabled();
  try {
    localStorage.setItem(KEY, value ? "1" : "0");
    if (resuming) localStorage.setItem(ENABLED_AT_KEY, String(Date.now()));
  } catch {
  }
  applySoundEngine();
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(SOUNDS_CHANGE_EVENT, { detail: value }),
  );
}

const VOLUME_KEY = "vibegrid.cueVolume";

export function loadCueVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const level = Number(raw);
    if (raw?.trim() && Number.isFinite(level)) return Math.max(0, Math.min(1, level));
  } catch {}
  return SOUNDS_VOLUME;
}

export function saveCueVolume(value: number) {
  if (!Number.isFinite(value)) return;
  const level = Math.max(0, Math.min(1, value));
  try {
    localStorage.setItem(VOLUME_KEY, String(level));
  } catch {}
  setVolume(level);
}

function applySoundEngine() {
  setEnabled(loadSoundsEnabled());
  setVolume(loadCueVolume());
}

export function initSounds() {
  applySoundEngine();
}

type ProjectSoundCue =
  | "turnFailed"
  | "turnFinished"
  | "inputRequested"
  | "inboxUnseen"
  | "linkedActivity";

export function playCue(cue: Exclude<SoundCue, ProjectSoundCue>): boolean;
export function playCue(
  cue: ProjectSoundCue,
  subject: NotificationSubject,
): boolean;
export function playCue(cue: SoundCue, subject?: NotificationSubject): boolean {
  if (!loadSoundsEnabled()) return false;
  if (subject && !allowsProjectNotification(subject)) return false;
  if (subject?.occurredAt !== undefined) {
    try {
      if (subject.occurredAt < Number(localStorage.getItem(ENABLED_AT_KEY)))
        return false;
    } catch {
    }
  }
  applySoundEngine();
  if (audioContext) play(CUES[cue]);
  else captureAudioContext(() => play(CUES[cue]));
  scheduleSuspend();
  return true;
}

export const SOUNDS_SUSPEND_MS = 4_000;

let audioContext: AudioContext | undefined;
let suspendTimer: ReturnType<typeof setTimeout> | undefined;

// EXTERNAL(cuelume / CoreAudio): cuelume creates a shared AudioContext on first play without
// suspending it, and an unsuspended Web AudioContext keeps a macOS CoreAudio stream open (~6%
// coreaudiod CPU).
function captureAudioContext(run: () => void) {
  const Native =
    typeof window === "undefined" ? undefined : window.AudioContext;
  if (!Native) return run();
  window.AudioContext = class extends Native {
    constructor(options?: AudioContextOptions) {
      super(options);
      audioContext = this;
    }
  };
  try {
    run();
  } finally {
    window.AudioContext = Native;
  }
}

function scheduleSuspend() {
  if (!audioContext) return;
  clearTimeout(suspendTimer);
  suspendTimer = setTimeout(() => {
    if (audioContext?.state === "running") {
      void audioContext.suspend().catch(() => undefined);
    }
  }, SOUNDS_SUSPEND_MS);
}

let announcedUpdate: string | undefined;
const announcedLinkedActivities = new Set<string>();

export function announceLinkedActivity(
  sessionId: string,
  card: LinkedWorkItemUpdateCard | undefined,
) {
  if (!card || card.status !== "ready") return;
  const key = JSON.stringify([
    sessionId,
    card.kind,
    card.repo.toLowerCase(),
    card.number,
    card.updatedAt,
  ]);
  if (announcedLinkedActivities.has(key)) return;
  announcedLinkedActivities.add(key);
  playCue("linkedActivity", {
    projectId: inboxNotificationProject({ ...card, provider: "github" }).id,
    category: card.kind === "pr" ? "pullRequests" : "issues",
    occurredAt: card.updatedAt,
  });
}

export function announceUpdateAvailable(version: string | null) {
  if (!version) {
    announcedUpdate = undefined;
    return;
  }
  if (announcedUpdate === version) return;
  announcedUpdate = version;
  playCue("updateAvailable");
}

export function resetSoundCues() {
  announcedUpdate = undefined;
  announcedLinkedActivities.clear();
  clearTimeout(suspendTimer);
  audioContext = undefined;
}
