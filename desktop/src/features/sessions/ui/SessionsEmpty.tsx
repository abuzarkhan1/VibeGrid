import { pixelPath } from "../../../shared/lib/pixelPath";

const GRID_W = 16;

/**
 * A terminal at a prompt, in the same '#'/'.' pixel convention as the empty
 * states' art. `glow` is a sparse scatter drawn dimmer than the sprite so the
 * shape dissolves at its edges instead of ending on a hard rectangle.
 */
const TERMINAL = [
  "..############..",
  ".##..........##.",
  ".#............#.",
  ".#..#.........#.",
  ".#...#...###..#.",
  ".#..#....###..#.",
  ".#............#.",
  ".#............#.",
  ".##..........##.",
  "..############..",
  "......####......",
  "....########....",
];

const GLOW = [
  "#.#..........#.#",
  "................",
  "#..............#",
  "................",
  "................",
  "................",
  "................",
  "#..............#",
  "................",
  "#.#..........#.#",
  "................",
  "..#..........#..",
];

const TERMINAL_PATH = pixelPath(TERMINAL);
const GLOW_PATH = pixelPath(GLOW);

/** Empty state for a project that has no sessions yet. */
export function SessionsEmpty({ message }: { message: string }) {
  return (
    // `min-h-full` rather than `h-full` so a short window scrolls instead of
    // clipping the artwork.
    <div className="flex min-h-full flex-col items-center justify-center gap-5 px-6 py-10 text-center">
      <p className="text-[13px] leading-relaxed text-content-muted">{message}</p>
      <svg
        aria-hidden
        viewBox={`0 0 ${GRID_W} ${TERMINAL.length}`}
        shapeRendering="crispEdges"
        className="w-24 text-content/25"
        fill="currentColor"
      >
        <path d={GLOW_PATH} opacity={0.4} />
        <path d={TERMINAL_PATH} />
      </svg>
    </div>
  );
}
