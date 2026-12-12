import { useState, type ReactNode } from "react";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import type { ModelRow, TopRow, TurnUsageRow, UsageTotals } from "../model/usageApi";
import {
  cacheHitPercent,
  formatExactTokens,
  formatTokenCount,
} from "../model/usageAnalytics";
import { formatModelRates, formatUsd } from "../model/modelPricing";
import { modelCost, turnCost } from "../model/usageCost";
import { BusyNote, EmptyNote, UsageCard } from "./UsagePrimitives";
import { providerLabel, type UsageProviderId } from "../model/providerCapabilities";

export function ModelUsageTable({
  rows,
  loading = false,
  includeYear = false,
}: {
  rows: ModelRow[];
  loading?: boolean;
  /** All-time-style ranges span years, so dates include the year. */
  includeYear?: boolean;
}) {
  const ordered = [...rows].sort(
    (left, right) => right.totals.total - left.totals.total,
  );
  return (
    <UsageCard title="Per model">
      {ordered.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No model usage in this range.</EmptyNote>
        )
      ) : (
        <>
          <Table minWidth="min-w-[44rem]">
            <thead>
              <tr>
                <Head left>Model</Head>
                <Head>Turns</Head>
                <Head>In</Head>
                <Head>Out</Head>
                <Head>Cache hit</Head>
                <Head>tok/s</Head>
                <Head>Est. cost</Head>
                <Head>Reported</Head>
                <Head>Last used</Head>
              </tr>
            </thead>
            <tbody>
              {ordered.map((row) => {
                const hit = cacheHitPercent(row.totals);
                const cost = modelCost(row);
                return (
                  <tr
                    key={`${row.provider}:${row.modelId}`}
                    className="border-t border-stroke/60"
                  >
                    <Cell left>
                      <span
                        className="flex max-w-60 items-center gap-1.5"
                        title={row.modelId}
                      >
                        <HarnessIcon
                          harness={row.provider as UsageProviderId}
                          className="size-3 shrink-0"
                        />
                        <span className="min-w-0 truncate font-mono text-[11px] text-content/80">
                          {row.modelId}
                        </span>
                      </span>
                    </Cell>
                    <Cell numeric>{formatExactTokens(row.totals.turns)}</Cell>
                    <Cell numeric>{formatTokenCount(row.totals.input)}</Cell>
                    <Cell numeric>{formatTokenCount(row.totals.output)}</Cell>
                    <Cell numeric title={hit == null ? "Not reported" : undefined}>
                      {hit == null ? "—" : `${hit}%`}
                    </Cell>
                    <Cell
                      numeric
                      title={
                        row.avgTokensPerSecond > 0 ? undefined : "Not reported"
                      }
                    >
                      {row.avgTokensPerSecond > 0
                        ? row.avgTokensPerSecond.toFixed(1)
                        : "—"}
                    </Cell>
                    <Cell
                      numeric
                      title={
                        cost.pricing
                          ? `${formatModelRates(cost.pricing)} · list price verified ${cost.pricing.effectiveFrom} · ${cost.pricing.source}`
                          : "No published list price for this model"
                      }
                    >
                      {cost.estimatedCostUsd === null
                        ? "—"
                        : formatUsd(cost.estimatedCostUsd)}
                    </Cell>
                    <Cell
                      numeric
                      title="Reported by the provider per step, when available"
                    >
                      {cost.reportedCostUsd > 0
                        ? formatUsd(cost.reportedCostUsd)
                        : "—"}
                    </Cell>
                    <Cell numeric title={row.lastUsed ? undefined : "Not reported"}>
                      {shortDate(row.lastUsed, includeYear)}
                    </Cell>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="mt-3 text-[11px] text-content-muted">
            tok/s is wall-clock: total tokens ÷ summed turn duration, so it
            includes tool time. Quota is account-level and is never inferred
            per model.
          </p>
        </>
      )}
    </UsageCard>
  );
}

export function TopProjectsCard({
  rows,
  loading = false,
}: {
  rows: TopRow[];
  loading?: boolean;
}) {
  const max = maxTotal(rows);
  return (
    <UsageCard title="Top projects">
      {rows.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No project usage in this range.</EmptyNote>
        )
      ) : (
        <div className="flex flex-col">
          {rows.map((row) => (
            <div
              key={row.key}
              className="border-t border-stroke/60 py-2 first:border-t-0 first:pt-0 last:pb-0"
              title={row.key}
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-[12px] text-content/75">
                  {shortProject(row.key)}
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-content-muted">
                  {formatTokenCount(row.totals.total)} · {row.totals.turns}{" "}
                  {row.totals.turns === 1 ? "turn" : "turns"}
                </span>
              </div>
              <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-content/10">
                <span
                  data-project-bar-fill={row.key}
                  className="block h-full rounded-full bg-accent/60"
                  style={{
                    width: `${max > 0 ? (row.totals.total / max) * 100 : 0}%`,
                  }}
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </UsageCard>
  );
}

function Table({
  children,
  minWidth = "min-w-[34rem]",
}: {
  children: ReactNode;
  minWidth?: string;
}) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className={`w-full ${minWidth} text-[11px]`}>{children}</table>
    </div>
  );
}

function Head({
  children,
  left = false,
}: {
  children: ReactNode;
  left?: boolean;
}) {
  return (
    <th
      className={`pb-2 text-[10px] font-medium uppercase tracking-wide text-content/60 ${left ? "text-left" : "text-right"}`}
    >
      {children}
    </th>
  );
}

function Cell({
  children,
  numeric = false,
  left = false,
  title,
}: {
  children: ReactNode;
  numeric?: boolean;
  left?: boolean;
  title?: string;
}) {
  return (
    <td
      title={title}
      className={`py-2 text-content/65 ${left ? "text-left" : ""} ${numeric ? "text-right tabular-nums" : ""}`}
    >
      {children}
    </td>
  );
}

function shortDate(ms: number, includeYear = false): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" as const } : {}),
  });
}

