export type BrowserShortcutEvent = {
  pane: string;
  action: string;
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
