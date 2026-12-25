import { useEffect, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import type { RecentProject } from "../../projects/model/recents";
import { stopAllTeammates } from "../model/teammatesActions";
import {
  TEAMMATE_EDIT_DIALOG_EVENT,
  TEAMMATE_NEW_DIALOG_EVENT,
  TEAMMATE_STOP_ALL_CONFIRM_EVENT,
  TEAMMATE_STOP_ALL_EVENT,
} from "../model/teammateUiBus";
import { NewTeammateDialog } from "./NewTeammateDialog";
import { TeammateSheet } from "./TeammateSheet";

export function TeammateDialogsHost({
  recents,
}: {
  readonly recents: readonly RecentProject[];
}) {
  const [newDialog, setNewDialog] = useState<{ open: boolean; presetName?: string }>({
    open: false,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [stopAllOpen, setStopAllOpen] = useState(false);
  const [stoppingAll, setStoppingAll] = useState(false);

  useEffect(() => {
    const onNew = (event: Event) => {
      const presetName = (event as CustomEvent<{ presetName?: string }>).detail?.presetName;
      setEditingId(null);
      setStopAllOpen(false);
      setNewDialog(presetName ? { open: true, presetName } : { open: true });
    };
    const onEdit = (event: Event) => {
      const id = (event as CustomEvent<{ teammateId?: string }>).detail?.teammateId;
      if (!id) return;
      setNewDialog({ open: false });
      setStopAllOpen(false);
      setEditingId(id);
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
      {editingId ? (
        <TeammateSheet
          profileId={editingId}
          recents={recents}
          cwd={recents[0]?.path}
          onClose={() => setEditingId(null)}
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
