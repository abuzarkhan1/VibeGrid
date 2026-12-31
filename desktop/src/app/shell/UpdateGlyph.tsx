import { useState } from "react";
import type { UpdateKind } from "../model/updateProgress";
import "./update.css";

export type UpdateGlyphKind = UpdateKind | "checking" | "current" | "idle";

const SETTLED = new Set<UpdateGlyphKind>([
  "restarting",
  "ready",
  "installed",
  "current",
]);
const ACTIVITY_ARC = 26;

function arcLength(kind: UpdateGlyphKind, fraction?: number) {
  if (SETTLED.has(kind) || kind === "failed") return 100;
  if (kind === "installing" || kind === "checking") return ACTIVITY_ARC;
  if (kind !== "downloading") return 0;
  return fraction == null ? ACTIVITY_ARC : fraction * 100;
}

export function UpdateGlyph({
  kind,
  fraction,
  quiet = false,
  className = "",
}: {
  kind: UpdateGlyphKind;
  fraction?: number;
  quiet?: boolean;
  className?: string;
}) {
  const active =
    kind === "installing" ||
    kind === "checking" ||
    (kind === "downloading" && fraction == null);
  const [turning, setTurning] = useState(active);
  if (active && !turning) setTurning(true);
  const length = arcLength(kind, fraction);
  const symbol = SETTLED.has(kind)
    ? "check"
    : kind === "failed"
      ? "alert"
      : "arrow";

  return (
    <span
      aria-hidden
      className={`update-glyph ${className}`}
      data-update-kind={kind}
      data-symbol={symbol}
      data-quiet={quiet || undefined}
    >
      <svg viewBox="0 0 36 36" fill="none">
        <circle className="update-glyph-track" cx="18" cy="18" r="15.5" />
        <g
          className="update-glyph-orbit"
          data-turning={turning || undefined}
          onAnimationIteration={() => {
            if (!active) setTurning(false);
          }}
        >
          <circle
            className="update-glyph-arc"
            cx="18"
            cy="18"
            r="15.5"
            pathLength={100}
            transform="rotate(-90 18 18)"
            style={{
              strokeDashoffset: 100 - length,
              opacity: length > 0 ? 1 : 0,
            }}
          />
        </g>
        <g className="update-glyph-arrow">
          <path d="M18 11.5v12.2" />
          <path d="m13 19 5 5 5-5" />
        </g>
        <path
          className="update-glyph-check"
          pathLength={1}
          d="m12.2 18.6 4 4 7.8-8.6"
        />
        <g className="update-glyph-alert">
          <path d="M18 11.8v7.4" />
          <path d="M18 23.9v.1" />
        </g>
      </svg>
    </span>
  );
}
