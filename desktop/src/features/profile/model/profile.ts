import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";

export type NameSource = "custom" | "git" | "account" | "username" | "none";

type DetectedProfile = {
  name: string | null;
  source: Exclude<NameSource, "custom">;
  photo: string | null;
};

export type Profile = {
  name: string;
  source: NameSource;
  photo: string | null;
  initials: string;
  ready: boolean;
};

const NAME_KEY = "vibegrid.profileName";
const FALLBACK_NAME = "You";
export const PROFILE_NAME_LIMIT = 60;

function readCustomName(): string | null {
  try {
    return localStorage.getItem(NAME_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function profileInitials(name: string): string {
  const words = name
    .split(/[\s._-]+/)
    .map((word) => [...word].find((letter) => /[\p{L}\p{N}]/u.test(letter)))
    .filter((letter): letter is string => !!letter);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked.join("").toLocaleUpperCase() || "?";
}

function buildProfile(
  detected: DetectedProfile | null,
  custom: string | null,
): Profile {
  const name = custom ?? detected?.name ?? FALLBACK_NAME;
  return {
    name,
    source: custom ? "custom" : (detected?.source ?? "none"),
    photo: detected?.photo ?? null,
    initials: profileInitials(name),
    ready: detected != null || custom != null,
  };
}

let detected: DetectedProfile | null = null;
let loading: Promise<void> | null = null;
let profile = buildProfile(null, readCustomName());
const listeners = new Set<() => void>();

function publish() {
  profile = buildProfile(detected, readCustomName());
  for (const listener of listeners) listener();
}

function detect() {
  loading ??= invoke<DetectedProfile | null>("user_profile")
    .catch(() => null)
    .then((result) => {
      detected = {
        name: result?.name ?? null,
        source: result?.source ?? "none",
        photo: result?.photo ?? null,
      };
      publish();
    });
  return loading;
}

export function saveProfileName(value: string) {
  const name = value.trim().slice(0, PROFILE_NAME_LIMIT);
  try {
    if (name && name !== detected?.name) localStorage.setItem(NAME_KEY, name);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    return;
  }
  publish();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProfile(): Profile {
  useEffect(() => void detect(), []);
  return useSyncExternalStore(
    subscribe,
    () => profile,
    () => profile,
  );
}
