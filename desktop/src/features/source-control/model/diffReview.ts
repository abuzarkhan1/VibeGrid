import {
  extractJsonObject,
  limitSection,
  stringField,
} from "../../../shared/lib/jsonText";
import {
  formatDiffComment,
  formatLocatedComment,
  type DiffCommentTarget,
} from "./diffComment";
import { buildUnifiedFile, type UnifiedLine } from "./unifiedDiff";

export type DiffReviewSeverity = "bug" | "test" | "nit";

export type DiffReviewFinding = {
  path: string;
  line: number | null;
  side: "new" | "old";
  severity: DiffReviewSeverity;
  title: string;
  body: string;
  /** Source line at the finding location, filled from the reviewed diff. */
  lineText?: string;
};

export type DiffReview = {
  summary: string;
  findings: DiffReviewFinding[];
};

export type DiffReviewContext = {
  branch: string | null;
  summary: string;
  patch: string;
};

/** A reviewed file's contents before and after the working-tree changes. */
export type ReviewFileContext = {
  relative: string;
  original: string;
  current: string;
};

const MAX_FINDINGS = 40;
const SUMMARY_LIMIT = 8_000;
const PATCH_LIMIT = 60_000;

export function buildDiffReviewPrompt(context: DiffReviewContext): string {
  return [
    "You review uncommitted working-tree changes for bugs and missing tests.",
    "Return a JSON object with keys: summary, findings.",
    "Do not call tools. Reply with JSON only.",
    "Rules:",
    "- summary: 1-3 sentences on what changed and the overall risk",
    "- findings: array of concrete problems; use an empty array when nothing is wrong",
    "- each finding has keys: path, line, side, severity, title, body",
    "- path must match a changed file path from the diff, relative to the repository root",
    "- line must be the line number in the changed file (new file, or old file when side is 'old')",
    "- side is 'new' for added or context lines and 'old' for removed lines",
    "- severity is one of: bug, test, nit",
    "- title is a short imperative headline; body explains the problem and suggested fix",
    "- only report issues introduced or exposed by these changes",
    "- report missing tests for changed behavior with severity 'test'",
    "",
    `Branch: ${context.branch ?? "(detached)"}`,
    "",
    "Changed files:",
    limitSection(context.summary, SUMMARY_LIMIT),
    "",
    "Working-tree diff:",
    limitSection(context.patch, PATCH_LIMIT),
  ].join("\n");
}

/** Serialise one file's before/after text into a unified-style diff block. */
export function buildFilePatchText(
  relative: string,
  original: string,
  current: string,
): string {
  const diff = buildUnifiedFile(original, current);
  if (diff.additions === 0 && diff.deletions === 0) return "";
  const out = [`--- a/${relative}`, `+++ b/${relative}`];
  for (const block of diff.blocks) {
    if (block.kind !== "hunk") continue;
    const oldNumbers = block.lines
      .map((line) => line.oldNumber)
      .filter((number): number is number => number != null);
    const newNumbers = block.lines
      .map((line) => line.newNumber)
      .filter((number): number is number => number != null);
    const oldCount = block.lines.filter((line) => line.kind !== "add").length;
    const newCount = block.lines.filter((line) => line.kind !== "del").length;
    const oldStart = oldNumbers[0] ?? newNumbers[0] ?? 1;
    const newStart = newNumbers[0] ?? oldNumbers[0] ?? 1;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const line of block.lines) {
      const marker =
        line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
      out.push(`${marker}${line.text}`);
    }
  }
  return out.join("\n");
}

export function parseDiffReview(raw: string): DiffReview | null {
  const rec = parseReviewObject(raw);
  if (!rec) return null;
  const summary = stringField(rec, "summary").trim();
  const rawFindings = Array.isArray(rec.findings) ? rec.findings : [];
  const findings: DiffReviewFinding[] = [];
  for (const item of rawFindings) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const finding = parseFinding(item as Record<string, unknown>);
    if (finding) findings.push(finding);
    if (findings.length >= MAX_FINDINGS) break;
  }
  if (!summary && findings.length === 0) return null;
  return { summary, findings };
}

/** Scan past any prose the model wrote before its review object. */
function parseReviewObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  let searchFrom = 0;
  let fallback: Record<string, unknown> | null = null;
  while (searchFrom < trimmed.length) {
    const start = trimmed.indexOf("{", searchFrom);
    if (start < 0) break;
    const json = extractJsonObject(trimmed.slice(start));
    if (!json) break;
    searchFrom = start + 1;
    try {
      const parsed: unknown = JSON.parse(json);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        continue;
      }
      const rec = parsed as Record<string, unknown>;
      if (Array.isArray(rec.findings) || typeof rec.summary === "string") {
        return rec;
      }
      fallback ??= rec;
    } catch {
      // Keep scanning when prose contains an unrelated brace.
    }
  }
  return fallback;
}

