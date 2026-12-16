import { useId, useRef, useState } from "react";
import { Minimize2 } from "../../../shared/ui/icons";
import {
  contextBreakdown,
  contextRatio,
  contextTooltip,
  countContextTurns,
  estimateTurnsLeft,
  formatTokensShort,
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
import type { Block } from "../model/session";

const SIZE = 14;
const STROKE = 2;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

type MeterLevel = "normal" | "warn" | "danger";

/** Ring and percentage turn amber then red as the window fills. */
function meterLevel(ratio: number): MeterLevel {
  if (ratio >= 0.9) return "danger";
  if (ratio >= 0.75) return "warn";
  return "normal";
}

function ringClass(ratio: number): string {
  const level = meterLevel(ratio);
  if (level === "danger") return "text-state-danger";
  if (level === "warn") return "text-warn-fg";
  return "text-accent";
}

const SEGMENTS = [
  { kind: "system", label: "System" },
  { kind: "tools", label: "Tools" },
  { kind: "files", label: "Files" },
  { kind: "chat", label: "Chat" },
] as const;

/** One line under the bar: how much room is left, and roughly how many turns that buys. */
function remainingCopy(remaining: number, turnsLeft: number | null): string {
  const left = `${formatTokensShort(remaining)} tokens left`;
  if (turnsLeft === null) return `${left}.`;
  if (turnsLeft <= 0) return `${left}, less than a turn left.`;
  return `${left}, about ${turnsLeft} more ${turnsLeft === 1 ? "turn" : "turns"}.`;
}

/** Shows the provider's last context reading and any available actions. */
export function ContextMeter({
  usage,
  blocks,
  onCompact,
  compactDisabled = false,
}: {
  usage?: ContextUsage;
  blocks?: readonly Block[];
  onCompact?: () => void;
  compactDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const reading =
    usage && Number.isFinite(usage.used) && usage.used >= 0
      ? usage
      : undefined;
  const ratio = contextRatio(reading);
  const percent = ratio === null ? null : Number((ratio * 100).toFixed(1));
  const displayPercent = ratio === null ? null : Math.round(ratio * 100);
  const detail = reading ? contextTooltip(reading).detail : null;
  const breakdown = contextBreakdown(reading, blocks);
  const turns = countContextTurns(blocks);
  const turnsLeft =
    reading?.window !== undefined
      ? estimateTurnsLeft(reading.used, reading.window, turns)
      : null;
  const remaining =
    reading?.window !== undefined
      ? Math.max(0, reading.window - reading.used)
      : null;
  const windowTokens = reading?.window;
  const level: MeterLevel =
    ratio === null ? "normal" : meterLevel(ratio);

  function close(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  const emptyMessage = detail
    ? `${detail} used. The provider hasn’t reported the context limit.`
    : "The provider hasn’t reported context usage yet.";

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
          gap={8}
          width={272}
          bare
          autoFocus
          constrainHeight={false}
          onDismiss={(reason) => close(reason === "escape")}
          className="context-window"
        >
          <div className="context-window__header">
            <GaugeGlyph className="context-window__icon" />
            <h2 className="context-window__title">Context window</h2>
            <div className="context-window__actions">
              {onCompact ? (
                <button
                  type="button"
                  title="Compact now"
                  disabled={compactDisabled}
                  onClick={() => {
                    close(true);
                    onCompact();
                  }}
                  className="context-window__compact"
                >
                  <Minimize2 className="size-3" strokeWidth={2} />
                  <span className="sr-only">Compact now</span>
                </button>
              ) : null}
              {displayPercent !== null ? (
                <span
                  className="context-window__percent"
                  data-level={level}
                >
                  {displayPercent}%
                </span>
              ) : null}
            </div>
          </div>

          {reading && windowTokens !== undefined && breakdown !== null ? (
            <>
              <div className="context-window__reading">
                <span className="context-window__used">
                  {formatTokensShort(reading.used)}
                </span>
                <span className="context-window__window">
                  of {formatTokensShort(windowTokens)} tokens
                </span>
                {/* The long form the provider tooltip uses, kept for screen readers. */}
                {detail ? <span className="sr-only">{detail}</span> : null}
              </div>
              <div
                role="progressbar"
                aria-label="Context window used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
                aria-valuetext={detail ?? undefined}
                className="context-window__bar"
              >
                {SEGMENTS.map(({ kind }) => {
                  const tokens = breakdown[kind];
                  if (tokens <= 0) return null;
                  const share = Math.min(100, (tokens / windowTokens) * 100);
                  return (
                    <span
                      key={kind}
                      aria-hidden="true"
                      className="context-window__seg"
                      data-kind={kind}
                      style={{ width: `${share}%` }}
                    />
                  );
                })}
              </div>
              <div className="context-window__legend">
                {SEGMENTS.map(({ kind, label }) => (
                  <div key={kind} className="context-window__legend-item">
                    <span
                      aria-hidden="true"
                      className="context-window__dot"
                      data-kind={kind}
                    />
                    <span className="context-window__legend-label">{label}</span>
                    <span className="context-window__legend-value">
                      {formatTokensShort(breakdown[kind])}
                    </span>
                  </div>
                ))}
              </div>
              {remaining !== null ? (
                <p className="context-window__footer">
                  {remainingCopy(remaining, turnsLeft)}
                </p>
              ) : null}
            </>
          ) : (
            <p className="context-window__empty">{emptyMessage}</p>
          )}

          {reading?.cache ? <CacheBreakdown cache={reading.cache} /> : null}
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
    <div className="context-window__cache">
      <div className="context-window__cache-state">
        {cacheStateLabel(assessment.state)}
      </div>
      {ttl ? (
        <div>
          {partial
            ? `Observed lifetime ${ttl} (+${partial} partial)`
            : `Observed lifetime ${ttl}`}
        </div>
      ) : null}
      <div>Last response {formatIdleSeconds(assessment.idleSeconds)}</div>
      <div>{cacheBreakdownLabel(cache)}</div>
      <div className="context-window__cache-note">{CACHE_ESTIMATE_NOTE}</div>
    </div>
  );
}

/** The open gauge from the context card: a bottom-open arc with a needle. */
function GaugeGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
      <path d="m12 14 4-4" />
    </svg>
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
