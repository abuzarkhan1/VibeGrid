import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { useProjectBranches } from "../../features/source-control/hooks/useProjectBranches";
import { formatInteger } from "../../shared/lib/numbers";
import { prettyCwd } from "../../shared/lib/paths";
import { formatRelativeAgo } from "../../shared/lib/relativeTime";
import { Popover } from "../../shared/ui/Popover";

export type ProjectChangeStats = { additions: number; deletions: number };

export type ProjectThreadStats = {
  count: number;
  lastActivity: number;
};

const HOVER_DELAY = 350;
const CLOSE_DELAY = 120;

export function useProjectHoverCard(
  path: string,
  name: string,
  threads: ProjectThreadStats | undefined,
  now: number,
  enableBranch: boolean,
  changes?: ProjectChangeStats,
) {
  const rowRef = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hovered = useRef(false);
  const [open, setOpen] = useState(false);

  const clearTimer = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => clearTimer, [clearTimer]);

  const scheduleClose = useCallback(() => {
    clearTimer();
    timer.current = setTimeout(() => {
      if (!hovered.current) setOpen(false);
    }, CLOSE_DELAY);
  }, [clearTimer]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onScroll = (event: Event) => {
      if (
        event.target === document ||
        (event.target instanceof Element && event.target.contains(rowRef.current))
      ) {
        close();
      }
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  const handlers = {
    onPointerEnter: (event: ReactPointerEvent) => {
      if (event.pointerType === "touch") return;
      hovered.current = true;
      clearTimer();
      timer.current = setTimeout(() => setOpen(true), HOVER_DELAY);
    },
    onPointerLeave: () => {
      hovered.current = false;
      scheduleClose();
    },
    onPointerDown: () => {
      hovered.current = false;
      clearTimer();
      setOpen(false);
    },
  };

  const preview = open ? (
    <Popover
      ref={surface}
      anchor={rowRef}
      side="right"
      align="start"
      gap={8}
      width={260}
      role="tooltip"
      data-project-preview={path}
      onDismiss={() => setOpen(false)}
      className="px-3 py-2.5"
      onPointerEnter={() => {
        hovered.current = true;
        clearTimer();
      }}
      onPointerLeave={() => {
        hovered.current = false;
        scheduleClose();
      }}
    >
      <ProjectHoverCard
        path={path}
        name={name}
        threads={threads}
        now={now}
        enableBranch={enableBranch}
        changes={changes}
      />
    </Popover>
  ) : null;

  return { rowRef: rowRef as RefObject<HTMLDivElement | null>, handlers, preview };
}

function ProjectHoverCard({
  path,
  name,
  threads,
  now,
  enableBranch,
  changes,
}: {
  path: string;
  name: string;
  threads: ProjectThreadStats | undefined;
  now: number;
  enableBranch: boolean;
  changes?: ProjectChangeStats;
}) {
  const branch = useProjectBranches(path, enableBranch)?.current ?? null;
  const count = threads?.count ?? 0;
  const lastActivity = threads?.lastActivity ?? 0;

  return (
    <>
      <p className="break-words text-[13px] font-semibold leading-5 text-content">
        {name}
      </p>
      <dl className="mt-2 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1.5">
        <dt className="text-[11px] leading-4 text-content-muted">Path</dt>
        <dd className="min-w-0 text-[11px] leading-4 text-content/80 [overflow-wrap:anywhere]">
          {prettyCwd(path)}
        </dd>
        {branch ? (
          <>
            <dt className="text-[11px] leading-4 text-content-muted">Branch</dt>
            <dd className="min-w-0 text-[11px] leading-4 text-content/80 [overflow-wrap:anywhere]">
              {branch}
            </dd>
          </>
        ) : null}
        {changes && (changes.additions > 0 || changes.deletions > 0) ? (
          <>
            <dt className="text-[11px] leading-4 text-content-muted">Changes</dt>
            <dd className="flex gap-1.5 text-[11px] font-medium leading-4 tabular-nums">
              {changes.additions > 0 ? (
                <span className="text-diff-add-fg">
                  +{formatInteger(changes.additions)}
                </span>
              ) : null}
              {changes.deletions > 0 ? (
                <span className="text-diff-del-fg">
                  -{formatInteger(changes.deletions)}
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
        <dt className="text-[11px] leading-4 text-content-muted">Threads</dt>
        <dd className="min-w-0 text-[11px] leading-4 text-content/80">
          {count === 0
            ? "No threads yet"
            : `${count} ${count === 1 ? "thread" : "threads"}`}
        </dd>
        {lastActivity > 0 ? (
          <>
            <dt className="text-[11px] leading-4 text-content-muted">
              Last activity
            </dt>
            <dd className="min-w-0 text-[11px] leading-4 text-content/80">
              {formatRelativeAgo(lastActivity, now)}
            </dd>
          </>
        ) : null}
      </dl>
    </>
  );
}
