import type { FocusDir } from "./layout";

export type TabCommand =
  | "new-session"
  | "new"
  | "close-others"
  | "close-all"
  | "close"
  | "next"
  | "prev"
  | "cycle-next"
  | "cycle-prev"
  | "back"
  | "forward"
  | "split-right"
  | "split-down"
  | "new-terminal"
  | "new-terminal-tab"
  | "toggle-terminal"
  | "prev-session"
  | "next-session"
  | "prev-session-in-tab"
  | "next-session-in-tab"
  | "archive-session"
  | "prev-project"
  | "next-project"
  | { activate: number }
  | { focus: FocusDir };

export function tabCommand(e: KeyboardEvent): TabCommand | null {
  if (e.isComposing) return null;

  const mod = e.metaKey || e.ctrlKey;

  if (mod && e.altKey && !e.shiftKey) {
    if (e.key.toLowerCase() === "t") return "close-others";
    if (e.key === "ArrowLeft") return { focus: "left" };
    if (e.key === "ArrowRight") return { focus: "right" };
    if (e.key === "ArrowUp") return { focus: "up" };
    if (e.key === "ArrowDown") return { focus: "down" };
    return null;
  }

  if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey) {
    return e.shiftKey ? "cycle-prev" : "cycle-next";
  }

  if (!mod || e.altKey) return null;

  if (e.key === "`" || e.code === "Backquote") {
    return e.shiftKey ? "new-terminal-tab" : "new-terminal";
  }

  const key = e.key.toLowerCase();

  if (e.shiftKey) {
    if (key === "a" && !e.repeat) return "archive-session";
    if (e.key === "]" || e.key === "}") return "next";
    if (e.key === "[" || e.key === "{") return "prev";
    if (e.key === "ArrowUp") return "prev-session";
    if (e.key === "ArrowDown") return "next-session";
    if (e.key === "ArrowLeft") return "prev-project";
    if (e.key === "ArrowRight") return "next-project";
    if (key === "d") return "split-down";
    if (key === "w") return "close-all";
    return null;
  }

  if (key === "n") return "new-session";
  if (key === "t") return "new";
  if (e.key === "ArrowUp") return "prev-session-in-tab";
  if (e.key === "ArrowDown") return "next-session-in-tab";
  if (key === "w") return "close";
  if (key === "d") return "split-right";
  if (key === "j") return "toggle-terminal";
  if (e.key === "[" || e.code === "BracketLeft") return "back";
  if (e.key === "]" || e.code === "BracketRight") return "forward";
  if (key >= "1" && key <= "8") return { activate: Number(key) - 1 };
  if (key === "9") return { activate: -1 };
  return null;
}

const TAB_COMMAND_KEYBINDINGS: Record<Exclude<TabCommand, object>, string> = {
  "new-session": "Session: New",
  new: "Tab: New",
  "close-others": "Tab: Close Others",
  "close-all": "Tab: Close All",
  close: "Pane: Close",
  next: "Tab: Next",
  prev: "Tab: Previous",
  "cycle-next": "Tab: Cycle Next",
  "cycle-prev": "Tab: Cycle Previous",
  back: "Tab: Back",
  forward: "Tab: Forward",
  "split-right": "Pane: Split Right",
  "split-down": "Pane: Split Down",
  "new-terminal": "Terminal: New",
  "new-terminal-tab": "Terminal: New Tab",
  "toggle-terminal": "Terminal: Toggle Dock",
  "prev-session": "Session: Previous",
  "next-session": "Session: Next",
  "prev-session-in-tab": "Session: Previous in Current Tab",
  "next-session-in-tab": "Session: Next in Current Tab",
  "archive-session": "Session: Archive",
  "prev-project": "Project: Previous",
  "next-project": "Project: Next",
};

const KEYBINDING_TAB_COMMANDS = new Map<string, TabCommand>(
  Object.entries(TAB_COMMAND_KEYBINDINGS).map(([command, binding]) => [
    binding,
    command as Exclude<TabCommand, object>,
  ]),
);

