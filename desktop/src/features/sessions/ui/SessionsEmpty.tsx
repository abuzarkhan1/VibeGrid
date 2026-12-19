import { pixelPath } from "../../../shared/lib/pixelPath";

const GRID_W = 16;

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

export function SessionsEmpty({ message }: { message: string }) {
  return (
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
