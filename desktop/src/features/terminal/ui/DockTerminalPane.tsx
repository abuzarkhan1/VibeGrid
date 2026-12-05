import { useEffect, useState } from "react";
import { IconButton } from "../../../app/shell/TitleBar";
import { Plus, X } from "../../../shared/ui/icons";
import { lazySurface } from "../../../shared/ui/lazySurface";
import {
  addDockTerminal,
  closeDockTerminal,
  loadDockTerminals,
  saveDockTerminals,
  selectDockTerminal,
  type DockTerminalState,
} from "../model/dockTerminal";

const TerminalView = lazySurface(async () => {
  const module = await import("./TerminalView");
  return { default: module.TerminalView };
});

type Props = {
  projectPath: string;
  visible: boolean;
  onClosePane: () => void;
};

export function DockTerminalPane({ projectPath, visible, onClosePane }: Props) {
  const [state, setState] = useState<DockTerminalState>(() => {
    const restored = loadDockTerminals(projectPath);
    return restored.tabs.length > 0
      ? restored
      : addDockTerminal(restored, projectPath);
  });

  useEffect(() => {
    saveDockTerminals(projectPath, state);
  }, [projectPath, state]);

  const activeId = state.tabs.some((tab) => tab.id === state.activeId)
    ? state.activeId
    : null;

  const closeTab = (id: string) => {
    const next = closeDockTerminal(state, id);
    if (next.tabs.length === 0) {
      onClosePane();
      return;
    }
    setState(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        role="tablist"
        aria-label="Terminal"
        className="flex h-9 shrink-0 items-center gap-px overflow-visible border-b border-stroke px-2"
      >
        {state.tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div key={tab.id} className="relative flex min-w-0 items-center">
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setState(selectDockTerminal(state, tab.id))}
                className={`flex h-6 min-w-0 max-w-40 items-center rounded-md pl-2.5 pr-6 text-label leading-label ${
                  active
                    ? "bg-content/8 text-content"
                    : "text-content-muted hover:bg-content/5 hover:text-content/80"
                }`}
              >
                <span className="block truncate">{tab.title}</span>
              </button>
              <button
                type="button"
                aria-label={`Close ${tab.title}`}
                onClick={() => closeTab(tab.id)}
                className="absolute right-0.5 top-1/2 grid size-4 -translate-y-1/2 place-items-center rounded-sm text-content/40 hover:bg-content/10 hover:text-content"
              >
                <X className="size-3" strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
        <span className="ml-1 flex shrink-0 items-center">
          <IconButton
            label="New terminal"
            onClick={() => setState(addDockTerminal(state, projectPath))}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        {state.tabs.map((tab) => (
          <div
            key={tab.id}
            className={tab.id === activeId ? "absolute inset-0" : "hidden"}
          >
            <TerminalView
              id={tab.id}
              cwd={tab.cwd}
              active={visible && tab.id === activeId}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