function shortProject(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function maxTotal(rows: { totals: UsageTotals }[]): number {
  return rows.reduce((best, row) => Math.max(best, row.totals.total), 0);
}

const DEFAULT_TURN_LIMIT = 25;

export function PerTurnProviderTable({
  rows,
  loading = false,
  includeYear = false,
}: {
  rows: TurnUsageRow[];
  loading?: boolean;
  includeYear?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, DEFAULT_TURN_LIMIT);
  const hasMore = rows.length > DEFAULT_TURN_LIMIT;

  return (
    <UsageCard title="Per-turn provider report">
      {rows.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No turn metrics in this range.</EmptyNote>
        )
      ) : (
        <>
          <Table minWidth="min-w-[52rem]">
            <thead>
              <tr>
                <Head left>Time</Head>
                <Head left>Provider / Model</Head>
                <Head left>Session</Head>
                <Head>Latency</Head>
                <Head>tok/s</Head>
                <Head>In</Head>
                <Head>Out</Head>
                <Head>Cache</Head>
                <Head>Cost</Head>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const { pricing, estimatedCostUsd } = turnCost(row);
                const shownCost =
                  row.reportedCostUsd != null && row.reportedCostUsd > 0
                    ? row.reportedCostUsd
                    : estimatedCostUsd;
                const costPrefix =
                  row.reportedCostUsd != null && row.reportedCostUsd > 0
                    ? ""
                    : "~";
                return (
                  <tr
                    key={`${row.source}:${row.sessionId}:${row.blockId}`}
                    className="border-t border-stroke/60"
                  >
                    <Cell left title={new Date(row.startedAt).toLocaleString()}>
                      <span className="whitespace-nowrap tabular-nums">
                        {shortTimestamp(row.startedAt, includeYear)}
                      </span>
                    </Cell>
                    <Cell left>
                      <span
                        className="flex max-w-56 items-center gap-1.5"
                        title={`${providerLabel(row.provider)} · ${row.modelId} (${row.attribution})`}
                      >
                        <HarnessIcon
                          harness={row.provider as UsageProviderId}
                          className="size-3 shrink-0"
                        />
                        <span className="min-w-0 truncate font-mono text-[11px] text-content/80">
                          {row.modelId}
                        </span>
                      </span>
                    </Cell>
                    <Cell left>
                      <span
                        className="block max-w-44 truncate text-content/70"
                        title={
                          row.project
                            ? `${row.sessionTitle ?? row.sessionId} · ${row.project}`
                            : (row.sessionTitle ?? row.sessionId)
                        }
                      >
                        {row.sessionTitle ?? shortProject(row.project ?? row.sessionId)}
                      </span>
                    </Cell>
                    <Cell numeric>
                      {row.durationMs != null ? formatLatency(row.durationMs) : "—"}
                    </Cell>
                    <Cell numeric>
                      {row.tokensPerSecond > 0
                        ? row.tokensPerSecond.toFixed(1)
                        : "—"}
                    </Cell>
                    <Cell numeric>
                      {row.usageReported ? formatTokenCount(row.inputTokens) : "—"}
                    </Cell>
                    <Cell numeric>
                      {row.usageReported ? formatTokenCount(row.outputTokens) : "—"}
                    </Cell>
                    <Cell
                      numeric
                      title={
                        row.cacheReadTokens > 0
                          ? `Read ${formatExactTokens(row.cacheReadTokens)}${row.cacheWriteTokens > 0 ? `, Write ${formatExactTokens(row.cacheWriteTokens)}` : ""}`
                          : "No cache hit"
                      }
                    >
                      {row.cacheHit != null
                        ? `${Math.round(row.cacheHit)}%`
                        : row.cacheReadTokens > 0
                          ? formatTokenCount(row.cacheReadTokens)
                          : "—"}
                    </Cell>
                    <Cell
                      numeric
                      title={
                        row.reportedCostUsd != null && row.reportedCostUsd > 0
                          ? "Provider-reported cost"
                          : pricing
                            ? `${formatModelRates(pricing)} · ${pricing.source}`
                            : "No published list price for this model"
                      }
                    >
                      {shownCost === null ? "—" : `${costPrefix}${formatUsd(shownCost)}`}
                    </Cell>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          {hasMore ? (
            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-content-muted">
              <span>
                Showing {visible.length} of {rows.length} recent turns
              </span>
              <button
                type="button"
                onClick={() => setExpanded((current) => !current)}
                className="rounded-md px-2 py-0.5 text-content/75 hover:bg-content/10 hover:text-content"
              >
                {expanded ? "Show fewer" : `Show all ${rows.length} turns`}
              </button>
            </div>
          ) : null}
        </>
      )}
    </UsageCard>
  );
}

function shortTimestamp(ms: number, includeYear = false): string {
  if (!ms) return "—";
  const date = new Date(ms);
  return `${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "2-digit" as const } : {}),
  })} ${date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
}
