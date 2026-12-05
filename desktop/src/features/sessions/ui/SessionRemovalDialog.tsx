import { useState } from "react";
import { prettyCwd } from "../../../shared/lib/paths";
import { Modal } from "../../../shared/ui/Modal";

export type SessionRemovalChoice = {
  confirmed: boolean;
  deleteWorktree: boolean;
};

export function SessionRemovalDialog({
  mode,
  title,
  unusedWorktree,
  onClose,
}: {
  mode: "archive" | "delete";
  title: string;
  unusedWorktree: string;
  onClose: (choice: SessionRemovalChoice) => void;
}) {
  const [deleteWorktree, setDeleteWorktree] = useState(false);
  const archive = mode === "archive";
  const cancel = () => onClose({ confirmed: false, deleteWorktree: false });
  return (
    <Modal
      title={archive ? "Archive session?" : "Delete session?"}
      size="sm"
      onClose={cancel}
    >
      <div className="flex flex-col gap-4 p-4 text-[12px]">
        <p>
          “{title}” will be{" "}
          {archive ? "moved to the archive." : "permanently deleted."}
        </p>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={deleteWorktree}
            onChange={(e) => setDeleteWorktree(e.target.checked)}
            className="mt-0.5 accent-accent"
          />
          <span>
            Also delete the unused worktree
            <span className="mt-1 block break-all text-[11px] text-content-muted">
              {prettyCwd(unusedWorktree)}
            </span>
            <span className="mt-1 block text-[11px] text-content-muted">
              The branch is kept. If files have uncommitted changes, the
              worktree stays.
            </span>
          </span>
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={cancel}
            className="rounded-md px-3 py-1.5 hover:bg-content/8 active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onClose({ confirmed: true, deleteWorktree })}
            className={
              archive
                ? "rounded-md bg-accent px-3 py-1.5 font-medium text-accent-foreground hover:brightness-110 active:scale-[0.97]"
                : "rounded-md bg-state-danger/20 px-3 py-1.5 font-medium text-state-danger hover:bg-state-danger/30 active:scale-[0.97]"
            }
          >
            {archive ? "Archive" : "Delete session"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
