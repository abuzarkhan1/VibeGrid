import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TeachRecordedStep } from "./BrowserTeachBar";

export function recordedActions(rows: unknown): TeachRecordedStep[] {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 64).flatMap((row) => {
    if (
      (row?.action !== "click" && row?.action !== "type") ||
      typeof row.target !== "string" ||
      row.target.length > 900
    )
      return [];
    const parts = row.target.split(">");
    if (
      parts.length > 18 ||
      !parts.every((p: string) =>
        /^[a-z][a-z0-9-]{0,30}:nth-of-type\([1-9]\d{0,6}\)$/.test(p),
      )
    )
      return [];
    return [
      { action: row.action, target: row.target, timestampMs: Date.now() },
    ];
  });
}

export function TeachRecorder({
  url,
  sessionId,
  onDone,
}: {
  url: string;
  sessionId: string;
  onDone: (steps: TeachRecordedStep[], error?: string) => void;
}) {
  const [count, setCount] = useState(0);
  const [ending, setEnding] = useState(false);
  const finish = useRef(() => {});
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const paneId = "crew-teach-" + crypto.randomUUID();
    const rect = () => ({
      x: 0,
      y: 72,
      width: window.innerWidth,
      height: Math.max(1, window.innerHeight - 72),
    });
    const close = () =>
      void invoke("browser_close_pane", { paneId }).catch(() => {});
    const resize = () =>
      void invoke("browser_set_bounds", { paneId, rect: rect() }).catch(
        () => {},
      );
    let disposed = false,
      opened = false,
      stopping = false;
    let timer: number | undefined, unlisten: (() => void) | undefined;
    let pending = Promise.resolve();
    const rows: TeachRecordedStep[] = [];
    const add = (steps: TeachRecordedStep[]) => {
      if (disposed) return;
      rows.push(...steps.slice(0, 200 - rows.length));
      setCount(rows.length);
    };
    const drain = async () => {
      if (disposed || !opened) return;
      add(recordedActions(await invoke("browser_teach_drain", { paneId })));
    };
    const poll = () => {
      if (disposed || stopping) return;
      pending = drain().then(
        () => {
          if (!disposed && !stopping) timer = window.setTimeout(poll, 250);
        },
        () => {
          if (!disposed && !stopping)
            done.current(rows, "Recording interrupted. Review captured steps.");
        },
      );
    };
    finish.current = () => {
      if (stopping) return;
      stopping = true;
      setEnding(true);
      clearTimeout(timer);
      void pending.then(drain).then(
        () => {
          if (!disposed) done.current(rows);
        },
        () => {
          if (!disposed)
            done.current(rows, "Check the last step before saving.");
        },
      );
    };
    void (async () => {
      const off = await listen<{
        pane: string;
        url?: string;
        loading?: boolean;
      }>("vibegrid://browser-pane-state", ({ payload }) => {
        if (
          payload.pane !== paneId ||
          payload.loading !== false ||
          !payload.url
        )
          return;
        try {
          const dest = new URL(payload.url);
          if (dest.protocol !== "https:") return;
          const target =
            dest.origin === new URL(url).origin && !rows.length
              ? url
              : dest.origin;
          if (rows[rows.length - 1]?.target !== target)
            add([{ action: "navigate", target, timestampMs: Date.now() }]);
        } catch {
        }
      });
      if (disposed) {
        off();
        return;
      }
      unlisten = off;
      await invoke("browser_open_pane", {
        paneId,
        sessionId,
        url,
        rect: rect(),
      });
      if (disposed) {
        close();
        return;
      }
      opened = true;
      window.addEventListener("resize", resize);
      poll();
    })().catch(() => {
      if (!disposed) done.current(rows, "Unable to open the recording pane.");
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      unlisten?.();
      window.removeEventListener("resize", resize);
      close();
    };
  }, [url, sessionId]);
  return createPortal(
    <div
      role="dialog"
      aria-label="Recording browser steps"
      className="tm fixed inset-x-0 top-0 z-[9999] flex h-[72px] items-center justify-center gap-4 bg-surface text-xs"
    >
      <span role="status">
        Recording · {count}/200 steps · Input values excluded
      </span>
      <button
        type="button"
        className="tm-btn"
        disabled={ending}
        onClick={() => done.current([])}
      >
        Discard
      </button>
      <button
        type="button"
        className="tm-btn tm-btn--primary"
        disabled={ending}
        onClick={() => finish.current()}
      >
        Stop &amp; review
      </button>
    </div>,
    document.body,
  );
}
