import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderOpen, X } from "../../../shared/ui/icons";
import { pickFolders } from "../../../platform/tauri/fs";
import { LAYER } from "../../../shared/lib/layers";
import {
  deriveProjectFolderLabels,
  findProjectFolderProblem,
  loadProjectFolders,
  projectFolderPaths,
  saveProjectFolders,
} from "../model/projectFolders";
import {
  hostPathOfRemoteFolder,
  remoteFolderEditingIssue,
  saveRemoteProjectFolders,
} from "../model/remoteProjectFolders";
import { RemoteFolderPicker } from "../../connections/ui/RemoteFolderPicker";
import {
  remotePath,
  remoteProjectFor,
} from "../../connections/model/remoteProjects";
import { knownRemoteMachine } from "../../connections/model/connections";
import { isRemoteProjectPath } from "../model/recents";

type Props = {
  /** The project's primary folder; its identity stays fixed. */
  cwd: string;
  name: string;
  onClose: () => void;
};

/**
 * Adds and removes the additional source folders of an existing project. The
 * primary folder is shown but cannot be removed here; changes are committed on
 * Save and announced through the folder store.
 */
export function ProjectFoldersDialog({ cwd, name, onClose }: Props) {
  const [folders, setFolders] = useState<string[]>(() => loadProjectFolders(cwd));
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // A project on another computer keeps its folder list there, and only that
  // computer's own filesystem can say which folders exist in it.
  const remote = isRemoteProjectPath(cwd) ? remoteProjectFor(cwd) : undefined;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Ask that computer once, up front, so a host too old to store folders says
  // so before the user types a path and presses Save.
  useEffect(() => {
    if (!remote) return;
    let cancelled = false;
    void remoteFolderEditingIssue(cwd).then((issue) => {
      if (cancelled || !issue) return;
      setBlocked(true);
      setError(issue);
    });
    return () => {
      cancelled = true;
    };
  }, [cwd, remote?.environmentId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const addPaths = (paths: readonly string[]) => {
    const clean = paths.map((path) => path.trim()).filter(Boolean);
    if (clean.length === 0) return;
    if (remote) {
      // Rail keys are not filesystem paths, so the check runs on that
      // computer's own paths and the list keeps the keys every view reads.
      const host = (key: string) => hostPathOfRemoteFolder(key) ?? key;
      const problem = findProjectFolderProblem([
        remote.cwd,
        ...folders.map(host),
        ...clean.map(host),
      ]);
      if (problem) {
        setError(problem);
        return;
      }
      const next = [...folders];
      for (const key of clean) if (!next.includes(key)) next.push(key);
      setFolders(next);
      setDraft("");
      setError(null);
      return;
    }
    const problem = findProjectFolderProblem([cwd, ...folders, ...clean]);
    if (problem) {
      setError(problem);
      return;
    }
    setFolders(projectFolderPaths(cwd, [...folders, ...clean]).slice(1));
    setDraft("");
    setError(null);
  };

  const browse = async () => {
    if (remote) {
      setPicking(true);
      return;
    }
    const picked = await pickFolders("Add a project folder");
    addPaths(picked);
  };

  const remove = (index: number) => {
    setFolders(folders.filter((_, position) => position !== index));
    setError(null);
  };

  const save = () => {
    if (remote) {
      // The host validates again and answers with the list it actually kept.
      setSaving(true);
      setError(null);
      void saveRemoteProjectFolders(cwd, folders)
        .then((saved) => {
          setFolders(saved);
          onClose();
        })
        .catch((reason: unknown) => {
          setError(reason instanceof Error ? reason.message : String(reason));
        })
        .finally(() => setSaving(false));
      return;
    }
    try {
      saveProjectFolders(cwd, folders);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const paths = [cwd, ...folders];
  const labels = deriveProjectFolderLabels(paths);
  const button =
    "rounded-md px-3 py-1.5 text-[12px] disabled:cursor-default disabled:opacity-40";

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Manage folders for “${name}”`}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[18%] flex w-[min(480px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base dark:bg-surface p-4 shadow-xl"
      >
        <h2 className="text-[13px] font-medium leading-tight text-content">
          Project folders
        </h2>

        <ul
          aria-label="Project folders"
          className="divide-y divide-content/8 overflow-hidden rounded-md border border-content/10"
        >
          {paths.map((path, index) => (
            <li
              key={path}
              data-folder-row={path}
              className="flex items-center gap-2.5 px-3 py-2"
            >
              <FolderOpen className="size-4 shrink-0 text-content/45" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[12px] leading-tight text-content">
                  {labels[index]}
                </span>
                <span
                  className="truncate text-[11px] leading-tight text-content-muted"
                  title={path}
                >
                  {path}
                </span>
              </span>
              {index === 0 ? (
                <span className="rounded border border-content/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-content-muted">
                  Primary
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Remove ${path}`}
                  onClick={() => remove(index - 1)}
                  className="rounded p-1 text-content/50 hover:bg-content/8 hover:text-content"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            aria-label="Folder path"
            placeholder="Absolute folder path"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addPaths([draft]);
              }
            }}
            className="min-w-0 flex-1 rounded-md border border-content/12 bg-background-base px-2.5 py-1.5 text-[12px] text-content placeholder:text-content-muted focus:border-content/30 focus:outline-none dark:bg-surface"
          />
          <button
            type="button"
            onClick={() => addPaths([draft])}
            className={`${button} text-content/70 hover:bg-content/8 hover:text-content`}
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => void browse()}
            className={`${button} text-content/70 hover:bg-content/8 hover:text-content`}
          >
            Browse…
          </button>
        </div>

        {error ? (
          <p role="alert" className="text-[12px] leading-snug text-state-danger">
            {error}
          </p>
        ) : null}

        {remote ? (
          <p className="text-[11px] leading-snug text-content-muted">
            These folders are granted on {remote.environmentId} itself, so every
            chat in this project can read and edit them there.
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={`${button} text-content/70 hover:bg-content/8 hover:text-content`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || blocked}
            onClick={save}
            className={`${button} bg-content/10 font-medium text-content hover:bg-content/15`}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      {picking && remote ? (
        <RemoteFolderPicker
          environmentId={remote.environmentId}
          machineName={
            knownRemoteMachine(remote.environmentId)?.name ??
            remote.environmentId
          }
          startAt={remote.cwd}
          taken={folders
            .map((folder) => hostPathOfRemoteFolder(folder))
            .filter((path): path is string => !!path)}
          onCancel={() => setPicking(false)}
          onPick={(hostPath) => {
            setPicking(false);
            addPaths([remotePath(remote.environmentId, hostPath)]);
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}