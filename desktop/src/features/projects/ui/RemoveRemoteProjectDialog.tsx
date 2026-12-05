import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";

type Props = {
  name: string;
  /** The machine's own name, so the copy says where the folder stays. */
  machine: string | undefined;
  onCancel: () => void;
  /** Asks that machine to forget the project. Resolves with its answer. */
  onConfirm: () => Promise<{ removed: boolean; reason?: string }>;
};

/**
 * Taking a project off this desktop is not deleting it: the folder and
 * everything inside stay on the computer that owns them. Only an empty project
 * can go, because a project with conversations has something to lose and this
 * desktop shows the host's refusal rather than hiding it.
 */
export function RemoveRemoteProjectDialog({
  name,
  machine,
  onCancel,
  onConfirm,
}: Props) {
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
      if (!busy) onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onCancel]);

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={() => !busy && onCancel()}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Remove ${name} from this desktop`}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[22%] flex w-[min(420px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base dark:bg-surface p-4 shadow-xl"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium leading-tight text-content">
            Remove “{name}” from this desktop?
          </h2>
          <p className="text-[12px] leading-snug text-content-muted">
            {machine ? `“${machine}”` : "That computer"} forgets the project.
            Files and Git history remain on disk.
          </p>
          <p className="text-[12px] leading-snug text-content-muted">
            Only a project with no conversations can be removed this way.
          </p>
        </div>

        {error ? (
          <p role="alert" className="text-[12px] leading-snug text-state-danger">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-[12px] text-content/70 hover:bg-content/8 hover:text-content disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void onConfirm()
                .then((outcome) => {
                  // A refusal leaves the rail alone: the project is still there,
                  // so pretending it left would be a lie the next list undoes.
                  if (!outcome.removed) {
                    setError(outcome.reason ?? "That computer did not remove it.");
                    setBusy(false);
                  }
                })
                .catch((reason: unknown) => {
                  setError(
                    reason instanceof Error ? reason.message : String(reason),
                  );
                  setBusy(false);
                });
            }}
            className="rounded-md bg-content/10 px-3 py-1.5 text-[12px] font-medium text-content hover:bg-content/15 disabled:opacity-40"
          >
            {busy ? "Removing…" : "Remove from this desktop"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
