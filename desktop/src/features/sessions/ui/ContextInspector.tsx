import { useEffect, useRef } from "react";
import { Gauge, Share, X } from "../../../shared/ui/icons";
import {
  assessCache,
  cacheBreakdownLabel,
  cacheStateLabel,
  formatIdleSeconds,
  ttlLabel,
} from "../model/claudeCache";
import { summarizeSessionContextUsage } from "../model/contextCommand";
import { formatCredits } from "../model/credits";
import { formatTokens, type ContextUsage } from "../model/contextUsage";
import { HARNESS_TITLE, type Block, type HarnessId } from "../model/session";

export function ContextInspector({
  harness,
  model,
  context,
  blocks,
  compactSupported,
  compactDisabled,
  onCompact,
  onExport,
  onDismiss,
}: {
  harness: HarnessId;
  model: string;
  context?: ContextUsage;
  blocks?: readonly Block[];
  compactSupported?: boolean;
  compactDisabled?: boolean;
  onCompact?: () => void;
  onExport?: () => void;
  onDismiss: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const summary = summarizeSessionContextUsage({ context, blocks });
  const cache = context?.cache;
  const cacheAssessment = cache ? assessCache(cache, Date.now()) : null;
  const fillPercent =
    summary.ratio !== null ? Math.round(summary.ratio * 100) : 0;

  useEffect(() => {
    rootRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        onDismiss();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onDismiss]);

  return (
    <div
      ref={rootRef}
      data-context-inspector
      role="dialog"
      aria-label="Context usage inspector"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
        }
      }}
      className="overflow-hidden rounded-lg border border-content/10 bg-surface p-3 text-[12px] text-content shadow-lg outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Gauge className="size-3.5 shrink-0 text-content/60" strokeWidth={1.75} />
          <div className="min-w-0">
            <div className="truncate font-medium text-content">
              Context inspection
            </div>
            <div className="truncate font-mono text-[11px] text-content-muted">
              {HARNESS_TITLE[harness]} · {model}
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close context inspector"
          title="Close (Esc)"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onDismiss}
          className="grid size-6 shrink-0 place-items-center rounded text-content/45 hover:bg-content/10 hover:text-content"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      <div className="mt-2.5 rounded-md border border-content/8 bg-content/[0.03] px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium text-content/80">
            {summary.percentUsed !== null
              ? `${summary.percentUsed}% context window used`
              : "Context window"}
          </span>
          <span className="tabular-nums text-[11px] text-content-muted">
            {summary.windowLabel}
          </span>
        </div>
        {summary.ratio !== null ? (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-content/10">
            <div
              className={`h-full rounded-full transition-[width] duration-150 ${
                summary.warningLevel === "full"
                  ? "bg-state-danger"
                  : summary.warningLevel === "warn"
                    ? "bg-warn-fg"
                    : "bg-accent"
              }`}
              style={{ width: `${fillPercent}%` }}
            />
          </div>
        ) : null}
        {cache && cacheAssessment ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-content/8 pt-1.5 text-[11px] text-content-muted">
            <span>{cacheBreakdownLabel(cache)}</span>
            <span>
              {cacheStateLabel(cacheAssessment.state)}
              {cacheAssessment.ttlSeconds
                ? ` (${ttlLabel(cacheAssessment.ttlSeconds)}, idle ${formatIdleSeconds(cacheAssessment.idleSeconds)})`
                : ""}
            </span>
          </div>
        ) : null}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <StatTile label="User turns" value={String(summary.userTurns)} />
        <StatTile label="Assistant msgs" value={String(summary.assistantBlocks)} />
        <StatTile label="Tool calls" value={String(summary.toolCalls)} />
        <StatTile
          label="Recorded tokens"
          value={
            summary.hasRecordedMetrics
              ? `${formatTokens(summary.recordedInputTokens)} in / ${formatTokens(summary.recordedOutputTokens)} out`
              : "—"
          }
        />
      </div>

      {summary.recordedCacheReadTokens > 0 ||
      summary.recordedCostUsd > 0 ||
      summary.recordedCredits > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 px-0.5 text-[11px] text-content-muted">
          {summary.recordedCacheReadTokens > 0 ? (
            <span className="tabular-nums">
              Cached reads: {formatTokens(summary.recordedCacheReadTokens)}
              {summary.recordedCacheWriteTokens > 0
                ? ` · Writes: ${formatTokens(summary.recordedCacheWriteTokens)}`
                : ""}
            </span>
          ) : null}
          {summary.recordedCostUsd > 0 ? (
            <span className="tabular-nums">
              Reported cost: ${summary.recordedCostUsd.toFixed(4)}
            </span>
          ) : null}
          {summary.recordedCredits > 0 ? (
            <span className="tabular-nums">
              Spent in this chat: {formatCredits(summary.recordedCredits)}
            </span>
          ) : null}
        </div>
      ) : null}

      {(onCompact && compactSupported) || onExport ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2 border-t border-content/8 pt-2">
          {onExport ? (
            <button
              type="button"
              onClick={() => {
                onDismiss();
                onExport();
              }}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-content/10 px-2 text-[11px] text-content/80 hover:bg-content/10 hover:text-content"
            >
              <Share className="size-3" strokeWidth={1.75} />
              Export Markdown
            </button>
          ) : null}
          {onCompact && compactSupported ? (
            <button
              type="button"
              disabled={compactDisabled}
              onClick={() => {
                onDismiss();
                onCompact();
              }}
              className="h-6 rounded-md bg-content/10 px-2.5 text-[11px] font-medium text-content hover:bg-content/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Compact now
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-content/8 bg-content/[0.02] px-2 py-1.5">
      <div className="text-[10px] text-content-muted">{label}</div>
      <div className="truncate font-mono text-[11px] tabular-nums text-content">
        {value}
      </div>
    </div>
  );
}
