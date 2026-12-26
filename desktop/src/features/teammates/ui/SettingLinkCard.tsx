import "../styles/teammates.css";
import { ChevronRight, Shield } from "../../../shared/ui/icons";
import { openEditTeammateDialog, type TeammateSettingTarget } from "../model/teammateUiBus";
import { CrewBlockCard } from "./CrewBlockCard";

export function parseGuardrailSettingTarget(
  teammateId: string,
  text: string,
): { readonly target: Omit<TeammateSettingTarget, "teammateId">; readonly buttonLabel: string } | null {
  const lower = text.toLowerCase();
  if (lower.includes("daily spend cap") || lower.includes("budget cap")) {
    return {
      target: { tab: "guardrails", rowId: "budget-cap" },
      buttonLabel: "Open Daily Spend Cap",
    };
  }
  if (lower.includes("shell commands") || lower.includes("canrunshell")) {
    return {
      target: { tab: "guardrails", rowId: "can-run-shell" },
      buttonLabel: "Allow shell commands",
    };
  }
  if (lower.includes("file edits") || lower.includes("read-only")) {
    return {
      target: { tab: "guardrails", rowId: "can-write-files" },
      buttonLabel: "Allow file edits",
    };
  }
  if (lower.includes("folder scope") || lower.includes("path scope")) {
    return {
      target: { tab: "guardrails", rowId: "enforce-path-scope" },
      buttonLabel: "Adjust folder scope",
    };
  }
  if (lower.includes("browser")) {
    return {
      target: { tab: "guardrails", rowId: "can-use-browser" },
      buttonLabel: "Allow browser access",
    };
  }
  if (lower.includes("guardrail held approval")) {
    return {
      target: { tab: "guardrails", rowId: "can-run-shell" },
      buttonLabel: "Open Guardrails & Budget",
    };
  }
  void teammateId;
  return null;
}

export function SettingLinkCard({
  teammateId,
  title,
  detail,
  target,
  buttonLabel = "Open setting",
}: {
  readonly teammateId: string;
  readonly title: string;
  readonly detail: string;
  readonly target: Omit<TeammateSettingTarget, "teammateId">;
  readonly buttonLabel?: string;
}) {
  return (
    <CrewBlockCard
      icon={<Shield className="size-4" />}
      tone="warning"
      title={title}
      subtitle="Guardrail"
      ariaLabel={title}
      actions={
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary inline-flex items-center gap-1"
          onClick={() => openEditTeammateDialog(teammateId, target)}
        >
          {buttonLabel}
          <ChevronRight className="size-3.5" />
        </button>
      }
    >
      <p className="m-0 text-[12.5px] leading-relaxed text-content-muted">{detail}</p>
    </CrewBlockCard>
  );
}
