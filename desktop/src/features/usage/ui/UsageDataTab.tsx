import type { ReactNode } from "react";
import { ChevronDown, Trash2 } from "../../../shared/ui/icons";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import type { BackfillStatus } from "../model/usageApi";
import {
  providerCapability,
  USAGE_PROVIDERS,
} from "../model/providerCapabilities";
import { UsageCard } from "./UsagePrimitives";

type ExportFormat = "csv" | "json" | "turns-csv";

type Props = {
  dataSince: string | null;
  backfill: BackfillStatus | null;
  clearing: boolean;
  actionError: string | null;
  exporting: ExportFormat | null;
  exportStatus: string | null;
  exportError: string | null;
  onClear: () => void;
  onExport: (format: ExportFormat) => void;
};

/** Data tab: what the local turn log holds, how it is maintained and shipped out. */
export function UsageDataTab({
  dataSince,
  backfill,
  clearing,
  actionError,
  exporting,
  exportStatus,
  exportError,
  onClear,
  onExport,
}: Props) {
  const tokenNotes = USAGE_PROVIDERS.map(providerCapability).filter(
    (entry) => entry.tokens.note,
  );

  return (
    <div className="flex flex-col gap-6">
      <UsageCard title="Local usage data" flush>
        <DataRow label="History since">
          <span className="tabular-nums text-[12px] text-content/75">
            {dataSince ?? "No turns recorded"}
          </span>
        </DataRow>
        <DataRow label="Background backfill">
          {backfill?.state === "running" ? (
            <div className="flex w-56 max-w-full flex-col gap-1.5">
              <span className="text-right text-[12px] tabular-nums text-content/75">
                {backfill.processed} of {backfill.total} sessions
              </span>
              <span
                role="progressbar"
                aria-label="Backfill progress"
                aria-valuemin={0}
                aria-valuemax={backfill.total}
                aria-valuenow={backfill.processed}
                className="block h-1 overflow-hidden rounded-full bg-content/10"
              >
                <span
                  className="block h-full rounded-full bg-accent/70 motion-safe:transition-[width] motion-safe:duration-150"
                  style={{
                    width: `${
                      backfill.total > 0
                        ? Math.round((backfill.processed / backfill.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </span>
            </div>
          ) : (
            <span className="text-[12px] text-content/75">
              {backfill?.state === "complete"
                ? "Up to date"
                : backfill?.state === "failed"
                  ? "Stopped"
                  : "Not started"}
            </span>
          )}
        </DataRow>
        <DataRow label="Export">
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryButton
              disabled={exporting !== null}
              aria-label="Export models as CSV (the filtered model rows)"
              title="Export the filtered model rows as CSV"
              onClick={() => onExport("csv")}
            >
              {exporting === "csv" ? "Exporting…" : "Export models (CSV)"}
            </SecondaryButton>
            <SecondaryButton
              disabled={exporting !== null}
              aria-label="Export per-turn provider report as CSV"
              title="Export per-turn provider report (model, latency, tokens, cache, cost) as CSV"
              onClick={() => onExport("turns-csv")}
            >
              {exporting === "turns-csv" ? "Exporting…" : "Export turns (CSV)"}
            </SecondaryButton>
            <SecondaryButton
              disabled={exporting !== null}
              aria-label="Export usage as JSON (every section)"
              title="Export every section (models, series, totals, heatmap) as JSON"
              onClick={() => onExport("json")}
            >
              {exporting === "json" ? "Exporting…" : "Export usage (JSON)"}
            </SecondaryButton>
          </div>
        </DataRow>
        <DataRow
          label="Clear history"
          description="Deletes recorded usage on this device. Conversations and provider quota are unaffected."
        >
          <SecondaryButton danger disabled={clearing} onClick={onClear}>
            <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden />
            {clearing ? "Clearing…" : "Clear usage history"}
          </SecondaryButton>
        </DataRow>
        {exportError ? (
          <p
            role="alert"
            className="border-b border-content/5 px-4 py-2.5 text-[11px] text-danger-fg last:border-b-0"
          >
            Could not export usage: {exportError}
          </p>
        ) : null}
        {exportStatus ? (
          <p
            role="status"
            className="border-b border-content/5 px-4 py-2.5 text-[11px] text-content-muted last:border-b-0"
          >
            {exportStatus}
          </p>
        ) : null}
        {actionError ? (
          <p
            role="alert"
            className="border-b border-content/5 px-4 py-2.5 text-[11px] text-danger-fg last:border-b-0"
          >
            Could not clear history: {actionError}
          </p>
        ) : null}
      </UsageCard>

      <p className="px-1 text-[11px] leading-relaxed text-content-muted">
        Based on recorded turns on this device. USD estimates use list prices and are not billed spend.
      </p>

      <details className="group rounded-xl border border-content/10 bg-content/3 open:bg-content/3">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-[12px] font-medium text-content/70 transition-colors hover:bg-content/5 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown
            className="size-3.5 shrink-0 text-content/45 transition-transform duration-150 group-open:rotate-180"
            strokeWidth={1.75}
            aria-hidden
          />
          How these numbers work
        </summary>
        <div className="space-y-2 border-t border-content/10 px-4 py-3 text-[11px] leading-relaxed text-content-muted">
          <p>
            Cache read: prompt tokens served from cache. Cache write: tokens
            written to cache. Hit rate: cache read ÷ (input + cache read).
          </p>
          <p>
            Turns and projects are attributed from the session saved with each
            turn; older sessions carry no project. tok/s is wall-clock time, so
            it includes tool time.
          </p>
          <p>
            Quota is account-level. It is shown only where the provider reports
            it and is never inferred per model.
          </p>
          {tokenNotes.length > 0 ? (
            <p>
              {tokenNotes
                .map((entry) => `${entry.label}: ${entry.tokens.note}`)
                .join(" ")}
            </p>
          ) : null}
        </div>
      </details>
    </div>
  );
}

function DataRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-content/5 px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-content">{label}</div>
        {description ? (
          <p className="mt-0.5 max-w-md text-[11px] leading-relaxed text-content-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}
