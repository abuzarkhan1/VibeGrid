import { useEffect, useState } from "react";
import { gitBlameLine } from "../../../platform/tauri/fs";
import { Copy } from "../../../shared/ui/icons";
import { Popover, type PopoverAnchor } from "../../../shared/ui/Popover";
import {
  blameIdentityLabel,
  blameWhenLabel,
  type BlameLine,
} from "../model/blame";

const BLAME_POPOVER_WIDTH_PX = 288;

type BlameState =
  | { status: "loading" }
  | { status: "ready"; blame: BlameLine }
  | { status: "error"; message: string };

export function BlamePopover({
  cwd,
  relative,
  line,
  rev,
  anchor,
  onDismiss,
}: {
  cwd: string;
  relative: string;
  line: number;
  /** Blame this revision instead of HEAD, for lines that only exist in a diff base. */
  rev?: string | null;
  anchor: PopoverAnchor;
  onDismiss: () => void;
}) {
  const [state, setState] = useState<BlameState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    gitBlameLine(cwd, relative, line, rev)
      .then((blame) => {
        if (!cancelled) setState({ status: "ready", blame });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, relative, line, rev]);

  const copy = (blame: BlameLine) => {
    void navigator.clipboard?.writeText(blame.sha);
    onDismiss();
  };
  const when = state.status === "ready" ? blameWhenLabel(state.blame) : "";

  return (
    <Popover
      anchor={anchor}
      side="right"
      align="start"
      gap={6}
      width={BLAME_POPOVER_WIDTH_PX}
      onDismiss={onDismiss}
      role="dialog"
      aria-label={`Blame for line ${line}`}
      className="p-2.5"
    >
      {state.status === "loading" ? (
        <p className="text-[12px] text-content-muted">Loading blame…</p>
      ) : null}
      {state.status === "error" ? (
        <p className="text-[12px] text-content-muted" title={state.message}>
          Blame unavailable.
        </p>
      ) : null}
      {state.status === "ready" ? (
        state.blame.uncommitted ? (
          <p className="text-[12px] text-content">Not committed yet</p>
        ) : (
          <>
            <p className="line-clamp-2 text-[12px] leading-snug text-content">
              {state.blame.summary || "No commit message"}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-content-muted">
              <span className="min-w-0 truncate">
                {blameIdentityLabel(state.blame)}
              </span>
              {when ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{when}</span>
                </>
              ) : null}
            </p>
            <div className="mt-2 border-t border-stroke pt-1.5">
              <button
                type="button"
                onClick={() => copy(state.blame)}
                className="inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-[11px] text-content/70 hover:bg-content/10 hover:text-content"
              >
                <Copy className="size-3.5 shrink-0" strokeWidth={1.75} />
                Copy SHA
              </button>
            </div>
          </>
        )
      ) : null}
    </Popover>
  );
}
