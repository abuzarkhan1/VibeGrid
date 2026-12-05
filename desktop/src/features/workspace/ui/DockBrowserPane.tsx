import { useState } from "react";
import {
  activateBrowserTab,
  addBrowserTab,
  closeBrowserTab,
  newBrowserPane,
  updateBrowserTab,
  type BrowserPane,
} from "../model/layout";
import { BrowserPaneView } from "./BrowserPaneView";

type Props = {
  visible: boolean;
  ownerSessionId?: string;
  onClosePane: () => void;
};

export function DockBrowserPane({ visible, ownerSessionId, onClosePane }: Props) {
  const [pane, setPane] = useState<BrowserPane>(() =>
    newBrowserPane(ownerSessionId),
  );

  const closeTab = (tabId: string) => {
    const next = closeBrowserTab(pane, tabId);
    if (next === null) {
      onClosePane();
      return;
    }
    setPane(next);
  };

  return (
    <BrowserPaneView
      pane={pane}
      visible={visible}
      focused={visible}
      onFocus={() => {}}
      onClose={onClosePane}
      onTabChange={(_, tabId, patch) =>
        setPane((current) => updateBrowserTab(current, tabId, patch))
      }
      onAddTab={() => setPane((current) => addBrowserTab(current))}
      onCloseTab={(_, tabId) => closeTab(tabId)}
      onActivateTab={(_, tabId) =>
        setPane((current) => activateBrowserTab(current, tabId))
      }
    />
  );
}
