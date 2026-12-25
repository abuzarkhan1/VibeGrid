import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Popover } from "../../../shared/ui/Popover";
import { ChevronDown } from "../../../shared/ui/icons";
import type { Block } from "../../sessions/model/session";
import { addApprovalRuleForRequest } from "../model/teammatesActions";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { allowCommandForSession } from "../model/approvalRulesRuntime";
import { isShellToolKind } from "../model/shellCommand";

export function approvalCommandText(block: Block): string {
  const detail = block.tool?.detail?.trim();
  if (detail) {
    try {
      const parsed = JSON.parse(detail) as Record<string, unknown>;
      if (typeof parsed.command === "string" && parsed.command.trim()) return parsed.command.trim();
    } catch {
    }
    return detail;
  }
  return block.tool?.title || block.text || "";
}

export function ApprovalCard({
  sessionId,
  block,
  teammateId,
  teammateName = "This teammate",
  elevated = true,
}: {
  readonly sessionId: string;
  readonly block: Block;
  readonly teammateId?: string | undefined;
  readonly teammateName?: string | undefined;
  readonly harness?: string | undefined;
  readonly elevated?: boolean | undefined;
}) {
  const [alwaysAnchor, setAlwaysAnchor] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const approval = block.approval;

  const command = approvalCommandText(block);
  const isExecute = isShellToolKind(block.tool?.kind);

  if (!approval || approval.decided) return null;
  if (collapsed) {
    return (
      <div className={`tm-approval tm-approval--collapsed ${elevated ? "tm-card--elevated" : ""}`} role="region" aria-label="Approval request collapsed">
        <span className="text-[12px] text-content-muted">
          Approval still waiting{command ? ` — ${command.slice(0, 80)}` : ""}
        </span>
        <button
          type="button"
          className="tm-btn tm-btn--ghost tm-btn--sm ml-auto"
          onClick={() => setCollapsed(false)}
        >
          Review
        </button>
      </div>
    );
  }

  const clearPending = () => {
    void invoke("teammates_clear_pending_command", {
      sessionId,
      requestId: approval.requestId,
    }).catch(() => {});
  };

  const decide = (decision: "allow" | "deny") => {
    clearPending();
    getTeammateTurnBridge()?.approve(sessionId, approval.requestId, decision);
  };

  const allowForTeammate = async () => {
    setAlwaysAnchor(null);
    if (!teammateId) return;
    setBusy(true);
    setError(null);
    try {
      await addApprovalRuleForRequest(teammateId, approval.requestId, sessionId);
      decide("allow");
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const allowForSession = async () => {
    setAlwaysAnchor(null);
    setBusy(true);
    setError(null);
    try {
      const resolved = await invoke<string>("teammates_resolve_pending_command", {
        sessionId,
        requestId: approval.requestId,
      });
      if (!allowCommandForSession(sessionId, resolved)) {
        throw new Error("No exact command was verified for this approval.");
      }
      decide("allow");
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`tm-approval ${elevated ? "tm-card--elevated" : ""}`} role="region" aria-label="Approval request">
      <div className="font-medium">
        {isExecute ? `${teammateName} wants to run:` : `${teammateName} wants to use ${block.tool?.title || "a tool"}:`}
      </div>
      {command ? <pre className="tm-card__cmd">{command}</pre> : null}
      {error ? <div className="text-[11.5px] text-danger-fg" role="alert">{error}</div> : null}
      <div className="tm-card__actions">
        <button
          type="button"
          className="tm-btn tm-btn--primary tm-btn--sm"
          disabled={busy}
          onClick={() => decide("allow")}
        >
          Approve
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          disabled={busy}
          onClick={() => decide("deny")}
        >
          Decline
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          aria-expanded={!!alwaysAnchor}
          disabled={busy}
          onClick={(e) => setAlwaysAnchor(alwaysAnchor ? null : e.currentTarget)}
        >
          Always allow <ChevronDown className="size-3" />
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--ghost tm-btn--sm ml-auto"
          disabled={busy}
          title="Fold this card (the approval stays pending until you approve or decline)"
          onClick={() => {
            setAlwaysAnchor(null);
            setCollapsed(true);
          }}
        >
          Cancel
        </button>
      </div>
      {alwaysAnchor ? (
        <Popover anchor={alwaysAnchor} onDismiss={() => setAlwaysAnchor(null)} width={230}>
          <div className="tm">
            <div className="tm-menu" role="menu" aria-label="Always allow options">
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                disabled={!teammateId || !isExecute}
                title={isExecute ? undefined : "Only exact shell command approvals can become teammate rules"}
                onClick={() => void allowForTeammate()}
              >
                For {teammateName}
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                disabled={!isExecute || busy}
                onClick={() => void allowForSession()}
              >
                For this session
              </button>
              <div className="tm-menu__sep" />
              <button type="button" className="tm-menu__item" role="menuitem" onClick={() => setAlwaysAnchor(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
