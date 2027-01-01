import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve(import.meta.dirname, "../dist");

const canvasIncluded = process.env.VIBEGRID_INCLUDE_CANVAS !== "0";

const REQUIRED_FILES = ["index.html", "quick-composer.html", "vibe-chat.html"];

const FORBIDDEN_FILE =
  /(?:^|\/)(?:canvas|designCommand|designSkill)|canvasRender/i;

const FORBIDDEN_MARKERS = [
  "vibegrid_canvas",
  "vibegridcanvas",
  "canvas-render-worker",
  "canvas_guide",
  "canvas_put_view",
  "canvas_edit_layers",
  "canvas_bridge_start",
  "canvas_bridge_stop",
  "canvas_mcp_server",
  "canvas_set_qa_strict",
  "canvas_register_session",
  "Design Canvas",
  "vibegrid.canvasEnabled",
  "vibegrid.canvasQaStrict",
  "vibegrid:canvas",
  "VIBEGRID_CANVAS",
  "DESIGN_TURN_DIRECTIVE",
  "canvasMcpServer",
  "canvasRegisterSession",
];

const SCANNED_EXTENSIONS = new Set([".html", ".js", ".mjs", ".css", ".json"]);

function stripChangelog(text) {
  const anchor = "# VibeGrid Desktop changelog";
  const index = text.indexOf(anchor);
  if (index === -1) return text;
  const start = text.lastIndexOf("`", index);
  if (start === -1) return text;
  let end = start + 1;
  while (end < text.length) {
    if (text[end] === "\\") {
      end += 2;
      continue;
    }
    if (text[end] === "`") break;
    end += 1;
  }
  if (end >= text.length) return text;
  return text.slice(0, start) + text.slice(end + 1);
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(absolute);
    return [absolute];
  });
}

if (!fs.existsSync(DIST)) {
  console.error(
    "verify-release-bundle: dist/ is missing; run `npm run build:web` first.",
  );
  process.exit(1);
}

const problems = [];
const files = walk(DIST);

if (canvasIncluded) {
  const scripts = files.filter((file) => file.endsWith(".js"));
  const missing = [
    !fs.existsSync(path.join(DIST, "canvas-render-worker.html")) &&
      "canvas-render-worker.html",
    !scripts.some((file) =>
      fs.readFileSync(file, "utf8").includes("vibegrid.canvasEnabled"),
    ) && "the Design Canvas setting",
  ].filter(Boolean);
  if (missing.length > 0) {
    console.error(
      `verify-release-bundle: Design Canvas should ship but the bundle is missing ${missing.join(" and ")}.`,
    );
    process.exit(1);
  }
  console.log("verify-release-bundle: ok — Design Canvas is in the bundle.");
  process.exit(0);
}

for (const required of REQUIRED_FILES) {
  if (!fs.existsSync(path.join(DIST, required))) {
    problems.push(`missing entry ${required}`);
  }
}

let scanned = 0;
for (const file of files) {
  const relative = path.relative(DIST, file).split(path.sep).join("/");
  if (FORBIDDEN_FILE.test(relative)) {
    problems.push(`forbidden Canvas file emitted: ${relative}`);
    continue;
  }
  if (!SCANNED_EXTENSIONS.has(path.extname(file))) continue;
  const text = stripChangelog(fs.readFileSync(file, "utf8"));
  scanned += 1;
  for (const marker of FORBIDDEN_MARKERS) {
    const index = text.indexOf(marker);
    if (index === -1) continue;
    const snippet = text
      .slice(Math.max(0, index - 40), index + marker.length + 40)
      .replace(/\s+/g, " ");
    problems.push(`"${marker}" found in ${relative}: …${snippet}…`);
  }
}

if (problems.length > 0) {
  console.error("verify-release-bundle: release bundle exposes Design Canvas:");
  for (const problem of [...new Set(problems)]) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(
  `verify-release-bundle: ok — ${files.length} files (${scanned} scanned), no Design Canvas assets or markers.`,
);
