// FILE: QuitChatsDialog.tsx
// Purpose: The quit confirmation: which chats are still running, and whether
//          they should resume (send Continue) when VibeGrid reopens. Replaces
//          the native count-only dialog; Rust still owns the quit stages.
// Layer: App shell UI

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../shared/lib/layers";
import { useDialogFocusScope } from "../../shared/hooks/useDialogFocusScope";
import { answerQuitConfirmation } from "../model/appLifecycle";
import {
  loadResumeAfterQuit,
  saveResumeAfterQuit,
} from "../../features/settings/model/resumeAfterQuit";

export function QuitChatsDialog({
  request,
}: {
  request: { id: number; inFlight: number; chats: string[] };
}) {
  const [resume, setResume] = useState(loadResumeAfterQuit);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const panelRef = useDialogFocusScope<HTMLDivElement>({
    initialFocus: cancelRef,
    trap: true,
    inert: true,
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      void answerQuitConfirmation(request.id, false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [request.id]);

  // The choice persists on toggle (like the reference), so every exit path —
  // Escape included — leaves the preference as the user last set it.
  function setResumeAndSave(next: boolean) {
    setResume(next);
    saveResumeAfterQuit(next);
  }

  function decide(confirmed: boolean) {
    saveResumeAfterQuit(resume);
    void answerQuitConfirmation(request.id, confirmed);
  }

  const chats = request.chats.length > 0 ? request.chats : [];

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={() => decide(false)}
      />
      <div
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label="Quit VibeGrid"
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[22%] flex w-[min(440px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base p-4 shadow-xl dark:bg-surface"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium leading-tight text-content">
            {request.inFlight === 1
              ? "1 chat is still running"
              : `${request.inFlight} chats are still running`}
          </h2>
          <p className="text-[12px] leading-snug text-content-muted">
            Quitting interrupts their turns now. They pick back up when you
            reopen VibeGrid.
          </p>
        </div>
        {chats.length > 0 ? (
          <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-stroke bg-content/[0.02] p-2">
            {chats.map((title, index) => (
              <li
                key={`${title}:${index}`}
                className="flex min-w-0 items-center gap-2 text-[12px] text-content/80"
              >
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-state-waiting"
                />
                <span className="min-w-0 flex-1 truncate">{title}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-content/75">
          <input
            type="checkbox"
            checked={resume}
            onChange={(event) => setResumeAndSave(event.target.checked)}
            className="size-3.5 accent-current"
          />
          Resume chats after quit
        </label>
        <p className="text-[11px] leading-snug text-content/40">
          {resume
            ? "VibeGrid sends “Continue from where you left off.” to every interrupted chat on launch."
            : "Interrupted chats stay put; you continue each one yourself."}
        </p>
        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => decide(false)}
            className="rounded-md px-3 py-1.5 text-[12px] text-content/70 hover:bg-content/8 hover:text-content"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => decide(true)}
            className="rounded-md bg-state-danger/20 px-3 py-1.5 text-[12px] font-medium text-state-danger hover:bg-state-danger/30"
          >
            Quit
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
