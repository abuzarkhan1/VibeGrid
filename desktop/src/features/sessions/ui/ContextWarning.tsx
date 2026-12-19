import { X } from "../../../shared/ui/icons";
import {
  contextWarningLevel,
  contextWarningText,
  type ContextUsage,
} from "../model/contextUsage";

export function ContextWarningNotice({
  usage,
  compactSupported,
  compactDisabled = false,
  onDismiss,
  onCompact,
}: {
  usage?: ContextUsage;
  compactSupported: boolean;
  compactDisabled?: boolean;
  onDismiss?: () => void;
  onCompact: () => void;
}) {
  const level = contextWarningLevel(usage);
  if (!level) return null;
  if (level === "warn" && !compactSupported) return null;

  return (
    <div
      data-context-warning={level}
      role="status"
      className="px-2 text-content-muted"
    >
      <div className="relative z-0 flex h-8 items-center gap-2 rounded-t-[10px] border border-b-0 border-content/10 bg-content/5 px-2 text-[12px]">
        <span
          aria-hidden
          className={`size-1.5 shrink-0 rounded-full ${
            level === "full" ? "bg-state-danger" : "bg-warn-fg"
          }`}
        />
        <span className="min-w-0 flex-1 truncate text-content/85">
          {contextWarningText(level, compactSupported)}
        </span>
        {compactSupported ? (
          <button
            type="button"
            disabled={compactDisabled}
            title={
              compactDisabled
                ? "Wait for the current turn to finish"
                : "Compact this conversation's context"
            }
            onClick={onCompact}
            className="h-6 shrink-0 rounded-md bg-content/10 px-2 text-[11px] font-medium text-content transition-colors hover:bg-content/15 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Compact now
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            title="Dismiss"
            aria-label="Dismiss context warning"
            onClick={onDismiss}
            className="ml-auto grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
