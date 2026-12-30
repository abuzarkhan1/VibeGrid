import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import { lazySurface } from "../../../shared/ui/lazySurface";
import { Modal } from "../../../shared/ui/Modal";
import type { RecentProject } from "../../projects/model/recents";
import { stopAllTeammates } from "../model/teammatesActions";
import { useTeammatesState } from "../model/teammatesStore";
import {
  TEAMMATE_EDIT_DIALOG_EVENT,
  TEAMMATE_NEW_DIALOG_EVENT,
  TEAMMATE_STOP_ALL_CONFIRM_EVENT,
  TEAMMATE_STOP_ALL_EVENT,
} from "../model/teammateUiBus";
import { QuitGuardDialog } from "./QuitGuardDialog";

const NewTeammateDialog = lazySurface(async () => {
  const module = await import("./NewTeammateDialog");
  return { default: module.NewTeammateDialog };
});
const TeammateSheet = lazySurface(async () => {
  const module = await import("./TeammateSheet");
  return { default: module.TeammateSheet };
});

export function TeammateDialogsHost({
  recents,
}: {
  readonly recents: readonly RecentProject[];
}) {
  const [newDialog, setNewDialog] = useState<{ open: boolean; presetName?: string }>({
    open: false,
  });
  const [editing, setEditing] = useState<{
    id: string;
    initialTab?: "profile" | "guardrails" | "watches";
    highlightRowId?: string;
  } | null>(null);
  const state = useTeammatesState();
  const [stopAllOpen, setStopAllOpen] = useState(false);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [quitGuardPrompt, setQuitGuardPrompt] = useState<{
    open: boolean;
    mode: "working" | "always";
    hasWorking: boolean;
  }>({ open: false, mode: "working", hasWorking: false });

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ mode?: string; hasWorking?: boolean }>("crew_quit_guard_prompt", (ev) => {
      if (!disposed) {
        const mode = ev.payload?.mode === "always" ? "always" : "working";
        setQuitGuardPrompt({
          open: true,
          mode,
          hasWorking: Boolean(ev.payload?.hasWorking),
        });
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onNew = (event: Event) => {
      const presetName = (event as CustomEvent<{ presetName?: string }>).detail?.presetName;
      setEditing(null);
      setStopAllOpen(false);
      setNewDialog(presetName ? { open: true, presetName } : { open: true });
    };
    const onEdit = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          teammateId?: string;
          initialTab?: "profile" | "guardrails" | "watches";
          highlightRowId?: string;
        }>
      ).detail;
      const id = detail?.teammateId;
      if (!id) return;
      setNewDialog({ open: false });
      setStopAllOpen(false);
      setEditing({
        id,
        ...(detail.initialTab ? { initialTab: detail.initialTab } : {}),
        ...(detail.highlightRowId ? { highlightRowId: detail.highlightRowId } : {}),
      });
    };
    const onStopAllConfirm = () => {
      setStopAllOpen(true);
    };
    window.addEventListener(TEAMMATE_NEW_DIALOG_EVENT, onNew);
    window.addEventListener(TEAMMATE_EDIT_DIALOG_EVENT, onEdit);
    window.addEventListener(TEAMMATE_STOP_ALL_CONFIRM_EVENT, onStopAllConfirm);
    return () => {
      window.removeEventListener(TEAMMATE_NEW_DIALOG_EVENT, onNew);
      window.removeEventListener(TEAMMATE_EDIT_DIALOG_EVENT, onEdit);
      window.removeEventListener(TEAMMATE_STOP_ALL_CONFIRM_EVENT, onStopAllConfirm);
    };
  }, []);

  const confirmStopAll = async () => {
    if (stoppingAll) return;
    setStoppingAll(true);
    try {
      window.dispatchEvent(new Event(TEAMMATE_STOP_ALL_EVENT));
      await stopAllTeammates().catch(() => undefined);
    } finally {
      setStoppingAll(false);
      setStopAllOpen(false);
    }
  };

  return (
    <>
      {newDialog.open ? (
        <NewTeammateDialog
          recents={recents}
          initialPresetName={newDialog.presetName}
          onClose={() => setNewDialog({ open: false })}
        />
      ) : null}
      {editing ? (
        <TeammateSheet
          profileId={editing.id}
          initialTab={editing.initialTab}
          highlightRowId={editing.highlightRowId}
          recents={recents}
          cwd={recents[0]?.path}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {quitGuardPrompt.open ? (
        <QuitGuardDialog
          mode={quitGuardPrompt.mode}
          rustHasWorking={Boolean(quitGuardPrompt.hasWorking)}
          workingNames={state.profiles
            .filter((p) => p.status === "working")
            .map((p) => p.name)}
          onWait={() => {
            setQuitGuardPrompt({ open: false, mode: "working", hasWorking: false });
            if (isTauri()) void invoke("crew_cancel_quit").catch(() => {});
          }}
          onQuitAnyway={() => {
            setQuitGuardPrompt({ open: false, mode: "working", hasWorking: false });
            if (isTauri()) void invoke("crew_confirm_quit").catch(() => {});
          }}
        />
      ) : null}
      {stopAllOpen ? (
        <Modal
          onClose={() => {
            if (!stoppingAll) setStopAllOpen(false);
          }}
          title="Stop all Crew work?"
          size="sm"
        >
          <div className="tm flex flex-col gap-4 px-5 pb-5 pt-1 text-[13px] leading-relaxed">
            <p className="m-0 text-content-muted">
              Interrupts active teammate chats, cancels queued or running worker tasks, and closes open hand-offs.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="tm-btn"
                disabled={stoppingAll}
                onClick={() => setStopAllOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--danger"
                disabled={stoppingAll}
                onClick={() => void confirmStopAll()}
              >
                {stoppingAll ? "Stopping…" : "Stop all"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
