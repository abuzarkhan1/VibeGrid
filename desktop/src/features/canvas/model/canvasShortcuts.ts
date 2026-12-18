// Keyboard shortcut map for the Design Canvas editor.
//
// Shortcuts are matched against plain key events and are ignored while focus
// is inside inputs, dialogs, menus or the inline text editor. Alt/Option
// combinations match on `code` so macOS Option glyphs (å, ∂, …) never hide
// the physical key.

export type CanvasTool = "select" | "frame" | "rect" | "text" | "hand" | "comment";

export type CanvasShortcutAction =
  | "undo"
  | "redo"
  | "delete"
  | "duplicate"
  | "rename"
  | "select-all"
  | "select-others"
  | "select-parent"
  | "select-siblings"
  | "select-children"
  | "deselect"
  | "copy"
  | "cut"
  | "paste"
  | "paste-on-top"
  | "paste-replace"
  | "copy-styles"
  | "paste-styles"
  | "ungroup"
  | "wrap-flex"
  | "add-flex"
  | "remove-flex"
  | "frame-selection"
  | "hug-content"
  | "fill-parent"
  | "library"
  | "text-bold"
  | "text-italic"
  | "text-underline"
  | "text-strikethrough"
  | "text-align-left"
  | "text-align-center"
  | "text-align-right"
  | "text-align-justify"
  | "text-size-up"
  | "text-size-down"
  | "text-weight-up"
  | "text-weight-down"
  | "text-line-height-up"
  | "text-line-height-down"
  | "text-letter-spacing-up"
  | "text-letter-spacing-down"
  | "nudge-left"
  | "nudge-right"
  | "nudge-up"
  | "nudge-down"
  | "resize-left"
  | "resize-right"
  | "resize-up"
  | "resize-down"
  | "tool-select"
  | "tool-frame"
  | "tool-rect"
  | "tool-text"
  | "tool-hand"
  | "tool-comment"
  | "zoom-in"
  | "zoom-out"
  | "zoom-fit"
  | "zoom-100"
  | "zoom-selection"
  | "next-frame"
  | "prev-frame"
  | "page-next"
  | "page-prev"
  | "hide"
  | "lock"
  | "unlock-all"
  | "front"
  | "back"
  | "forward"
  | "backward"
  | "align-left"
  | "align-right"
  | "align-top"
  | "align-bottom"
  | "align-hcenter"
  | "align-vcenter"
  | "distribute-h"
  | "distribute-v"
  | "clip-content"
  | "toggle-ui"
  | "toggle-comments"
  | "layers-tab"
  | "collapse-layers"
  | "export"
  | "copy-png"
  | "copy-code-tailwind"
  | "copy-code-css"
  | "opacity";

