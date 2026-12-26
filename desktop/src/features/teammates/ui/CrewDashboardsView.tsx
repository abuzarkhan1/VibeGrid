import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { CrewVisualFrame } from "./CrewVisualFrame";

export type CrewDashboardItem = {
  readonly dashboardId: string;
  readonly title: string;
  readonly html: string;
  readonly ownerTeammateId: string;
  readonly updatedAt: number;
};

export function CrewDashboardsView({
  initialDashboards,
  ownerTeammateId = "lead",
  onInteractiveReply,
}: {
  readonly initialDashboards?: readonly CrewDashboardItem[];
  readonly ownerTeammateId?: string | undefined;
  readonly onInteractiveReply?: ((reply: string) => void) | undefined;
}) {
  const [dashboards, setDashboards] = useState<CrewDashboardItem[]>(() =>
    initialDashboards ? [...initialDashboards] : [],
  );
  const [title, setTitle] = useState("");
  const [html, setHtml] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (initialDashboards || !isTauri()) return;
    let cancelled = false;
    void invoke<CrewDashboardItem[]>("teammates_dashboards_list")
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setDashboards(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialDashboards]);

  const pinDashboard = () => {
    if (!title.trim() || !html.trim()) return;
    const item: CrewDashboardItem = {
      dashboardId: `dash-${Date.now().toString(36)}`,
      title: title.trim(),
      html: html.trim(),
      ownerTeammateId,
      updatedAt: Date.now(),
    };
    setDashboards((prev) => [item, ...prev]);
    if (isTauri()) {
      void invoke("teammates_dashboards_save", { dashboard: item }).catch(() => {});
    }
    setTitle("");
    setHtml("");
    setCreating(false);
  };

  return (
    <section className="tm-hq-panel flex flex-col gap-3" data-crew-dashboards-view>
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-content">Agent Dashboards</div>
          <div className="text-[11.5px] text-content-muted">
            Pin sandboxed interactive HTML widgets and dashboards.
          </div>
        </div>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          onClick={() => setCreating((v) => !v)}
        >
          {creating ? "Cancel" : "+ Pin dashboard"}
        </button>
      </div>

      {creating ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
          <input
            aria-label="Dashboard title"
            className="tm-input"
            placeholder="Dashboard title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            aria-label="Dashboard HTML"
            className="tm-textarea min-h-[84px] font-mono text-[11.5px]"
            placeholder="<div>Paste sandboxed HTML snippet…</div>"
            value={html}
            onChange={(e) => setHtml(e.target.value)}
          />
          <div className="flex justify-end">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={pinDashboard}
            >
              Save dashboard
            </button>
          </div>
        </div>
      ) : null}

      {dashboards.length === 0 ? (
        <p className="m-0 py-6 text-center text-[12px] text-content-muted">
          No pinned dashboards yet. Click “+ Pin dashboard” to save a sandboxed Crew visual widget.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {dashboards.map((dash) => (
            <div key={dash.dashboardId} className="flex flex-col gap-1">
              <div className="flex items-center justify-end">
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
                  Delete dashboard
                </button>
              </div>
              <CrewVisualFrame
                title={dash.title}
                html={dash.html}
                onInteractiveReply={onInteractiveReply}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
