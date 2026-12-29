import { useId, useState } from "react";
import { useTeammatesState } from "../model/teammatesStore";
import { openTeammateUi } from "../model/teammateUiBus";
import { Mascot } from "../kit/Mascot";

export function CrewHandoffGraph() {
  const { delegations, profiles } = useTeammatesState();
  const [selected, setSelected] = useState("");
  const id = useId().replace(/:/g, "");
  const recent = [...delegations]
    .sort(
      (a, b) =>
        Number(!!a.settledAt) - Number(!!b.settledAt) ||
        b.updatedAt - a.updatedAt,
    )
    .slice(0, 12);
  const nodeIds = Array.from(
    new Set(recent.flatMap((d) => [d.fromTeammateId, d.toTeammateId])),
  );
  const nodes = nodeIds.map((key, i) => {
    const angle = (2 * Math.PI * i) / nodeIds.length - Math.PI / 2;
    return {
      key,
      x: 50 + 35 * Math.cos(angle),
      y: 50 + 36 * Math.sin(angle),
      profile: profiles.find((p) => p.id === key),
    };
  });
  if (nodes.length < 2) return null;
  const active = recent.find((d) => d.delegationId === selected) ?? recent[0]!;
  return (
    <section className="crew-map" aria-label="Recent delegation graph">
      <div
        className="crew-net"
        style={{ height: Math.max(224, nodes.length * 45) }}
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <defs>
            <marker
              id={id}
              markerWidth="6"
              markerHeight="6"
              refX="5"
              refY="3"
              orient="auto"
            >
              <path d="M0 0 L6 3 L0 6Z" fill="var(--tm-accent-text)" />
            </marker>
          </defs>
          {recent.map((d) => {
            const from = nodes.find((n) => n.key === d.fromTeammateId)!,
              to = nodes.find((n) => n.key === d.toTeammateId)!;
            return (
              <line
                key={d.delegationId}
                x1={from.x + "%"}
                y1={from.y + "%"}
                x2={from.x + (to.x - from.x) * 0.68 + "%"}
                y2={from.y + (to.y - from.y) * 0.68 + "%"}
                stroke={
                  active === d ? "var(--tm-accent-text)" : "var(--tm-muted)"
                }
                opacity={active === d ? 1 : 0.5}
                strokeWidth={active === d ? 3 : 2}
                markerEnd={"url(#" + id + ")"}
                data-live={!d.settledAt}
                onClick={() => setSelected(d.delegationId)}
              />
            );
          })}
        </svg>
        {nodes.map((n) => (
          <button
            className="crew-node"
            key={n.key}
            style={{ left: n.x + "%", top: n.y + "%" }}
            disabled={!n.profile}
            onClick={() => openTeammateUi(n.key)}
            title={n.profile?.name}
          >
            {n.profile && (
              <Mascot
                shape={n.profile.mascot.shape}
                color={n.profile.mascot.color}
                size={30}
                main={n.profile.kind === "main"}
              />
            )}
            <span className="truncate">{n.profile?.name || "Removed"}</span>
          </button>
        ))}
      </div>
      <select
        className="tm-input w-full"
        aria-label="Inspect handoff"
        value={active.delegationId}
        onChange={(e) => setSelected(e.target.value)}
      >
        {recent.map((d) => (
          <option key={d.delegationId} value={d.delegationId}>
            {profiles.find((p) => p.id === d.fromTeammateId)?.name} →{" "}
            {profiles.find((p) => p.id === d.toTeammateId)?.name} · {d.state}
          </option>
        ))}
      </select>
      <p>{active.brief}</p>
      {active.resultSummary && <p>{active.resultSummary}</p>}
    </section>
  );
}
