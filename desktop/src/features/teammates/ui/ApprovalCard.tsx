import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Popover } from "../../../shared/ui/Popover";
import { ChevronDown, Shield } from "../../../shared/ui/icons";
import type { Block } from "../../sessions/model/session";
import { CrewBlockCard } from "./CrewBlockCard";
import { addApprovalRuleForRequest } from "../model/teammatesActions";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { allowCommandForSession } from "../model/approvalRulesRuntime";
import { isShellToolKind } from "../model/shellCommand";
import { useCrewText } from "../model/crewI18n";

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
  teammateName,
  elevated = true,
}: {
  readonly sessionId: string;
  readonly block: Block;
  readonly teammateId?: string | undefined;
  readonly teammateName?: string | undefined;
  readonly harness?: string | undefined;
  readonly elevated?: boolean | undefined;
}) {
  const { t } = useCrewText();
  const [alwaysAnchor, setAlwaysAnchor] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const approval = block.approval;
  const displayName = teammateName ?? t("crew.approval.defaultTeammate");

  const command = approvalCommandText(block);
  const isExecute = isShellToolKind(block.tool?.kind);

  if (!approval) return null;
  if (approval.decided) {
    const decision = String(approval.decided).toLowerCase();
    const isAllowed = decision.includes("allow") || decision.includes("accept") || decision === "approved";
    return (
      <CrewBlockCard
        icon={<Shield className="size-3.5" />}
        title={isAllowed ? t("crew.approval.approved") : t("crew.approval.declined")}
        resolved={{
          status: isAllowed ? "approved" : "denied",
          summary: command ? command.slice(0, 72) : block.tool?.title || t("crew.approval.toolCall"),
        }}
        ariaLabel={isAllowed ? t("crew.approval.ariaApproved") : t("crew.approval.ariaDeclined")}
      >
        {command ? <pre className="tm-card__cmd">{command}</pre> : null}
      </CrewBlockCard>
    );
  }
  if (collapsed) {
    return (
      <div
        className={`tm-approval tm-approval--collapsed ${elevated ? "tm-card--elevated" : ""}`}
        role="region"
        aria-label={t("crew.approval.ariaCollapsed")}
      >
        <span className="text-[12px] text-content-muted">
          {command
            ? t("crew.approval.stillWaitingCmd", { command: command.slice(0, 80) })
            : t("crew.approval.stillWaiting")}
        </span>
        <button
          type="button"
          className="tm-btn tm-btn--ghost tm-btn--sm ml-auto"
          onClick={() => setCollapsed(false)}
        >
          {t("crew.common.review")}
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
        throw new Error(t("crew.approval.noExactCommand"));
      }
      decide("allow");
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`tm-approval ${elevated ? "tm-card--elevated" : ""}`}
      role="region"
      aria-label={t("crew.approval.ariaRequest")}
    >
      <div className="font-medium">
        {isExecute
          ? t("crew.approval.wantsToRun", { name: displayName })
          : t("crew.approval.wantsToUse", {
              name: displayName,
              tool: block.tool?.title || t("crew.approval.aTool"),
            })}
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
          {t("crew.approval.approve")}
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          disabled={busy}
          onClick={() => decide("deny")}
        >
          {t("crew.approval.decline")}
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          aria-expanded={!!alwaysAnchor}
          disabled={busy}
          onClick={(e) => setAlwaysAnchor(alwaysAnchor ? null : e.currentTarget)}
        >
          {t("crew.approval.alwaysAllow")} <ChevronDown className="size-3" />
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--ghost tm-btn--sm ml-auto"
          disabled={busy}
          title={t("crew.approval.foldHint")}
          onClick={() => {
            setAlwaysAnchor(null);
            setCollapsed(true);
          }}
        >
          {t("crew.common.cancel")}
        </button>
      </div>
      {alwaysAnchor ? (
        <Popover anchor={alwaysAnchor} onDismiss={() => setAlwaysAnchor(null)} width={230}>
          <div className="tm">
            <div className="tm-menu" role="menu" aria-label={t("crew.approval.alwaysAllowOptions")}>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                disabled={!teammateId || !isExecute}
                title={isExecute ? undefined : t("crew.approval.shellRulesOnly")}
                onClick={() => void allowForTeammate()}
              >
                {t("crew.approval.forTeammate", { name: displayName })}
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                disabled={!isExecute || busy}
                onClick={() => void allowForSession()}
              >
                {t("crew.approval.forSession")}
              </button>
              <div className="tm-menu__sep" />
              <button type="button" className="tm-menu__item" role="menuitem" onClick={() => setAlwaysAnchor(null)}>
                {t("crew.common.cancel")}
              </button>
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
