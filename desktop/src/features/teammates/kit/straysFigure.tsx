import { memo, useId } from "react";

import type { MascotShape } from "../model/types";
import {
  STRAYS_COWL_INNER,
  mixHex,
  straysFaceSpec,
  straysHeadPath,
  straysTones,
  straysViewBox,
  type StraysFaceSpec,
  type StraysFraming,
} from "./mascotAvatars";
import type { MascotMood } from "./mood";
import {
  Boots,
  Mitten,
  SleeveArm,
  WardrobeBody,
  straysGarmentFor,
  straysTorsoPath,
  type Garment,
} from "./straysWardrobe";

type FigureProps = {
  readonly shape: MascotShape;
  readonly hex: string;
  readonly mood: MascotMood;
  readonly framing: StraysFraming;
  readonly px: number;
};

type Tones = ReturnType<typeof straysTones>;

type ArmSpec = {
  readonly d: string;
  readonly w: number;
  readonly hand?: [number, number, number];
  readonly cuff?: [number, number, number];
};

const GOLD_STOPS = [
  ["0%", "#fff7d6"],
  ["28%", "#f2cf72"],
  ["58%", "#c58d2e"],
  ["82%", "#f0c766"],
  ["100%", "#8b5a18"],
] as const;

const GRIN_PATH = (x: number, y: number) =>
  `M ${x - 9} ${y - 2} Q ${x} ${y - 4.5} ${x + 9} ${y - 2} Q ${x + 7.5} ${y + 8} ${x} ${y + 8.5} Q ${x - 7.5} ${y + 8} ${x - 9} ${y - 2} Z`;

function sparklePath(r: number, inner: number): string {
  return `M 0 ${-r} Q 0 ${-inner} ${r} 0 Q 0 ${inner} 0 ${r} Q 0 ${inner} ${-r} 0 Q 0 ${-inner} 0 ${-r} Z`;
}

function Eyes({ p, fs, mood, tones, shadeMode }: {
  readonly p: string;
  readonly fs: StraysFaceSpec;
  readonly mood: MascotMood;
  readonly tones: Tones;
  readonly shadeMode: boolean;
}) {
  let lidCover = 0.28;
  let px = 0;
  let py = 0.5;
  let prScale = 0.79;
  if (mood === "working") {
    lidCover = 0.4;
    py = 1.5;
    prScale = 0.76;
  } else if (mood === "happy") {
    lidCover = 0.14;
    py = -1.2;
    prScale = 0.82;
  } else if (mood === "done") {
    lidCover = 0.52;
  } else if (mood === "waiting") {
    lidCover = 0.24;
    px = 4.6;
    py = 0.6;
  } else if (mood === "paused") {
    lidCover = 0.88;
    py = 2.5;
  }
  const positions = [
    [fs.lx, -3.5],
    [fs.rx, 3.5],
  ] as const;
  const lidWave = mood === "done" || mood === "working" || mood === "paused" ? 0.9 : -0.5;
  const fiberAngles = [8, 40, 72, 104, 136, 168, 200, 232, 264, 296, 328];

  return (
    <g className="tm-mate__eyes">
      {positions.map(([ex, rot], index) => {
        const ey = fs.ey;
        const ew = fs.ew;
        const eh = fs.eh;
        const id = `${p}e${index}`;
        const d = `M ${(ex - ew).toFixed(2)} ${ey} C ${(ex - ew * 0.72).toFixed(2)} ${(ey - eh * 1.32).toFixed(2)}, ${(ex + ew * 0.75).toFixed(2)} ${(ey - eh * 1.28).toFixed(2)}, ${(ex + ew).toFixed(2)} ${ey} C ${(ex + ew * 0.76).toFixed(2)} ${(ey + eh * 1.2).toFixed(2)}, ${(ex - ew * 0.75).toFixed(2)} ${(ey + eh * 1.18).toFixed(2)}, ${(ex - ew).toFixed(2)} ${ey} Z`;
        const lidY = ey - eh * 1.4 + lidCover * eh * 2.6;
        const curveD = `M ${ex - ew - 0.4} ${lidY.toFixed(2)} Q ${ex} ${(lidY + lidWave * 3).toFixed(2)} ${ex + ew + 0.4} ${lidY.toFixed(2)}`;
        const ld = `M ${ex - ew - 3} ${ey - eh - 5} L ${ex + ew + 3} ${ey - eh - 5} L ${ex + ew + 3} ${lidY.toFixed(2)} Q ${ex} ${(lidY + lidWave * 3).toFixed(2)} ${ex - ew - 3} ${lidY.toFixed(2)} Z`;
        const pr = eh * prScale;
        return (
          <g key={ex} transform={`rotate(${rot} ${ex} ${ey})`}>
            <defs>
              <clipPath id={id}>
                <path d={d} />
              </clipPath>
            </defs>
            <path
              d={d}
              fill="#150e24"
              opacity={shadeMode ? 0.6 : 0.3}
              transform="translate(0 1.8)"
              filter={`url(#${p}soft2)`}
            />
            {fs.glow ? <circle cx={ex} cy={ey} r={eh * 1.5} fill="#ffefc2" opacity={0.3} filter={`url(#${p}soft4)`} /> : null}
            <g className="tm-mate__blink">
              <g clipPath={`url(#${id})`}>
                <path d={d} fill={fs.glow ? "#fff9e4" : `url(#${p}eyeW)`} />
                <ellipse cx={ex - ew * 0.88} cy={ey + 0.6} rx={2.6} ry={4.2} fill="#cfa596" opacity={0.26} filter={`url(#${p}soft2)`} />
                <ellipse cx={ex + ew * 0.88} cy={ey + 0.6} rx={2.4} ry={4} fill="#cfa596" opacity={0.24} filter={`url(#${p}soft2)`} />
                <g className="tm-mate__trk">
                  <g className="tm-mate__workscan">
                    <g transform={`translate(${px} ${py})`}>
                      <circle cx={ex} cy={ey} r={pr} fill={`url(#${p}iris)`} />
                      {fiberAngles.map((ang) => {
                        const rad = (ang * Math.PI) / 180;
                        const x1 = ex + Math.cos(rad) * pr * 0.56;
                        const y1 = ey + Math.sin(rad) * pr * 0.56;
                        const x2 = ex + Math.cos(rad) * pr * 0.92;
                        const y2 = ey + Math.sin(rad) * pr * 0.92;
                        return (
                          <line
                            key={ang}
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={shadeMode ? "#f0c869" : "#a87d98"}
                            strokeOpacity={0.24}
                            strokeWidth={0.65}
                            strokeLinecap="round"
                          />
                        );
                      })}
                      <ellipse cx={ex} cy={ey + pr * 0.5} rx={pr * 0.6} ry={pr * 0.26} fill={shadeMode ? "#e8bd58" : "#8d6278"} opacity={0.26} filter={`url(#${p}soft2)`} />
                      <circle cx={ex} cy={ey} r={pr * 0.52} fill="#08050d" opacity={0.94} />
                      <circle cx={ex} cy={ey} r={pr} fill="none" stroke="#0b0612" strokeOpacity={0.6} strokeWidth={0.9} />
                      <ellipse
                        cx={ex - pr * 0.31}
                        cy={ey - pr * 0.37}
                        rx={pr * 0.31}
                        ry={pr * 0.23}
                        transform={`rotate(-24 ${ex} ${ey})`}
                        fill="#ffffff"
                        opacity={0.95}
                      />
                      <circle cx={ex + pr * 0.36} cy={ey + pr * 0.4} r={pr * 0.13} fill="#ffffff" opacity={0.6} />
                    </g>
                  </g>
                </g>
                <path
                  d={`M ${ex - ew * 0.76} ${ey + eh * 0.74} Q ${ex} ${ey + eh * 1.08} ${ex + ew * 0.76} ${ey + eh * 0.74}`}
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity={0.5}
                  strokeWidth={0.85}
                  strokeLinecap="round"
                />
                <ellipse cx={ex} cy={lidY - 1.5} rx={ew * 1.25} ry={5.2} fill="#221432" opacity={0.38} filter={`url(#${p}soft2)`} />
                <path d={ld} fill={`url(#${p}b)`} />
                <path
                  d={`M ${ex - ew - 1} ${(lidY - 3.4).toFixed(2)} Q ${ex} ${(lidY + lidWave * 3 - 3.4).toFixed(2)} ${ex + ew + 1} ${(lidY - 3.4).toFixed(2)}`}
                  fill="none"
                  stroke={tones.hi}
                  strokeOpacity={shadeMode ? 0.16 : 0.3}
                  strokeWidth={1.05}
                  strokeLinecap="round"
                />
              </g>
              <path
                d={`M ${ex - ew - 2} ${(lidY - 4.6).toFixed(2)} Q ${ex} ${(lidY + lidWave * 3 - 4.6).toFixed(2)} ${ex + ew + 2} ${(lidY - 4.6).toFixed(2)}`}
                fill="none"
                stroke={tones.deep}
                strokeOpacity={mood === "paused" ? 0 : 0.22}
                strokeWidth={1}
                strokeLinecap="round"
              />
              <path d={curveD} fill="none" stroke={shadeMode ? "#d8c9ef" : inkFor(tones)} strokeOpacity={shadeMode ? 0.7 : 0.92} strokeWidth={1.8} strokeLinecap="round" />
            </g>
            <path d={d} fill="none" stroke={tones.ao} strokeOpacity={shadeMode ? 0.3 : 0.16} strokeWidth={1} />
          </g>
        );
      })}
    </g>
  );
}

