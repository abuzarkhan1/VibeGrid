import type { MascotShape } from "../model/types";
import { mixHex, type straysTones } from "./mascotAvatars";

type Tones = ReturnType<typeof straysTones>;

export type Garment = {
  readonly kind: string;
  readonly base: string;
  readonly dark: string;
  readonly light: string;
  readonly line: string;
  readonly longSleeve: boolean;
};

export function straysGarmentFor(shape: MascotShape, tones: Tones, hex: string): Garment {
  let base = mixHex(hex, "#2f3140", 0.64);
  let kind = "knit";
  let longSleeve = true;
  switch (shape) {
    case "circle":
      kind = "bomber";
      base = mixHex(hex, "#2a2330", 0.78);
      break;
    case "square":
      kind = "blazer";
      base = mixHex(hex, "#2c3240", 0.7);
      break;
    case "pill":
      kind = "hoodie";
      base = mixHex(hex, "#2f364d", 0.64);
      break;
    case "triangle":
      kind = "utility";
      base = mixHex(hex, "#23363b", 0.66);
      break;
    case "hexagon":
      kind = "cowl";
      base = mixHex(hex, "#1d162d", 0.58);
      break;
    case "gem":
      kind = "coat";
      base = mixHex(hex, "#291c2a", 0.66);
      break;
    case "clover":
      kind = "apron";
      base = mixHex(hex, "#dcd8ce", 0.42);
      longSleeve = false;
      break;
    case "star":
      kind = "knit";
      base = mixHex(hex, "#75654e", 0.44);
      break;
    case "drop":
      kind = "work";
      base = mixHex(hex, "#2b2226", 0.72);
      break;
    case "heart":
      kind = "punk";
      base = mixHex(hex, "#252034", 0.7);
      break;
    case "vibegrid":
      kind = "royal";
      base = mixHex(tones.base, "#fbf6ea", 0.45);
      break;
  }
  if (kind === "apron") longSleeve = false;
  return {
    kind,
    base,
    dark: mixHex(base, "#110c1d", 0.34),
    light: mixHex(base, "#fff3df", kind === "royal" ? 0.35 : 0.22),
    line: mixHex(base, "#f3e6cf", 0.4),
    longSleeve,
  };
}

export function straysTorsoPath(full: boolean, bustBottom: number): string {
  if (full) {
    return "M 52 101 C 41 107 42 131 48 144 C 62 149 98 149 112 144 C 118 131 119 107 108 101 Q 80 109 52 101 Z";
  }
  return `M 45 101 C 29 107 21 120 19 ${bustBottom + 6} L 141 ${bustBottom + 6} C 139 120 131 107 115 101 Q 80 109 45 101 Z`;
}

