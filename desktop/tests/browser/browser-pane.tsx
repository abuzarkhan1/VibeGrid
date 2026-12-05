import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { BrowserPaneView } from "../../src/features/workspace/ui/BrowserPaneView";
import type { BrowserPane } from "../../src/features/workspace/model/layout";
import { beginLayoutTransition } from "../../src/shared/lib/layoutTransition";
import "../../src/styles/index.css";

// The real pane chrome; only the native calls are fake. Every command the
// component sends is recorded so a test can assert on the contract, not on
// paint alone.
type Call = { command: string; args?: Record<string, unknown> };
const calls: Call[] = [];
const urls: string[] = [];
const titles: string[] = [];
const closed: string[] = [];

let access = true;
let takenOver = false;

mockWindows("main");
mockIPC(
  (command, payload) => {
    const args = payload as Record<string, unknown> | undefined;
    calls.push({ command, args });
    switch (command) {
      case "browser_session_state":
        return { access, takenOver };
      case "browser_navigate": {
        if (args?.url === "boom") throw "Only http and https URLs are allowed";
        return "https://reported.example/";
      }
      case "browser_set_access":
        access = Boolean(args?.enabled);
        return undefined;
      case "browser_take_over":
        takenOver = true;
        return undefined;
      case "browser_hand_back":
        takenOver = false;
        return undefined;
      case "browser_open_external":
        return "https://example.com/";
      default:
        return undefined;
    }
  },
  { shouldMockEvents: true },
);

function SlideHarness({ children }: { children: ReactNode }) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  // What PaneTree does to a pane entering from the right: the frame slides in
  // from the window edge while its content stays pinned to the final size, so
  // nothing inside the pane resizes for an observer to notice.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    const content = pane?.querySelector<HTMLElement>("[data-pane-content]");
    if (!pane || !content) return;
    const rect = content.getBoundingClientRect();
    content.style.flex = "none";
    content.style.width = `${rect.width}px`;
    content.style.height = `${rect.height}px`;
    const endTransition = beginLayoutTransition();
    const animation = pane.animate(
      [
        { left: "100%", width: "0%" },
        { left: "40%", width: "60%" },
      ],
      { duration: 600, easing: "linear", fill: "forwards" },
    );
    animation.onfinish = () => {
      animation.cancel();
      content.style.removeProperty("flex");
      content.style.removeProperty("width");
      content.style.removeProperty("height");
      endTransition();
      Object.assign(window, { slideDone: true });
    };
  }, []);
  return (
    <div
      className="relative overflow-hidden"
      style={{ width: 900, height: 600 }}
    >
      <div
        ref={paneRef}
        className="absolute flex flex-col overflow-hidden"
        style={{ left: "40%", top: 0, width: "60%", height: "100%" }}
      >
        <div
          data-pane-content=""
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function Fixture({ slide }: { slide: boolean }) {
  const [visible, setVisible] = useState(true);
  const [pane, setPane] = useState<BrowserPane>({
    id: "pane-1",
    ownerSessionId: "session-a",
    tabs: [{ id: "tab-1", url: "https://example.com/", title: "Example" }],
    activeTabId: "tab-1",
  });

  useEffect(() => {
    Object.assign(window, {
      setVisible,
      callsFor: (command: string) =>
        calls.filter((call) => call.command === command),
      urls,
      titles,
      closedPanes: closed,
      emitPane: (payload: unknown) =>
        emit("vibegrid://browser-pane-state", payload),
    });
  });

  const browser = (
    <BrowserPaneView
      pane={pane}
      visible={visible}
      focused={false}
      onFocus={() => {}}
      onClose={(id) => closed.push(id)}
      onTabChange={(_paneId, tabId, patch) => {
        if (patch.url) urls.push(patch.url);
        if (patch.title) titles.push(patch.title);
        setPane((current) => ({
          ...current,
          tabs: current.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, ...patch } : tab,
          ),
        }));
      }}
      onAddTab={() => {}}
      onCloseTab={() => {}}
      onActivateTab={() => {}}
    />
  );

  if (slide) return <SlideHarness>{browser}</SlideHarness>;

  return (
    <div className="h-[600px]">
      <button
        type="button"
        data-testid="visibility"
        onClick={() => setVisible((value) => !value)}
      >
        toggle
      </button>
      <div className="h-[560px]">{browser}</div>
    </div>
  );
}

const slide = new URLSearchParams(location.search).has("slide");

createRoot(document.getElementById("root")!).render(<Fixture slide={slide} />);
