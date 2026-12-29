import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { useCrewText } from "../model/crewI18n";
import { formatRelativeTime } from "../model/teammateThread.logic";
import { CrewVisualFrame } from "./CrewVisualFrame";

export const DASHBOARD_REFRESH_INTERVALS = [0, 5, 15, 30, 60] as const;
export const CREW_DASHBOARD_REFRESH_EVENT = "vibegrid:crew-dashboard-refresh";
export const CREW_DASHBOARDS_CHANGED_EVENT = "vibegrid:crew-dashboards-changed";

export type CrewDashboardItem = {
  readonly dashboardId: string;
  readonly title: string;
  readonly html: string;
  readonly ownerTeammateId: string;
  readonly updatedAt: number;
  readonly dashboardKey?: string | null;
  readonly sourcePrompt?: string | null;
  readonly refreshIntervalMin?: number | null;
};

function normalizeDashboardKey(ownerTeammateId: string, title: string): string {
  const owner = ownerTeammateId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return `${owner || "crew"}:${slug || "dashboard"}`;
}

export function CrewDashboardsView({
  initialDashboards,
  ownerTeammateId = "lead",
  onInteractiveReply,
  onRefreshDashboard,
}: {
  readonly initialDashboards?: readonly CrewDashboardItem[];
  readonly ownerTeammateId?: string | undefined;
  readonly onInteractiveReply?: ((reply: string) => void) | undefined;
  readonly onRefreshDashboard?: ((dashboard: CrewDashboardItem) => void) | undefined;
}) {
  const { t } = useCrewText();
  const [dashboards, setDashboards] = useState<CrewDashboardItem[]>(() =>
    initialDashboards ? [...initialDashboards] : [],
  );
  const [title, setTitle] = useState("");
  const [html, setHtml] = useState("");
  const [creating, setCreating] = useState(false);
  const [refreshingIds, setRefreshingIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (initialDashboards || !isTauri()) return;
    let cancelled = false;
    const load = () => {
      void invoke<CrewDashboardItem[]>("teammates_dashboards_list")
        .then((rows) => {
          if (!cancelled && Array.isArray(rows)) setDashboards(rows);
        })
        .catch(() => {});
    };
    load();
    const onChanged = () => load();
    window.addEventListener(CREW_DASHBOARDS_CHANGED_EVENT, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(CREW_DASHBOARDS_CHANGED_EVENT, onChanged);
    };
  }, [initialDashboards]);

  const pinDashboard = () => {
    if (!title.trim() || !html.trim()) return;
    const cleanTitle = title.trim();
    const key = normalizeDashboardKey(ownerTeammateId, cleanTitle);
    const existing = dashboards.find((d) => d.dashboardKey === key);
    const item: CrewDashboardItem = {
      dashboardId: existing?.dashboardId ?? `dash-${Date.now().toString(36)}`,
      dashboardKey: key,
      title: cleanTitle,
      html: html.trim(),
      ownerTeammateId,
      sourcePrompt: existing?.sourcePrompt ?? null,
      refreshIntervalMin: existing?.refreshIntervalMin ?? 0,
      updatedAt: Date.now(),
    };
    setDashboards((prev) => [
      item,
      ...prev.filter((d) => d.dashboardId !== item.dashboardId && d.dashboardKey !== key),
    ]);
    if (isTauri()) {
      void invoke("teammates_dashboards_save", { dashboard: item }).catch(() => {});
    }
    setTitle("");
    setHtml("");
    setCreating(false);
  };

  const updateInterval = (dash: CrewDashboardItem, minutes: number) => {
    const cleanMin = DASHBOARD_REFRESH_INTERVALS.includes(
      minutes as (typeof DASHBOARD_REFRESH_INTERVALS)[number],
    )
      ? minutes
      : 0;
    const key = dash.dashboardKey || normalizeDashboardKey(dash.ownerTeammateId, dash.title);
    const next: CrewDashboardItem = {
      ...dash,
      dashboardKey: key,
      refreshIntervalMin: cleanMin,
    };
    setDashboards((prev) =>
      prev.map((d) => (d.dashboardId === dash.dashboardId ? next : d)),
    );
    if (isTauri()) {
      void invoke("teammates_dashboards_save", { dashboard: next }).catch(() => {});
    }
  };

  const triggerRefresh = (dash: CrewDashboardItem) => {
    if (onRefreshDashboard) {
      onRefreshDashboard(dash);
      return;
    }
    setRefreshingIds((prev) => new Set([...prev, dash.dashboardId]));
    window.dispatchEvent(
      new CustomEvent<CrewDashboardItem>(CREW_DASHBOARD_REFRESH_EVENT, {
        detail: dash,
      }),
    );
    window.setTimeout(() => {
      setRefreshingIds((prev) => {
        if (!prev.has(dash.dashboardId)) return prev;
        const copy = new Set(prev);
        copy.delete(dash.dashboardId);
        return copy;
      });
    }, 1_500);
  };

  return (
    <section className="tm-hq-panel flex flex-col gap-3" data-crew-dashboards-view>
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-content">{t("crew.dashboards.title")}</div>
          <div className="text-[11.5px] text-content-muted">{t("crew.dashboards.subtitle")}</div>
        </div>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          onClick={() => setCreating((v) => !v)}
        >
          {creating ? t("crew.common.cancel") : t("crew.dashboards.pin")}
        </button>
      </div>

      {creating ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
          <input
            aria-label={t("crew.dashboards.titlePlaceholder")}
            className="tm-input"
            placeholder={t("crew.dashboards.titlePlaceholder")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            aria-label={t("crew.dashboards.htmlPlaceholder")}
            className="tm-textarea min-h-[84px] font-mono text-[11.5px]"
            placeholder={t("crew.dashboards.htmlPlaceholder")}
            value={html}
            onChange={(e) => setHtml(e.target.value)}
          />
          <div className="flex justify-end">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={pinDashboard}
            >
              {t("crew.dashboards.save")}
            </button>
          </div>
        </div>
      ) : null}

      {dashboards.length === 0 ? (
        <p className="m-0 py-6 text-center text-[12px] text-content-muted">
          {t("crew.dashboards.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {dashboards.map((dash) => {
            const isRefreshing = refreshingIds.has(dash.dashboardId);
            const interval = dash.refreshIntervalMin ?? 0;
            const updatedLabel = formatRelativeTime(dash.updatedAt) || "just now";
            return (
              <div
                key={dash.dashboardId}
                className="flex flex-col gap-1"
                data-dashboard-card={dash.dashboardId}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-content-muted">
                  <span data-dashboard-updated>
                    {t("crew.dashboards.lastUpdated", { time: updatedLabel })}
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t("crew.dashboards.intervalAria")}
                      data-dashboard-refresh-select={dash.dashboardId}
                      className="tm-select text-[11px]"
                      value={interval}
                      onChange={(e) => updateInterval(dash, Number(e.target.value))}
                    >
                      {DASHBOARD_REFRESH_INTERVALS.map((min) => (
                        <option key={min} value={min}>
                          {min === 0
                            ? t("crew.dashboards.intervalOff")
                            : t("crew.dashboards.intervalMin", { min })}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      disabled={isRefreshing}
                      onClick={() => triggerRefresh(dash)}
                    >
                      {isRefreshing ? t("crew.dashboards.refreshing") : t("crew.dashboards.refresh")}
                    </button>
                    <button
                      type="button"
                      className="text-[11px] text-content-muted hover:text-danger-fg"
                      onClick={() => {
                        setDashboards((prev) =>
                          prev.filter((d) => d.dashboardId !== dash.dashboardId),
                        );
                        if (isTauri()) {
                          void invoke("teammates_dashboards_delete", {
                            dashboardId: dash.dashboardId,
                          }).catch(() => {});
                        }
                      }}
                    >
                      {t("crew.dashboards.delete")}
                    </button>
                  </div>
                </div>
                <CrewVisualFrame
                  title={dash.title}
                  html={dash.html}
                  onInteractiveReply={onInteractiveReply}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
