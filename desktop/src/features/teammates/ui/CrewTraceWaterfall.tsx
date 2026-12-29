import {ScrollEdges} from "./CrewMotionKit";
import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Play, Square } from "../../../shared/ui/icons";
import { useCrewText } from "../model/crewI18n";
import {
  computeTraceRollup,
  loadTraceSpans,
  stepReplayTime,
  type TraceSpan,
  type TraceSpanKind,
} from "../model/crewTrace";

const KIND_COLOR: Record<TraceSpanKind, string> = {
  model: "var(--tm-accent-text)",
  tool: "#3b82f6",
  waiting: "#f59e0b",
  handoff: "#10b981",
};

const SPEEDS: readonly (1 | 2 | 5 | 10)[] = [1, 2, 5, 10];

export function CrewTraceWaterfall({
  title,
  spans,
  rootId,
  onClose,
}: {
  readonly title: string;
  readonly spans: readonly TraceSpan[];
  readonly rootId?: string | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useCrewText();
  const [persistedSpans, setPersistedSpans] = useState<TraceSpan[]>([]);
  useEffect(() => {
    if (!rootId) return;
    let cancelled = false;
    void loadTraceSpans(rootId).then((rows) => {
      if (!cancelled && rows.length > 0) setPersistedSpans(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [rootId]);
  const effectiveSpans = persistedSpans.length > 0 ? persistedSpans : spans;
  const [query, setQuery] = useState("");
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(
    effectiveSpans[0]?.spanId ?? null,
  );
  const rollup = useMemo(() => computeTraceRollup(effectiveSpans), [effectiveSpans]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 5 | 10>(1);
  const [replayAt, setReplayAt] = useState(rollup.endMs);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setReplayAt(rollup.endMs);
  }, [rollup.endMs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setReplayAt((cur) => {
        const next = stepReplayTime(cur, rollup.startMs, rollup.endMs, 100, speed);
        if (next >= rollup.endMs) setPlaying(false);
        return next;
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, rollup.startMs, rollup.endMs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return effectiveSpans.filter((sp) => {
      if (sp.startedAt > replayAt) return false;
      if (!q) return true;
      return sp.label.toLowerCase().includes(q) || sp.kind.toLowerCase().includes(q);
    });
  }, [effectiveSpans, query, replayAt]);

  const selected = effectiveSpans.find((s) => s.spanId === selectedSpanId) ?? null;
  const totalSpan = Math.max(1, rollup.totalDurationMs);

  const rollupCostText =
    rollup.totalCostUsd > 0
      ? rollup.hasEstimated
        ? t("crew.trace.estimatedValue", { value: `$${rollup.totalCostUsd.toFixed(4)}` })
        : `$${rollup.totalCostUsd.toFixed(4)}`
      : null;
  const description = rollupCostText
    ? t("crew.trace.summaryWithCost", {
        count: effectiveSpans.length,
        seconds: (rollup.totalDurationMs / 1000).toFixed(2),
        cost: rollupCostText,
      })
    : t("crew.trace.summary", {
        count: effectiveSpans.length,
        seconds: (rollup.totalDurationMs / 1000).toFixed(2),
      });

  const selectedTokensText =
    selected && (selected.inputTokens > 0 || selected.outputTokens > 0)
      ? `${selected.inputTokens.toLocaleString()} / ${selected.outputTokens.toLocaleString()}`
      : null;
  const selectedCostText =
    selected && selected.costUsd > 0 ? `$${selected.costUsd.toFixed(4)}` : null;

  return (
    <Modal
      onClose={onClose}
      title={t("crew.trace.title", { title })}
      description={description}
      size="lg"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm flex flex-col gap-3 px-4 pb-4" data-trace-waterfall>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            ref={searchRef}
            aria-label={t("crew.trace.filterAria")}
            className="tm-input w-56"
            placeholder={t("crew.trace.filterPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                } else {
                  if (replayAt >= rollup.endMs) setReplayAt(rollup.startMs);
                  setPlaying(true);
                }
              }}
            >
              {playing ? <Square className="size-3" /> : <Play className="size-3" />}
              {playing ? t("crew.trace.pause") : t("crew.trace.replay")}
            </button>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                className={`tm-btn tm-btn--sm ${speed === s ? "tm-btn--primary" : "tm-btn--ghost"}`}
                onClick={() => setSpeed(s)}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        <input
          type="range"
          aria-label={t("crew.trace.scrubberAria")}
          min={rollup.startMs}
          max={Math.max(rollup.startMs + 1, rollup.endMs)}
          value={replayAt}
          onChange={(e) => {
            setPlaying(false);
            setReplayAt(Number(e.target.value));
          }}
          className="w-full accent-[var(--tm-accent-text)]"
        />

        <ScrollEdges className="max-h-[300px] overflow-y-auto rounded-xl border border-[var(--tm-border)] bg-content/[0.02] p-2">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-content-muted">
              {t("crew.trace.empty")}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {filtered.map((sp) => {
                const startPct = ((sp.startedAt - rollup.startMs) / totalSpan) * 100;
                const rawDurMs =
                  sp.endedAt != null ? Math.max(0, sp.endedAt - sp.startedAt) : null;
                const widthPct =
                  rawDurMs != null ? Math.max(2, (rawDurMs / totalSpan) * 100) : 2;
                const isChild = Boolean(sp.parentSpanId);
                return (
                  <button
                    key={sp.spanId}
                    type="button"
                    data-trace-span={sp.spanId}
                    onClick={() => setSelectedSpanId(sp.spanId)}
                    className={`grid grid-cols-[200px_1fr_92px] items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                      selectedSpanId === sp.spanId
                        ? "bg-content/10 text-content"
                        : "hover:bg-content/5 text-content-muted"
                    }`}
                  >
                    <span
                      className={`inline-flex min-w-0 items-center gap-1.5 ${isChild ? "pl-3" : "font-semibold text-content"}`}
                    >
                      <span className="truncate">
                        {isChild ? "└ " : ""}
                        {sp.label}
                      </span>
                      {sp.estimated ? (
                        <span
                          data-trace-estimated
                          className="shrink-0 rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-1 py-0.5 text-[9.5px] font-medium text-[#f59e0b]"
                        >
                          {t("crew.trace.estimatedBadge")}
                        </span>
                      ) : null}
                    </span>
                    <div className="relative h-3.5 rounded bg-content/5">
                      <div
                        className="absolute top-0.5 h-2.5 rounded"
                        style={{
                          left: `${Math.min(96, Math.max(0, startPct))}%`,
                          width: `${Math.min(100 - startPct, widthPct)}%`,
                          background: sp.failed ? "#ef4444" : KIND_COLOR[sp.kind],
                        }}
                      />
                    </div>
                    <span className="text-right tabular-nums text-[11px]">
                      {rawDurMs == null
                        ? t("crew.trace.inProgress")
                        : rawDurMs >= 1000
                          ? `${(rawDurMs / 1000).toFixed(1)}s`
                          : `${rawDurMs}ms`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </ScrollEdges>

        {selected ? (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] px-3 py-2.5 text-[11.5px]">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <div className="text-content-muted">{t("crew.trace.kind")}</div>
                <div className="font-semibold capitalize text-content">{selected.kind}</div>
              </div>
              <div>
                <div className="text-content-muted">{t("crew.trace.tokens")}</div>
                <div className="font-semibold tabular-nums text-content">
                  {selectedTokensText
                    ? selected.estimated
                      ? t("crew.trace.estimatedValue", { value: selectedTokensText })
                      : selectedTokensText
                    : "—"}
                </div>
              </div>
              <div>
                <div className="text-content-muted">{t("crew.trace.cached")}</div>
                <div className="font-semibold tabular-nums text-content">
                  {selected.cachedTokens > 0 ? selected.cachedTokens.toLocaleString() : "—"}
                </div>
              </div>
              <div>
                <div className="text-content-muted">{t("crew.trace.recordedCost")}</div>
                <div className="font-semibold tabular-nums text-content">
                  {selectedCostText
                    ? selected.estimated
                      ? t("crew.trace.estimatedValue", { value: selectedCostText })
                      : selectedCostText
                    : "—"}
                </div>
              </div>
            </div>
            {selected.estimated ? (
              <div className="text-[11px] text-[#f59e0b]" data-trace-estimated-notice>
                {t("crew.trace.estimatedNotice")}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
