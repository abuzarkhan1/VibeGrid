import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pickFolders } from "../../../platform/tauri/fs";
import { prettyCwd } from "../../../shared/lib/paths";
import { LAYER } from "../../../shared/lib/layers";
import { sameProjectPath } from "../model/recents";

type Props = {
  name: string;
  path: string;
  /** The menu already checked; the dialog never claims absence on its own. */
  missing: boolean;
  onCancel: () => void;
  /** Resolves once the project points at `to`; rejects with what to show. */
  onRelocate: (to: string) => Promise<void>;
};

/**
 * Points a project at the folder's new home. The old folder is reported as
 * missing when it no longer exists; nothing on disk is renamed or deleted.
 */
export function RelocateProjectDialog({
  name,
  path,
  missing,
  onCancel,
  onRelocate,
}: Props) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const choose = async () => {
    const [folder] = await pickFolders("Choose the project folder");
    if (!folder) return;
    setChosen(folder);
    setError(null);
  };

  const confirm = async () => {
    if (!chosen || busy) return;
    if (sameProjectPath(chosen, path)) {
      setError("That is already the project's folder.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRelocate(chosen);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };

  const button =
    "rounded-md px-3 py-1.5 text-[12px] disabled:cursor-default disabled:opacity-40";

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onCancel}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Move “${name}”`}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[22%] flex w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base dark:bg-surface p-4 shadow-xl"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium leading-tight text-content">
            Move “{name}”
          </h2>
          <p className="text-[12px] leading-snug text-content-muted">
            Choose the folder’s new location. Chats, pins and open files follow;
            files on disk are unchanged.
          </p>
          {missing ? (
            <p className="text-[12px] leading-snug text-state-waiting-fg">
              The folder at {prettyCwd(path)} can't be found.
            </p>
          ) : null}
          <p className="truncate text-[11px] leading-tight text-content-muted">
            {prettyCwd(path)}
          </p>
          {chosen ? (
            <p className="truncate text-[11px] leading-tight text-content/60">
              New folder: {prettyCwd(chosen)}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-[12px] leading-snug text-state-danger">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className={`${button} text-content/70 hover:bg-content/8 hover:text-content`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void choose()}
            disabled={busy}
            className={`${button} text-content/70 hover:bg-content/8 hover:text-content`}
          >
            Choose folder…
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={!chosen || busy}
            className={`${button} bg-content/10 font-medium text-content hover:bg-content/15`}
          >
            Move project
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
