import { useState, useEffect, useRef } from "react";
import {
  invokeWorkspace,
  readBinaryFile,
  basename,
} from "../../../platform/tauri/fs";
import { RefreshCw, X } from "../../../shared/ui/icons";
import { MarkdownDocumentPreview } from "../../sessions/ui/MarkdownDocumentPreview";
import {
  MarkdownModeToggle,
  type MarkdownViewMode,
} from "../../sessions/ui/MarkdownModeToggle";
import { watchFile, nudgeWatchedFiles } from "../model/fileWatch";
import type { OpenFileFn } from "../../search/model/search";
import type { PreviewTarget } from "../model/richPreview";
import { BinaryFileView } from "./BinaryFileView";
import { FileTypeIcon } from "./FileTypeIcon";
import { SvgPreview } from "./SvgPreview";
import RichContent from "./RichContent";

type Props = {
  target: PreviewTarget;
  onClose: () => void;
  onOpenFile: OpenFileFn;
  onPreviewFile: (path: string) => void;
};
const button =
  "rounded p-1.5 text-content-muted hover:bg-content/10 hover:text-content";

export default function RichFilePanel(props: Props) {
  const [width, setWidth] = useState(48);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        panel.current?.contains(document.activeElement)
      )
        previous.focus({ preventScroll: true });
    };
  }, [props.target.path]);
  const change = (value: number) => setWidth(Math.min(72, Math.max(30, value)));
  return (
    <aside
      tabIndex={-1}
      aria-label="File preview"
      ref={panel}
      style={{ width: width + "%" }}
      className="relative z-20 flex min-h-0 min-w-0 shrink-0 flex-col border-l border-stroke bg-background-base text-content @max-[700px]:absolute @max-[700px]:inset-0 @max-[700px]:w-full!"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <div
        role="separator"
        aria-label="Preview width"
        aria-orientation="vertical"
        aria-valuemin={30}
        aria-valuemax={72}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        className="absolute inset-y-0 -left-1 z-30 w-2 touch-none cursor-col-resize hover:bg-accent/30 focus-visible:bg-accent/40 @max-[700px]:hidden"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = panel.current?.parentElement?.getBoundingClientRect();
          if (box?.width) change(((box.right - e.clientX) * 100) / box.width);
        }}
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            change(width + (e.key === "ArrowLeft" ? 4 : -4));
          }
        }}
      />
      <PanelBody key={props.target.path} {...props} />
    </aside>
  );
}

async function readPreview({ remote, path, cwd, relative }: PreviewTarget) {
  if (!remote)
    return invokeWorkspace<string>("mobile_read_text_file", {
      root: cwd,
      relative,
    });
  const bytes = await readBinaryFile(path);
  if (bytes.includes(0))
    throw new Error("Binary content cannot be shown as text.");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function PanelBody({ target, onClose, onOpenFile, onPreviewFile }: Props) {
  const { path, cwd, kind, relative } = target;
  const [mode, setMode] = useState<MarkdownViewMode>("preview");
  const [version, reload] = useState(0);
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const source = mode === "source";
  useEffect(() => {
    const interval = window.setInterval(
      () => nudgeWatchedFiles([path]),
      target.remote ? 4000 : 1500,
    );
    return () => window.clearInterval(interval);
  }, [path, target.remote]);
  useEffect(() => {
    if (kind === "media") return;
    let generation = 0;
    const load = () => {
      const id = ++generation;
      void readPreview(target).then(
        (content) => {
          if (id === generation) {
            setText(content);
            setError("");
          }
        },
        (e) => {
          if (id === generation) setError(String(e));
        },
      );
    };
    const stop = watchFile(path, load);
    load();
    return () => {
      generation++;
      stop();
    };
  }, [target, version, kind, path]);
  return (
    <>
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-b border-stroke px-3 text-[13px]">
        <FileTypeIcon name={basename(path)} isDir={false} size={16} />
        <span className="min-w-0 flex-1 truncate font-medium" title={path}>
          {relative}
        </span>
        {target.remote && (
          <span className="text-xs text-content-muted">Remote</span>
        )}
        <button
          className={button}
          title="Refresh preview"
          aria-label="Refresh preview"
          onClick={() => reload((v) => v + 1)}
        >
          <RefreshCw className="size-4" />
        </button>
        <button
          className={button}
          title="Close preview (Esc)"
          aria-label="Close preview"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-stroke px-3 py-1.5 text-xs">
        {kind !== "media" && (
          <MarkdownModeToggle
            label="File view"
            mode={mode}
            onChange={setMode}
          />
        )}
        <button
          className={button + " ml-auto"}
          onClick={() => onOpenFile(path, undefined, { exact: true })}
        >
          Open in editor ↗
        </button>
      </div>
      {error && (
        <div role="alert" className="break-words p-3 text-xs text-state-danger">
          {error} {text !== undefined && "Showing the last loaded version."}{" "}
          <button className="underline" onClick={() => reload((v) => v + 1)}>
            Retry
          </button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {kind === "media" ? (
          <BinaryFileView
            key={version}
            path={path}
            cwd={cwd}
            projectRelative={target.remote ? undefined : relative}
          />
        ) : text === undefined ? (
          !error && (
            <p role="status" className="p-4 text-sm">
              Loading preview…
            </p>
          )
        ) : source ? (
          <pre
            tabIndex={0}
            className="h-full overflow-auto p-4 font-mono text-xs leading-5"
          >
            {text}
          </pre>
        ) : kind === "markdown" ? (
          <div className="h-full overflow-auto">
            <MarkdownDocumentPreview
              text={text}
              metadataLabel="Properties"
              cwd={cwd}
              documentPath={path}
              onOpenFile={onPreviewFile}
            />
          </div>
        ) : kind === "svg" ? (
          <SvgPreview source={text} />
        ) : (
          <RichContent key={version} path={path} text={text} />
        )}
      </div>
    </>
  );
}