export interface CanvasKeyEventLike {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface CanvasShortcutMatch {
  action: CanvasShortcutAction;
  /** Nudge / resize distance in pixels for move actions. */
  step?: number;
  /** Opacity (0–1) for digit shortcuts. */
  opacity?: number;
}

export type CanvasShortcutGroup =
  | "Edit"
  | "Tools"
  | "Move"
  | "Arrange"
  | "Align"
  | "Text"
  | "View"
  | "Layers";

export interface CanvasShortcutDef {
  action: CanvasShortcutAction;
  label: string;
  keys: string;
  group: CanvasShortcutGroup;
}

export const CANVAS_NUDGE_STEP = 1;
export const CANVAS_NUDGE_LARGE_STEP = 8;
export const CANVAS_RESIZE_STEP = 1;
export const CANVAS_RESIZE_LARGE_STEP = 8;

export const CANVAS_SHORTCUTS: readonly CanvasShortcutDef[] = [
  { action: "undo", label: "Undo", keys: "Mod+Z", group: "Edit" },
  { action: "redo", label: "Redo", keys: "Mod+Shift+Z", group: "Edit" },
  { action: "copy", label: "Copy selection", keys: "Mod+C", group: "Edit" },
  { action: "cut", label: "Cut selection", keys: "Mod+X", group: "Edit" },
  { action: "paste", label: "Paste", keys: "Mod+V", group: "Edit" },
  { action: "paste-on-top", label: "Paste on top", keys: "Mod+Shift+V", group: "Edit" },
  { action: "paste-replace", label: "Paste to replace", keys: "Mod+Shift+R", group: "Edit" },
  { action: "copy-styles", label: "Copy styles", keys: "Mod+Alt+C", group: "Edit" },
  { action: "paste-styles", label: "Paste styles", keys: "Mod+Alt+V", group: "Edit" },
  { action: "ungroup", label: "Ungroup", keys: "Mod+Shift+G", group: "Edit" },
  { action: "wrap-flex", label: "Wrap in flex", keys: "Mod+Alt+G", group: "Edit" },
  { action: "duplicate", label: "Duplicate selection", keys: "Mod+D", group: "Edit" },
  { action: "rename", label: "Rename", keys: "Mod+R", group: "Edit" },
  { action: "delete", label: "Delete selection", keys: "Delete", group: "Edit" },
  { action: "select-all", label: "Select all", keys: "Mod+A", group: "Edit" },
  { action: "select-others", label: "Select others", keys: "Mod+Shift+A", group: "Edit" },
  { action: "select-parent", label: "Select parent", keys: "Shift+Enter", group: "Edit" },
  { action: "select-children", label: "Select children / edit text", keys: "Enter", group: "Edit" },
  { action: "select-siblings", label: "Select next sibling", keys: "Tab", group: "Edit" },
  { action: "deselect", label: "Deselect / cancel tool", keys: "Escape", group: "Edit" },
  { action: "tool-select", label: "Select tool", keys: "V", group: "Tools" },
  { action: "tool-hand", label: "Hand tool (hold Space to pan)", keys: "H", group: "Tools" },
  { action: "tool-frame", label: "Frame tool", keys: "F", group: "Tools" },
  { action: "tool-rect", label: "Rectangle tool", keys: "R", group: "Tools" },
  { action: "tool-text", label: "Text tool", keys: "T", group: "Tools" },
  { action: "tool-comment", label: "Comment tool", keys: "C", group: "Tools" },
  { action: "nudge-left", label: "Nudge left", keys: "←", group: "Move" },
  { action: "nudge-right", label: "Nudge right", keys: "→", group: "Move" },
  { action: "nudge-up", label: "Nudge up", keys: "↑", group: "Move" },
  { action: "nudge-down", label: "Nudge down", keys: "↓", group: "Move" },
  { action: "resize-left", label: "Resize narrower", keys: "Mod+←", group: "Move" },
  { action: "resize-right", label: "Resize wider", keys: "Mod+→", group: "Move" },
  { action: "resize-up", label: "Resize shorter", keys: "Mod+↑", group: "Move" },
  { action: "resize-down", label: "Resize taller", keys: "Mod+↓", group: "Move" },
  { action: "front", label: "Bring to front", keys: "]", group: "Arrange" },
  { action: "back", label: "Send to back", keys: "[", group: "Arrange" },
  { action: "forward", label: "Bring forward", keys: "Mod+]", group: "Arrange" },
  { action: "backward", label: "Send backward", keys: "Mod+[", group: "Arrange" },
  { action: "hide", label: "Hide selection", keys: "Mod+Shift+H", group: "Arrange" },
  { action: "lock", label: "Lock selection", keys: "Mod+Shift+L", group: "Arrange" },
  { action: "unlock-all", label: "Unlock all", keys: "Mod+Alt+Shift+L", group: "Arrange" },
  { action: "clip-content", label: "Clip content", keys: "Alt+C", group: "Arrange" },
  { action: "add-flex", label: "Add flex", keys: "Shift+A", group: "Arrange" },
  { action: "remove-flex", label: "Remove flex", keys: "Alt+Shift+A", group: "Arrange" },
  { action: "frame-selection", label: "Frame selection", keys: "Shift+F", group: "Arrange" },
  { action: "hug-content", label: "Hug content", keys: "Mod+Alt+Shift+R", group: "Arrange" },
  { action: "fill-parent", label: "Fill parent", keys: "Mod+Alt+Shift+F", group: "Arrange" },
  { action: "align-left", label: "Align left", keys: "Alt+A", group: "Align" },
  { action: "align-right", label: "Align right", keys: "Alt+D", group: "Align" },
  { action: "align-top", label: "Align top", keys: "Alt+W", group: "Align" },
  { action: "align-bottom", label: "Align bottom", keys: "Alt+S", group: "Align" },
  { action: "align-hcenter", label: "Align horizontal centres", keys: "Alt+H", group: "Align" },
  { action: "align-vcenter", label: "Align vertical centres", keys: "Alt+V", group: "Align" },
  { action: "distribute-h", label: "Distribute horizontally", keys: "Ctrl+Alt+H", group: "Align" },
  { action: "distribute-v", label: "Distribute vertically", keys: "Ctrl+Alt+V", group: "Align" },
  { action: "text-bold", label: "Bold", keys: "Mod+B", group: "Text" },
  { action: "text-italic", label: "Italic", keys: "Mod+I", group: "Text" },
  { action: "text-underline", label: "Underline", keys: "Mod+U", group: "Text" },
  { action: "text-strikethrough", label: "Strikethrough", keys: "Mod+Shift+X", group: "Text" },
  { action: "text-align-left", label: "Align text left", keys: "Mod+Alt+L", group: "Text" },
  { action: "text-align-center", label: "Align text centre", keys: "Mod+Alt+T", group: "Text" },
  { action: "text-align-right", label: "Align text right", keys: "Mod+Alt+R", group: "Text" },
  { action: "text-align-justify", label: "Justify text", keys: "Mod+Alt+J", group: "Text" },
  { action: "text-size-up", label: "Increase text size", keys: "Mod+Shift+.", group: "Text" },
  { action: "text-size-down", label: "Decrease text size", keys: "Mod+Shift+,", group: "Text" },
  { action: "text-weight-up", label: "Increase font weight", keys: "Mod+Alt+.", group: "Text" },
  { action: "text-weight-down", label: "Decrease font weight", keys: "Mod+Alt+,", group: "Text" },
  { action: "text-line-height-up", label: "Increase line height", keys: "Alt+Shift+.", group: "Text" },
  { action: "text-line-height-down", label: "Decrease line height", keys: "Alt+Shift+,", group: "Text" },
  { action: "text-letter-spacing-up", label: "Increase letter spacing", keys: "Alt+.", group: "Text" },
  { action: "text-letter-spacing-down", label: "Decrease letter spacing", keys: "Alt+,", group: "Text" },
  { action: "zoom-in", label: "Zoom in", keys: "Mod+Plus", group: "View" },
  { action: "zoom-out", label: "Zoom out", keys: "Mod+Minus", group: "View" },
  { action: "zoom-fit", label: "Zoom to fit", keys: "Shift+1", group: "View" },
  { action: "zoom-selection", label: "Zoom to selection", keys: "Shift+2", group: "View" },
  { action: "zoom-100", label: "Zoom to 100%", keys: "Mod+0", group: "View" },
  { action: "next-frame", label: "Next frame", keys: "N", group: "View" },
  { action: "prev-frame", label: "Previous frame", keys: "Shift+N", group: "View" },
  { action: "page-next", label: "Next page", keys: "PageDown", group: "View" },
  { action: "page-prev", label: "Previous page", keys: "PageUp", group: "View" },
  { action: "library", label: "Open the library", keys: "Mod+Shift+D", group: "View" },
  { action: "toggle-ui", label: "Hide or show the UI", keys: ".", group: "View" },
  { action: "layers-tab", label: "Show the Layers tab", keys: "Alt+1", group: "Layers" },
  { action: "collapse-layers", label: "Collapse all layers", keys: "Alt+L", group: "Layers" },
  { action: "toggle-comments", label: "Hide or show comments", keys: "Shift+C", group: "Layers" },
  { action: "export", label: "Export", keys: "Mod+Shift+E", group: "Layers" },
  { action: "copy-png", label: "Copy as PNG", keys: "Mod+Shift+C", group: "Layers" },
  { action: "copy-code-tailwind", label: "Copy React with Tailwind", keys: "Alt+T", group: "Layers" },
  { action: "copy-code-css", label: "Copy React with CSS", keys: "Alt+R", group: "Layers" },
  { action: "opacity", label: "Set opacity (1 = 10% … 0 = 100%)", keys: "1…0", group: "Edit" },
];

function isMod(event: CanvasKeyEventLike): boolean {
  return Boolean(event.metaKey || event.ctrlKey);
}

/** Physical key letter (`KeyA` → `a`) so Option glyphs never hide the key. */
function letterKey(event: CanvasKeyEventLike): string | null {
  const match = /^Key([A-Z])$/.exec(event.code ?? "");
  if (match) return match[1]!.toLowerCase();
  const key = event.key;
  if (key.length === 1) {
    const lower = key.toLowerCase();
    if (/^[a-z]$/.test(lower)) return lower;
  }
  return null;
}

function digitKey(event: CanvasKeyEventLike): number | null {
  const match = /^Digit([0-9])$/.exec(event.code ?? "");
  if (match) return Number(match[1]);
  if (/^[0-9]$/.test(event.key)) return Number(event.key);
  return null;
}

export interface CanvasShortcutContext {
  /** True when exactly one layer is selected; Tab cycles its siblings. */
  singleLayer?: boolean;
}

export function matchCanvasShortcut(
  event: CanvasKeyEventLike,
  context: CanvasShortcutContext = {},
): CanvasShortcutMatch | null {
  const key = event.key;
  const lower = key.length === 1 ? key.toLowerCase() : key;
  const mod = isMod(event);
  const shift = Boolean(event.shiftKey);
  const alt = Boolean(event.altKey);
  const ctrl = Boolean(event.ctrlKey);
  const meta = Boolean(event.metaKey);
  const letter = letterKey(event);
  const digit = digitKey(event);
  const code = event.code ?? "";

  // macOS distributes with Ctrl+Alt (where Ctrl is not the command key).
  if (ctrl && alt && !meta) {
    if (letter === "h") return { action: "distribute-h" };
    if (letter === "v") return { action: "distribute-v" };
  }

  // Option/Alt-only combos: align, collapse, copy code, clip content, layers
  // tab, text metrics and line-height steps.
  if (alt && !mod) {
    if (shift && (code === "Period" || key === ">" || key === ".")) {
      return { action: "text-line-height-up" };
    }
    if (shift && (code === "Comma" || key === "<" || key === ",")) {
      return { action: "text-line-height-down" };
    }
    if (shift && letter === "a") return { action: "remove-flex" };
    if (code === "Period" || key === "." || key === ">") {
      return { action: "text-letter-spacing-up" };
    }
    if (code === "Comma" || key === "," || key === "<") {
      return { action: "text-letter-spacing-down" };
    }
    if (code === "Digit1") return { action: "layers-tab" };
    if (letter === "a") return { action: "align-left" };
    if (letter === "d") return { action: "align-right" };
    if (letter === "w") return { action: "align-top" };
    if (letter === "s") return { action: "align-bottom" };
    if (letter === "h") return { action: "align-hcenter" };
    if (letter === "v") return { action: "align-vcenter" };
    if (letter === "l") return { action: "collapse-layers" };
    if (letter === "t") return { action: "copy-code-tailwind" };
    if (letter === "r") return { action: "copy-code-css" };
    if (letter === "c") return { action: "clip-content" };
    return null;
  }

  if (mod && alt) {
    if (shift && letter === "l") return { action: "unlock-all" };
    if (shift && letter === "h") return { action: "distribute-h" };
    if (shift && letter === "v") return { action: "distribute-v" };
    if (shift && letter === "r") return { action: "hug-content" };
    if (shift && letter === "f") return { action: "fill-parent" };
    if (!shift && letter === "g") return { action: "wrap-flex" };
    if (!shift && letter === "l") return { action: "text-align-left" };
    if (!shift && letter === "t") return { action: "text-align-center" };
    if (!shift && letter === "r") return { action: "text-align-right" };
    if (!shift && letter === "j") return { action: "text-align-justify" };
    if (!shift && (code === "Period" || key === "." || key === ">")) {
      return { action: "text-weight-up" };
    }
    if (!shift && (code === "Comma" || key === "," || key === "<")) {
      return { action: "text-weight-down" };
    }
    if (!shift && letter === "c") return { action: "copy-styles" };
    if (!shift && letter === "v") return { action: "paste-styles" };
    return null;
  }

  if (mod && shift) {
    if (letter === "z") return { action: "redo" };
    if (letter === "a") return { action: "select-others" };
    if (letter === "h") return { action: "hide" };
    if (letter === "l") return { action: "lock" };
    if (letter === "e") return { action: "export" };
    if (letter === "c") return { action: "copy-png" };
    if (letter === "v") return { action: "paste-on-top" };
    if (letter === "r") return { action: "paste-replace" };
    if (letter === "g") return { action: "ungroup" };
    if (letter === "d") return { action: "library" };
    if (letter === "x") return { action: "text-strikethrough" };
    if (code === "Period" || key === ">" || key === ".") return { action: "text-size-up" };
    if (code === "Comma" || key === "<" || key === ",") return { action: "text-size-down" };
    return null;
  }

  if (mod) {
    if (letter === "z") return { action: "undo" };
    if (letter === "y") return { action: "redo" };
    if (key === "Backspace" || key === "Delete") return { action: "ungroup" };
    if (letter === "c") return { action: "copy" };
    if (letter === "x") return { action: "cut" };
    if (letter === "v") return { action: "paste" };
    if (letter === "d") return { action: "duplicate" };
    if (letter === "a") return { action: "select-all" };
    if (letter === "b") return { action: "text-bold" };
    if (letter === "i") return { action: "text-italic" };
    if (letter === "u") return { action: "text-underline" };
    if (letter === "r") return { action: "rename" };
    if (key === "0" || key === ")") return { action: "zoom-100" };
    if (key === "=" || key === "+" || code === "Equal" || code === "NumpadAdd") {
      return { action: "zoom-in" };
    }
    if (key === "-" || key === "_" || code === "Minus" || code === "NumpadSubtract") {
      return { action: "zoom-out" };
    }
    if (key === "]") return { action: "forward" };
    if (key === "[") return { action: "backward" };
    if (key === "\\") return { action: "toggle-ui" };
    const step = shift ? CANVAS_RESIZE_LARGE_STEP : CANVAS_RESIZE_STEP;
    if (key === "ArrowLeft") return { action: "resize-left", step };
    if (key === "ArrowRight") return { action: "resize-right", step };
    if (key === "ArrowUp") return { action: "resize-up", step };
    if (key === "ArrowDown") return { action: "resize-down", step };
    return null;
  }

  if (shift) {
    if (digit === 1 || key === "!") return { action: "zoom-fit" };
    if (digit === 2 || key === "@") return { action: "zoom-selection" };
    if (digit === 0 || key === ")") return { action: "zoom-100" };
    if (letter === "a") return { action: "add-flex" };
    if (letter === "f") return { action: "frame-selection" };
    if (key === "Enter" || key === "\\") return { action: "select-parent" };
    if (letter === "c") return { action: "toggle-comments" };
    if (letter === "n") return { action: "prev-frame" };
    if (key === "ArrowLeft") return { action: "nudge-left", step: CANVAS_NUDGE_LARGE_STEP };
    if (key === "ArrowRight") return { action: "nudge-right", step: CANVAS_NUDGE_LARGE_STEP };
    if (key === "ArrowUp") return { action: "nudge-up", step: CANVAS_NUDGE_LARGE_STEP };
    if (key === "ArrowDown") return { action: "nudge-down", step: CANVAS_NUDGE_LARGE_STEP };
    return null;
  }

  if (key === "Escape") return { action: "deselect" };
  if (key === "Delete" || key === "Backspace") return { action: "delete" };
  if (key === "F2") return { action: "rename" };
  if (key === "Enter") return { action: "select-children" };
  if (key === "Tab" && context.singleLayer) return { action: "select-siblings" };
  if (key === "]") return { action: "front" };
  if (key === "[") return { action: "back" };
  if (key === ".") return { action: "toggle-ui" };
  if (key === "\\") return { action: "select-parent" };
  if (key === "PageDown") return { action: "page-next" };
  if (key === "PageUp") return { action: "page-prev" };
  if (letter === "n") return { action: "next-frame" };
  if (digit !== null) {
    // Digits set opacity: 1 → 10% … 9 → 90%, 0 → 100%.
    return { action: "opacity", opacity: digit === 0 ? 1 : digit / 10 };
  }
  if (lower === "v") return { action: "tool-select" };
  if (lower === "h") return { action: "tool-hand" };
  if (lower === "f") return { action: "tool-frame" };
  if (lower === "r") return { action: "tool-rect" };
  if (lower === "t") return { action: "tool-text" };
  if (lower === "c" || lower === "y") return { action: "tool-comment" };
  if (key === "ArrowLeft") return { action: "nudge-left", step: CANVAS_NUDGE_STEP };
  if (key === "ArrowRight") return { action: "nudge-right", step: CANVAS_NUDGE_STEP };
  if (key === "ArrowUp") return { action: "nudge-up", step: CANVAS_NUDGE_STEP };
  if (key === "ArrowDown") return { action: "nudge-down", step: CANVAS_NUDGE_STEP };
  return null;
}

const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
]);

