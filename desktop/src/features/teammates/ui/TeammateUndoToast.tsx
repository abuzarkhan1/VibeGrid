import "../styles/teammates.css";
import { RotateCcw } from "../../../shared/ui/icons";
import { useCrewText } from "../model/crewI18n";

export function TeammateUndoToast({
  teammateName,
  onUndo,
}: {
  readonly teammateName: string | null;
  readonly onUndo: () => void;
}) {
  const { t } = useCrewText();
  if (!teammateName) return null;
  return (
    <div className="tm-undo-toast" role="status" aria-live="polite">
      <span className="text-[12.5px] font-medium text-content">
        {t("crew.lifecycle.removed", { name: teammateName })}
      </span>
      <button
        type="button"
        className="tm-btn tm-btn--sm tm-btn--primary"
        onClick={onUndo}
      >
        <RotateCcw className="size-3" />
        {t("crew.lifecycle.undo")}
      </button>
    </div>
  );
}