export function SleeveArm({ d, w, cuff, tones, g }: {
  readonly d: string;
  readonly w: number;
  readonly cuff?: [number, number, number];
  readonly tones: Tones;
  readonly g: Garment;
}) {
  return (
    <>
      <path
        d={d}
        fill="none"
        stroke="#120c20"
        strokeOpacity={0.3}
        strokeWidth={w + 1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        transform="translate(1.2 2.6)"
      />
      <path d={d} fill="none" stroke={g.base} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
      <path
        d={d}
        fill="none"
        stroke={g.dark}
        strokeOpacity={0.55}
        strokeWidth={Math.round(w * 0.38 * 10) / 10}
        strokeLinecap="round"
        transform="translate(1.8 1.8)"
      />
      <path
        d={d}
        fill="none"
        stroke={g.light}
        strokeOpacity={0.45}
        strokeWidth={Math.round(w * 0.24 * 10) / 10}
        strokeLinecap="round"
        transform="translate(-1.8 -2)"
      />
      {cuff ? (
        <g transform={`translate(${cuff[0]} ${cuff[1]}) rotate(${cuff[2]})`}>
          <rect
            x={-w * 0.46}
            y={-2.4}
            width={w * 0.92}
            height={4.8}
            rx={2}
            fill={g.dark}
            stroke={tones.ao}
            strokeOpacity={0.2}
            strokeWidth={0.5}
          />
          <path d={`M ${-w * 0.3} -1.8 L ${-w * 0.3} 1.8 M 0 -1.8 L 0 1.8 M ${w * 0.3} -1.8 L ${w * 0.3} 1.8`} stroke={g.line} strokeOpacity={0.35} strokeWidth={0.7} />
        </g>
      ) : null}
    </>
  );
}

export function Mitten({ p, cx, cy, r, tones }: { readonly p: string; readonly cx: number; readonly cy: number; readonly r: number; readonly tones: Tones }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${p}b)`} stroke={tones.deep} strokeOpacity={0.24} strokeWidth={0.8} />
      <ellipse cx={cx - r * 0.28} cy={cy - r * 0.34} rx={r * 0.42} ry={r * 0.22} fill="#ffffff" opacity={0.3} transform={`rotate(-30 ${cx} ${cy})`} />
      <path
        d={`M ${cx - r * 0.25} ${cy + r * 0.42} Q ${cx + r * 0.2} ${cy + r * 0.58} ${cx + r * 0.55} ${cy + r * 0.25}`}
        fill="none"
        stroke={tones.shade}
        strokeOpacity={0.28}
        strokeWidth={0.8}
        strokeLinecap="round"
      />
    </g>
  );
}

function Stitch({ d, g, opacity = 0.45 }: { readonly d: string; readonly g: Garment; readonly opacity?: number }) {
  return <path d={d} fill="none" stroke={g.line} strokeOpacity={opacity} strokeWidth={0.8} strokeDasharray="1.3 1.6" strokeLinecap="round" />;
}

export function WardrobeBody({
  p,
  shape,
  tones,
  g,
  full,
  bustBottom,
  px,
}: {
  readonly p: string;
  readonly shape: MascotShape;
  readonly tones: Tones;
  readonly g: Garment;
  readonly full: boolean;
  readonly bustBottom: number;
  readonly px: number;
}) {
  const torsoD = straysTorsoPath(full, bustBottom);
  const neckD = "M 63 96 L 62 112 Q 80 118 98 112 L 97 96 Z";
  const neckTone = mixHex(tones.base, tones.shade, 0.42);
  const showFine = px >= 34;
  const teeTone = mixHex(tones.base, "#f1eadc", 0.55);
  const apronCol = mixHex(tones.base, "#4b4234", 0.58);
  const apronDark = mixHex(apronCol, "#1a1410", 0.3);

  return (
    <g>
      <path d={torsoD} fill="#0f0a1d" opacity={full ? 0.26 : 0} transform="translate(0 2.5)" />
      <path d={torsoD} fill={g.base} />
      <g clipPath={`url(#${p}torsoClip)`}>
        <path d={torsoD} fill={`url(#${p}t)`} opacity={0.38} />
        <ellipse cx={126} cy={124} rx={24} ry={32} fill={g.dark} opacity={0.42} />
        <ellipse cx={48} cy={112} rx={14} ry={18} fill={g.light} opacity={0.2} />
        {px >= 26 ? <rect x={20} y={96} width={120} height={56} filter={`url(#${p}skin)`} opacity={0.07} style={{ mixBlendMode: "soft-light" }} /> : null}
        <path d="M 47 112 Q 57 116 60 124 M 113 112 Q 103 116 100 124" fill="none" stroke={g.dark} strokeOpacity={0.42} strokeWidth={2.2} strokeLinecap="round" filter={`url(#${p}soft2)`} />
      </g>

      <path d={neckD} fill={neckTone} />
      <path d={neckD} fill={`url(#${p}bounce)`} opacity={0.35} />
      <ellipse cx={80} cy={104} rx={20} ry={5.5} fill={mixHex(tones.ao, neckTone, 0.4)} opacity={0.35} filter={`url(#${p}soft2)`} />

      <g clipPath={`url(#${p}torsoClip)`}>
        {g.kind === "bomber" ? (
          <>
            <path d="M 55 101 Q 80 113 105 101 L 103 108 Q 80 120 57 108 Z" fill={g.dark} />
            <path d="M 58 105 Q 80 116 102 105" fill="none" stroke={g.line} strokeOpacity={0.3} strokeWidth={1} strokeDasharray="0.8 1.2" />
            <path d="M 80 112 L 80 148" stroke="#6e4c1c" strokeWidth={2.4} />
            <path d="M 80 112 L 80 148" stroke="#e3bc62" strokeWidth={1.5} strokeDasharray="1 1.2" />
            <rect x={78.6} y={115} width={2.8} height={4.6} rx={1} fill={`url(#${p}gold)`} stroke="#6e4c1c" strokeWidth={0.4} />
            <Stitch d="M 53 108 Q 47 121 49 135" g={g} />
            <Stitch d="M 107 108 Q 113 121 111 135" g={g} />
            {full ? <rect x={44} y={139} width={72} height={10} fill={g.dark} opacity={0.85} /> : null}
          </>
        ) : null}

        {g.kind === "blazer" ? (
          <>
            <polygon points="66,101 94,101 80,122" fill="#ece6dc" />
            <polygon points="62,100 80,123 71,126 58,106" fill={g.dark} stroke={g.light} strokeOpacity={0.3} strokeWidth={0.7} strokeLinejoin="round" />
            <polygon points="98,100 80,123 89,126 102,106" fill={g.dark} stroke={g.light} strokeOpacity={0.3} strokeWidth={0.7} strokeLinejoin="round" />
            <path d="M 67 101 L 73 108 L 70 110 M 93 101 L 87 108 L 90 110" fill="none" stroke="#d5cdc1" strokeWidth={1} />
            <circle cx={80} cy={128} r={2} fill="#1d1a26" stroke="#554f63" strokeWidth={0.5} />
            <rect x={91} y={116} width={11} height={3.2} rx={0.9} fill={g.dark} stroke={g.light} strokeOpacity={0.25} strokeWidth={0.5} />
            <Stitch d="M 53 106 Q 48 120 50 136" g={g} />
            <Stitch d="M 107 106 Q 112 120 110 136" g={g} />
          </>
        ) : null}

        {g.kind === "hoodie" ? (
          <>
            <path d="M 50 104 Q 80 125 110 104" fill="none" stroke={g.dark} strokeWidth={8} strokeLinecap="round" />
            <path d="M 51 103 Q 80 121 109 103" fill="none" stroke={g.base} strokeWidth={5.5} strokeLinecap="round" />
            <path d="M 54 104 Q 80 119 106 104" fill="none" stroke={g.light} strokeOpacity={0.4} strokeWidth={1.3} strokeLinecap="round" />
            <path d="M 72 113 Q 71 119 71.5 125 M 88 113 Q 89 119 88.5 125" fill="none" stroke="#ede6d8" strokeWidth={1.5} strokeLinecap="round" />
            <rect x={70.3} y={123.5} width={2.4} height={4} rx={0.8} fill="#b5afa4" />
            <rect x={87.3} y={123.5} width={2.4} height={4} rx={0.8} fill="#b5afa4" />
            {full ? (
              <>
                <path d="M 59 130 Q 80 125 101 130" fill="none" stroke={g.dark} strokeWidth={1.6} />
                <Stitch d="M 59 131.5 Q 80 126.5 101 131.5" g={g} />
              </>
            ) : null}
          </>
        ) : null}

        {g.kind === "utility" ? (
          <>
            <path d="M 55 101 Q 80 112 105 101 L 103 109 Q 80 120 57 109 Z" fill={g.dark} stroke={g.line} strokeOpacity={0.22} strokeWidth={0.6} />
            <rect x={78.2} y={110} width={3.6} height={38} fill={g.dark} opacity={0.7} />
            {[116, 126, 136].map((by) => (
              <circle key={by} cx={80} cy={by} r={1.4} fill={`url(#${p}gold)`} stroke="#5d3f12" strokeWidth={0.3} />
            ))}
            <g>
              <rect x={58} y={115} width={15} height={12} rx={1.8} fill={g.base} stroke={g.dark} strokeWidth={1} />
              <path d="M 57.5 115 L 73.5 115 L 72.5 120 L 65.5 122 L 58.5 120 Z" fill={g.dark} stroke={g.light} strokeOpacity={0.2} strokeWidth={0.5} />
              <circle cx={65.5} cy={119.6} r={1.1} fill="#d4a040" />
              <Stitch d="M 59.5 121 L 59.5 125.5 L 71.5 125.5 L 71.5 121" g={g} opacity={0.4} />
              <rect x={87} y={115} width={15} height={12} rx={1.8} fill={g.base} stroke={g.dark} strokeWidth={1} />
              <path d="M 86.5 115 L 102.5 115 L 101.5 120 L 94.5 122 L 87.5 120 Z" fill={g.dark} stroke={g.light} strokeOpacity={0.2} strokeWidth={0.5} />
              <circle cx={94.5} cy={119.6} r={1.1} fill="#d4a040" />
            </g>
          </>
        ) : null}

        {g.kind === "cowl" ? (
          <>
            <path d="M 44 104 Q 80 122 116 102 L 118 112 Q 80 131 42 112 Z" fill={g.dark} />
            <path d="M 42 110 Q 82 130 118 108 L 120 118 Q 80 138 40 120 Z" fill={g.base} stroke={g.light} strokeOpacity={0.2} strokeWidth={0.8} />
            <path d="M 42 119 Q 80 138 120 116 L 120 126 Q 80 146 40 128 Z" fill={g.dark} opacity={0.8} />
            <path d="M 52 110 Q 78 122 104 109 M 50 119 Q 80 131 110 117" fill="none" stroke={g.light} strokeOpacity={0.25} strokeWidth={1.1} />
            <path d="M 80 115 L 85 120 L 80 125 L 75 120 Z" fill={`url(#${p}gold)`} stroke="#6e4812" strokeWidth={0.5} />
            <path d="M 76 119 Q 67 117 60 110" fill="none" stroke="#d4a040" strokeWidth={1} strokeDasharray="1.2 0.9" />
          </>
        ) : null}

        {g.kind === "coat" ? (
          <>
            <polygon points="61,101 80,125 68,129 55,107" fill={g.dark} />
            <polygon points="99,101 80,125 92,129 105,107" fill={g.dark} />
            <path d="M 61 102 L 80 125 L 68 129 M 99 102 L 80 125 L 92 129" fill="none" stroke={`url(#${p}goldLin)`} strokeWidth={1.2} />
            <path d="M 80 123 L 80 148" stroke={g.dark} strokeWidth={2} />
            {[126, 133, 140].map((cy) => (
              <g key={cy}>
                <circle cx={73.5} cy={cy} r={1.55} fill={`url(#${p}gold)`} stroke="#6e4812" strokeWidth={0.35} />
                <circle cx={86.5} cy={cy} r={1.55} fill={`url(#${p}gold)`} stroke="#6e4812" strokeWidth={0.35} />
              </g>
            ))}
          </>
        ) : null}

        {g.kind === "apron" ? (
          <>
            <path d="M 58 101 Q 80 115 102 101" fill="none" stroke={mixHex(teeTone, tones.shade, 0.3)} strokeWidth={2.6} strokeLinecap="round" />
            <path d="M 62 113 L 60 102 L 65 101 L 68 113 Z" fill={apronDark} />
            <path d="M 92 113 L 95 101 L 100 102 L 98 113 Z" fill={apronDark} />
            <rect x={57} y={111} width={46} height={38} rx={4} fill={apronCol} stroke={apronDark} strokeWidth={1.2} />
            <path d="M 60 113.5 L 100 113.5" stroke="#e8dcc4" strokeOpacity={0.45} strokeWidth={0.8} strokeDasharray="1.3 1.4" />
            <rect x={60.5} y={104} width={5} height={5} rx={1} fill="none" stroke={`url(#${p}gold)`} strokeWidth={1.5} />
            <rect x={94.5} y={104} width={5} height={5} rx={1} fill="none" stroke={`url(#${p}gold)`} strokeWidth={1.5} />
            <rect x={68} y={119} width={24} height={12} rx={2} fill={apronDark} fillOpacity={0.3} stroke="#e8dcc4" strokeOpacity={0.4} strokeWidth={0.8} strokeDasharray="1.2 1.3" />
            {shape === "clover" && full ? (
              <g fill={tones.shade} stroke={tones.deep} strokeOpacity={0.3} strokeWidth={0.7}>
                <path d="M 68 118 Q 73 126 78 119 Z" />
                <path d="M 77 119 Q 80 127 83 119 Z" />
                <path d="M 82 119 Q 87 126 92 118 Z" />
              </g>
            ) : null}
          </>
        ) : null}

        {g.kind === "knit" ? (
          <>
            {showFine ? (
              <path
                d="M 46 110 L 46 148 M 51 109 L 51 148 M 56 108 L 56 148 M 61 108 L 61 148 M 66 108 L 66 148 M 71 109 L 71 148 M 76 109 L 76 148 M 81 109 L 81 148 M 86 109 L 86 148 M 91 109 L 91 148 M 96 109 L 96 148 M 101 108 L 101 148 M 106 108 L 106 148 M 111 108 L 111 148 M 116 109 L 116 148"
                stroke={g.dark}
                strokeOpacity={0.2}
                strokeWidth={1}
              />
            ) : null}
            <path d="M 55 102 Q 80 116 105 102" fill="none" stroke={g.dark} strokeWidth={5.5} strokeLinecap="round" />
            <path d="M 56 101 Q 80 114 104 101" fill="none" stroke={g.light} strokeOpacity={0.45} strokeWidth={2} strokeLinecap="round" />
            <path d="M 58 105 L 59 110 M 64 108 L 65 113 M 70 110 L 70 115 M 76 111 L 76 116 M 82 111 L 82 116 M 88 110 L 88 115 M 94 108 L 93 113 M 100 105 L 99 110" stroke={g.dark} strokeWidth={0.8} opacity={0.5} />
            {full ? <rect x={46} y={139} width={68} height={9} fill={g.dark} opacity={0.32} /> : null}
          </>
        ) : null}

        {g.kind === "work" ? (
          <>
            <path d="M 54 101 Q 80 113 106 101 L 104 109 Q 80 121 56 109 Z" fill={g.dark} stroke={g.line} strokeOpacity={0.2} strokeWidth={0.6} />
            <rect x={77.8} y={110} width={4.4} height={38} fill={g.dark} opacity={0.8} />
            <Stitch d="M 76.5 110 L 76.5 146 M 83.5 110 L 83.5 146" g={g} opacity={0.35} />
            <circle cx={80} cy={118} r={1.5} fill="#1a1418" stroke="#6b5c52" strokeWidth={0.5} />
            <circle cx={80} cy={136} r={1.5} fill="#1a1418" stroke="#6b5c52" strokeWidth={0.5} />
            {full || px >= 40 ? (
              <>
                <ellipse cx={64} cy={123} rx={9} ry={7} fill="#ffcf66" opacity={0.28} filter={`url(#${p}soft4)`} />
                <path d="M 64 119 L 65.1 121.9 L 68 123 L 65.1 124.1 L 64 127 L 62.9 124.1 L 60 123 L 62.9 121.9 Z" fill="#ffd97a" opacity={0.82} />
              </>
            ) : null}
          </>
        ) : null}

        {g.kind === "punk" ? (
          <>
            <polygon points="64,101 80,119 70,124 58,107" fill={g.dark} stroke={g.line} strokeOpacity={0.3} strokeWidth={0.7} />
            <polygon points="96,101 80,119 90,124 102,107" fill={g.dark} stroke={g.line} strokeOpacity={0.3} strokeWidth={0.7} />
            <path d="M 80 120 L 80 148" stroke={g.dark} strokeWidth={2.4} />
            <Stitch d="M 77.5 120 L 77.5 146 M 82.5 120 L 82.5 146" g={g} opacity={0.4} />
            <path d="M 52 108 L 74 105 M 106 108 L 86 105" stroke={g.line} strokeOpacity={0.4} strokeWidth={0.8} strokeDasharray="1.4 1.5" />
            <path d="M 93 112 L 94.5 115 L 97.5 115.2 L 95.2 117 L 96 120 L 93 118.2 L 90 120 L 90.8 117 L 88.5 115.2 L 91.5 115 Z" fill={`url(#${p}gold)`} stroke="#6e4812" strokeWidth={0.3} />
            <circle cx={67} cy={118} r={2} fill="#d8d2e6" stroke={g.dark} strokeWidth={0.8} />
          </>
        ) : null}

        {g.kind === "royal" ? (
          <>
            <path d="M 57 102 Q 80 114 103 102 L 101 109 Q 80 121 59 109 Z" fill={g.dark} stroke={`url(#${p}goldLin)`} strokeWidth={1.2} />
            <path d="M 80 112 L 80 148" stroke={`url(#${p}goldLin)`} strokeWidth={1.6} />
            <path d="M 76.8 112 L 76.8 148 M 83.2 112 L 83.2 148" stroke={g.dark} strokeOpacity={0.2} strokeWidth={0.7} />
            <g fill="none" stroke={`url(#${p}gold)`} strokeWidth={1.5}>
              <ellipse cx={77.6} cy={113.5} rx={2.2} ry={1.5} />
              <ellipse cx={82.4} cy={113.5} rx={2.2} ry={1.5} />
            </g>
            <circle cx={80} cy={113.5} r={1.3} fill={`url(#${p}gold)`} />
            {full ? (
              <>
                <path d="M 56 127 L 67 130 L 65 133 L 54 130 Z M 104 127 L 93 130 L 95 133 L 106 130 Z" fill={g.dark} fillOpacity={0.25} stroke={`url(#${p}goldLin)`} strokeWidth={0.8} />
                {showFine ? (
                  <path d="M 52 118 Q 58 124 54 134 M 108 118 Q 102 124 106 134" fill="none" stroke="#d4a040" strokeOpacity={0.3} strokeWidth={0.8} strokeDasharray="1.2 2" />
                ) : null}
              </>
            ) : null}
          </>
        ) : null}

      </g>
    </g>
  );
}

