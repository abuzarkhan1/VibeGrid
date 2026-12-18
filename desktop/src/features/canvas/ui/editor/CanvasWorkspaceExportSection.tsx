// "Export to workspace" section for the Design Canvas export dialog: writes
// the generated React/Tailwind component (and optional tokens CSS) into a
// project folder, optionally checkpointing first, and offers a jump to the
// editor's diff view for the written files.

import { useState } from "react";
import { pickFolders } from "../../../../platform/tauri/fs";
import { canvasExportToWorkspace } from "../../model/canvasApi";
import type { CanvasCodeFormat } from "../../model/canvasCode";
import {
  canvasErrorMessage,
  type CanvasExportToWorkspaceResult,
  type DesignFrame,
} from "../../model/types";

const DIRECTORY_KEY = "vibegrid.canvasExportDirectory";

const FIELD_CLASS =
  "h-7 min-w-0 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent disabled:opacity-50";

function loadDirectory(): string {
  try {
    return localStorage.getItem(DIRECTORY_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveDirectory(directory: string) {
  try {
    if (directory) localStorage.setItem(DIRECTORY_KEY, directory);
    else localStorage.removeItem(DIRECTORY_KEY);
  } catch {
    // private mode / quota
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface CanvasWorkspaceExportSectionProps {
  workId: string;
  pageId: string;
  frame: DesignFrame;
  layerId: string | null;
  sessionId?: string | null;
  hasVariables: boolean;
}

export function CanvasWorkspaceExportSection({
  workId,
  pageId,
  frame,
  layerId,
  sessionId = null,
  hasVariables,
}: CanvasWorkspaceExportSectionProps) {
  const [directory, setDirectory] = useState(loadDirectory);
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<CanvasCodeFormat>("react_inline");
  const [includeTokens, setIncludeTokens] = useState(true);
  const [checkpoint, setCheckpoint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CanvasExportToWorkspaceResult | null>(
    null,
  );

  const canCheckpoint = Boolean(sessionId);

  const chooseDirectory = async () => {
    try {
      const picked = await pickFolders("Choose export folder");
      const first = picked[0];
      if (first) {
        setDirectory(first);
        saveDirectory(first);
        setError(null);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Could not open the folder picker",
      );
    }
  };

  const commitDirectory = () => {
    const trimmed = directory.trim();
    if (trimmed !== directory) setDirectory(trimmed);
    saveDirectory(trimmed);
  };

  const runExport = async () => {
    if (busy) return;
    const dir = directory.trim();
    if (!dir) {
      setError("Choose a folder to export into");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await canvasExportToWorkspace({
        workId,
        pageId,
        frameId: frame.id,
        format,
        layerId,
        directory: dir,
        fileName: fileName.trim() || undefined,
        includeTokens: hasVariables ? includeTokens : undefined,
        checkpoint: checkpoint && canCheckpoint ? true : undefined,
        sessionId: sessionId ?? undefined,
      });
      setResult(response);
    } catch (err: unknown) {
      setResult(null);
      setError(canvasErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const showDiff = (path: string, cwd: string) => {
    window.dispatchEvent(
      new CustomEvent("vibegrid:canvas-open-diff", { detail: { path, cwd } }),
    );
  };

  return (
    <section
      data-export-workspace
      aria-label="Export to workspace"
      className="mt-3 border-t border-stroke pt-2.5"
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="text-[11px] font-medium text-content">
          Export to workspace
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-content-muted">
          Writes component files into a project folder
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <input
            data-export-workspace-field="directory"
            aria-label="Workspace export folder"
            value={directory}
            disabled={busy}
            placeholder="/path/to/project/src/components"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setDirectory(event.target.value)}
            onBlur={commitDirectory}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitDirectory();
              }
            }}
            className={`${FIELD_CLASS} min-w-0 flex-1 font-mono text-[11px]`}
          />
          <button
            type="button"
            data-export-workspace-pick
            disabled={busy}
            onClick={() => void chooseDirectory()}
            className="h-7 shrink-0 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10 disabled:opacity-40"
          >
            Choose…
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            data-export-workspace-field="format"
            aria-label="Workspace export format"
            value={format}
            disabled={busy}
            onChange={(event) =>
              setFormat(event.target.value as CanvasCodeFormat)
            }
            className={`${FIELD_CLASS} flex-1`}
          >
            <option value="react_inline">React (inline styles)</option>
            <option value="tailwind">React + Tailwind</option>
          </select>
          <input
            data-export-workspace-field="fileName"
            aria-label="Workspace export file name"
            value={fileName}
            disabled={busy}
            placeholder="File name (defaults to component)"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setFileName(event.target.value)}
            className={`${FIELD_CLASS} min-w-0 flex-1`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {hasVariables ? (
            <label className="flex items-center gap-1.5 text-[11px] text-content">
              <input
                type="checkbox"
                data-export-workspace-field="includeTokens"
                checked={includeTokens}
                disabled={busy}
                onChange={(event) => setIncludeTokens(event.target.checked)}
                className="size-3 accent-accent"
              />
              Include design-tokens.css
            </label>
          ) : null}
          <label
            className="flex items-center gap-1.5 text-[11px] text-content"
            title={
              canCheckpoint
                ? "Create a git checkpoint before writing the files"
                : "Link a chat session to create checkpoints"
            }
          >
            <input
              type="checkbox"
              data-export-workspace-field="checkpoint"
              checked={checkpoint && canCheckpoint}
              disabled={busy || !canCheckpoint}
              onChange={(event) => setCheckpoint(event.target.checked)}
              className="size-3 accent-accent"
            />
            Git checkpoint before export
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-export-workspace-run
            disabled={busy}
            onClick={() => void runExport()}
            className="h-7 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40"
          >
            {busy ? "Exporting…" : "Export files"}
          </button>
          <span className="min-w-0 flex-1 truncate text-[11px] text-content-muted">
            {layerId ? "Exports the selected layer" : "Exports the frame"}
          </span>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          data-export-workspace-error
          className="mt-2 text-[11px] text-state-danger"
        >
          {error}
        </p>
      ) : null}

      {result ? (
        <div
          data-export-workspace-result
          className="mt-2 rounded-lg border border-stroke bg-content/[.02] p-2"
        >
          <p className="mb-1.5 text-[11px] text-content-muted">
            {result.files.length} {result.files.length === 1 ? "file" : "files"}{" "}
            in{" "}
            <span className="font-mono text-content">{result.directory}</span>
          </p>
          <div className="flex flex-col gap-1">
            {result.files.map((file) => (
              <div
                key={file.path}
                data-export-workspace-file={file.relative}
                className="flex min-w-0 items-center gap-1.5 text-[11px]"
              >
                <span
                  data-export-workspace-status={
                    file.created ? "created" : file.changed ? "changed" : "unchanged"
                  }
                  className={`shrink-0 rounded px-1 text-[10px] leading-4 ${
                    file.created || file.changed
                      ? "bg-accent/15 text-accent"
                      : "bg-content/8 text-content-muted"
                  }`}
                >
                  {file.created
                    ? "Created"
                    : file.changed
                      ? "Updated"
                      : "Unchanged"}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-content">
                  {file.relative}
                </span>
                <span className="shrink-0 tabular-nums text-content-muted">
                  {formatBytes(file.bytes)}
                </span>
                <button
                  type="button"
                  data-export-workspace-diff={file.relative}
                  onClick={() => showDiff(file.path, result.directory)}
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-content hover:bg-content/10"
                >
                  Show diff
                </button>
              </div>
            ))}
          </div>
          {result.checkpoint.requested ? (
            <p
              data-export-workspace-checkpoint
              className="mt-1.5 text-[11px] text-content-muted"
            >
              {result.checkpoint.created
                ? "Git checkpoint created before export."
                : `Checkpoint skipped: ${result.checkpoint.reason ?? "not available"}`}
            </p>
          ) : null}
          {result.tokensCss ? (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-[11px] text-content-muted hover:text-content">
                Design tokens CSS
              </summary>
              <pre
                data-export-workspace-tokens
                className="mt-1 max-h-32 overflow-auto whitespace-pre rounded-md border border-stroke bg-surface p-1.5 font-mono text-[10px] text-content"
              >
                {result.tokensCss}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
