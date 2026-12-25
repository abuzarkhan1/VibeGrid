import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import "../../src/features/teammates/styles/teammates.css";
import { Mascot } from "../../src/features/teammates/kit/Mascot";
import { STRAYS_FORMS, STRAYS_SHAPES } from "../../src/features/teammates/kit/mascotAvatars";
import type { MascotMood } from "../../src/features/teammates/kit/mood";
import type { MascotShape, TeammateMascot } from "../../src/features/teammates/model/types";
import { MascotPicker } from "../../src/features/teammates/ui/MascotPicker";

const MOODS: readonly MascotMood[] = ["idle", "working", "happy", "done", "waiting", "paused"];
const SPECIALIST_COLORS: Record<Exclude<MascotShape, "vibegrid">, string> = {
  circle: "#d95b36",
  square: "#7b8496",
  pill: "#2d64d6",
  triangle: "#209c9e",
  hexagon: "#7a52c7",
  gem: "#cc3c44",
  clover: "#3d8b5a",
  star: "#dca02b",
  drop: "#ff6b0d",
  heart: "#8b5cf6",
};

function Panel({ title, dark, children }: { readonly title: string; readonly dark: boolean; readonly children: ReactNode }) {
  return (
    <section
      data-panel={title}
      style={{
        background: dark ? "#16151d" : "#f4f2ee",
        color: dark ? "#f4f2ee" : "#1b1a22",
        padding: "20px 24px",
        borderRadius: 16,
        margin: 16,
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>{title}</div>
      {children}
    </section>
  );
}

function Gallery() {
  const [picked, setPicked] = useState<TeammateMascot>({ shape: "heart", color: "#8b5cf6" });
  const compactShapes: readonly MascotShape[] = [...STRAYS_SHAPES.filter((s) => s !== "vibegrid"), "vibegrid"];
  return (
    <div className="tm">
      <Panel title="dark-moods" dark>
        <div style={{ display: "grid", gridTemplateColumns: "110px repeat(6, 84px)", rowGap: 8, columnGap: 10, alignItems: "center", justifyItems: "center" }}>
          <span />
          {MOODS.map((m) => (
            <span key={m} style={{ fontSize: 12, opacity: 0.8 }}>{m}</span>
          ))}
          {STRAYS_SHAPES.map((shape) => (
            <RowCells key={shape} shape={shape} />
          ))}
        </div>
      </Panel>
      <Panel title="light-moods" dark={false}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(11, 80px)", rowGap: 8, columnGap: 10, justifyItems: "center", alignItems: "end" }}>
          {compactShapes.map((shape) => (
            <div key={shape} data-tile={shape} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size={76} mood={shape === "pill" ? "waiting" : shape === "star" ? "done" : shape === "drop" ? "happy" : "idle"} />
              <span style={{ fontSize: 12, fontWeight: 500 }}>{STRAYS_FORMS[shape].name}</span>
            </div>
          ))}
        </div>
        <div data-compact-strip style={{ display: "flex", gap: 18, alignItems: "center", marginTop: 20, flexWrap: "wrap" }}>
          {compactShapes.map((shape) => (
            <div key={`c-${shape}`} data-compact={shape} style={{ display: "flex", alignItems: "center", gap: 4, background: "rgba(0,0,0,0.05)", borderRadius: 10, padding: "6px 8px" }}>
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size={44} seed={`44-${shape}`} />
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size={30} still />
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size="pill" still />
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size="card" still />
              <Mascot shape={shape} color={shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">]} size={14} still />
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="picker-and-main" dark>
        <div style={{ display: "flex", gap: 28, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ width: 520 }} data-testid="picker-wrap">
            <MascotPicker value={picked} onChange={setPicked} />
          </div>
          <div data-testid="live-preview" style={{ width: 180, height: 180, display: "grid", placeItems: "center", background: "#22202d", borderRadius: 20, border: "1px solid rgba(255,255,255,0.08)" }}>
            <Mascot shape={picked.shape} color={picked.color} size={132} mood="idle" seed="preview-live" />
          </div>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <Mascot shape="circle" color="#1a80fa" kind="main" main size={120} mood="idle" seed="sovereign-main" />
            <Mascot shape="circle" color="#1a80fa" kind="main" main size={30} still />
          </div>
        </div>
      </Panel>
    </div>
  );
}

function RowCells({ shape }: { readonly shape: MascotShape }) {
  const color = shape === "vibegrid" ? "#efe7d6" : SPECIALIST_COLORS[shape as Exclude<MascotShape, "vibegrid">];
  return (
    <>
      <span style={{ fontSize: 12, justifySelf: "start" }}>{STRAYS_FORMS[shape].name}</span>
      {MOODS.map((mood) => (
        <div key={mood} data-cell={`${shape}-${mood}`} style={{ display: "grid", placeItems: "center", width: 84, height: 92 }}>
          <Mascot shape={shape} color={color} size={78} mood={mood} seed={`${shape}-${mood}`} main={shape === "vibegrid"} />
        </div>
      ))}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
