import { useState } from "react";
import { dailyBrief } from "../model/crewCoordination";
import { useTeammatesState } from "../model/teammatesStore";
import { openTeammateUi } from "../model/teammateUiBus";
import { byAttention, crewStatus } from "../model/crewStatus";
import { StatusGlyph } from "./CrewKit";
import { CREW_HQ_ID } from "../model/crewIds";

const viewed = "vibegrid:crew-briefed";
export function CrewBriefing() {
  const { tasks } = useTeammatesState();
  const [since, setSince] = useState(() => {
    try {
      return (
        Number(localStorage.getItem(viewed)) || new Date().setHours(0, 0, 0, 0)
      );
    } catch {
      return Date.now();
    }
  });
  const updates = tasks.filter(
    (t) =>
      (t.progress?.endedAt ?? t.updatedAt) > since &&
      ["completed", "failed", "waiting"].includes(t.state),
  );
  const brief = dailyBrief(updates, Date.now());
  if (!updates.length) return null;
  const dismiss = () => {
    const now = Date.now();
    setSince(now);
    try {
      localStorage.setItem(viewed, String(now));
    } catch {}
  };
  return (
    <details className="crew-history">
      <summary>
        {updates.length === 1 ? "1 update" : `${updates.length} updates`} since
        you last looked
        {brief.ready.length ? (
          <span className="text-content-muted">
            {brief.ready.length} ready for review
          </span>
        ) : null}
      </summary>
      <ul className="crew-ledger">
        {updates
          .slice()
          .sort(byAttention)
          .slice(0, 5)
          .map((t) => (
            <li key={t.taskId}>
              <button
                type="button"
                onClick={() => openTeammateUi(t.teammateId, t.taskId)}
              >
                <StatusGlyph status={crewStatus(t)} label={crewStatus(t)} />
                <span className="truncate">{t.title}</span>
              </button>
            </li>
          ))}
      </ul>
      <div className="crew-tools">
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          onClick={() => openTeammateUi(CREW_HQ_ID)}
        >
          Review updates
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--ghost"
          onClick={dismiss}
        >
          Mark seen
        </button>
      </div>
    </details>
  );
}
