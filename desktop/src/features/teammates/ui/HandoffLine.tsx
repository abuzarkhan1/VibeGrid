import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Popover } from "../../../shared/ui/Popover";
import { ArrowLeft, ChevronRight } from "../../../shared/ui/icons";
import type { TeammateDelegation } from "../model/types";
import {
  handoffStateLabel,
  isTerminalDelegation,
} from "../model/teammateThread.logic";
import { openTeammateUi } from "../model/teammateUiBus";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";

export async function upsertTeammateDelegation(delegation: TeammateDelegation): Promise<void> {
  await invoke("teammates_upsert_delegation", { delegation });
}

export function HandoffLine({
  delegation,
  direction,
  namesById,
}: {
  readonly delegation: TeammateDelegation;
  readonly direction: "sent" | "received";
  readonly namesById: ReadonlyMap<string, string>;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const peerId = direction === "sent" ? delegation.toTeammateId : delegation.fromTeammateId;
  const peerName = namesById.get(peerId) ?? "Teammate";
  const label = direction === "sent" ? `Asked ${peerName}` : `Message from ${peerName}`;
  const chipClass =
    delegation.state === "completed"
      ? "tm-chip--done"
      : delegation.state === "failed"
        ? "tm-chip--bad"
        : delegation.state === "working" || delegation.state === "sent"
          ? "tm-chip--working"
          : delegation.state === "waiting" || delegation.state === "awaiting-start"
            ? "tm-chip--waiting"
            : "";

  const resolveStart = async (start: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("teammates_delegation_start", { delegationId: delegation.delegationId, start });
      setAnchor(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const stopHandoff = async () => {
    setBusy(true);
    setError(null);
    try {
      const now = Date.now();
      await upsertTeammateDelegation({
        ...delegation,
        state: "cancelled",
        settledAt: now,
        updatedAt: now,
      });
      if (!isTerminalDelegation(delegation.state)) {
        getTeammateTurnBridge()?.stop(delegation.toSessionId);
      }
      setAnchor(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tm-handoff">
      <button
        type="button"
        className="tm-from-line"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        {direction === "sent" ? (
          <ChevronRight className="size-3" />
        ) : (
          <ArrowLeft className="size-3" />
        )}
        <span className="tm-from-line__name">{label}</span>
        <span className="text-content-muted">·</span>
        <span>{handoffStateLabel(delegation.state)}</span>
      </button>
      {error ? (
        <div className="tm-banner text-[11.5px]" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      ) : null}
      {delegation.state === "awaiting-start" ? (
        <div className="handoff__answers flex items-center gap-2">
          <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" disabled={busy} onClick={() => void resolveStart(true)}>
            Start
          </button>
          <button type="button" className="tm-btn tm-btn--sm" disabled={busy} onClick={() => void resolveStart(false)}>
            Not now
          </button>
        </div>
      ) : null}
      {anchor ? (
        <Popover anchor={anchor} onDismiss={() => setAnchor(null)} width={360}>
          <div className="tm tm-handoff__popover handoff-popup handoff-card flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-[13px]">{label}</strong>
              <span className={`tm-chip ${chipClass}`}>{handoffStateLabel(delegation.state)}</span>
            </div>
            <div className="text-[11px] text-content-muted">
              {new Date(delegation.createdAt).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </div>
            <div className="handoff-card__brief whitespace-pre-wrap break-words text-[12.5px] leading-relaxed">
              {delegation.brief || "No brief recorded."}
            </div>
            {delegation.resultSummary ? (
              <div className="rounded-xl bg-content/5 p-2.5 text-[12px] whitespace-pre-wrap">{delegation.resultSummary}</div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {!isTerminalDelegation(delegation.state) ? (
                <button type="button" className="tm-btn tm-btn--sm tm-btn--danger" disabled={busy} onClick={() => void stopHandoff()}>
                  Stop
                </button>
              ) : null}
              {delegation.state === "awaiting-start" ? (
                <>
                  <button type="button" className="tm-btn tm-btn--sm" disabled={busy} onClick={() => void resolveStart(false)}>
                    Not now
                  </button>
                  <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" disabled={busy} onClick={() => void resolveStart(true)}>
                    Start
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                onClick={() => {
                  setAnchor(null);
                  openTeammateUi(peerId);
                }}
              >
                Open {peerName}
              </button>
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
