import { useId, useRef, useState } from "react";
import { X } from "../../../shared/ui/icons";
import {
  contextRatio,
  contextTooltip,
  type ContextUsage,
} from "../model/contextUsage";
import {
  CACHE_ESTIMATE_NOTE,
  assessCache,
  cacheBreakdownLabel,
  cacheStateLabel,
  formatIdleSeconds,
  ttlLabel,
  type CacheObservation,
} from "../model/claudeCache";
import { Popover } from "../../../shared/ui/Popover";

const SIZE = 14;
const STROKE = 2;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Ring turns amber then red as the window fills. */
function ringClass(ratio: number): string {
  if (ratio >= 0.9) return "text-state-danger";
  if (ratio >= 0.75) return "text-warn-fg";
  return "text-content-muted";
}

/** Shows the provider's last context reading and any available actions. */
export function ContextMeter({
  usage,
  onCompact,
  compactDisabled = false,
}: {
  usage?: ContextUsage;
  onCompact?: () => void;
  compactDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const reading = usage && Number.isFinite(usage.used) && usage.used >= 0
    ? usage
    : undefined;
  const ratio = contextRatio(reading);
  const percent = ratio === null ? null : Number((ratio * 100).toFixed(1));
  const detail = reading ? contextTooltip(reading).detail : null;

  function close(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={detail ? `Context usage · ${detail}` : "Context usage"}
        aria-label="Context usage"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-content/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-content/8"
      >
        <MeterRing ratio={ratio ?? 0} />
      </button>
      {open ? (
        <Popover
          id={panelId}
          role="dialog"
          aria-label="Context usage"
          anchor={trigger}
          side="top"
          align="end"
          width={288}
          autoFocus
          onDismiss={(reason) => close(reason === "escape")}
          className="p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[12px] font-medium text-content">Context usage</h2>
            <button
              type="button"
              aria-label="Close context usage"
              onClick={() => close(true)}
              className="grid size-6 place-items-center rounded-md text-content-muted hover:bg-content/8 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
          {percent !== null ? (
            <div className="mt-2">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
                <span className="text-[22px] font-semibold leading-none text-content">{percent}%</span>
                <span className="text-[11px] text-content-muted">{detail}</span>
              </div>
              <div
                role="progressbar"
                aria-label="Context window used"
                aria-valuenow={percent}
                aria-valuetext={detail ?? undefined}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-content/10"
              >
                <div
                  aria-hidden="true"
                  className={`h-full rounded-full bg-current ${ringClass(ratio ?? 0)}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="mt-2 text-[12px] text-content-muted">
              {detail
                ? `${detail} used. The provider hasn’t reported the context limit.`
                : "The provider hasn’t reported context usage yet."}
            </p>
          )}
          {reading?.cache ? <CacheBreakdown cache={reading.cache} /> : null}
          {onCompact ? (
            <button
              type="button"
              disabled={compactDisabled}
              onClick={() => {
                close(true);
                onCompact();
              }}
              className="mt-3 rounded-md bg-content/8 px-2 py-1.5 text-[11px] font-medium text-content hover:bg-content/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40"
            >
              Compact now
            </button>
          ) : null}
        </Popover>
      ) : null}
    </>
  );
}

/**
 * Claude's prompt-cache reading for the last request. The state is an
 * estimate from the reported lifetimes, so the copy stays hedged and says
 * where the numbers come from.
 */
function CacheBreakdown({ cache }: { cache: CacheObservation }) {
  const assessment = assessCache(cache, Date.now());
  const ttl = ttlLabel(assessment.ttlSeconds);
  const partial = ttlLabel(assessment.partialTtlSeconds);
  return (
    <div className="mt-1.5 flex flex-col gap-0.5 border-t border-content/8 pt-1.5">
      <div className="text-[11px] leading-4 text-content/70">
        {cacheStateLabel(assessment.state)}
      </div>
      {ttl ? (
        <div className="text-[11px] leading-4 text-content/50">
          {partial
            ? `Observed lifetime ${ttl} (+${partial} partial)`
            : `Observed lifetime ${ttl}`}
        </div>
      ) : null}
      <div className="text-[11px] leading-4 text-content-muted">
        Last response {formatIdleSeconds(assessment.idleSeconds)}
      </div>
      <div className="text-[11px] leading-4 text-content-muted">
        {cacheBreakdownLabel(cache)}
      </div>
      <div className="mt-0.5 max-w-64 text-[10px] leading-3.5 text-content-muted">
        {CACHE_ESTIMATE_NOTE}
      </div>
    </div>
  );
}

function MeterRing({ ratio }: { ratio: number }) {
  return (
    <svg
      width={SIZE}
      height={SIZE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={ringClass(ratio)}
      aria-hidden="true"
    >
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE}
        className="opacity-25"
      />
      {/* A round cap would leave a dot on an empty ring. */}
      {ratio > 0 ? (
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - ratio)}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
      ) : null}
    </svg>
  );
}
