import type { GridArcade } from "./gridArcade";
import { createPacmanArcade } from "./pacmanArcade";
import { createSnakeArcade } from "./snakeArcade";

export const SLIDE_HOLD_MS = 16_000;

export type GridGame = {
  id: string;
  label: string;
  playLabel: string;
  idleDim: number;
  lives: boolean;
  create: () => GridArcade;
};

export const GRID_GAMES: readonly GridGame[] = [
  {
    id: "pacman",
    label: "pac-man",
    playLabel: "Pac-man. Arrow keys or WASD to move. Escape to release.",
    idleDim: 0.2,
    lives: true,
    create: createPacmanArcade,
  },
  {
    id: "snake",
    label: "snake",
    playLabel: "Snake. Arrow keys or WASD to move. Escape to release.",
    idleDim: 0.65,
    lives: false,
    create: createSnakeArcade,
  },
];

export function stepSlider(
  index: number,
  dir: 1 | -1,
  count: number,
): { index: number; dir: 1 | -1 } {
  if (count <= 1) return { index: 0, dir: 1 };
  const next = index + dir;
  if (next >= count) return { index: count - 2, dir: -1 };
  if (next < 0) return { index: 1, dir: 1 };
  return { index: next, dir };
}
