import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";
import { ChevronRight, Folder } from "../../../shared/ui/icons";
import {
  machineIdForEnvironment,
  remoteRequest,
} from "../model/connections";
import {
  connectionFailureHint,
  remoteErrorText,
} from "../model/remoteFailure";
import type { EnvironmentId, HostDirectory } from "../model/protocol";

type Props = {
  /** The environment that owns the folder. A request is addressed to the
   * connection record, so this is resolved once before the first browse. */
  environmentId: EnvironmentId;
  machineName?: string;
  /** Where to start. Omitted: that computer's home folder. */
  startAt?: string;
  /** Folders already in the project, so they cannot be added twice. */
  taken?: readonly string[];
  onCancel: () => void;
  /** Receives an absolute path on that computer. */
  onPick: (hostPath: string) => void;
};

/**
 * Picks a folder on another computer. It browses that machine's own filesystem,
 * so a folder this desktop cannot see is still a folder it can choose, and the
 * host decides what exists.
 */
export function RemoteFolderPicker({
  environmentId,
  machineName,
  startAt,
  taken = [],
  onCancel,
  onPick,
}: Props) {
  const [directory, setDirectory] = useState<HostDirectory>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const version = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const browse = async (next?: string) => {
    const request = ++version.current;
    setLoading(true);
    setError("");
    try {
      const machineId = await machineIdForEnvironment(environmentId);
      const value = await remoteRequest<HostDirectory>(
        machineId,
        "projects.browse",
        next ? { path: next } : {},
      );
      if (!alive.current || request !== version.current) return;
      setDirectory(value);
    } catch (reason) {
      if (alive.current && request === version.current) {
        setError(remoteErrorText(reason));
      }
    } finally {
      if (alive.current && request === version.current) setLoading(false);
    }
  };

  useEffect(() => {
    void browse(startAt);
  }, [environmentId, startAt]);

  const linkDown = connectionFailureHint(error, machineName);
  const current = directory?.path;

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onCancel}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose a folder on that machine"
        className="modal-surface absolute z-[1] left-1/2 top-[18%] flex max-h-[70vh] w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base dark:bg-surface p-4 shadow-xl"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium leading-tight text-content">
            Choose a folder on {machineName ?? "that machine"}
          </h2>
          <p className="truncate text-[11px] leading-tight text-content/45">
            {current ?? "Opening…"}
          </p>
        </div>

        <div
          aria-label="Folders on that machine"
          className="min-h-24 flex-1 overflow-y-auto overscroll-contain rounded-md border border-content/10"
        >
          <div className="p-1">
            {directory?.parent ? (
              <FolderRow
                name=".."
                onOpen={() => void browse(directory.parent!)}
              />
            ) : null}
            {directory?.entries.map((entry) => (
              <FolderRow
                key={entry.path}
                name={entry.name}
                taken={taken.includes(entry.path)}
                onOpen={() => void browse(entry.path)}
              />
            ))}
            {directory && !directory.entries.length ? (
              <p className="px-2 py-1.5 text-[12px] text-content-muted">
                No subfolders
              </p>
            ) : null}
            {!directory && loading ? (
              <p className="px-2 py-1.5 text-[12px] text-content-muted">
                Loading folders…
              </p>
            ) : null}
          </div>
        </div>

        {error ? (
          <div className="flex flex-wrap items-start gap-2">
            <p
              role="alert"
              className="min-w-0 flex-1 basis-40 whitespace-pre-wrap break-words text-[12px] leading-snug text-state-danger/90"
            >
              {linkDown ?? error}
            </p>
            {linkDown ? (
              <button
                type="button"
                data-retry-browse
                disabled={loading}
                onClick={() => void browse(current)}
                className="shrink-0 rounded-md bg-content/10 px-2 py-1 text-[11px] font-medium text-content hover:bg-content/15 disabled:opacity-40"
              >
                {loading ? "Reconnecting…" : "Reconnect"}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-[12px] text-content/70 hover:bg-content/8 hover:text-content"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!current}
            onClick={() => {
              if (current) onPick(current);
            }}
            className="rounded-md bg-selection px-3 py-1.5 text-[12px] font-medium hover:bg-selection-hover disabled:opacity-40"
          >
            Add this folder
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FolderRow({
  name,
  taken = false,
  onOpen,
}: {
  name: string;
  taken?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-content/75 hover:bg-content/8 hover:text-content"
    >
      <Folder className="size-3.5 shrink-0 text-content/45" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {taken ? (
        <span className="shrink-0 text-[10px] uppercase tracking-wide text-content-muted">
          Added
        </span>
      ) : (
        <ChevronRight className="size-3 shrink-0 text-content/30" />
      )}
    </button>
  );
}