function isTextControl(element: Element): boolean {
  if (element.tagName === "TEXTAREA" || element.tagName === "SELECT") return true;
  if (element.tagName === "INPUT") {
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * True when keyboard shortcuts must not run: form fields, contenteditable
 * regions, dialogs, menus or the canvas inline text editor.
 */
export function isEditableShortcutTarget(
  target: EventTarget | null,
): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const element = target as Element & { isContentEditable?: boolean };
  if (isTextControl(element)) return true;
  if (element.isContentEditable === true) return true;
  if (element.closest("[contenteditable='true'], [contenteditable='plaintext-only']")) {
    return true;
  }
  if (
    element.closest(
      "[role='dialog'], [role='menu'], [role='listbox'], [role='tree'], [data-canvas-text-editor]",
    )
  ) {
    return true;
  }
  return false;
}

/** Groups shortcut definitions for the keyboard shortcut sheet. */
export function canvasShortcutGroups(): Array<{
  group: string;
  shortcuts: CanvasShortcutDef[];
}> {
  const order: CanvasShortcutGroup[] = [
    "Edit",
    "Tools",
    "Move",
    "Arrange",
    "Align",
    "Text",
    "View",
    "Layers",
  ];
  return order.map((group) => ({
    group,
    shortcuts: CANVAS_SHORTCUTS.filter((entry) => entry.group === group),
  }));
}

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

/** Spells a shortcut string for the platform, e.g. `Mod+Shift+Z` → `⌘⇧Z`. */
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