function inkFor(tones: Tones): string {
  return mixHex(tones.deep, "#2a1a2c", 0.55);
}

function Brows({ fs, mood, shape, ink }: { readonly fs: StraysFaceSpec; readonly mood: MascotMood; readonly shape: MascotShape; readonly ink: string }) {
  if (shape === "hexagon") return null;
  const y = fs.ey - fs.eh * 1.76 - 2.2;
  const lx = fs.lx;
  const rx = fs.rx;
  let l = `M ${lx - 6.6} ${y + 1.1} Q ${lx} ${y + 0.1} ${lx + 6.4} ${y - 0.4}`;
  let r = `M ${rx - 6.4} ${y - 0.3} Q ${rx} ${y - 2.3} ${rx + 6.6} ${y - 0.9}`;
  if (mood === "working") {
    l = `M ${lx - 6.5} ${y - 2.8} Q ${lx} ${y - 1.4} ${lx + 6} ${y + 2}`;
    r = `M ${rx + 6.5} ${y - 2.8} Q ${rx} ${y - 1.4} ${rx - 6} ${y + 2}`;
  } else if (mood === "happy") {
    l = `M ${lx - 6.5} ${y + 1.4} Q ${lx} ${y - 3.8} ${lx + 6.5} ${y - 0.2}`;
    r = `M ${rx - 6.5} ${y - 0.2} Q ${rx} ${y - 3.8} ${rx + 6.5} ${y + 1.4}`;
  } else if (mood === "done") {
    l = `M ${lx - 6.4} ${y + 1.6} Q ${lx} ${y - 1.4} ${lx + 6.4} ${y + 0.6}`;
    r = `M ${rx - 6.4} ${y + 0.6} Q ${rx} ${y - 1.4} ${rx + 6.4} ${y + 1.6}`;
  } else if (mood === "waiting") {
    l = `M ${lx - 6.5} ${y - 4.6} Q ${lx} ${y - 7.8} ${lx + 6.5} ${y - 3.8}`;
    r = `M ${rx - 6.4} ${y + 1.4} L ${rx + 6.4} ${y + 2.2}`;
  } else if (mood === "paused") {
    l = `M ${lx - 6} ${y + 2.2} Q ${lx} ${y + 0.8} ${lx + 6} ${y + 2.2}`;
    r = `M ${rx - 6} ${y + 2.2} Q ${rx} ${y + 0.8} ${rx + 6} ${y + 2.2}`;
  }
  if (shape === "star" && mood === "idle") {
    l = `M ${lx - 6.5} ${y - 0.4} Q ${lx} ${y + 0.4} ${lx + 6} ${y + 2}`;
    r = `M ${rx + 6.5} ${y - 0.4} Q ${rx} ${y + 0.4} ${rx - 6} ${y + 2}`;
  }
  const paths = shape === "heart"
    ? [
        `M ${lx - 6.6} ${y + 0.6} L ${lx - 1.9} ${y - 0.8} M ${lx + 2.3} ${y - 0.8} L ${lx + 6.6} ${y - 0.4}`,
        r,
      ]
    : [l, r];
  return (
    <g className="tm-mate__brows">
      {paths.map((d) => (
        <g key={d}>
          <path d={d} fill="none" stroke={ink} strokeOpacity={0.88} strokeWidth={2.2} strokeLinecap="round" />
          <path d={d} fill="none" stroke={mixHex(ink, "#000000", 0.35)} strokeOpacity={0.6} strokeWidth={2.5} strokeDasharray="0.7 2.1" strokeLinecap="round" />
          <path d={d} fill="none" stroke="#ffffff" strokeOpacity={0.16} strokeWidth={0.8} strokeDasharray="0.9 2.8" strokeDashoffset={-1.1} strokeLinecap="round" transform="translate(0 -0.7)" />
        </g>
      ))}
    </g>
  );
}

