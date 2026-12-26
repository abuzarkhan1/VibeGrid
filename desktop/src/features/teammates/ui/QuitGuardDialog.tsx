import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { useCrewText } from "../model/crewI18n";

export function QuitGuardDialog({
  workingNames,
  mode = "working",
  rustHasWorking = false,
  onWait,
  onQuitAnyway,
}: {
  readonly workingNames: readonly string[];
  readonly mode?: "working" | "always";
  readonly rustHasWorking?: boolean;
  readonly onWait: () => void;
  readonly onQuitAnyway: () => void;
}) {
  const { t } = useCrewText();
  const hasWorking = workingNames.length > 0 || rustHasWorking;
  const title = hasWorking
    ? t("crew.quitGuard.titleWorking")
    : t("crew.quitGuard.titleIdle");
  const description = hasWorking
    ? t("crew.quitGuard.descWorking")
    : mode === "always"
      ? t("crew.quitGuard.descAlways")
      : t("crew.quitGuard.descConfirm");

  return (
    <Modal
      onClose={onWait}
      title={title}
      description={description}
      size="sm"
      className="tm tm-dialog"
    >
      <div className="tm flex flex-col gap-4 px-5 pb-5 pt-1 text-[13px] leading-relaxed">
        {workingNames.length > 0 ? (
          <p className="m-0 text-content-muted">
            {t("crew.quitGuard.currentlyActive")}{" "}
            <strong className="text-content">{workingNames.join(", ")}</strong>
          </p>
        ) : rustHasWorking ? (
          <p className="m-0 text-content-muted">
            {t("crew.quitGuard.backgroundActive")}
          </p>
        ) : (
          <p className="m-0 text-content-muted">
            {t("crew.quitGuard.noWorking")}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="tm-btn tm-btn--primary" onClick={onWait}>
            {t("crew.quitGuard.keepRunning")}
          </button>
          <button type="button" className="tm-btn tm-btn--danger" onClick={onQuitAnyway}>
            {t("crew.quitGuard.quitAnyway")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
