const KEY_LABELS_MAC: Record<string, string> = {
  Mod: "⌘",
  Shift: "⇧",
  Alt: "⌥",
  Ctrl: "⌃",
  Enter: "↵",
  Delete: "⌫",
  Backspace: "⌫",
  Escape: "Esc",
  Left: "←",
  Right: "→",
  Up: "↑",
  Down: "↓",
  Plus: "+",
  Minus: "-",
  PageDown: "PgDn",
  PageUp: "PgUp",
  BracketRight: "]",
  BracketLeft: "[",
  Backslash: "\\",
  Period: ".",
};

const KEY_LABELS_OTHER: Record<string, string> = {
  Mod: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
  Ctrl: "Ctrl",
  Delete: "Del",
  Backspace: "Backspace",
  Escape: "Esc",
  Left: "←",
  Right: "→",
  Up: "↑",
  Down: "↓",
  Plus: "+",
  Minus: "-",
  PageDown: "PgDn",
  PageUp: "PgUp",
  BracketRight: "]",
  BracketLeft: "[",
  Backslash: "\\",
  Period: ".",
};

export function formatShortcutKeys(keys: string): string {
  const mac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const labels = mac ? KEY_LABELS_MAC : KEY_LABELS_OTHER;
  const parts = keys.split("+").map((part) => {
    if (part === "") return "+";
    return labels[part] ?? part;
  });
  return mac ? parts.join("") : parts.join("+");
}
