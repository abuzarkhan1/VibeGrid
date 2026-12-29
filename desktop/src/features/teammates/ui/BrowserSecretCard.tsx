import "../styles/teammates.css";
import { Lock } from "../../../shared/ui/icons";
import { useCrewText } from "../model/crewI18n";

export function BrowserSecretCard({
  teammateName,
  siteLabel,
  takenOver,
  onTakeOver,
  onResumeTeammate,
  onDismiss,
}: {
  readonly teammateName: string;
  readonly siteLabel: string;
  readonly takenOver: boolean;
  readonly onTakeOver: () => void;
  readonly onResumeTeammate: () => void;
  readonly onDismiss?: (() => void) | undefined;
}) {
  const { t } = useCrewText();

  return (
    <div
      className="tm tm-card tm-card--panel flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
      data-browser-secret-card
      role="region"
      aria-label={t("crew.browser.secretTitle", { host: siteLabel })}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Lock className="size-4 shrink-0 text-[var(--tm-accent-text)]" />
        <div className="min-w-0">
          <div className="truncate text-[12.5px] font-semibold text-content">
            {t("crew.browser.secretTitle", { host: siteLabel })}
          </div>
          <div className="text-[11.5px] text-content-muted">
            {takenOver
              ? t("crew.browser.secretTakenOver")
              : t("crew.browser.secretPaused", { name: teammateName })}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {!takenOver ? (
          <>
            <button
              type="button"
              data-browser-secret-takeover
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={onTakeOver}
            >
              {t("crew.browser.takeOver")}
            </button>
            <button
              type="button"
              data-browser-secret-resume
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={onResumeTeammate}
            >
              {t("crew.browser.resumeTeammate")}
            </button>
          </>
        ) : (
          <button
            type="button"
            data-browser-secret-resume
            className="tm-btn tm-btn--sm tm-btn--primary"
            onClick={onResumeTeammate}
          >
            {t("crew.browser.resumeTeammate")}
          </button>
        )}
        {onDismiss ? (
          <button
            type="button"
            data-browser-secret-dismiss
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={onDismiss}
          >
            {t("crew.browser.dismiss")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
