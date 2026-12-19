import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DESKTOP_ROOT = path.resolve(SCRIPT_DIR, "..");
const require = createRequire(path.join(DEFAULT_DESKTOP_ROOT, "package.json"));
const ts = require("typescript");

export const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "target",
  "build",
  "vendor",
  "test-results",
  ".git",
  "__pycache__",
  "gen",
  "binaries",
  "icons",
]);

export const LINTED_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".rs",
  ".css",
  ".html",
  ".sh",
  ".py",
  ".ps1",
]);

const DIRECTIVE_RE =
  /^(?:\/\/\/\s*<reference\b|\/\/\s*@ts-(?:expect-error|ignore|nocheck|check)\b|\/\/\s*@vitest-environment\b|\/\/\s*@vite-ignore\b|\/\/\s*eslint-(?:disable|enable)|\/\/\s*prettier-ignore\b|\/\/\s*v8 ignore\b|\/\/\s*c8 ignore\b|\/\/\s*istanbul ignore\b|\/\/\s*biome-ignore\b|\/\/\s*oxlint-disable\b|\/\*\s*(?:@vite-ignore|eslint-|prettier-ignore|v8 ignore|c8 ignore|istanbul ignore|@__PURE__)|#\s*(?:shellcheck\s+disable=|type:\s*ignore|noqa\b|pylint:|fmt:\s*(?:off|on)))/i;

const SAFETY_RE = /^\/\/\s*SAFETY:/i;

const LICENSE_RE =
  /(?:SPDX-License-Identifier|Copyright\s+(?:\(c\)|©|\d{4})|Licensed under|Permission is hereby granted)/i;

const EXTERNAL_PREFIX_RE =
  /^(?:\/\/|\/\*|#|<!--)\s*EXTERNAL\(([A-Za-z0-9@._/+ -]{2,40})\):\s*([\s\S]*)/;

const BANNED_MARKER_RE = /\b(?:TODO|FIXME|HACK|XXX)\s*[:(]/i;

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function posToLine(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function scanTsComments(text, filename) {
  const scriptKind = filename.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : filename.endsWith(".ts")
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, scriptKind);
  const starts = buildLineStarts(text);
  const seen = new Set();
  const comments = [];

  function addRanges(ranges) {
    if (!ranges) return;
    for (const r of ranges) {
      const key = `${r.pos}:${r.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      comments.push({
        start: r.pos,
        end: r.end,
        startLine: posToLine(starts, r.pos),
        endLine: posToLine(starts, Math.max(r.pos, r.end - 1)),
        kind: r.kind === ts.SyntaxKind.SingleLineCommentTrivia ? "line" : "block",
        raw: text.slice(r.pos, r.end),
      });
    }
  }

  function visitAll(node) {
    addRanges(ts.getLeadingCommentRanges(text, node.pos));
    addRanges(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) {
      visitAll(child);
    }
  }
  visitAll(sf);
  comments.sort((a, b) => a.start - b.start);
  return comments;
}

function scanRustComments(text) {
  const comments = [];
  const starts = buildLineStarts(text);
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];

    if (
      (ch === "r" || ((ch === "b" || ch === "c") && next === "r")) &&
      (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1]))
    ) {
      let j = ch === "r" ? i + 1 : i + 2;
      let hashes = 0;
      while (j < n && text[j] === "#") {
        hashes++;
        j++;
      }
      if (j < n && text[j] === '"') {
        j++;
        const close = '"' + "#".repeat(hashes);
        const idx = text.indexOf(close, j);
        i = idx === -1 ? n : idx + close.length;
        continue;
      }
    }

    if (ch === '"') {
      i++;
      while (i < n) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === '"') {
          i++;
          break;
        } else i++;
      }
      continue;
    }

    if (ch === "'") {
      if (text[i + 1] === "\\") {
        i += 3;
        while (i < n && text[i] !== "'") i++;
        if (i < n) i++;
        continue;
      }
      const cp = text.codePointAt(i + 1);
      const step = cp !== undefined && cp > 0xffff ? 2 : 1;
      if (i + 1 + step < n && text[i + 1 + step] === "'") {
        i += 2 + step;
        continue;
      }
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < n && text[i] !== "\n") i++;
      const end = i;
      comments.push({
        start,
        end,
        startLine: posToLine(starts, start),
        endLine: posToLine(starts, Math.max(start, end - 1)),
        kind: "line",
        raw: text.slice(start, end),
      });
      continue;
    }

    if (ch === "/" && next === "*") {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      const end = i;
      comments.push({
        start,
        end,
        startLine: posToLine(starts, start),
        endLine: posToLine(starts, Math.max(start, end - 1)),
        kind: "block",
        raw: text.slice(start, end),
      });
      continue;
    }

    i++;
  }
  return comments;
}

function scanCssComments(text) {
  const comments = [];
  const starts = buildLineStarts(text);
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      while (i < n) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === q) {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const start = i;
      const idx = text.indexOf("*/", i + 2);
      const end = idx === -1 ? n : idx + 2;
      comments.push({
        start,
        end,
        startLine: posToLine(starts, start),
        endLine: posToLine(starts, Math.max(start, end - 1)),
        kind: "block",
        raw: text.slice(start, end),
      });
      i = end;
      continue;
    }
    i++;
  }
  return comments;
}

function scanHtmlComments(text) {
  const comments = [];
  const starts = buildLineStarts(text);
  let i = 0;
  while (i < text.length) {
    const idx = text.indexOf("<!--", i);
    if (idx === -1) break;
    const endIdx = text.indexOf("-->", idx + 4);
    const end = endIdx === -1 ? text.length : endIdx + 3;
    comments.push({
      start: idx,
      end,
      startLine: posToLine(starts, idx),
      endLine: posToLine(starts, Math.max(idx, end - 1)),
      kind: "block",
      raw: text.slice(idx, end),
    });
    i = end;
  }
  return comments;
}

function scanHashComments(text) {
  const comments = [];
  const lines = text.split("\n");
  let offset = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trimStart();
    if (trimmed.startsWith("#") && !trimmed.startsWith("#!")) {
      const start = offset + (line.length - trimmed.length);
      const end = offset + line.length;
      comments.push({
        start,
        end,
        startLine: idx + 1,
        endLine: idx + 1,
        kind: "line",
        raw: trimmed,
      });
    }
    offset += line.length + 1;
  }
  return comments;
}

function isSingleDirective(c) {
  return DIRECTIVE_RE.test(c.raw.trim());
}

function isSafetyStart(c) {
  return SAFETY_RE.test(c.raw.trim());
}

function groupComments(comments, text) {
  const groups = [];
  for (const c of comments) {
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.kind === "line" &&
      c.kind === "line" &&
      c.startLine === prev.endLine + 1 &&
      !isSingleDirective(prev) &&
      !isSingleDirective(c) &&
      !isSafetyStart(c)
    ) {
      const between = text.slice(prev.end, c.start);
      const prevPrefix = prev.lines[0].match(/^(\/\/\/|\/\/!|\/\/|#)/)?.[1];
      const curPrefix = c.raw.match(/^(\/\/\/|\/\/!|\/\/|#)/)?.[1];
      if (/^\r?\n[ \t]*$/.test(between) && prevPrefix === curPrefix) {
        prev.end = c.end;
        prev.endLine = c.endLine;
        prev.lines.push(c.raw);
        prev.raw += between + c.raw;
        continue;
      }
    }
    groups.push({ ...c, lines: [c.raw] });
  }
  return groups;
}

function validateCommentGroup(group, ext) {
  const first = group.lines[0].trim();
  if (isSingleDirective(group)) return null;
  if (ext === ".rs" && isSafetyStart(group)) return null;
  if (LICENSE_RE.test(group.raw)) return null;

  if (ext === ".rs" && (first.startsWith("///") || first.startsWith("//!"))) {
    return "Rust doc comments are disallowed unless they are compiler directives; delete or use `// EXTERNAL(<source>): <reason>` for external constraints.";
  }

  const extMatch = EXTERNAL_PREFIX_RE.exec(first);
  if (!extMatch) {
    return "Disallowed comment. Delete it, fix the code instead (better API, stronger type, or lint rule), or prefix external constraints with `EXTERNAL(<source>): <reason>`.";
  }

  const restLines = [extMatch[2], ...group.lines.slice(1).map((l) => l.replace(/^(?:\/\/|#|\s*\*)\s?/, ""))];
  const body = restLines
    .join(" ")
    .replace(/\*\/$/, "")
    .replace(/-->$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (body.length < 10) {
    return "EXTERNAL comment must include a concrete explanation of the external constraint.";
  }
  if (BANNED_MARKER_RE.test(body)) {
    return "EXTERNAL comments must not contain TODO/FIXME/HACK/XXX markers.";
  }
  return null;
}

export function lintFileContent(relPath, text) {
  const ext = path.extname(relPath);
  if (!LINTED_EXTS.has(ext)) return [];

  let rawComments = [];
  if ([".ts", ".tsx", ".js", ".mjs", ".cjs"].includes(ext)) {
    rawComments = scanTsComments(text, relPath);
  } else if (ext === ".rs") {
    rawComments = scanRustComments(text);
  } else if (ext === ".css") {
    rawComments = scanCssComments(text);
  } else if (ext === ".html") {
    rawComments = scanHtmlComments(text);
  } else {
    rawComments = scanHashComments(text);
  }

  if (rawComments.length === 0) return [];
  const groups = groupComments(rawComments, text);
  const violations = [];
  for (const g of groups) {
    const error = validateCommentGroup(g, ext);
    if (error) {
      violations.push({
        file: relPath,
        line: g.startLine,
        message: error,
        snippet: g.lines[0].trim().slice(0, 100),
      });
    }
  }
  return violations;
}

export function lintDesktop(rootDir = DEFAULT_DESKTOP_ROOT) {
  const violations = [];
  let scannedFiles = 0;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const ext = path.extname(entry.name);
        if (!LINTED_EXTS.has(ext)) continue;
        scannedFiles++;
        const rel = path.relative(rootDir, full).replaceAll("\\", "/");
        const text = fs.readFileSync(full, "utf8");
        violations.push(...lintFileContent(rel, text));
      }
    }
  }

  walk(rootDir);
  return { scannedFiles, violations };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const { scannedFiles, violations } = lintDesktop();
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`${v.file}:${v.line}: ${v.message}\n  ${v.snippet}`);
    }
    console.error(`\nFound ${violations.length} disallowed comment(s) across ${scannedFiles} files.`);
    process.exit(1);
  }
  console.log(`Comment lint passed across ${scannedFiles} files.`);
}
