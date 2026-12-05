import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AppWindow, Search, X } from "../../../shared/ui/icons";
import type { AppSnapWindow } from "../../../platform/tauri/appsnap";
import { filterAppSnapWindows } from "../model/appsnapWindow";

/**
 * Overlay for choosing which window to capture. The host already ordered the
 * list frontmost app first; filtering keeps that order.
 */
export function AppSnapWindowPicker({
  windows,
  busy,
  onChoose,
  onClose,
}: {
  windows: AppSnapWindow[];
  busy: boolean;
  onChoose: (id: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const visible = useMemo(
    () => filterAppSnapWindows(windows, query),
    [windows, query],
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const choose = (id: number) => {
    if (!busy) onChoose(id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!visible.length) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight(
        (current) => (current + step + visible.length) % visible.length,
      );
      return;
    }
    if (event.key === "Enter") {
      const target = visible[highlight];
      if (!target) return;
      event.preventDefault();
      choose(target.id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-6 pt-[18vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Capture an app window"
        onKeyDown={onKeyDown}
        className="flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-stroke bg-background-base shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-stroke px-3 py-2">
          <Search className="size-4 shrink-0 text-content/40" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
            aria-label="Search windows"
            placeholder="Search windows"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
          />
          <button
            type="button"
            aria-label="Close window picker"
            onClick={onClose}
            className="grid size-6 shrink-0 place-items-center rounded-md text-content/45 hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" />
          </button>
        </div>
        <div
          role="listbox"
          aria-label="Windows"
          className="max-h-80 min-h-0 overflow-y-auto overscroll-none p-1"
        >
          {windows.length === 0 ? (
            <p className="px-3 py-4 text-[12px] text-content-muted">
              No eligible app windows are open.
            </p>
          ) : visible.length === 0 ? (
            <p className="px-3 py-4 text-[12px] text-content-muted">
              No matching windows
            </p>
          ) : (
            visible.map((window, index) => (
              <button
                key={window.id}
                type="button"
                role="option"
                aria-selected={index === highlight}
                tabIndex={-1}
                onMouseEnter={() => setHighlight(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(window.id)}
                className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left ${
                  index === highlight ? "bg-selection-emphasis" : ""
                } ${busy ? "opacity-50" : ""}`}
              >
                {window.iconPng ? (
                  <img
                    src={`data:image/png;base64,${window.iconPng}`}
                    alt=""
                    className="size-5 shrink-0 rounded"
                  />
                ) : (
                  <AppWindow className="size-5 shrink-0 text-content/40" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-content">
                      {window.appName}
                    </span>
                    {window.frontmost ? (
                      <span className="shrink-0 rounded bg-content/10 px-1 text-[10px] text-content-muted">
                        Frontmost
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-[11px] text-content/45">
                    {window.title || "Untitled window"}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
