import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

type Notice = {
  revision: number;
  notice: "none" | "service_degraded" | "maintenance" | "update_recommended";
  startsAt?: number;
  expiresAt: number;
};

const DISMISSED_KEY = "vibegrid.remote-notice-dismissed-revision";

const messages: Record<Exclude<Notice["notice"], "none">, string> = {
  service_degraded: "Some VibeGrid services may be experiencing problems.",
  maintenance: "VibeGrid services are undergoing maintenance.",
  update_recommended: "A VibeGrid update is recommended.",
};

function readDismissed(): number | null {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeDismissed(revision: number) {
  try {
    localStorage.setItem(DISMISSED_KEY, String(revision));
  } catch {}
}

export function RemoteNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(readDismissed);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void invoke<Notice | null>("remote_notice_fetch")
        .then((value) => {
          if (active) setNotice(value);
        })
        .catch(() => {
          if (active) setNotice(null);
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 30 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const delay = Math.max(0, notice.expiresAt * 1000 - Date.now());
    const timer = window.setTimeout(() => setNotice(null), delay);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (
    !notice ||
    notice.notice === "none" ||
    notice.revision === dismissed ||
    (notice.startsAt !== undefined && notice.startsAt * 1000 > Date.now()) ||
    notice.expiresAt * 1000 <= Date.now() ||
    !(notice.notice in messages)
  ) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 border-b border-content/10 bg-content/[.05] px-4 py-2 text-[12px] text-content"
    >
      <span>{messages[notice.notice]}</span>
      <button
        type="button"
        className="rounded px-2 py-1 text-content/70 hover:bg-content/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => {
          writeDismissed(notice.revision);
          setDismissed(notice.revision);
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
