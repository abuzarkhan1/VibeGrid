import { useMemo, useState } from "react";
import "../styles/teammates.css";
import { ChevronDown, Square } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import { useCrewText } from "../model/crewI18n";
import type { TeammateDelegation, TeammateTask } from "../model/types";
import { LiveElapsedTimer } from "./LiveElapsedTimer";

function taskPriority(state: TeammateTask["state"]): number {
  if (state === "waiting") return 0;
  if (state === "working" || state === "starting") return 1;
  if (state === "queued") return 2;
  return 3;
}

export function CrewRunDock({
  activeTasks,
  activeDelegations,
  visible = true,
  onOpenTask,
  onStopTask,
}: {
  readonly activeTasks: readonly TeammateTask[];
  readonly activeDelegations: readonly TeammateDelegation[];
  readonly visible?: boolean;
  readonly onOpenTask: (taskId: string) => void;
  readonly onStopTask?: ((taskId: string) => void) | undefined;
}) {
  const { t } = useCrewText();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const sortedTasks = useMemo(
    () =>
      activeTasks
        .filter((t) => t.state === "waiting" || t.state === "working" || t.state === "starting" || t.state === "queued")
        .slice()
        .sort((a, b) => taskPriority(a.state) - taskPriority(b.state)),
    [activeTasks],
  );

  const openDelegations = useMemo(
    () =>
      activeDelegations.filter(
        (d) =>
          d.state === "sent" ||
          d.state === "working" ||
          d.state === "waiting" ||
          d.state === "awaiting-start",
      ),
    [activeDelegations],
  );

  const totalCount = sortedTasks.length + openDelegations.length;
  if (!visible || totalCount === 0) return null;

  const hasWaiting =
    sortedTasks.some((t) => t.state === "waiting") ||
    openDelegations.some((d) => d.state === "waiting" || d.state === "awaiting-start");
  const leadTask = sortedTasks[0];
  const leadStartedAt = leadTask?.progress?.startedAt ?? leadTask?.createdAt;

  return (
    <div className="tm-run-dock" role="region" aria-label={t("crew.runDock.ariaLabel")}>
      <button
        type="button"
        className={`tm-run-dock__pill ${hasWaiting ? "tm-run-dock__pill--waiting" : ""}`}
        aria-expanded={Boolean(anchor)}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <span
          className={`tm-dot ${
            hasWaiting ? "tm-dot--waiting" : "tm-dot--working tm-dot--pulse"
          }`}
        />
        <span className="max-w-[200px] truncate font-medium">
          {hasWaiting
            ? t("crew.runDock.needsApproval")
            : leadTask?.title || openDelegations[0]?.brief || t("crew.filter.working")}
        </span>
        <span className="tm-run-dock__meta">
          {t("crew.runDock.activeCount", { count: totalCount })}
          {leadStartedAt && !hasWaiting ? (
            <>
              {" · "}
              <LiveElapsedTimer startedAt={leadStartedAt} />
            </>
          ) : null}
        </span>
        <ChevronDown className="size-3 shrink-0 text-content-muted" />
      </button>

      {anchor ? (
        <Popover
          anchor={anchor}
          side="bottom"
          align="center"
          width={320}
          onDismiss={() => setAnchor(null)}
        >
          <div className="tm flex flex-col gap-1.5 p-2">
            <div className="px-1.5 text-[11px] font-semibold uppercase tracking-wide text-content-muted">
              {t("crew.runDock.panelTitle", { count: totalCount })}
            </div>
            {sortedTasks.map((task) => (
              <div
                key={task.taskId}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-content/5"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => {
                    setAnchor(null);
                    onOpenTask(task.taskId);
                  }}
                >
                  <span
                    className={`tm-dot shrink-0 ${
                      task.state === "waiting"
                        ? "tm-dot--waiting"
                        : task.state === "working" || task.state === "starting"
                          ? "tm-dot--working tm-dot--pulse"
                          : ""
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-content">
                      {task.title}
                    </span>
                    <span className="block truncate text-[11px] text-content-muted">
                      {task.state === "waiting"
                        ? t("crew.runDock.waitingApproval")
                        : task.state === "queued"
                          ? task.queueReason || t("crew.task.state.queued")
                          : task.progress?.currentStep || t("crew.common.running")}
                    </span>
                  </span>
                </button>
                {onStopTask ? (
                  <button
                    type="button"
                    className="tm-icon-btn size-6 shrink-0"
                    title={t("crew.common.stopTask")}
                    aria-label={t("crew.common.stopNamed", { name: task.title })}
                    onClick={() => {
                      onStopTask(task.taskId);
                      setAnchor(null);
                    }}
                  >
                    <Square className="size-3 fill-current" />
                  </button>
                ) : null}
              </div>
            ))}
            {openDelegations.map((del) => (
              <div
                key={del.delegationId}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px]"
              >
                <span
                  className={`tm-dot shrink-0 ${
                    del.state === "waiting" || del.state === "awaiting-start"
                      ? "tm-dot--waiting"
                      : "tm-dot--working tm-dot--pulse"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-content">{del.brief}</div>
                  <div className="text-[11px] text-content-muted">
                    {t("crew.runDock.handoffState", { state: del.state })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
