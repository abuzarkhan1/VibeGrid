import type { HarnessId } from "../../sessions/model/session";

export const ARCADE_MODES = ["low", "mid", "hard"] as const;
export type ArcadeMode = (typeof ARCADE_MODES)[number];

export type SpeechBubble = {
  text: string;
  x: number;
  y: number;
  alpha: number;
};

export type LogoPickup = {
  harness: HarnessId;
  x: number;
  y: number;
  cells: number;
  alpha: number;
};

export type ArcadeSprite = {
  kind: "pacman" | "ghost";
  cx: number;
  cy: number;
  size: number;
  dx: number;
  dy: number;
  alpha: number;
  mouth: number;
  eyes?: boolean;
};

export type GridArcade = {
  resize(nextCols: number, nextRows: number): void;
  takeControl(): void;
  releaseControl(): void;
  steer(x: number, y: number): void;
  setMode(next: ArcadeMode): void;
  mode(): ArcadeMode;
  controlled(): boolean;
  score(): number;
  lives(): number;
  gameOver(): boolean;
  step(dt: number): void;
  speechBubble(): SpeechBubble | null;
  logoPickup(): LogoPickup | null;
  sprites(): ArcadeSprite[];
  fade(): number;
  stamp(out: Float32Array, stampCols: number, stampRows: number): void;
};
