import { useSyncExternalStore } from "react";
import { keybindingShortcutLabel, subscribeKeybindings } from "./settings";

export function withShortcut(label: string, shortcut?: string) {
  return shortcut ? `${label} (${shortcut})` : label;
}

export function useShortcutLabel(command: string, fallback: string) {
  const read = () => keybindingShortcutLabel(command, fallback) ?? undefined;
  return useSyncExternalStore(subscribeKeybindings, read, read);
}
