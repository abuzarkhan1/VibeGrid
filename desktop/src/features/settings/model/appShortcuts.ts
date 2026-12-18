import {
  keybindingPressed,
  matchCustomKeybinding,
  type ShortcutEvent,
} from "./settings";

type AppShortcutEvent = ShortcutEvent & {
  key: string;
  isComposing: boolean;
};

/** command, key, and whether Shift must be held. */
const APP_SHORTCUTS: [string, string, boolean][] = [
  ["App: New Window", "n", true],
  ["App: Open Project", "o", false],
  ["App: Toggle Sidebar", "b", false],
  ["App: Toggle Session Sidebar", "b", true],
  ["App: Toggle Mono", "i", false],
  ["App: Go to File", "p", false],
  ["App: Command Palette", "p", true],
  ["View: Reload", "r", true],
  ["App: Search", "k", false],
  ["App: Settings", ",", false],
  ["App: Find in Files", "f", true],
  ["App: Inbox", "i", true],
  ["App: Notes", "o", true],
  ["App: Canvas", "e", true],
];

const APP_COMMANDS = new Set(APP_SHORTCUTS.map(([command]) => command));

function insideCanvasEditor(node: unknown): boolean {
  const closest = (node as { closest?: (selector: string) => unknown } | null)
    ?.closest;
  if (typeof closest !== "function") return false;
  return Boolean(closest.call(node, "[data-canvas-editor]"));
}

/**
 * Whether a key press belongs to the focused Design Canvas editor rather than
 * to workspace tab chords or app shortcuts. The canvas has its own key map and
 * claims chords such as Mod+Shift+E (export) while it holds focus, so the
 * workspace handler must step aside instead of firing an app command first.
 */
export function isCanvasEditorFocused(
  target: unknown,
  activeElement: unknown,
): boolean {
  return insideCanvasEditor(target) || insideCanvasEditor(activeElement);
}

/**
 * Which app command a key press should run, or null. Ignores the event during
 * IME composition so a chord cannot interrupt a composition, and honours a
 * rebound or disabled shortcut through `keybindingPressed`.
 */
export function resolveAppShortcut(event: AppShortcutEvent): string | null {
  if (event.isComposing) return null;
  // A rebound chord is resolved before the default table, otherwise recording
  // a new combination could never fire, and it may legitimately be Alt-only.
  const custom = matchCustomKeybinding(event);
  if (custom && APP_COMMANDS.has(custom))
    return keybindingPressed(custom, event, false) ? custom : null;
  if (!event.metaKey && !event.ctrlKey) return null;
  if (event.altKey) return null;
  const key = event.key.toLowerCase();
  for (const [command, expected, shift] of APP_SHORTCUTS) {
    if (key !== expected || event.shiftKey !== shift) continue;
    return keybindingPressed(command, event, true) ? command : null;
  }
  return null;
}