export function Boots({ p }: { readonly p: string }) {
  return (
    <g>
      <ellipse cx={59} cy={162.5} rx={16} ry={4.2} fill="#090712" opacity={0.55} filter={`url(#${p}soft2)`} />
      <ellipse cx={102} cy={162.5} rx={16} ry={4.2} fill="#090712" opacity={0.55} filter={`url(#${p}soft2)`} />
      <g transform="rotate(6 60 152)">
        <rect x={47} y={139} width={26} height={22} rx={10} fill={`url(#${p}boot)`} />
        <path d="M 48 151 Q 60 148 72 151 L 72 154 L 48 154 Z" fill="#1b1c26" opacity={0.5} />
        <rect x={48} y={155} width={24} height={5} rx={2.2} fill="#0d0d14" />
        <path d="M 49.5 155.5 Q 60 159 70.5 155.5" stroke="#5b5d72" strokeWidth={0.8} fill="none" opacity={0.7} strokeDasharray="1 1.4" />
        <path d="M 55 141 L 60 144 L 55 147 L 60 150 M 62 141 L 57 144 L 62 147 L 57 150" fill="none" stroke="#9b93a6" strokeOpacity={0.45} strokeWidth={0.75} strokeLinecap="round" />
        <ellipse cx={56} cy={145.5} rx={5.5} ry={2} fill="#ffffff" opacity={0.18} />
      </g>
      <g transform="rotate(-6 100 152)">
        <rect x={87} y={139} width={26} height={22} rx={10} fill={`url(#${p}boot)`} />
        <path d="M 88 151 Q 100 148 112 151 L 112 154 L 88 154 Z" fill="#1b1c26" opacity={0.5} />
        <rect x={88} y={155} width={24} height={5} rx={2.2} fill="#0d0d14" />
        <path d="M 89.5 155.5 Q 100 159 110.5 155.5" stroke="#5b5d72" strokeWidth={0.8} fill="none" opacity={0.7} strokeDasharray="1 1.4" />
        <path d="M 95 141 L 100 144 L 95 147 L 100 150 M 102 141 L 97 144 L 102 147 L 97 150" fill="none" stroke="#9b93a6" strokeOpacity={0.45} strokeWidth={0.75} strokeLinecap="round" />
        <ellipse cx={95.5} cy={145.5} rx={5.5} ry={2} fill="#ffffff" opacity={0.18} />
      </g>
    </g>
  );
}
