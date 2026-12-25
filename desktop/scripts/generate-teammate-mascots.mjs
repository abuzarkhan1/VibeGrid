import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const SHAPES = [
  "vibegrid",
  "circle",
  "square",
  "pill",
  "triangle",
  "hexagon",
  "gem",
  "clover",
  "star",
  "drop",
  "heart",
];

const TONES = [
  { key: "blue", tone: "#2f86f6" },
  { key: "orange", tone: "#ff7a1f" },
  { key: "green", tone: "#34b872" },
  { key: "purple", tone: "#8f63f4" },
  { key: "red", tone: "#ea5257" },
  { key: "teal", tone: "#1aaaa8" },
  { key: "yellow", tone: "#d69e0c" },
  { key: "gray", tone: "#8c8c95" },
];

const MAIN_TONES = [
  { key: "ink", tone: "#2b2a30" },
  { key: "paper", tone: "#f6f3ee" },
];

const SIZES = [96, 256];
const FIGURE_SCALE = 0.95;
const FIGURE_DROP = 2;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const kit = path.join(root, "src/features/teammates/kit");
const outDir = path.join(kit, "mascots");

const round = (n) => Math.round(n * 100) / 100;

function eyeEllipse(eyePath) {
  const numbers = (eyePath.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0);
  const ys = numbers.filter((_, i) => i % 2 === 1);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  return {
    cx: round((minX + maxX) / 2),
    cy: round((minY + maxY) / 2),
    rx: round((maxX - minX) / 2),
    ry: round((maxY - minY) / 2),
  };
}

async function main() {
  const outlines = JSON.parse(
    await readFile(path.join(scriptDir, "teammate-mascots/outlines.json"), "utf8"),
  );
  const renderer = await readFile(path.join(scriptDir, "teammate-mascots/renderer.js"), "utf8");

  const jobs = [];
  for (const shape of SHAPES) {
    const tones = [...TONES, ...(shape === "vibegrid" ? MAIN_TONES : [])];
    for (const { key, tone } of tones) {
      for (const size of SIZES) {
        jobs.push({ file: `${shape}-${key}-${size}.webp`, shape, tone, size });
      }
    }
  }

  const browser = await chromium.launch({
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => console.error("pageerror:", error));
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.evaluate(
      (data) => {
        Object.assign(window, data);
      },
      { OUTLINES: outlines, FIGURE: { scale: FIGURE_SCALE, drop: FIGURE_DROP } },
    );
    await page.addScriptTag({ content: renderer });

    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    let bytes = 0;
    for (const job of jobs) {
      const url = await page.evaluate(
        (input) => window.bakeMascot(input),
        { shape: job.shape, tone: job.tone, size: job.size },
      );
      if (typeof url !== "string" || !url.startsWith("data:image/webp")) {
        throw new Error(`bake failed for ${job.file}: ${String(url).slice(0, 40)}`);
      }
      const data = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
      bytes += data.length;
      await writeFile(path.join(outDir, job.file), data);
    }
    const written = (await readdir(outDir)).length;
    console.log(`${written} mascot images, ${Math.round(bytes / 1024)} KB`);
  } finally {
    await browser.close();
  }

  const faces = Object.fromEntries(
    SHAPES.map((shape) => {
      const outline = outlines[shape];
      return [
        shape,
        {
          fit: outline.fit,
          eyes: outline.eyes.map((eye) => {
            const { cx, cy, rx, ry } = eyeEllipse(eye.path);
            return { x: eye.at[0], y: eye.at[1], turn: eye.turn, cx, cy, rx, ry };
          }),
        },
      ];
    }),
  );
  await writeFile(
    path.join(kit, "mascotFaces.generated.ts"),
    `import type { MascotShape } from "../model/types";

export const FIGURE_SCALE = ${FIGURE_SCALE};
export const FIGURE_DROP = ${FIGURE_DROP};

export type MascotEye = { x: number; y: number; turn: number; cx: number; cy: number; rx: number; ry: number };

export const MASCOT_FACES: Record<MascotShape, { fit: number; eyes: readonly [MascotEye, MascotEye] }> = ${JSON.stringify(faces, null, 2)};
`,
  );
}

await main();
