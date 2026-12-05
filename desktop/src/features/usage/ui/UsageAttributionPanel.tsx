import { useMemo, useState } from "react";
import type { ModelRow, TopRow } from "../model/usageApi";
import {
  cacheHitPercent,
  formatDurationMs,
  formatExactTokens,
  formatTokenCount,
} from "../model/usageAnalytics";
import { formatUsd } from "../model/modelPricing";
import { BusyNote, EmptyNote, SourceBadge, UsageCard } from "./UsagePrimitives";

type AttributionTab = "sessions" | "models" | "projects";
type SessionSort = "tokens" | "cost" | "latency" | "turns";

export function UsageAttributionPanel({
  sessions,
  models,
  projects,
  loading = false,
  onSelectSession,
  onSelectModel,
}: {
  sessions: TopRow[];
  models: ModelRow[];
  projects: TopRow[];
  loading?: boolean;
  onSelectSession?: (sessionId: string) => void;
  onSelectModel?: (modelId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<AttributionTab>("sessions");
  const [sessionSort, setSessionSort] = useState<SessionSort>("tokens");

  const sortedSessions = useMemo(() => {
    return [...sessions].sort((a, b) => {
      if (sessionSort === "cost") {
        return (b.totals.reportedCost || 0) - (a.totals.reportedCost || 0);
      }
      if (sessionSort === "latency") {
        return (b.durationMs || 0) - (a.durationMs || 0);
      }
      if (sessionSort === "turns") {
        return b.totals.turns - a.totals.turns;
      }
      return b.totals.total - a.totals.total;
    });
  }, [sessions, sessionSort]);

  const maxModelTokens = useMemo(() => {
    return Math.max(1, ...models.map((m) => m.totals.total));
  }, [models]);

  return (
    <UsageCard
      title="Attribution & Rankings"
      badge={<SourceBadge source="local-turn-log" />}
      action={
        <div className="flex items-center gap-2">
          {activeTab === "sessions" ? (
            <select
              aria-label="Sort sessions by"
              value={sessionSort}
              onChange={(e) => setSessionSort(e.target.value as SessionSort)}
              className="h-6 rounded border border-content/15 bg-background-base px-1.5 text-[11px] text-content/75 focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="tokens">Sort: Tokens</option>
              <option value="cost">Sort: Cost</option>
              <option value="latency">Sort: Latency</option>
              <option value="turns">Sort: Turns</option>
            </select>
          ) : null}
          <div className="flex rounded-md border border-content/10 bg-content/5 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setActiveTab("sessions")}
              className={`rounded px-2 py-0.5 transition-colors ${
                activeTab === "sessions"
                  ? "bg-background-base font-medium text-content shadow-sm"
                  : "text-content/60 hover:text-content"
              }`}
            >
              Sessions
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("models")}
              className={`rounded px-2 py-0.5 transition-colors ${
                activeTab === "models"
                  ? "bg-background-base font-medium text-content shadow-sm"
                  : "text-content/60 hover:text-content"
              }`}
            >
              Models
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("projects")}
              className={`rounded px-2 py-0.5 transition-colors ${
                activeTab === "projects"
                  ? "bg-background-base font-medium text-content shadow-sm"
                  : "text-content/60 hover:text-content"
              }`}
            >
              Projects
            </button>
          </div>
        </div>
      }
    >
      <div className="max-h-[260px] overflow-y-auto pr-1">
        {loading ? (
          <BusyNote />
        ) : activeTab === "sessions" ? (
          sortedSessions.length === 0 ? (
            <EmptyNote>No session history in this range.</EmptyNote>
          ) : (
            <div className="flex flex-col divide-y divide-content/5">
              {sortedSessions.map((session) => {
                const hit = cacheHitPercent(session.totals);
                return (
                  <div
                    key={session.key}
                    role={onSelectSession ? "button" : undefined}
                    tabIndex={onSelectSession ? 0 : undefined}
                    onClick={() => onSelectSession?.(session.key)}
                    onKeyDown={
                      onSelectSession
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectSession(session.key);
                            }
                          }
                        : undefined
                    }
                    className="group flex items-center justify-between gap-3 py-2 px-1 text-[12px] transition-colors hover:bg-content/5 rounded cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="font-mono font-medium text-content/90 truncate">
                          {session.key.length > 20
                            ? session.key.slice(0, 8) + "…" + session.key.slice(-8)
                            : session.key}
                        </span>
                        {session.modelId ? (
                          <span className="rounded bg-content/10 px-1 py-0.5 text-[10px] text-content/60">
                            {session.modelId}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-content-muted">
                        <span>{session.totals.turns} turns</span>
                        {session.durationMs ? (
                          <span>• {formatDurationMs(session.durationMs)}</span>
                        ) : null}
                        {hit != null ? <span>• {hit}% cache</span> : null}
                        {session.project ? (
                          <span className="truncate">• {session.project.split("/").pop()}</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-semibold tabular-nums text-content/85">
                        {formatTokenCount(session.totals.total)}
                      </div>
                      {session.totals.reportedCost > 0 ? (
                        <div className="text-[10px] font-mono text-content-muted">
                          {formatUsd(session.totals.reportedCost)}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : activeTab === "models" ? (
          models.length === 0 ? (
            <EmptyNote>No model activity in this range.</EmptyNote>
          ) : (
            <div className="flex flex-col divide-y divide-content/5">
              {models.map((model) => {
                const pct = Math.round((model.totals.total / maxModelTokens) * 100);
                return (
                  <div
                    key={`${model.provider}-${model.modelId}`}
                    onClick={() => onSelectModel?.(model.modelId)}
                    className="group flex flex-col gap-1 py-2 px-1 text-[12px] transition-colors hover:bg-content/5 rounded cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="font-medium text-content/90 truncate">
                          {model.modelId}
                        </span>
                        <span className="rounded bg-content/10 px-1 py-0.2 text-[9px] text-content/60">
                          {model.provider}
                        </span>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-content/85">
                        {formatTokenCount(model.totals.total)}
                      </span>
                    </div>
                    {/* Share Bar */}
                    <div className="h-1.5 w-full rounded-full bg-content/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-accent/70"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-content-muted">
                      <span>{formatExactTokens(model.totals.turns)} turns</span>
                      {model.avgTokensPerSecond > 0 ? (
                        <span>{Math.round(model.avgTokensPerSecond)} tok/s</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : projects.length === 0 ? (
          <EmptyNote>No project records in this range.</EmptyNote>
        ) : (
          <div className="flex flex-col divide-y divide-content/5">
            {projects.map((project) => {
              const name = project.key.split("/").pop() || project.key;
              return (
                <div
                  key={project.key}
                  className="flex items-center justify-between gap-2 py-2 px-1 text-[12px]"
                >
                  <div className="min-w-0 flex-1 truncate">
                    <div className="font-medium text-content/90 truncate">
                      {name}
                    </div>
                    <div className="text-[10px] text-content-muted truncate">
                      {project.key} • {project.totals.turns} turns
                    </div>
                  </div>
                  <div className="text-right font-mono font-semibold tabular-nums text-content/85">
                    {formatTokenCount(project.totals.total)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </UsageCard>
  );
}