function parseFinding(rec: Record<string, unknown>): DiffReviewFinding | null {
  const path = cleanReviewPath(stringField(rec, "path") || stringField(rec, "file"));
  const body = (
    stringField(rec, "body") ||
    stringField(rec, "message") ||
    stringField(rec, "detail")
  ).trim();
  const rawTitle = stringField(rec, "title").trim();
  const title = (rawTitle || firstLine(body)).replace(/\s+/g, " ").trim();
  if (!path || !title) return null;
  const side = stringField(rec, "side").trim().toLowerCase() === "old" ? "old" : "new";
  return {
    path,
    line: positiveInteger(rec.line),
    side,
    severity: reviewSeverity(stringField(rec, "severity")),
    title: title.slice(0, 160),
    body: body && body !== title ? body.slice(0, 2000) : "",
  };
}

function cleanReviewPath(raw: string): string {
  return raw
    .trim()
    .replace(/^[`'"]+|[`'"]+$/g, "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
}

function firstLine(value: string): string {
  return value.split(/\r?\n/g)[0] ?? "";
}

function positiveInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return parsed > 0 ? parsed : null;
  }
  return null;
}

export function reviewSeverity(raw: string): DiffReviewSeverity {
  const value = raw.trim().toLowerCase();
  if (["test", "tests", "testing", "missing-test", "missing_tests"].includes(value)) {
    return "test";
  }
  if (["nit", "nits", "style", "suggestion", "minor", "info"].includes(value)) {
    return "nit";
  }
  return "bug";
}

/** Match a model-supplied path to one of the reviewed files. */
export function resolveReviewPath(
  path: string,
  known: readonly string[],
): string | null {
  const cleaned = cleanReviewPath(path);
  if (known.includes(cleaned)) return cleaned;
  const withoutPrefix = cleaned.replace(/^[ab]\//, "");
  if (withoutPrefix !== cleaned && known.includes(withoutPrefix)) {
    return withoutPrefix;
  }
  const suffix = known.find(
    (file) =>
      cleaned.endsWith(`/${file}`) || file.endsWith(`/${cleaned}`),
  );
  return suffix ?? null;
}

/** Attach resolved paths and source line text to model findings. */
export function enrichDiffReview(
  review: DiffReview,
  files: readonly ReviewFileContext[],
): DiffReview {
  if (files.length === 0) return review;
  const known = files.map((file) => file.relative);
  const byRelative = new Map(files.map((file) => [file.relative, file]));
  return {
    ...review,
    findings: review.findings.map((finding) => {
      const resolved = resolveReviewPath(finding.path, known);
      if (!resolved) return finding;
      const file = byRelative.get(resolved);
      const lineText = file ? lineTextAt(finding, file) : undefined;
      return {
        ...finding,
        path: resolved,
        ...(lineText != null ? { lineText } : {}),
      };
    }),
  };
}

function lineTextAt(
  finding: DiffReviewFinding,
  file: ReviewFileContext,
): string | undefined {
  if (finding.line == null) return undefined;
  const source = finding.side === "old" ? file.original : file.current;
  const value = source.split("\n")[finding.line - 1];
  return value == null ? undefined : value.replace(/\r$/, "");
}

export function reviewFindingLocation(finding: DiffReviewFinding): string {
  return finding.line == null ? finding.path : `${finding.path}:${finding.line}`;
}

/** Render one finding using the same diff-comment shape as manual comments. */
export function formatReviewFindingComment(finding: DiffReviewFinding): string {
  const body = [finding.title, finding.body].filter(Boolean).join("\n\n");
  if (finding.lineText == null) {
    return formatLocatedComment(reviewFindingLocation(finding), body);
  }
  const line: UnifiedLine = {
    kind: finding.side === "old" ? "del" : "add",
    text: finding.lineText,
    oldNumber: finding.side === "old" ? finding.line : null,
    newNumber: finding.side === "old" ? null : finding.line,
  };
  const target: DiffCommentTarget = { path: finding.path, line };
  return formatDiffComment(target, body);
}

export function formatDiffReviewForChat(review: DiffReview): string {
  const parts: string[] = [];
  if (review.summary) parts.push(`Review summary: ${review.summary}`);
  const comments = review.findings
    .map(formatReviewFindingComment)
    .filter(Boolean);
  if (comments.length > 0) {
    parts.push(comments.join("\n\n"));
  } else if (review.summary) {
    parts.push("No issues found in the working-tree diff.");
  }
  return parts.join("\n\n");
}
