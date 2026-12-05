import {
  loadKeybindingOverrides,
  saveKeybindingOverride,
  validateKeybindingShortcut,
  type KeybindingOverride,
  type KeybindingOverrides,
} from "./settings";
import { withShortcutTransaction } from "./shortcutTransaction";

/** Keep the native menu and persisted shortcuts synchronized across editors. */
export function saveKeybindingTransaction(
  command: string,
  override: KeybindingOverride,
  setNative?: (overrides: KeybindingOverrides) => Promise<void>,
): Promise<void> {
  return withShortcutTransaction(async () => {
    if (!setNative) {
      saveKeybindingOverride(command, override);
      return;
    }
    const previous = loadKeybindingOverrides();
    const next = { ...previous };
    if (override.disabled) next[command] = { disabled: true };
    else if (override.shortcut)
      next[command] = {
        shortcut: validateKeybindingShortcut(command, override.shortcut),
      };
    else delete next[command];
    await setNative(next);
    try {
      saveKeybindingOverride(command, override);
    } catch (error) {
      await setNative(previous).catch(() => {});
      throw error;
    }
  });
}
