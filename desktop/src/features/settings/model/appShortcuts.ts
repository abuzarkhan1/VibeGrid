import {
  keybindingPressed,
  loadNotesEnabled,
  matchCustomKeybinding,
  type ShortcutEvent,
} from "./settings";
import { CANVAS_INCLUDED } from "../../canvas/model/canvasFeature";

type AppShortcutEvent = ShortcutEvent & {
  key: string;
  isComposing: boolean;
};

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
  ...(CANVAS_INCLUDED
    ? [["App: Canvas", "e", true] as [string, string, boolean]]
    : []),
];

const APP_COMMANDS = new Set(APP_SHORTCUTS.map(([command]) => command));

function insideCanvasEditor(node: unknown): boolean {
  const closest = (node as { closest?: (selector: string) => unknown } | null)
    ?.closest;
  if (typeof closest !== "function") return false;
  return Boolean(closest.call(node, "[data-canvas-editor]"));
}

export function isCanvasEditorFocused(
  target: unknown,
  activeElement: unknown,
): boolean {
  return insideCanvasEditor(target) || insideCanvasEditor(activeElement);
}

export function resolveAppShortcut(event: AppShortcutEvent): string | null {
  if (event.isComposing) return null;
  const custom = matchCustomKeybinding(event);
  if (custom === "App: Notes" && !loadNotesEnabled()) return null;
  if (custom && APP_COMMANDS.has(custom))
    return keybindingPressed(custom, event, false) ? custom : null;
  if (!event.metaKey && !event.ctrlKey) return null;
  if (event.altKey) return null;
  const key = event.key.toLowerCase();
  for (const [command, expected, shift] of APP_SHORTCUTS) {
    if (key !== expected || event.shiftKey !== shift) continue;
    if (command === "App: Notes" && !loadNotesEnabled()) return null;
    return keybindingPressed(command, event, true) ? command : null;
  }
  return null;
}
