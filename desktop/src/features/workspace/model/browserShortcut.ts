/**
 * A browser shortcut the native pane chrome could not see: a focused child
 * webview keeps the keyboard, so the host intercepts ⌘T, ⌘W and ⌘1–9 there
 * and reports them as an event naming the pane.
 */
export type BrowserShortcutEvent = {
  pane: string;
  action: string;
  /** Zero-based tab position; -1 is the last tab, as in `tabCommand`. */
  index?: number;
};

export type BrowserShortcutHandlers = {
  onNewTab: (paneId: string) => void;
  onCloseTab: (paneId: string) => void;
  onActivateTab: (paneId: string, index: number) => void;
};

export function applyBrowserShortcut(
  event: BrowserShortcutEvent,
  handlers: BrowserShortcutHandlers,
): void {
  if (!event.pane) return;
  switch (event.action) {
    case "new":
      handlers.onNewTab(event.pane);
      break;
    case "close":
      handlers.onCloseTab(event.pane);
      break;
    case "activate":
      handlers.onActivateTab(event.pane, event.index ?? -1);
      break;
  }
}
