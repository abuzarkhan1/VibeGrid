import { pixelPath } from "../../../shared/lib/pixelPath";

const GRID_W = 22;

const BUBBLES = [
  "..###########.........",
  ".##.........##........",
  ".#...........#........",
  ".#...#.#.#...#........",
  ".#...........#........",
  ".##.........##........",
  "..##########..........",
  "..##.........#######..",
  "..#.........##.....##.",
  "............#.......#.",
  "............#.#.#.#.#.",
  "............#.......#.",
  "............##.....##.",
  ".............#######..",
  "..................##..",
  "...................#..",
];

const GLOW = [
  "#.............#.......",
  "......................",
  "......................",
  "#.............#.......",
  "......................",
  "......................",
  "#.....................",
  "...........#.........#",
  "......................",
  "......................",
  "...........#.........#",
  "......................",
  "......................",
  ".....................#",
  "......................",
  "......................",
];

const BUBBLES_PATH = pixelPath(BUBBLES);
const GLOW_PATH = pixelPath(GLOW);

export function DiscussionEmpty({ message }: { message: string }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 px-6 py-10 text-center">
      <svg
        aria-hidden
        viewBox={`0 0 ${GRID_W} ${BUBBLES.length}`}
        shapeRendering="crispEdges"
        className="w-24 text-content/25"
        fill="currentColor"
      >
        <path d={GLOW_PATH} opacity={0.4} />
        <path d={BUBBLES_PATH} />
      </svg>
      <p className="text-[13px] leading-relaxed text-content-muted">{message}</p>
    </div>
  );
}
