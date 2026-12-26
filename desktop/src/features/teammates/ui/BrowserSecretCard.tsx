import "../styles/teammates.css";
import { Lock } from "../../../shared/ui/icons";

export function BrowserSecretCard({
  teammateName,
  siteLabel,
  takenOver,
  onTakeOver,
  onResumeTeammate,
}: {
  readonly teammateName: string;
  readonly siteLabel: string;
  readonly takenOver: boolean;
  readonly onTakeOver: () => void;
  readonly onResumeTeammate: () => void;
}) {
  return (
    <div
      className="tm tm-card tm-card--panel flex items-center justify-between gap-3 px-3.5 py-2.5"
      data-browser-secret-card
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Lock className="size-4 shrink-0 text-[var(--tm-accent-text)]" />
        <div className="min-w-0">
          <div className="truncate text-[12.5px] font-semibold text-content">
            Private sign-in required · {siteLabel}
          </div>
          <div className="text-[11.5px] text-content-muted">
            {takenOver
              ? "Browser control is yours. Passwords and 2FA codes stay out of chat history."
              : `${teammateName} paused so you can sign in privately in the isolated browser profile.`}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {!takenOver ? (
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary"
            onClick={onTakeOver}
          >
            Take over privately
          </button>
        ) : (
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary"
            onClick={onResumeTeammate}
          >
            I’m signed in · Resume
          </button>
        )}
      </div>
    </div>
  );
}