function Mouth({ fs, mood, shape, p, ink, tones }: {
  readonly fs: StraysFaceSpec;
  readonly mood: MascotMood;
  readonly shape: MascotShape;
  readonly p: string;
  readonly ink: string;
  readonly tones: Tones;
}) {
  const x = fs.mx;
  const y = fs.my;
  if (shape === "hexagon" && mood !== "happy") {
    return (
      <g fill="none" strokeLinecap="round">
        <path d={`M ${x - 5} ${y} Q ${x + 1} ${y + 1.5} ${x + 5} ${y - 2}`} stroke="#e5d4ff" strokeOpacity={0.28} strokeWidth={4} />
        <path d={`M ${x - 5} ${y} Q ${x + 1} ${y + 1.5} ${x + 5} ${y - 2}`} stroke="#f2e8ff" strokeOpacity={0.88} strokeWidth={1.9} />
      </g>
    );
  }
  if (mood === "happy") {
    const grin = GRIN_PATH(x, y);
    return (
      <>
        <path d={`M ${x - 11} ${y - 3.5} Q ${x - 12.5} ${y + 1} ${x - 10} ${y + 4.5} M ${x + 11} ${y - 3.5} Q ${x + 12.5} ${y + 1} ${x + 10} ${y + 4.5}`} fill="none" stroke={ink} strokeOpacity={0.2} strokeWidth={0.9} strokeLinecap="round" />
        <ellipse cx={x} cy={y + 9.4} rx={6.5} ry={2.4} fill={tones.lit} opacity={0.36} filter={`url(#${p}soft2)`} />
        <path d={grin} fill={`url(#${p}mouthG)`} />
        <g clipPath={`url(#${p}hm)`}>
          <ellipse cx={x} cy={y + 6.6} rx={6} ry={4.2} fill={`url(#${p}tongueG)`} />
          <path d={`M ${x} ${y + 4} L ${x} ${y + 8}`} stroke="#b95564" strokeOpacity={0.4} strokeWidth={0.7} />
          <path d={`M ${x - 7} ${y - 2.8} L ${x - 1.6} ${y - 2.8} L ${x - 2} ${y + 0.9} Q ${x - 4.3} ${y + 1.5} ${x - 6.6} ${y + 0.4} Z`} fill="#fffaf0" />
          {shape === "circle" ? <path d={`M ${x + 3.1} ${y - 2.8} L ${x + 6.4} ${y - 2.8} L ${x + 4.8} ${y + 1.1} Z`} fill="#fffaf0" /> : null}
        </g>
        <path d={grin} fill="none" stroke={ink} strokeOpacity={0.5} strokeWidth={1} strokeLinejoin="round" />
      </>
    );
  }
  if (mood === "working") {
    return (
      <g>
        <ellipse cx={x} cy={y + 2.4} rx={3.8} ry={1.6} fill={tones.lit} opacity={0.3} filter={`url(#${p}soft2)`} />
        <path d={`M ${x - 3.8} ${y + 0.6} Q ${x} ${y + 1.8} ${x + 3.8} ${y + 0.6}`} fill="none" stroke={ink} strokeWidth={2} strokeLinecap="round" />
      </g>
    );
  }
  if (mood === "done") {
    return (
      <g fill="none" strokeLinecap="round">
        <path d={`M ${x - 9.4} ${y - 2.4} Q ${x - 10.4} ${y + 0.6} ${x - 8.8} ${y + 2.4} M ${x + 9.6} ${y - 2.8} Q ${x + 10.6} ${y + 0.2} ${x + 9} ${y + 2.2}`} stroke={ink} strokeOpacity={0.14} strokeWidth={0.9} />
        <ellipse cx={x + 0.2} cy={y + 4.2} rx={5.5} ry={2.1} fill={tones.lit} opacity={0.32} filter={`url(#${p}soft2)`} />
        <path d={`M ${x - 6.8} ${y - 0.6} Q ${x + 0.4} ${y + 4.2} ${x + 7.2} ${y - 1.2}`} stroke={tones.hi} strokeOpacity={0.36} strokeWidth={1.05} transform="translate(0 1.5)" />
        <path d={`M ${x - 6.8} ${y - 0.6} Q ${x + 0.4} ${y + 4.2} ${x + 7.2} ${y - 1.2}`} stroke={ink} strokeWidth={2.2} />
      </g>
    );
  }
  if (mood === "waiting") {
    return <path d={`M ${x - 5.8} ${y + 0.8} Q ${x + 0.4} ${y + 0.4} ${x + 5.8} ${y - 2.2}`} fill="none" stroke={ink} strokeWidth={2.1} strokeLinecap="round" />;
  }
  if (mood === "paused") {
    return <ellipse cx={x} cy={y + 1} rx={2.4} ry={1.7} fill={ink} opacity={0.82} />;
  }
  return (
    <>
      <ellipse cx={x + 0.3} cy={y + 4.2} rx={5} ry={2} fill={tones.lit} opacity={0.3} filter={`url(#${p}soft2)`} />
      <circle cx={x - 6.8} cy={y + 1.2} r={1.1} fill={ink} opacity={0.16} filter={`url(#${p}soft2)`} />
      <path
        d={`M ${x - 5} ${y + 4} Q ${x + 1} ${y + 5.4} ${x + 5.4} ${y + 2}`}
        fill="none"
        stroke="#1d1326"
        strokeOpacity={0.13}
        strokeWidth={2.4}
        filter={`url(#${p}soft2)`}
        strokeLinecap="round"
      />
      <path d={`M ${x - 6.4} ${y + 0.8} Q ${x + 0.5} ${y + 3} ${x + 6.8} ${y - 3.2}`} fill="none" stroke={tones.hi} strokeOpacity={0.34} strokeWidth={1.05} strokeLinecap="round" transform="translate(0 1.5)" />
      <path d={`M ${x - 6.4} ${y + 0.8} Q ${x + 0.5} ${y + 3} ${x + 6.8} ${y - 3.2}`} fill="none" stroke={ink} strokeWidth={2.2} strokeLinecap="round" />
      {shape === "circle" ? <path d={`M ${x + 3.3} ${y - 0.4} L ${x + 6.3} ${y - 2.9} L ${x + 5.2} ${y + 1.1} Z`} fill="#fffaf0" stroke="#e5d8c2" strokeWidth={0.4} strokeLinejoin="round" /> : null}
    </>
  );
}

function Nose({ p, fs, tones, ink }: { readonly p: string; readonly fs: StraysFaceSpec; readonly tones: Tones; readonly ink: string }) {
  if (fs.nose !== true) return null;
  const mx = fs.mx;
  const my = fs.my;
  const tipY = my - 10.2;
  return (
    <g>
      <path d={`M ${mx + 2.2} ${my - 17} Q ${mx + 4} ${my - 13} ${mx + 4.6} ${my - 10}`} fill="none" stroke={tones.shade} strokeOpacity={0.28} strokeWidth={2.4} filter={`url(#${p}soft2)`} strokeLinecap="round" />
      <ellipse cx={mx - 3.6} cy={tipY + 1.2} rx={2.2} ry={1.8} fill={tones.lit} opacity={0.55} />
      <ellipse cx={mx + 3.6} cy={tipY + 1.2} rx={2.2} ry={1.8} fill={tones.shade} opacity={0.22} />
      <ellipse cx={mx} cy={tipY} rx={3.7} ry={2.9} fill={`url(#${p}h)`} />
      <circle cx={mx} cy={tipY} r={5.5} fill={`url(#${p}warmSkin)`} opacity={0.55} />
      <ellipse cx={mx - 1.2} cy={tipY - 1} rx={1.8} ry={1} fill="#ffffff" opacity={0.42} />
      <ellipse cx={mx - 2.2} cy={tipY + 2} rx={0.9} ry={0.55} fill={ink} opacity={0.48} transform={`rotate(12 ${mx - 2.2} ${tipY + 2})`} />
      <ellipse cx={mx + 2.2} cy={tipY + 2} rx={0.9} ry={0.55} fill={ink} opacity={0.48} transform={`rotate(-12 ${mx + 2.2} ${tipY + 2})`} />
      <path d={`M ${mx} ${tipY + 3.4} L ${mx} ${my - 1.8}`} stroke={tones.shade} strokeOpacity={0.16} strokeWidth={1.1} strokeLinecap="round" filter={`url(#${p}soft2)`} />
    </g>
  );
}

