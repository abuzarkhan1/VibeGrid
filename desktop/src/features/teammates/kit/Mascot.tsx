import { useEffect, useRef, type CSSProperties } from "react";

import type { MascotShape, TeammateKind } from "../model/types";
import {
  SOVEREIGN_BISQUE,
  STRAYS_FORMS,
  isMascotShape,
  normalizeHexColor,
  straysFramingForPx,
} from "./mascotAvatars";
import { registerMascotTracking } from "./mascotTracking";
import type { MascotMood } from "./mood";
import { StraysFigure } from "./straysFigure";
import { useReducedMotion } from "./useReducedMotion";

export type MascotSize = "tile" | "row" | "pill" | "card" | number;
export type { MascotMood } from "./mood";

const SLOT_PX: Record<Exclude<MascotSize, number>, number> = {
  tile: 62,
  row: 44,
  pill: 22,
  card: 18,
};

const MIN_MOVING_PX = 32;

function frame(size: MascotSize): { className: string; style?: CSSProperties; px: number } {
  return typeof size === "number"
    ? { className: "tm-mascot", style: { width: size, height: size }, px: size }
    : { className: `tm-mascot tm-mascot--${size}`, px: SLOT_PX[size] };
}

export function mascotPhase(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619);
  }
  return ((hash >>> 0) % 8000) / 1000;
}

export function Mascot({
  shape,
  color,
  size,
  mood = "idle",
  seed,
  still = false,
  kind,
  main,
}: {
  readonly shape: MascotShape;
  readonly color: string;
  readonly size: MascotSize;
  readonly mood?: MascotMood | undefined;
  readonly seed?: string | undefined;
  readonly still?: boolean | undefined;
  readonly kind?: TeammateKind | undefined;
  readonly main?: boolean | undefined;
}) {
  const box = frame(size);
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const known: MascotShape = isMascotShape(shape) ? shape : "circle";
  const phase = mascotPhase(seed ?? `${known}/${color}`);
  const alive = !still && box.px >= MIN_MOVING_PX;
  const isMain = main ?? (kind ? kind === "main" : known === "vibegrid");
  const bodyShape: MascotShape = isMain ? "vibegrid" : known;
  const hex = isMain ? SOVEREIGN_BISQUE : normalizeHexColor(color);
  const framing = straysFramingForPx(box.px);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !alive || reduced) return;
    return registerMascotTracking(el);
  }, [alive, reduced, mood]);

  const style = {
    ...box.style,
    "--tm-mate-phase": `${-phase.toFixed(2)}s`,
    "--tm-blink-delay": `${-(phase % 4.4).toFixed(2)}s`,
  } as CSSProperties;

  return (
    <span
      ref={rootRef}
      className={`${box.className} tm-mate${alive ? " tm-mate--alive" : ""}${isMain ? " tm-mate--main" : ""}`}
      data-mood={mood}
      data-shape={known}
      data-sculpt={bodyShape}
      data-figure={STRAYS_FORMS[bodyShape].name}
      data-framing={framing}
      style={style}
      aria-hidden
    >
      <span className="tm-mate__body">
        <span className="tm-mate__bob">
          <StraysFigure shape={bodyShape} hex={hex} mood={mood} framing={framing} px={box.px} />
        </span>
      </span>
    </span>
  );
}
