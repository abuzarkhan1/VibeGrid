import { useState } from "react";
import { dailyBrief } from "../model/crewCoordination";
import { useTeammatesState } from "../model/teammatesStore";
import { openTeammateUi } from "../model/teammateUiBus";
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
        {updates.length} crew updates · {brief.ready.length} ready for review
      </summary>
      {updates
        .slice()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map((t) => (
          <button
            className="crew-link"
            key={t.taskId}
            onClick={() => openTeammateUi(t.teammateId, t.taskId)}
          >
            {t.state} · {t.title}
          </button>
        ))}
      <div className="crew-tools">
        <button
          className="tm-btn tm-btn--sm"
          onClick={() => openTeammateUi(CREW_HQ_ID)}
        >
          Review updates
        </button>
        <button className="tm-btn tm-btn--sm" onClick={dismiss}>
          Mark seen
        </button>
      </div>
    </details>
  );
}