function LeafBlade({
  tx,
  ty,
  rot,
  s,
  bend,
  p,
  deep,
  hi,
}: {
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly s: number;
  readonly bend: number;
  readonly p: string;
  readonly deep: string;
  readonly hi: string;
}) {
  const bx = bend * 0.45;
  return (
    <g transform={`translate(${tx} ${ty}) rotate(${rot}) scale(${s})`}>
      <path
        d={`M 0 12 C -18 -6 ${-14 + bend} -38 ${bend} -52 C ${14 + bend} -36 20 -6 0 12 Z`}
        fill={`url(#${p}b)`}
        stroke={deep}
        strokeOpacity={0.3}
        strokeWidth={1}
      />
      <path d="M -7 2 C -13 -8 -13 -24 -6 -40 C -4 -26 -4 -10 -2 6 Z" fill={deep} opacity={0.12} />
      <path
        d={`M -2 8 C -13 -6 ${-10 + bend} -32 ${bend - 2} -46`}
        fill="none"
        stroke={hi}
        strokeOpacity={0.42}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <path
        d={`M 0 10 Q ${bend * 0.4} -20 ${bend} -44`}
        fill="none"
        stroke={deep}
        strokeOpacity={0.42}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <path
        d={`M ${bx} -6 L -8 -12 M ${bx} -6 L 7 -13 M ${bx * 1.3} -18 L ${bx * 1.3 - 8} -24 M ${bx * 1.3} -18 L ${bx * 1.3 + 7} -25 M ${bend * 0.7} -30 L ${bend * 0.7 - 6} -36 M ${bend * 0.7} -30 L ${bend * 0.7 + 5} -37`}
        fill="none"
        stroke={deep}
        strokeOpacity={0.22}
        strokeWidth={1}
        strokeLinecap="round"
      />
    </g>
  );
}

function BackAttachments({
  shape,
  p,
  tones,
  hex,
  framing,
}: {
  readonly shape: MascotShape;
  readonly p: string;
  readonly tones: Tones;
  readonly hex: string;
  readonly framing: StraysFraming;
}) {
  if (shape === "vibegrid") {
    return (
      <g>
        <ellipse cx={80} cy={-2} rx={40} ry={11} fill="#f5cf6a" opacity={0.18} filter={`url(#${p}soft4)`} transform="rotate(-11 80 -2)" />
        <g transform="rotate(-11 80 -2)">
          <ellipse cx={80} cy={-2} rx={34} ry={6.8} fill="none" stroke={`url(#${p}goldLin)`} strokeWidth={4.4} />
          <ellipse cx={80} cy={-3} rx={34} ry={6.8} fill="none" stroke="#fff6d4" strokeOpacity={0.75} strokeWidth={1.1} />
        </g>
      </g>
    );
  }
  if (shape === "circle") {
    return (
      <>
        <path d="M 54 39 C 22 44 2 14 23 0 C 28 15 42 21 61 25 Z" fill={`url(#${p}boneH)`} stroke="#7a684c" strokeOpacity={0.45} strokeWidth={0.9} />
        <path d="M 106 39 C 138 44 158 14 137 0 C 132 15 118 21 99 25 Z" fill={`url(#${p}boneH)`} stroke="#7a684c" strokeOpacity={0.45} strokeWidth={0.9} />
        <path d="M 39 37 Q 33 28 34 21 M 27 32 Q 21 24 23 15 M 19 22 Q 15 15 19 7" fill="none" stroke="#8f7957" strokeOpacity={0.36} strokeWidth={1.1} strokeLinecap="round" />
        <path d="M 121 37 Q 127 28 126 21 M 133 32 Q 139 24 137 15 M 141 22 Q 145 15 141 7" fill="none" stroke="#8f7957" strokeOpacity={0.36} strokeWidth={1.1} strokeLinecap="round" />
        <path d="M 54 37 C 44 36 34 33 28 28" fill="none" stroke={tones.shade} strokeOpacity={0.28} strokeWidth={2.4} filter={`url(#${p}soft2)`} />
        <path d="M 27 16 C 31 20 37 23 43 25" fill="none" stroke={`url(#${p}goldLin)`} strokeWidth={3.4} strokeLinecap="round" />
        <path d="M 133 16 C 129 20 123 23 117 25" fill="none" stroke={`url(#${p}goldLin)`} strokeWidth={3.4} strokeLinecap="round" />
        <path d="M 28 15 C 32 19 37 21 42 23" fill="none" stroke="#fff4cc" strokeOpacity={0.7} strokeWidth={0.9} strokeLinecap="round" />
      </>
    );
  }
  if (shape === "triangle") {
    return (
      <>
        <path d="M 68 26 C 44 24 20 12 18 1 C 34 1 56 8 78 17 Z" fill={`url(#${p}t)`} stroke={tones.deep} strokeOpacity={0.4} strokeWidth={1} />
        <path d="M 60 36 C 36 36 16 26 12 16 C 28 16 48 21 68 28 Z" fill={`url(#${p}t)`} stroke={tones.deep} strokeOpacity={0.35} strokeWidth={1} />
        <path d="M 24 5 Q 46 12 70 20 M 17 20 Q 38 25 62 30" fill="none" stroke={tones.hi} strokeOpacity={0.42} strokeWidth={1.4} strokeLinecap="round" />
        <path d="M 32 8 L 30 13 M 40 11 L 38 17 M 48 14 L 46 20 M 56 17 L 54 22 M 26 20 L 25 25 M 34 23 L 33 28 M 43 26 L 42 31 M 51 28 L 50 33" stroke={tones.deep} strokeOpacity={0.26} strokeWidth={0.85} strokeLinecap="round" />
      </>
    );
  }
  if (shape === "pill") {
    const inner = mixHex(hex, "#ffd8de", 0.38);
    return (
      <>
        <path d="M 55 32 C 35 22 32 -6 47 -6 C 61 -6 67 12 70 28 Z" fill={`url(#${p}b)`} stroke={tones.deep} strokeOpacity={0.26} strokeWidth={1} />
        <path d="M 56 27 C 44 17 41 -1 48 -1 C 56 -1 61 12 63 25 Z" fill={inner} opacity={0.68} />
        <path d="M 45 2 C 42 11 45 19 52 24" fill="none" stroke={tones.hi} strokeOpacity={0.35} strokeWidth={1.3} strokeLinecap="round" />
        <path d="M 104 28 C 126 30 141 54 136 82 C 133 99 116 99 115 83 C 114 63 108 50 98 40 Z" fill={`url(#${p}b)`} stroke={tones.deep} strokeOpacity={0.26} strokeWidth={1} />
        <path d="M 112 40 C 123 49 129 64 127 80 C 126 88 121 88 121 78 C 120 63 116 51 109 43 Z" fill={inner} opacity={0.56} />
      </>
    );
  }
  if (shape === "clover") {
    const compact = framing === "bust";
    return (
      <>
        <LeafBlade tx={compact ? 52 : 50} ty={compact ? 36 : 38} rot={compact ? -50 : -64} s={compact ? 0.95 : 1.12} bend={compact ? -6 : -8} p={p} deep={tones.deep} hi={tones.hi} />
        <LeafBlade tx={compact ? 108 : 110} ty={compact ? 36 : 38} rot={compact ? 50 : 64} s={compact ? 0.95 : 1.12} bend={compact ? 6 : 8} p={p} deep={tones.deep} hi={tones.hi} />
        <LeafBlade tx={80} ty={30} rot={compact ? 4 : 6} s={compact ? 0.78 : 0.82} bend={compact ? 4 : 5} p={p} deep={tones.deep} hi={tones.hi} />
      </>
    );
  }
  return null;
}

