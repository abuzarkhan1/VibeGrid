import { useState } from "react";
import { Share } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import type { TeammateTask } from "../model/types";
import {
  formatErrorMessage,
  formatTaskBridgeSummary,
  sendTaskToCrewBridge,
  useEnabledCrewBridges,
  type CrewBridgeConfig,
} from "../model/crewBridges";
import { useCrewText } from "../model/crewI18n";

export function BridgeSendMenu({
  task,
}: {
  readonly task: TeammateTask;
}) {
  const { t } = useCrewText();
  const bridges = useEnabledCrewBridges();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  if (bridges.length === 0) return null;

  const sendTo = async (bridge: CrewBridgeConfig) => {
    if (sendingId) return;
    setAnchor(null);
    setSendingId(bridge.bridgeId);
    setStatusNote(null);
    try {
      await sendTaskToCrewBridge(bridge.bridgeId, task.taskId, formatTaskBridgeSummary(task));
      setStatusNote({
        kind: "ok",
        text: t("crew.bridges.sentToNamed", { name: bridge.label }),
      });
      window.setTimeout(() => {
        setStatusNote((cur) => (cur?.kind === "ok" ? null : cur));
      }, 2500);
    } catch (err) {
      setStatusNote({ kind: "err", text: formatErrorMessage(err) });
    } finally {
      setSendingId(null);
    }
  };

  const single = bridges.length === 1 ? bridges[0]! : null;

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        aria-label={t("crew.bridges.sendTaskAria")}
        data-send-task-bridge={task.taskId}
        className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
        disabled={sendingId !== null}
        onClick={(e) => {
          if (single) {
            void sendTo(single);
          } else {
            setAnchor(anchor ? null : e.currentTarget);
          }
        }}
      >
        <Share className="size-3" />
        <span>
          {sendingId
            ? t("crew.bridges.sendingTest")
            : single
              ? t("crew.bridges.sendToNamed", { name: single.label })
              : t("crew.bridges.sendToBridge")}
        </span>
      </button>
      {statusNote ? (
        <span
          role={statusNote.kind === "err" ? "alert" : "status"}
          className={`text-[11px] ${
            statusNote.kind === "err"
              ? "text-[var(--color-state-error-fg)]"
              : "text-content-muted"
          }`}
        >
          {statusNote.text}
        </span>
      ) : null}
      {anchor && !single ? (
        <Popover anchor={anchor} onDismiss={() => setAnchor(null)} width={220}>
          <div className="tm flex flex-col gap-1 p-1.5">
            {bridges.map((bridge) => (
              <button
                key={bridge.bridgeId}
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost w-full justify-start"
                onClick={() => void sendTo(bridge)}
              >
                {t("crew.bridges.sendToNamed", { name: bridge.label })}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
    </span>
  );
}