export function tabCommandKeybinding(command: TabCommand): string {
  if (typeof command === "object" && "focus" in command) {
    const direction = command.focus[0].toUpperCase() + command.focus.slice(1);
    return `Pane: Focus ${direction}`;
  }
  if (typeof command === "object" && "activate" in command) {
    return command.activate < 0 ? "Tab: Activate Last" : "Tab: Activate 1–8";
  }
  return TAB_COMMAND_KEYBINDINGS[command];
}

export function tabCommandForKeybinding(
  binding: string,
  event: Pick<KeyboardEvent, "code">,
): TabCommand | null {
  if (binding === "Tab: Activate 1–8") {
    const digit = /^Digit([1-8])$/.exec(event.code)?.[1];
    return digit ? { activate: Number(digit) - 1 } : null;
  }
  if (binding === "Tab: Activate Last") return { activate: -1 };
  if (binding.startsWith("Pane: Focus ")) {
    return {
      focus: binding.slice("Pane: Focus ".length).toLowerCase() as FocusDir,
    };
  }
  return KEYBINDING_TAB_COMMANDS.get(binding) ?? null;
}

export function adjacentItemId(
  ids: readonly string[],
  current: string | null,
  delta: number,
): string | null {
  if (ids.length === 0) return null;
  const index = current ? ids.indexOf(current) : -1;
  if (index < 0) return delta < 0 ? ids[ids.length - 1] : ids[0];
  const next = (index + (delta < 0 ? -1 : 1) + ids.length) % ids.length;
  return ids[next] ?? null;
}

export function shouldHandleListNavigation(input: {
  blockedTarget: boolean;
  emptyComposerTarget: boolean;
  surfaceOpen: boolean;
}): boolean {
  return (
    !input.surfaceOpen && (!input.blockedTarget || input.emptyComposerTarget)
  );
}

type EscapeKeyEvent = Pick<
  KeyboardEvent,
  | "key"
  | "isComposing"
  | "defaultPrevented"
  | "repeat"
  | "metaKey"
  | "ctrlKey"
  | "altKey"
  | "shiftKey"
>;

type EscapeFocusTab = {
  id: string;
  focusedId: string;
  diffFocused?: boolean;
};

type EscapeFocusSession = {
  id: string;
  busy?: boolean;
};

function isPlainEscape(e: EscapeKeyEvent): boolean {
  return (
    e.key === "Escape" &&
    !e.isComposing &&
    !e.repeat &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey
  );
}

export function shouldStopFocusedTurnOnEscape(
  e: EscapeKeyEvent,
  options: { inTerminal: boolean; focusedSessionBusy: boolean },
): boolean {
  return (
    isPlainEscape(e) &&
    !e.defaultPrevented &&
    !options.inTerminal &&
    options.focusedSessionBusy
  );
}

export function focusedBusyAgentSessionId(
  activeTabId: string,
  tabs: readonly EscapeFocusTab[],
  sessions: readonly EscapeFocusSession[],
  projectTerminalFocused: boolean,
): string | null {
  if (projectTerminalFocused) return null;
  const tab = tabs.find((entry) => entry.id === activeTabId);
  if (!tab || tab.diffFocused) return null;
  const session = sessions.find((entry) => entry.id === tab.focusedId);
  return session?.busy === true ? session.id : null;
}

export function deferUnhandledEscape(
  e: EscapeKeyEvent,
  run: () => void,
  // EXTERNAL(DOM): Browsers can flush microtasks between window keydown listeners on the same
  // target, so deferring with setTimeout(..., 0) is required to let later listeners
  // preventDefault on the same event.
  defer: (callback: () => void) => void = (callback) => setTimeout(callback, 0),
): void {
  if (!isPlainEscape(e) || e.defaultPrevented) return;
  defer(() => {
    if (!e.defaultPrevented) run();
  });
}