function MavenHair({ p, hex, px }: { readonly p: string; readonly hex: string; readonly px: number }) {
  const hairDark = mixHex(hex, "#14101e", 0.68);
  const strands = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const sx = 43 - t * 9.5;
    const sy = 14.5 + t * t * 25;
    const ex = 114 - t * 63;
    const ey = 30.5 + t * t * 14.5 + t * 1.2;
    return `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${(sx + 20).toFixed(1)} ${(sy - 4).toFixed(1)} ${(ex - 18).toFixed(1)} ${(ey - 15).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  });
  return (
    <g>
      <path
        d="M 32 56 C 25 32 34 12 60 11 C 90 9 120 14 127 37 C 112 31 96 33 82 41 C 68 49 57 52 50 47 C 46 60 37 66 32 56 Z"
        fill={`url(#${p}hair)`}
        stroke={mixHex(hairDark, "#0d0817", 0.4)}
        strokeOpacity={0.4}
        strokeWidth={0.8}
      />
      <path d="M 43 26 C 66 20 96 22 114 29" fill="none" stroke="#ffffff" strokeOpacity={0.2} strokeWidth={3.2} strokeLinecap="round" filter={`url(#${p}soft2)`} />
      <path d="M 32 48 C 36 32 44 20 58 16 C 52 26 46 38 42 52 Z" fill={hairDark} opacity={0.32} />
      {px >= 26
        ? strands.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={i % 3 === 0 ? "#ffffff" : hairDark}
              strokeOpacity={i % 3 === 0 ? 0.16 : 0.3}
              strokeWidth={i % 3 === 0 ? 1 : 1.2}
              strokeLinecap="round"
            />
          ))
        : null}
      {px >= 28 ? (
        <path
          d="M 51 46 L 53 48.4 M 57 49 L 58.5 51 M 64 47.5 L 65.5 49.5 M 71 45 L 72.5 47 M 78 42 L 79.5 44 M 86 38.5 L 87.5 40.5 M 94 34.5 L 95.5 36.5 M 103 32.5 L 104.5 34.5"
          fill="none"
          stroke={hairDark}
          strokeOpacity={0.4}
          strokeWidth={0.85}
          strokeLinecap="round"
        />
      ) : null}
    </g>
  );
}

function PostFace({ shape, fs, mood, p, hex, tones, framing, px }: {
  readonly shape: MascotShape;
  readonly fs: StraysFaceSpec;
  readonly mood: MascotMood;
  readonly p: string;
  readonly hex: string;
  readonly tones: Tones;
  readonly framing: StraysFraming;
  readonly px: number;
}) {
  const scaleTransform = framing === "bust" ? "translate(80 66) scale(1.14) translate(-80 -66)" : undefined;
  return (
    <>
      {shape === "square" ? (
        <>
          <MavenHair p={p} hex={hex} px={px} />
          <g transform={scaleTransform}>
            <circle cx={fs.mx + 4.3} cy={fs.my - 8.6} r={1.65} fill={`url(#${p}gold)`} stroke="#6e4812" strokeWidth={0.4} />
            <circle cx={fs.mx + 3.9} cy={fs.my - 9} r={0.5} fill="#fff7d6" />
          </g>
          <circle cx={32} cy={80} r={5} fill="none" stroke={`url(#${p}gold)`} strokeWidth={2.6} />
          <circle cx={30} cy={76.5} r={1} fill="#fff6d0" opacity={0.85} />
        </>
      ) : null}
      {shape === "heart" ? (
        <>
          <path d="M 48 26 L 54 34 L 49 39" fill="none" stroke={tones.ao} strokeOpacity={0.5} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M 49.6 26.8 L 55.4 34.2" fill="none" stroke="#ffffff" strokeOpacity={0.22} strokeWidth={0.9} strokeLinecap="round" />
          <g transform="rotate(-14 119 50)">
            <ellipse cx={121} cy={50} rx={6.6} ry={8.8} fill="none" stroke={`url(#${p}gold)`} strokeWidth={3} />
            <circle cx={121} cy={41.4} r={2.5} fill={`url(#${p}gold)`} stroke="#7d5418" strokeWidth={0.4} />
          </g>
          <g transform={scaleTransform}>
            <circle cx={fs.mx + 8} cy={fs.my - 0.8} r={2.6} fill="none" stroke={`url(#${p}gold)`} strokeWidth={1.8} />
          </g>
        </>
      ) : null}
      {shape === "vibegrid" ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 43 26 L 48 34 L 45 40 M 48 34 L 52 36" stroke="#9d8c6f" strokeOpacity={0.4} strokeWidth={3} />
          <path d="M 43 26 L 48 34 L 45 40 M 48 34 L 52 36" stroke={`url(#${p}goldLin)`} strokeWidth={1.7} />
          <path d="M 116 80 L 112 89 L 116 96 M 112 89 L 107 91" stroke="#9d8c6f" strokeOpacity={0.4} strokeWidth={3} />
          <path d="M 116 80 L 112 89 L 116 96 M 112 89 L 107 91" stroke={`url(#${p}goldLin)`} strokeWidth={1.7} />
          <path d="M 93 23 L 97 28" stroke="#9d8c6f" strokeOpacity={0.36} strokeWidth={2.4} />
          <path d="M 93 23 L 97 28" stroke={`url(#${p}goldLin)`} strokeWidth={1.3} />
          <circle cx={48} cy={34} r={1.15} fill="#f7dc8e" stroke="none" />
        </g>
      ) : null}
      {shape === "triangle" ? (
        <>
          <path d="M 64 72 C 70 67 76 64 80 64 C 84 64 90 67 96 72 C 90 78 85 82 80 83 C 75 82 70 78 64 72 Z" fill={`url(#${p}gold)`} stroke="#7e5518" strokeOpacity={0.5} strokeWidth={0.85} />
          {mood === "happy" ? (
            <path d={`M 69 79 Q 80 ${82 + 3.5} 91 79 Q 80 ${85 + 3.5} 69 79 Z`} fill="#2d1620" opacity={0.65} />
          ) : null}
          <path
            d={`M 68 78 Q 80 80.5 92 78 Q 80 ${86.5 + (mood === "happy" ? 4.2 : 1.2)} 68 78 Z`}
            fill="#b8822d"
            stroke="#7e5518"
            strokeOpacity={0.6}
            strokeWidth={0.7}
          />
          <path d="M 80 65 L 80 80" stroke="#fff6d2" strokeOpacity={0.4} strokeWidth={0.9} strokeLinecap="round" />
          <ellipse cx={72.5} cy={71.8} rx={1.2} ry={0.85} fill="#5c3a0e" transform="rotate(-14 72.5 71.8)" />
          <path d="M 71 69.5 Q 78 66.2 85 68" fill="none" stroke="#fff6d2" strokeOpacity={0.85} strokeWidth={1.6} strokeLinecap="round" />
        </>
      ) : null}
    </>
  );
}

