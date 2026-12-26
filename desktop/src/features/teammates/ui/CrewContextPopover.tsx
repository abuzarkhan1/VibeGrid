import { useMemo, useState } from "react";
import "../styles/teammates.css";
import { RotateCcw } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import type { Session } from "../../sessions/model/session";
import { ContextInspector } from "../../sessions/ui/ContextInspector";
import { ContextMeter } from "../../sessions/ui/ContextMeter";
import { formatTokens } from "../../sessions/model/contextUsage";
import type { TeammateProfile } from "../model/types";
import { estimateCrewContextCategories } from "../model/crewContextBreakdown";

export function CrewContextPopover({
  profile,
  session,
  running,
  onCompact,
  onStartFreshChat,
}: {
  readonly profile: TeammateProfile;
  readonly session: Session;
  readonly running: boolean;
  readonly onCompact?: (() => void) | undefined;
  readonly onStartFreshChat?: (() => void) | undefined;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const breakdown = useMemo(
    () =>
      estimateCrewContextCategories({
        instructions: profile.instructions,
        memory: profile.memory,
        pinnedSkills: profile.pinnedSkills,
        blocks: session.blocks,
        reportedTokens: session.context?.used,
      }),
    [profile.instructions, profile.memory, profile.pinnedSkills, session.blocks, session.context?.used],
  );

  return (
    <div className="inline-flex items-center">
      <div
        role="button"
        tabIndex={0}
        aria-label="Inspect teammate context usage"
        aria-expanded={Boolean(anchor)}
        className="inline-flex cursor-pointer items-center rounded-md"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setAnchor(anchor ? null : e.currentTarget);
          }
        }}
      >
        <ContextMeter
          usage={session.context}
          blocks={session.blocks}
          compactDisabled={running}
        />
      </div>

      {anchor ? (
        <Popover
          anchor={anchor}
          side="top"
          align="end"
          width={340}
          onDismiss={() => setAnchor(null)}
        >
          <div className="tm flex flex-col gap-2 p-1">
            <ContextInspector
              harness={session.harness}
              model={session.model}
              context={session.context}
              blocks={session.blocks}
              compactSupported={Boolean(onCompact)}
              compactDisabled={running}
              onCompact={() => {
                setAnchor(null);
                onCompact?.();
              }}
              onDismiss={() => setAnchor(null)}
            />

            <div className="rounded-lg border border-[var(--tm-border)] bg-content/[0.03] px-2.5 py-2 text-[11.5px]">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-content-muted">
                <span>Estimated context breakdown</span>
                <span className="tabular-nums">{formatTokens(breakdown.totalEstimated)}</span>
              </div>
              {breakdown.totalEstimated > 0 ? (
                <div className="mb-2 flex h-1.5 overflow-hidden rounded-full bg-content/10">
                  {breakdown.categories
                    .filter((c) => c.tokens > 0)
                    .map((cat) => (
                      <div
                        key={cat.key}
                        title={`${cat.label}: ${formatTokens(cat.tokens)}`}
                        style={{
                          width: `${Math.max(2, (cat.tokens / breakdown.totalEstimated) * 100)}%`,
                          background: cat.colorVar,
                        }}
                      />
                    ))}
                </div>
              ) : null}
              <div className="flex flex-col gap-1">
                {breakdown.categories.map((cat) => (
                  <div key={cat.key} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-content-muted">
                      <span
                        className="size-2 rounded-full"
                        style={{ background: cat.colorVar }}
                        aria-hidden="true"
                      />
                      {cat.label}
                    </span>
                    <span className="tabular-nums text-content">{formatTokens(cat.tokens)}</span>
                  </div>
                ))}
              </div>
            </div>

            {onStartFreshChat ? (
              <div className="flex items-center justify-between gap-2 px-1 pb-1">
                <span className="text-[11px] text-content-muted">
                  Clears thread window · keeps MEMORY.md
                </span>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  disabled={running}
                  onClick={() => {
                    setAnchor(null);
                    onStartFreshChat();
                  }}
                >
                  <RotateCcw className="size-3" />
                  Fresh chat
                </button>
              </div>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