export const StraysFigure = memo(function StraysFigure({ shape, hex, mood, framing, px }: FigureProps) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const p = `tss${rawId}_`;
  const tones = straysTones(hex);
  const g: Garment = straysGarmentFor(shape, tones, hex);
  const fs = straysFaceSpec(shape);
  const viewBox = straysViewBox(shape, framing);
  const full = framing === "full";
  const tilt = mood === "waiting" ? -6 : mood === "done" ? 3 : mood === "happy" ? -4 : mood === "paused" ? 5 : -2;
  const hp = straysHeadPath(shape);
  const ink = inkFor(tones);
  const hairBase = mixHex(hex, "#191324", 0.58);
  const headTransform = shape === "vibegrid" ? "translate(80 62) scale(1.1 1.1) translate(-50 -50)" : undefined;
  const faceScale = full ? undefined : "translate(80 66) scale(1.14) translate(-80 -66)";

  const backArms: ArmSpec[] = [];
  const frontArms: ArmSpec[] = [];
  if (full && mood === "happy") {
    backArms.push(
      { d: "M 53 117 Q 35 106 24 84", w: 14, hand: [23, 82, 8.5], cuff: [29, 92, -32] },
      { d: "M 107 117 Q 125 106 136 84", w: 14, hand: [137, 82, 8.5], cuff: [131, 92, 32] },
    );
  } else if (full && mood === "paused") {
    backArms.push(
      { d: "M 52 117 Q 43 130 47 139", w: 14, cuff: [47, 134, 14] },
      { d: "M 108 117 Q 117 130 113 139", w: 14, cuff: [113, 134, -14] },
    );
  } else if (full && mood === "working") {
    frontArms.push(
      { d: "M 51 117 Q 47 131 64 128", w: 13, hand: [65, 128, 7], cuff: [60, 128, -8] },
      { d: "M 109 117 Q 113 131 96 128", w: 13, hand: [95, 128, 7], cuff: [100, 128, 8] },
    );
  } else if (full && mood === "done") {
    frontArms.push(
      { d: "M 50 117 Q 64 136 96 130", w: 13.5, hand: [97, 130, 7], cuff: [90, 131.5, -10] },
      { d: "M 110 117 Q 96 138 64 131", w: 13.5, hand: [63, 131, 7], cuff: [70, 132.5, 10] },
    );
  } else if (mood === "waiting") {
    if (full) {
      frontArms.push({ d: "M 51 118 Q 43 131 47 139", w: 12.5, hand: [48, 140, 6.8], cuff: [48, 135, 12] });
    }
    frontArms.push({ d: "M 107 117 Q 119 110 99 91", w: full ? 12.5 : 13, hand: [97, 90, full ? 7 : 7.4], cuff: [104, 99, 38] });
  } else if (full && mood !== "happy" && mood !== "paused") {
    frontArms.push(
      { d: "M 50 117 Q 37 125 35 138", w: 13, hand: [36, 140, 7.2], cuff: [35.5, 134, -14] },
      { d: "M 109 117 Q 129 120 112 129", w: 13, hand: [110, 129, 7.2], cuff: [116, 124.5, 48] },
    );
  }

  const bustParts = straysViewBox(shape, "bust").split(" ").map(Number);
  const bustBottom = bustParts[1]! + bustParts[3]!;
  const torsoClipD = straysTorsoPath(full, bustBottom);

  return (
    <svg
      className="tm-mate__svg"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      data-framing={framing}
    >
      <defs>
        <radialGradient id={`${p}b`} className="tm-mate__grad" cx="35%" cy="22%" r="82%" fx="30%" fy="18%">
          <stop offset="0%" stopColor={tones.hi} />
          <stop offset="26%" stopColor={tones.lit} />
          <stop offset="60%" stopColor={tones.base} />
          <stop offset="85%" stopColor={tones.shade} />
          <stop offset="100%" stopColor={tones.deep} />
        </radialGradient>
        <radialGradient id={`${p}h`} cx="37%" cy="28%" r="76%" fx="33%" fy="24%">
          <stop offset="0%" stopColor={tones.hi} />
          <stop offset="30%" stopColor={tones.lit} />
          <stop offset="68%" stopColor={tones.base} />
          <stop offset="92%" stopColor={mixHex(tones.base, tones.shade, 0.72)} />
          <stop offset="100%" stopColor={tones.shade} />
        </radialGradient>
        <linearGradient id={`${p}t`} x1={0.15} y1={0} x2={0.85} y2={1}>
          <stop offset="0%" stopColor={mixHex(tones.base, tones.lit, 0.38)} />
          <stop offset="38%" stopColor={tones.base} />
          <stop offset="100%" stopColor={tones.shade} />
        </linearGradient>
        <radialGradient id={`${p}sheen`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity={0.34} />
          <stop offset="48%" stopColor="#ffffff" stopOpacity={0.13} />
          <stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={`${p}warmSkin`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ff8b68" stopOpacity={0.32} />
          <stop offset="60%" stopColor="#ff8b68" stopOpacity={0.12} />
          <stop offset="100%" stopColor="#ff8b68" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={`${p}bounce`} cx="50%" cy="100%" r="62%">
          <stop offset="0%" stopColor={tones.warmBounce} stopOpacity={0.5} />
          <stop offset="55%" stopColor={tones.warmBounce} stopOpacity={0.14} />
          <stop offset="100%" stopColor={tones.warmBounce} stopOpacity={0} />
        </radialGradient>
        <radialGradient id={`${p}recess`} cx="50%" cy="66%" r="62%">
          <stop offset="0%" stopColor={mixHex(tones.shade, "#1b1230", 0.4)} />
          <stop offset="62%" stopColor={mixHex(tones.deep, "#120b22", 0.45)} />
          <stop offset="100%" stopColor="#100a1c" />
        </radialGradient>
        <radialGradient id={`${p}gold`} cx="32%" cy="28%" r="78%">
          {GOLD_STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </radialGradient>
        <linearGradient id={`${p}goldLin`} x1={0} y1={0} x2={1} y2={1}>
          <stop offset="0%" stopColor="#fbe6a6" />
          <stop offset="35%" stopColor="#d4a040" />
          <stop offset="65%" stopColor="#a57424" />
          <stop offset="100%" stopColor="#f3d27c" />
        </linearGradient>
        <linearGradient id={`${p}boot`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0%" stopColor="#434658" />
          <stop offset="52%" stopColor="#262834" />
          <stop offset="100%" stopColor="#13131c" />
        </linearGradient>
        <linearGradient id={`${p}boneH`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0%" stopColor="#fdf7ea" />
          <stop offset="55%" stopColor="#e6d8bf" />
          <stop offset="100%" stopColor="#b6a07e" />
        </linearGradient>
        <linearGradient id={`${p}hair`} x1={0.2} y1={0} x2={0.8} y2={1}>
          <stop offset="0%" stopColor={mixHex(hairBase, "#ffffff", 0.22)} />
          <stop offset="45%" stopColor={hairBase} />
          <stop offset="100%" stopColor={mixHex(hairBase, "#0d0817", 0.38)} />
        </linearGradient>
        <radialGradient id={`${p}eyeW`} cx="46%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#fffef9" />
          <stop offset="66%" stopColor="#f7efe1" />
          <stop offset="100%" stopColor="#e0d2bc" />
        </radialGradient>
        <radialGradient id={`${p}iris`} cx="50%" cy="36%" r="70%">
          <stop offset="0%" stopColor="#634556" />
          <stop offset="38%" stopColor="#3b263b" />
          <stop offset="76%" stopColor="#1c1328" />
          <stop offset="100%" stopColor="#0b0713" />
        </radialGradient>
        <linearGradient id={`${p}mouthG`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0%" stopColor="#3d1e2f" />
          <stop offset="100%" stopColor="#24101d" />
        </linearGradient>
        <linearGradient id={`${p}tongueG`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0%" stopColor="#f39a9e" />
          <stop offset="100%" stopColor="#d66c78" />
        </linearGradient>
        <filter id={`${p}soft2`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation={1.5} />
        </filter>
        <filter id={`${p}soft4`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation={3.2} />
        </filter>
        <filter id={`${p}soft8`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={6.5} />
        </filter>
        <filter id={`${p}skin`} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency={0.85} numOctaves={2} seed={7} stitchTiles="stitch" />
        </filter>
        <clipPath id={`${p}bustClip`}>
          <rect x={-30} y={-30} width={220} height={bustBottom + 30} />
        </clipPath>
        <clipPath id={`${p}torsoClip`}>
          <path d={torsoClipD} />
        </clipPath>
        <clipPath id={`${p}headClip`}>
          <path d={hp} transform={headTransform} />
        </clipPath>
        {mood === "happy" ? (
          <clipPath id={`${p}hm`}>
            <path d={GRIN_PATH(fs.mx, fs.my)} />
          </clipPath>
        ) : null}
      </defs>

      {full ? (
        <>
          <ellipse cx={86} cy={163} rx={46} ry={6.8} fill="#0b0716" opacity={0.15} filter={`url(#${p}soft4)`} />
          <ellipse cx={80} cy={162} rx={34} ry={4.5} fill="#09060f" opacity={0.24} filter={`url(#${p}soft2)`} />
        </>
      ) : null}

      {mood === "working" ? (
        <g className="tm-spin" style={{ transformOrigin: "80px 8px" }}>
          <g transform="translate(80 8)">
            <circle cx={0} cy={0} r={21} fill="none" stroke={`url(#${p}goldLin)`} strokeOpacity={0.38} strokeWidth={1.3} />
            <circle
              cx={0}
              cy={0}
              r={21}
              fill="none"
              stroke="#f3cf74"
              strokeOpacity={0.8}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeDasharray="20 112"
            />
            <circle cx={21} cy={0} r={3} fill={`url(#${p}gold)`} stroke="#6e4a12" strokeOpacity={0.4} strokeWidth={0.6} />
            <circle cx={-10.5} cy={-18.2} r={2.5} fill={`url(#${p}gold)`} stroke="#6e4a12" strokeOpacity={0.4} strokeWidth={0.6} />
            <circle cx={-10.5} cy={18.2} r={2.4} fill={`url(#${p}gold)`} stroke="#6e4a12" strokeOpacity={0.4} strokeWidth={0.6} />
          </g>
        </g>
      ) : null}
      {mood === "happy" ? (
        <g className="tm-fx" transform={full ? undefined : "translate(80 62) scale(0.88) translate(-80 -62)"}>
          <g transform="translate(14 66)">
            <circle cx={0} cy={0} r={12} fill="#f5c95e" opacity={0.2} filter={`url(#${p}soft4)`} />
            <path d={sparklePath(10, 2.4)} fill={`url(#${p}gold)`} />
          </g>
          <g transform="translate(147 62)">
            <circle cx={0} cy={0} r={10} fill="#f5c95e" opacity={0.18} filter={`url(#${p}soft4)`} />
            <path d={sparklePath(8, 2)} fill={`url(#${p}gold)`} />
          </g>
          <circle cx={42} cy={36} r={2.1} fill="#f3cf74" opacity={0.85} />
          <circle cx={120} cy={33} r={2.3} fill="#f3cf74" opacity={0.85} />
        </g>
      ) : null}
      {mood === "done" ? (
        <g className="tm-fx" transform={full ? "translate(132 22)" : "translate(128 22)"}>
          <circle cx={0} cy={0} r={14} fill="#f5c95e" opacity={0.22} filter={`url(#${p}soft4)`} />
          <path d={sparklePath(11, 2.6)} fill={`url(#${p}gold)`} stroke="#7e5518" strokeOpacity={0.35} strokeWidth={0.5} />
          <circle cx={-13} cy={11} r={1.9} fill="#d4a040" />
        </g>
      ) : null}
      {mood === "paused" ? (
        <g className="tm-zzz">
          <g transform="translate(133 18) scale(0.66)" opacity={0.75}>
            <path d="M -5 -6 L 5 -6 L -5 6 L 5 6" fill="none" stroke="#2b1d2b" strokeOpacity={0.32} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
            <path d="M -5 -6 L 5 -6 L -5 6 L 5 6" fill="none" stroke="#f7ecd2" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <g transform="translate(125 32)">
            <path d="M -6.5 -7.5 L 6.5 -7.5 L -6.5 7.5 L 6.5 7.5" fill="none" stroke="#2b1d2b" strokeOpacity={0.34} strokeWidth={5.2} strokeLinecap="round" strokeLinejoin="round" />
            <path d="M -6.5 -7.5 L 6.5 -7.5 L -6.5 7.5 L 6.5 7.5" fill="none" stroke="#f7ecd2" strokeWidth={2.9} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      ) : null}

      {backArms.length > 0 ? (
        <g>
          {backArms.map((arm) => (
            <g key={arm.d}>
              <SleeveArm d={arm.d} w={arm.w} cuff={arm.cuff} tones={tones} g={g} />
              {arm.hand ? <Mitten p={p} cx={arm.hand[0]} cy={arm.hand[1]} r={arm.hand[2]} tones={tones} /> : null}
            </g>
          ))}
        </g>
      ) : null}

      {full ? <Boots p={p} /> : null}

      <g clipPath={full ? undefined : `url(#${p}bustClip)`}>
        <WardrobeBody p={p} shape={shape} tones={tones} g={g} full={full} bustBottom={bustBottom} px={px} />
        {frontArms.map((arm) => (
          <g key={arm.d}>
            <SleeveArm d={arm.d} w={arm.w} cuff={arm.cuff} tones={tones} g={g} />
            {arm.hand ? <Mitten p={p} cx={arm.hand[0]} cy={arm.hand[1]} r={arm.hand[2]} tones={tones} /> : null}
          </g>
        ))}
        {full && mood === "working" ? (
          <g className="tm-fx" transform="rotate(-4 80 123)">
            <rect x={67} y={117} width={26} height={13} rx={3.5} fill={`url(#${p}gold)`} stroke="#7d5418" strokeOpacity={0.55} strokeWidth={0.8} />
            <rect x={70.5} y={120.2} width={13} height={2.2} rx={1.1} fill="#fff7d6" opacity={0.85} />
            <rect x={70.5} y={124.2} width={19} height={1.8} rx={0.9} fill="#fff7d6" opacity={0.5} />
          </g>
        ) : null}
      </g>

      <g className="tm-mate__head" transform={`rotate(${tilt} 80 104)`}>
        <g className="tm-mate__head-look">
          <BackAttachments shape={shape} p={p} tones={tones} hex={hex} framing={framing} />
          <path d={hp} transform={headTransform} fill={`url(#${p}h)`} />
          {shape === "gem" ? (
            <>
              <polygon points="34,46 56,20 70,27 56,62 42,87" fill="#ffffff" opacity={0.11} />
              <polygon points="126,46 104,20 90,27 104,62 118,87" fill="#120c24" opacity={0.15} />
              <polygon points="56,20 70,27 80,10 90,27 104,20 99,30 80,24 61,30" fill="#ffffff" opacity={0.12} />
              <path
                d="M 56 20 L 70 27 L 80 10 L 90 27 L 104 20 L 99 30 L 90 35 L 80 22 L 70 35 L 61 30 Z"
                fill={`url(#${p}gold)`}
                stroke="#8b5a18"
                strokeOpacity={0.65}
                strokeWidth={0.55}
              />
            </>
          ) : null}
          <g clipPath={`url(#${p}headClip)`}>
            <ellipse cx={57} cy={37} rx={38} ry={26} fill={`url(#${p}sheen)`} transform="rotate(-14 57 37)" />
            <g transform="translate(2 3)">
              <path
                d={hp}
                transform={headTransform}
                fill="none"
                stroke={tones.warmBounce}
                strokeOpacity={0.38}
                strokeWidth={8}
                filter={`url(#${p}soft4)`}
              />
            </g>
            <ellipse cx={80} cy={100} rx={42} ry={10} fill={tones.warmBounce} opacity={0.14} filter={`url(#${p}soft4)`} />
            <path d="M 36 34 C 34 58 36 80 44 94" fill="none" stroke={tones.shade} strokeOpacity={0.18} strokeWidth={6} filter={`url(#${p}soft4)`} />
            <path d="M 124 34 C 126 58 124 80 116 94" fill="none" stroke={tones.shade} strokeOpacity={0.26} strokeWidth={7} filter={`url(#${p}soft4)`} />
            <g transform={faceScale}>
              <ellipse cx={fs.lx - 3} cy={fs.ey + 13} rx={10} ry={7} fill={`url(#${p}sheen)`} opacity={0.55} />
              <ellipse cx={fs.rx + 3} cy={fs.ey + 13} rx={10} ry={7} fill={`url(#${p}sheen)`} opacity={0.4} />
              <circle cx={fs.lx - 2} cy={fs.ey + 12} r={11} fill={`url(#${p}warmSkin)`} opacity={0.65} />
              <circle cx={fs.rx + 2} cy={fs.ey + 12} r={11} fill={`url(#${p}warmSkin)`} opacity={0.65} />
            </g>
            {shape === "drop" ? (
              <>
                <path d="M 68 94 C 56 74 54 54 66 34 C 68 50 74 62 80 74" fill="none" stroke="#ffe49c" strokeOpacity={0.24} strokeWidth={3.5} filter={`url(#${p}soft2)`} strokeLinecap="round" />
                <path d="M 94 92 C 106 74 108 50 90 18 C 96 40 90 58 84 72" fill="none" stroke="#ffcf66" strokeOpacity={0.22} strokeWidth={4} filter={`url(#${p}soft2)`} strokeLinecap="round" />
              </>
            ) : null}
            {shape === "star" ? (
              <path
                d="M 80 22 C 91 36 108 44 114 56 C 106 72 100 88 80 91 C 60 88 54 72 46 56 C 52 44 69 36 80 22 Z"
                fill="#ffffff"
                opacity={0.06}
              />
            ) : null}
            {shape === "triangle" ? (
              <path d="M 42 50 C 48 32 60 14 76 8 C 68 24 60 38 56 52 Z" fill="#ffffff" opacity={0.16} />
            ) : null}
            {px >= 24 ? (
              <rect x={26} y={-6} width={108} height={114} filter={`url(#${p}skin)`} opacity={0.08} style={{ mixBlendMode: "soft-light" }} />
            ) : null}
          </g>
          <path d={hp} transform={headTransform} fill="none" stroke={shape === "vibegrid" ? "#b8a98c" : tones.deep} strokeOpacity={shape === "vibegrid" ? 0.45 : 0.22} strokeWidth={1.05} />
          {shape === "drop" ? (
            <ellipse cx={80} cy={83} rx={30} ry={22} fill="#ffc95c" opacity={0.2} filter={`url(#${p}soft8)`} />
          ) : null}
          {shape === "hexagon" ? (
            <>
              <path d={STRAYS_COWL_INNER} fill={`url(#${p}recess)`} />
              <path d="M 52 44 L 80 28 L 108 44" fill="none" stroke="#0c0816" strokeOpacity={0.65} strokeWidth={6} filter={`url(#${p}soft4)`} strokeLinecap="round" />
              <path d="M 49 79 L 50 43 L 80 26 L 110 43 L 111 79" fill="none" stroke={tones.hi} strokeOpacity={0.32} strokeWidth={1.5} strokeLinecap="round" />
              <path d="M 80 10 L 80 25 M 38 33 L 49 42 M 122 33 L 111 42" stroke={tones.deep} strokeOpacity={0.4} strokeWidth={1.5} strokeLinecap="round" />
            </>
          ) : null}
          <g transform={faceScale}>
            {shape === "triangle" ? (
              <>
                <Eyes p={p} fs={fs} mood={mood} tones={tones} shadeMode={false} />
                <Brows fs={fs} mood={mood} shape={shape} ink={ink} />
              </>
            ) : (
              <>
                <Eyes p={p} fs={fs} mood={mood} tones={tones} shadeMode={Boolean(fs.glow)} />
                <Nose p={p} fs={fs} tones={tones} ink={ink} />
                <Mouth fs={fs} mood={mood} shape={shape} p={p} ink={ink} tones={tones} />
                <Brows fs={fs} mood={mood} shape={shape} ink={ink} />
              </>
            )}
          </g>
          <PostFace shape={shape} fs={fs} mood={mood} p={p} hex={hex} tones={tones} framing={framing} px={px} />
        </g>
      </g>
    </svg>
  );
});
