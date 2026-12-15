import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type {
  GitChangedFile,
  GitDiffIndex,
  GitFileDiff,
} from "../src/platform/tauri/fs";
import type {
  ProjectSearchMatch,
  ProjectSearchResult,
} from "../src/features/search/model/search";

const exec = promisify(execFile);
const MAX_FILE = 1024 * 1024;

export function workspacePath(
  root: string,
  input: unknown,
  allowRoot = false,
): string {
  if (typeof input !== "string" || input.length > 4096 || input.includes("\0"))
    throw new Error("Invalid workspace path");
  const path = resolve(root, input);
  const rel = relative(root, path);
  if (
    (!allowRoot && !rel) ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel) ||
    rel.split(sep).some((part) => part.toLowerCase() === ".git")
  )
    throw new Error("Path is outside the workspace");
  return path;
}

export async function existingPath(root: string, input: unknown, allowRoot = false) {
  const path = workspacePath(root, input, allowRoot);
  const actual = await realpath(path);
  const rel = relative(root, actual);
  if (
    (!allowRoot && !rel) ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel) ||
    rel.split(sep).some((part) => part.toLowerCase() === ".git")
  )
    throw new Error("Path is outside the workspace");
  return actual;
}

async function git(root: string, args: string[], maxBuffer = 4 * 1024 * 1024) {
  return (
    await exec("git", ["-c", "core.pager=cat", ...args], {
      cwd: root,
      timeout: 10_000,
      maxBuffer,
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
    })
  ).stdout;
}

async function hasHead(root: string): Promise<boolean> {
  await git(root, ["rev-parse", "--git-dir"]);
  try {
    await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return true;
  } catch (reason) {
    const code = (reason as { code?: number | string }).code;
    if (code === 1 || code === "1") return false;
    throw reason;
  }
}

function gitWithInput(
  root: string,
  args: string[],
  input: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-c", "core.pager=cat", ...args], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin.on("error", reject);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else
        reject(
          new Error(
            Buffer.concat(stderr).toString("utf8") || `git exited ${code}`,
          ),
        );
    });
    child.stdin.end(input);
  });
}

export type HostFileEntry = {
  name: string;
  path: string;
  isDir: boolean;
  ignored: boolean;
};

export async function listHostFiles(
  root: string,
  input: unknown,
): Promise<HostFileEntry[]> {
  const dir = await existingPath(root, input, true);
  if (!(await stat(dir)).isDirectory())
    throw new Error("Path is not a directory");
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.length > 5000)
    throw new Error("Directory has too many entries to display");
  const visible = entries.filter((entry) => entry.name !== ".DS_Store");
  const paths = visible.map((entry) =>
    relative(root, resolve(dir, entry.name)).split(sep).join("/"),
  );
  let ignored = new Set<string>();
  if (paths.length) {
    try {
      const output = await git(root, ["check-ignore", "-z", "--", ...paths]);
      ignored = new Set(output.split("\0").filter(Boolean));
    } catch {
      /* no ignored entries or a non-Git folder */
    }
  }
  const out = await Promise.all(
    visible.map(async (entry, index) => {
      const path = paths[index];
      const isDir =
        entry.isDirectory() ||
        (entry.isSymbolicLink() &&
          (await existingPath(root, path)
            .then((actual) => stat(actual))
            .then((value) => value.isDirectory())
            .catch(() => false)));
      return {
        name: entry.name,
        path,
        isDir,
        ignored: entry.name === ".git" || ignored.has(path),
      };
    }),
  );
  return out.sort(
    (a, b) =>
      Number(b.isDir) - Number(a.isDir) ||
      a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
  );
}

/** Upper bound on paths sent for Go to File, as for a local project. */
const MAX_INDEXED_FILES = 20_000;

/** Every file in the worktree, honoring .gitignore when it is a repository. */
async function hostFilePaths(root: string): Promise<string[]> {
  let paths: string[];
  let repository = false;
  try {
    repository = (await git(root, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  } catch (error) {
    if (!String((error as { stderr?: string }).stderr).includes("not a git repository"))
      throw error;
  }
  if (repository) {
    paths = (
      await git(
        root,
        ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        8 * 1024 * 1024,
      )
    )
      .split("\0")
      .filter(Boolean);
  } else {
    paths = [];
    const pending = [""];
    while (pending.length && paths.length < 5000) {
      const dir = pending.pop()!;
      const entries = await readdir(resolve(root, dir), {
        withFileTypes: true,
      }).catch(() => []);
      for (const entry of entries) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        const path = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) pending.push(path);
        else if (entry.isFile()) paths.push(path);
      }
    }
  }
  return paths;
}

/** Relative paths of the worktree's files, for fuzzy Go to File on the client. */
export async function indexHostFiles(root: string): Promise<string[]> {
  return (await hostFilePaths(root)).slice(0, MAX_INDEXED_FILES);
}

/** Bounded filename search for the remote Explorer. */
export async function searchHostFiles(
  root: string,
  input: unknown,
): Promise<HostFileEntry[]> {
  if (typeof input !== "string" || input.length > 200)
    throw new Error("Invalid search");
  const query = input.trim().toLocaleLowerCase();
  if (!query) return [];
  return (await hostFilePaths(root))
    .filter((path) => path.toLocaleLowerCase().includes(query))
    .slice(0, 200)
    .map((path) => ({
      name: path.split("/").pop() || path,
      path,
      isDir: false,
      ignored: false,
    }));
}

type ContentSearchMode = "content" | "files_with_matches" | "count";

type ContentSearchOptions = {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string[];
  exclude: string[];
  mode: ContentSearchMode;
  offset: number;
  limit: number;
};

const HOST_SEARCH_DEFAULT_LIMIT = 500;
const HOST_SEARCH_CEILING = 5_000;
const HOST_SEARCH_MAX_FILE_BYTES = 4 * 1024 * 1024;
const HOST_SEARCH_MAX_BYTES = 32 * 1024 * 1024;
const HOST_SEARCH_MAX_SCANNED_FILES = 5_000;

type HostCollected = {
  matches: ProjectSearchMatch[];
  files: Map<string, { path: string; relative: string }>;
  counts: Map<string, { path: string; relative: string; count: number }>;
  truncated: boolean;
};

function emptyHostResult(): ProjectSearchResult {
  return {
    matches: [],
    files: [],
    counts: [],
    total: 0,
    fileCount: 0,
    hasMore: false,
    nextOffset: null,
    truncated: false,
  };
}

function emptyCollected(): HostCollected {
  return { matches: [], files: new Map(), counts: new Map(), truncated: false };
}

function splitTopLevelCommas(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of value) {
    if (ch === "{") {
      depth += 1;
      current += ch;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

const MAX_BRACE_EXPANSIONS = 64;

/** Expands `{a,b}` alternations so every engine searches the same file set. */
function expandBraces(pattern: string, depth = 0): string[] {
  if (depth >= 8) return [pattern];
  const open = pattern.indexOf("{");
  if (open < 0) return [pattern];
  let level = 0;
  let close = -1;
  for (let index = open; index < pattern.length; index++) {
    const ch = pattern[index]!;
    if (ch === "{") level += 1;
    else if (ch === "}") {
      level -= 1;
      if (level === 0) {
        close = index;
        break;
      }
    }
  }
  if (close < 0) return [pattern];
  const inner = pattern.slice(open + 1, close);
  const alternatives = splitTopLevelCommas(inner);
  const prefix = pattern.slice(0, open);
  const suffix = pattern.slice(close + 1);
  if (alternatives.length < 2) {
    const out: string[] = [];
    for (const expanded of expandBraces(suffix, depth + 1)) {
      out.push(`${prefix}{${inner}}${expanded}`);
      if (out.length >= MAX_BRACE_EXPANSIONS) break;
    }
    return out;
  }
  const out: string[] = [];
  for (const alternative of alternatives) {
    for (const expanded of expandBraces(
      `${prefix}${alternative}${suffix}`,
      depth + 1,
    )) {
      if (!out.includes(expanded)) out.push(expanded);
      if (out.length >= MAX_BRACE_EXPANSIONS) return out;
    }
  }
  return out;
}

function globTokens(value: unknown): string[] {
  const tokens: string[] = [];
  for (const part of splitTopLevelCommas(typeof value === "string" ? value : "")) {
    for (const expanded of expandBraces(part.trim())) {
      const trimmed = expanded.trim();
      if (trimmed && !tokens.includes(trimmed)) tokens.push(trimmed);
    }
  }
  return tokens;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function searchOptions(input: unknown): ContentSearchOptions {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Invalid search");
  const value = input as Record<string, unknown>;
  if (
    typeof value.query !== "string" ||
    value.query.length > 200 ||
    value.query.includes("\0") ||
    [value.include, value.exclude].some(
      (item) =>
        item !== undefined &&
        (typeof item !== "string" || item.length > 1000 || item.includes("\0")),
    )
  )
    throw new Error("Invalid search");
  for (const key of ["caseSensitive", "wholeWord", "regex"])
    if (value[key] !== undefined && typeof value[key] !== "boolean")
      throw new Error("Invalid search");
  const rawMode = value.mode;
  const mode: ContentSearchMode =
    rawMode === undefined
      ? "content"
      : rawMode === "files" || rawMode === "files-with-matches"
        ? "files_with_matches"
        : (rawMode as ContentSearchMode);
  if (
    mode !== "content" &&
    mode !== "files_with_matches" &&
    mode !== "count"
  )
    throw new Error("Invalid search");
  const offset =
    value.offset === undefined
      ? 0
      : typeof value.offset === "number" &&
          Number.isInteger(value.offset) &&
          value.offset >= 0
        ? value.offset
        : Number.NaN;
  const limit =
    value.limit === undefined
      ? HOST_SEARCH_DEFAULT_LIMIT
      : typeof value.limit === "number" &&
          Number.isInteger(value.limit) &&
          value.limit >= 1
        ? Math.min(value.limit, HOST_SEARCH_CEILING)
        : Number.NaN;
  if (!Number.isFinite(offset) || !Number.isFinite(limit))
    throw new Error("Invalid search");
  const query = value.query.trim();
  const regex = value.regex === true;
  const caseSensitive = value.caseSensitive === true;
  if (regex && query) {
    try {
      new RegExp(query, caseSensitive ? "" : "i");
    } catch (error) {
      throw new Error(
        `Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    query,
    caseSensitive,
    wholeWord: value.wholeWord === true,
    regex,
    include: globTokens(value.include),
    exclude: globTokens(value.exclude),
    mode,
    offset,
    limit,
  };
}

type LineMatcher = { regex: RegExp; wholeWord: boolean };

function lineMatcher(options: ContentSearchOptions): LineMatcher {
  const pattern = options.regex
    ? options.query
    : escapeRegExp(options.query);
  return {
    regex: new RegExp(pattern, options.caseSensitive ? "g" : "gi"),
    wholeWord: options.wholeWord,
  };
}

function charBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text[index - 1];
}

function charAfter(text: string, index: number): string | undefined {
  if (index >= text.length) return undefined;
  return String.fromCodePoint(text.codePointAt(index)!);
}

function wordBounded(text: string, start: number, end: number): boolean {
  const word = /[\p{L}\p{N}_]/u;
  const before = charBefore(text, start);
  const after = charAfter(text, end);
  return !(before && word.test(before)) && !(after && word.test(after));
}

/** Returns the 1-based Unicode scalar column of the first valid match, or 0. */
function findColumn(line: string, matcher: LineMatcher): number {
  const { regex } = matcher;
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line))) {
    if (match[0].length === 0) regex.lastIndex += 1;
    if (
      !matcher.wholeWord ||
      wordBounded(line, match.index, match.index + match[0].length)
    )
      return Array.from(line.slice(0, match.index)).length + 1;
    if (match[0].length === 0) continue;
    regex.lastIndex = match.index + 1;
  }
  return 0;
}

const globRegexCache = new Map<string, RegExp | null>();

function globToRegExpSource(pattern: string): string | null {
  let out = "";
  for (let index = 0; index < pattern.length; index++) {
    const ch = pattern[index]!;
    if (ch === "*") {
      let stars = 1;
      while (pattern[index + 1] === "*") {
        index += 1;
        stars += 1;
      }
      if (stars >= 2) {
        if (pattern[index + 1] === "/") {
          index += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      let inner = "";
      let closed = false;
      let negate = false;
      let first = true;
      while (index + 1 < pattern.length) {
        index += 1;
        const c = pattern[index]!;
        if (c === "]" && !first) {
          closed = true;
          break;
        }
        if (first && (c === "!" || c === "^")) {
          negate = true;
          first = false;
          continue;
        }
        first = false;
        inner += c;
      }
      if (!closed || !inner) return null;
      out += `[${negate ? "^" : ""}${inner.replace(/[\\\]^]/g, "\\$&")}]`;
    } else if (ch === "\\") {
      if (index + 1 < pattern.length) {
        index += 1;
        out += escapeRegExp(pattern[index]!);
      }
    } else {
      out += escapeRegExp(ch);
    }
  }
  return out;
}

function globMatch(glob: string, path: string): boolean {
  const normalized = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized) return false;
  if (normalized.includes("{")) {
    return expandBraces(normalized).some((expanded) =>
      globMatch(expanded, path),
    );
  }
  const literal = (value: string) =>
    path === value || path.startsWith(`${value}/`);
  if (!/[*?[]/.test(normalized)) return literal(normalized);
  const cached = globRegexCache.get(normalized);
  let regex: RegExp | null;
  if (cached !== undefined) {
    regex = cached;
  } else {
    const body = globToRegExpSource(normalized);
    if (body == null) {
      regex = null;
    } else {
      const source = normalized.includes("/")
        ? `^${body}$`
        : `^(?:.*/)?${body}$`;
      try {
        regex = new RegExp(source);
      } catch {
        regex = null;
      }
    }
    globRegexCache.set(normalized, regex);
  }
  return regex ? regex.test(path) : literal(normalized);
}

function matchesFilters(path: string, options: ContentSearchOptions): boolean {
  return (
    (!options.include.length ||
      options.include.some((glob) => globMatch(glob, path))) &&
    !options.exclude.some((glob) => globMatch(glob, path))
  );
}

function hostSearchPath(root: string, relative: string): string | null {
  try {
    return workspacePath(root, relative).split(sep).join("/");
  } catch {
    return null;
  }
}

function buildHostResult(
  mode: ContentSearchMode,
  collected: HostCollected,
  offset: number,
  limit: number,
): ProjectSearchResult {
  const truncated = collected.truncated;
  if (mode === "content") {
    collected.matches.sort(
      (a, b) =>
        a.relative.localeCompare(b.relative) ||
        a.line - b.line ||
        a.column - b.column ||
        a.path.localeCompare(b.path),
    );
    const total = collected.matches.length;
    const start = Math.min(offset, total);
    const end = Math.min(start + limit, total);
    const page = collected.matches.slice(start, end);
    const fileCount = new Set(collected.matches.map((match) => match.path)).size;
    const hasMore = end < total;
    return {
      matches: page,
      files: [],
      counts: [],
      total,
      fileCount,
      hasMore,
      nextOffset: hasMore ? end : null,
      truncated,
    };
  }
  if (mode === "files_with_matches") {
    const items = [...collected.files.values()].sort((a, b) =>
      a.relative.localeCompare(b.relative) || a.path.localeCompare(b.path),
    );
    const total = items.length;
    const start = Math.min(offset, total);
    const end = Math.min(start + limit, total);
    const hasMore = end < total;
    return {
      matches: [],
      files: items.slice(start, end),
      counts: [],
      total,
      fileCount: total,
      hasMore,
      nextOffset: hasMore ? end : null,
      truncated,
    };
  }
  const items = [...collected.counts.values()].sort((a, b) =>
    a.relative.localeCompare(b.relative) || a.path.localeCompare(b.path),
  );
  const fileTotal = items.length;
  const total = items.reduce((sum, entry) => sum + entry.count, 0);
  const start = Math.min(offset, fileTotal);
  const end = Math.min(start + limit, fileTotal);
  const hasMore = end < fileTotal;
  return {
    matches: [],
    files: [],
    counts: items.slice(start, end),
    total,
    fileCount: fileTotal,
    hasMore,
    nextOffset: hasMore ? end : null,
    truncated,
  };
}

function collectedSize(collected: HostCollected, mode: ContentSearchMode): number {
  if (mode === "content") return collected.matches.length;
  if (mode === "files_with_matches") return collected.files.size;
  return collected.counts.size;
}

async function gitGrepHost(
  root: string,
  options: ContentSearchOptions,
  matcher: LineMatcher,
): Promise<HostCollected | null> {
  const args = ["grep", "-z"];
  if (options.mode === "content") args.push("-n");
  else if (options.mode === "files_with_matches") args.push("-l");
  else args.push("-c");
  if (!options.caseSensitive) args.push("-i");
  if (options.wholeWord) args.push("-w");
  args.push(options.regex ? "-E" : "-F", "-e", options.query);
  let output: string;
  try {
    output = await git(root, args, HOST_SEARCH_MAX_BYTES);
  } catch (reason) {
    const code = (reason as { code?: number | string }).code;
    if (code === 1 || code === "1") return emptyCollected();
    const text = String(reason);
    if (/not a git repository|not in a git directory|maxBuffer/i.test(text))
      return null;
    throw reason;
  }
  const collected = emptyCollected();
  const addMatch = (relative: string, line: number, preview: string) => {
    if (!matchesFilters(relative, options)) return true;
    const path = hostSearchPath(root, relative);
    if (!path) return true;
    collected.matches.push({
      path,
      relative,
      line,
      column: findColumn(preview, matcher) || 1,
      preview,
    });
    return collected.matches.length < HOST_SEARCH_CEILING;
  };
  if (options.mode === "files_with_matches") {
    for (const part of output.split("\0")) {
      if (!part) continue;
      const relative = part.replace(/\\/g, "/");
      if (!matchesFilters(relative, options) || collected.files.has(relative))
        continue;
      const path = hostSearchPath(root, relative);
      if (!path) continue;
      collected.files.set(relative, { path, relative });
      if (collected.files.size >= HOST_SEARCH_CEILING) {
        collected.truncated = true;
        break;
      }
    }
    return collected;
  }
  if (options.mode === "count") {
    let offset = 0;
    while (offset < output.length) {
      const pathEnd = output.indexOf("\0", offset);
      if (pathEnd < 0) break;
      const relative = output.slice(offset, pathEnd).replace(/\\/g, "/");
      const lineEnd = output.indexOf("\n", pathEnd + 1);
      const countText = output.slice(
        pathEnd + 1,
        lineEnd < 0 ? undefined : lineEnd,
      );
      offset = lineEnd < 0 ? output.length : lineEnd + 1;
      const count = Number.parseInt(countText.trim(), 10);
      if (!relative || !Number.isFinite(count) || count <= 0) continue;
      if (!matchesFilters(relative, options) || collected.counts.has(relative))
        continue;
      const path = hostSearchPath(root, relative);
      if (!path) continue;
      collected.counts.set(relative, { path, relative, count });
      if (collected.counts.size >= HOST_SEARCH_CEILING) {
        collected.truncated = true;
        break;
      }
    }
    return collected;
  }
  let offset = 0;
  while (offset < output.length) {
    const pathEnd = output.indexOf("\0", offset);
    const lineEnd = output.indexOf("\0", pathEnd + 1);
    const previewEnd = output.indexOf("\n", lineEnd + 1);
    if (pathEnd < 0 || lineEnd < 0) break;
    const relative = output.slice(offset, pathEnd).replace(/\\/g, "/");
    const preview = output.slice(
      lineEnd + 1,
      previewEnd < 0 ? undefined : previewEnd,
    );
    offset = previewEnd < 0 ? output.length : previewEnd + 1;
    const line = Number(output.slice(pathEnd + 1, lineEnd));
    if (!relative || !Number.isFinite(line)) continue;
    if (!addMatch(relative, line, preview)) {
      collected.truncated = true;
      break;
    }
  }
  return collected;
}

async function scanHostFiles(
  root: string,
  options: ContentSearchOptions,
  matcher: LineMatcher,
): Promise<HostCollected> {
  const collected = emptyCollected();
  const pending = [""];
  let files = 0;
  while (pending.length && collectedSize(collected, options.mode) < HOST_SEARCH_CEILING) {
    const parent = pending.pop()!;
    const entries = await readdir(resolve(root, parent), {
      withFileTypes: true,
    }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const relative = parent ? `${parent}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        pending.push(relative);
        continue;
      }
      if (!entry.isFile()) continue;
      files += 1;
      if (files > HOST_SEARCH_MAX_SCANNED_FILES) {
        collected.truncated = true;
        return collected;
      }
      if (!matchesFilters(relative, options)) continue;
      let content: string;
      try {
        const path = await existingPath(root, relative);
        const info = await stat(path);
        if (!info.isFile() || info.size > HOST_SEARCH_MAX_FILE_BYTES) continue;
        const bytes = await readFile(path);
        if (bytes.includes(0)) continue;
        content = bytes.toString("utf8");
      } catch {
        continue;
      }
      const path = hostSearchPath(root, relative);
      if (!path) continue;
      if (options.mode === "files_with_matches") {
        if (
          content
            .split(/\r?\n/)
            .some((line) => findColumn(line, matcher) > 0)
        ) {
          collected.files.set(relative, { path, relative });
          if (collected.files.size >= HOST_SEARCH_CEILING) {
            collected.truncated = true;
            return collected;
          }
        }
        continue;
      }
      if (options.mode === "count") {
        const count = content
          .split(/\r?\n/)
          .filter((line) => findColumn(line, matcher) > 0).length;
        if (count > 0) {
          collected.counts.set(relative, { path, relative, count });
          if (collected.counts.size >= HOST_SEARCH_CEILING) {
            collected.truncated = true;
            return collected;
          }
        }
        continue;
      }
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        const column = findColumn(line, matcher);
        if (!column) continue;
        collected.matches.push({
          path,
          relative,
          line: index + 1,
          column,
          preview: line,
        });
        if (collected.matches.length >= HOST_SEARCH_CEILING) {
          collected.truncated = true;
          return collected;
        }
      }
    }
  }
  if (pending.length) collected.truncated = true;
  return collected;
}

/** Search file contents with the same controls and result shape as local search. */
export async function searchHostContent(
  root: string,
  input: unknown,
): Promise<ProjectSearchResult> {
  const options = searchOptions(input);
  if (!options.query) return emptyHostResult();
  const matcher = lineMatcher(options);
  // Regular expressions always use the JavaScript scan so git and non-git
  // folders share one regex dialect instead of mixing POSIX ERE with JS.
  const collected = options.regex
    ? await scanHostFiles(root, options, matcher)
    : (await gitGrepHost(root, options, matcher)) ??
      (await scanHostFiles(root, options, matcher));
  return buildHostResult(options.mode, collected, options.offset, options.limit);
}

export async function readHostFile(
  root: string,
  input: unknown,
): Promise<string> {
  const path = await existingPath(root, input);
  const info = await stat(path);
  if (!info.isFile()) throw new Error("Path is not a file");
  if (info.size > MAX_FILE) throw new Error("File is too large to preview");
  const bytes = await readFile(path);
  if (bytes.includes(0)) throw new Error("Binary file cannot be previewed");
  return bytes.toString("utf8");
}

export async function writeHostFile(
  root: string,
  input: unknown,
  expected: unknown,
  content: unknown,
) {
  if (
    typeof expected !== "string" ||
    typeof content !== "string" ||
    Buffer.byteLength(content, "utf8") > MAX_FILE ||
    content.includes("\0")
  )
    throw new Error("Invalid file content");
  const path = await existingPath(root, input);
  const current = await readHostFile(root, input);
  if (current !== expected)
    throw new Error("File changed on the host; reload before saving");
  await writeFile(path, content, "utf8");
}

/** Create a new file or folder under an existing workspace directory. */
export async function createHostPath(
  root: string,
  parent: unknown,
  name: unknown,
  isDir: unknown,
): Promise<string> {
  if (
    typeof name !== "string" ||
    typeof isDir !== "boolean" ||
    !name ||
    name.length > 4096 ||
    name.includes("\0") ||
    /^[\\/]/.test(name)
  )
    throw new Error("Invalid file name");
  const parts = name.replace(/[\\/]+$/, "").split(/[\\/]/);
  if (
    !parts.length ||
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        part.toLowerCase() === ".git" ||
        part.length > 255 ||
        /^\s+$/.test(part),
    )
  )
    throw new Error("Invalid file name");
  let directory = await existingPath(root, parent, true);
  if (!(await stat(directory)).isDirectory())
    throw new Error("Path is not a directory");
  for (const part of parts.slice(0, -1)) {
    const candidate = workspacePath(
      root,
      relative(root, resolve(directory, part)),
    );
    await mkdir(candidate).catch((reason: NodeJS.ErrnoException) => {
      if (reason.code !== "EEXIST") throw reason;
    });
    directory = await existingPath(root, relative(root, candidate));
    if (!(await stat(directory)).isDirectory())
      throw new Error("Path is not a directory");
  }
  const path = workspacePath(
    root,
    relative(root, resolve(directory, parts.at(-1)!)),
  );
  if (isDir) await mkdir(path);
  else {
    const file = await open(path, "wx");
    await file.close();
  }
  return relative(root, path).split(sep).join("/");
}

function statusName(code: string): string {
  if (code === "??") return "untracked";
  if (code.includes("D")) return "deleted";
  if (code.includes("A") || code.includes("?")) return "added";
  return "modified";
}

export async function hostGitIndex(root: string): Promise<GitDiffIndex> {
  // An ordinary folder has an empty Changes view, just as it does locally.
  const repository = await git(root, [
    "rev-parse",
    "--is-inside-work-tree",
  ]).catch((error) => {
    if (String(error).includes("not a git repository")) return "";
    throw error;
  });
  if (repository.trim() !== "true") {
    return {
      branch: null,
      head: null,
      files: [],
      additions: 0,
      deletions: 0,
      remote: null,
      upstream: null,
      defaultBranch: null,
      ahead: 0,
      behind: 0,
      aheadOfDefault: 0,
      headPushed: false,
    };
  }
  const [
    branchText,
    headText,
    statusText,
    numstat,
    remoteText,
    upstreamText,
    countsText,
    defaultText,
  ] = await Promise.all([
    git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => ""),
    git(root, ["rev-parse", "--verify", "HEAD"]).catch(() => ""),
    git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    git(root, [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--numstat",
      "HEAD",
      "--",
    ]).catch(() => ""),
    git(root, ["remote", "get-url", "origin"]).catch(() => ""),
    git(root, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]).catch(() => ""),
    git(root, [
      "rev-list",
      "--left-right",
      "--count",
      "@{upstream}...HEAD",
    ]).catch(() => ""),
    git(root, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "refs/remotes/origin/HEAD",
    ]).catch(() => ""),
  ]);
  let [behind, ahead] = countsText.trim().split(/\s+/).map(Number);
  let defaultBranch = defaultText.trim().replace(/^origin\//, "");
  if (!defaultBranch && remoteText.trim()) {
    for (const name of ["main", "master"]) {
      const exists = await git(root, [
        "rev-parse",
        "--verify",
        `refs/remotes/origin/${name}`,
      ]).then(
        () => true,
        () => false,
      );
      if (exists) {
        defaultBranch = name;
        break;
      }
    }
  }
  if (!upstreamText.trim() && defaultBranch) {
    const fallback = await git(root, [
      "rev-list", "--left-right", "--count", `origin/${defaultBranch}...HEAD`,
    ]).catch(() => "");
    [behind, ahead] = fallback.trim().split(/\s+/).map(Number);
  }
  const headPushed = Boolean((await git(root, [
    "for-each-ref", "--count=1", "--contains", "HEAD", "refs/remotes",
  ]).catch(() => "")).trim());
  const aheadOfDefault = defaultBranch
    ? Number(
        (
          await git(root, [
            "rev-list",
            "--count",
            `origin/${defaultBranch}..HEAD`,
          ]).catch(() => "0")
        ).trim(),
      ) || 0
    : 0;
  const counts = new Map<string, { additions: number; deletions: number }>();
  for (const line of numstat.split("\n")) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (match)
      counts.set(match[3], {
        additions: Number(match[1]) || 0,
        deletions: Number(match[2]) || 0,
      });
  }
  const parts = statusText.split("\0");
  const files: GitChangedFile[] = [];
  for (let index = 0; index < parts.length; index++) {
    const item = parts[index];
    if (!item || item.length < 4) continue;
    const code = item.slice(0, 2);
    const path = item.slice(3);
    if (code.includes("R") || code.includes("C")) index++;
    const count = counts.get(path) ?? { additions: 0, deletions: 0 };
    if (code === "??") {
      try {
        const info = await lstat(resolve(root, path));
        if (info.size <= MAX_FILE && info.isFile()) {
          const content = await readFile(resolve(root, path), "utf8");
          count.additions = content
            ? content.split("\n").length - Number(content.endsWith("\n"))
            : 0;
        }
      } catch {
        /* a file may change during refresh */
      }
    }
    files.push({
      path,
      relative: path,
      status: statusName(code),
      additions: count.additions,
      deletions: count.deletions,
      staged: code[0] !== " " && code !== "??",
      unstaged: code[1] !== " " || code === "??",
    });
  }
  files.sort((a, b) => a.relative.localeCompare(b.relative));
  return {
    branch: branchText.trim() || null,
    head: headText.trim() || null,
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    remote: remoteText.trim() ? "origin" : null,
    upstream: upstreamText.trim() || null,
    defaultBranch: defaultBranch || null,
    ahead: ahead || 0,
    behind: behind || 0,
    aheadOfDefault,
    headPushed,
  };
}

async function gitBlob(root: string, spec: string) {
  try {
    const text = await git(root, ["show", spec], MAX_FILE + 1024);
    return { text, binary: text.includes("\0"), tooLarge: false };
  } catch (error) {
    return {
      text: "",
      binary: false,
      tooLarge: String(error).includes("maxBuffer"),
    };
  }
}

export async function hostFileDiff(
  root: string,
  input: unknown,
  staged: boolean,
): Promise<GitFileDiff> {
  const path = workspacePath(root, input);
  const relativePath = relative(root, path).split(sep).join("/");
  const index = await hostGitIndex(root);
  const file = index.files.find((entry) => entry.relative === relativePath);
  if (!file) throw new Error("File has no uncommitted changes");
  const original = await gitBlob(
    root,
    `${staged ? "HEAD" : ""}:${relativePath}`,
  );
  const current = staged
    ? await gitBlob(root, `:${relativePath}`)
    : await readHostFile(root, relativePath).then(
        (text) => ({ text, binary: false, tooLarge: false }),
        (error) => {
          if (file.status === "deleted")
            return { text: "", binary: false, tooLarge: false };
          if (String(error).includes("too large"))
            return { text: "", binary: false, tooLarge: true };
          if (String(error).includes("Binary file"))
            return { text: "", binary: true, tooLarge: false };
          throw error;
        },
      );
  return {
    path: relativePath,
    relative: relativePath,
    status: file.status,
    original: original.text,
    current: current.text,
    binary: original.binary || current.binary,
    tooLarge: original.tooLarge || current.tooLarge,
  };
}

export async function hostGitAction(
  root: string,
  action: unknown,
  input?: unknown,
  message?: unknown,
  contents?: unknown,
) {
  const discard = async (file: GitChangedFile) => {
    const path = relative(root, workspacePath(root, file.relative));
    if (file.status === "untracked") await rm(resolve(root, path));
    else
      await git(root, [
        "--literal-pathspecs",
        "restore",
        "--worktree",
        "--",
        path,
      ]);
  };
  switch (action) {
    case "stageContents": {
      const path = relative(root, workspacePath(root, input)).split(sep).join("/");
      if (
        typeof contents !== "string" ||
        Buffer.byteLength(contents) > MAX_FILE
      )
        throw new Error("File too large or invalid");
      const hash = (
        await gitWithInput(
          root,
          ["hash-object", "-w", "--path", path, "--stdin"],
          contents,
        )
      ).trim();
      const staged = await git(root, ["ls-files", "--stage", "--", path]);
      const mode = staged.match(/^([0-7]{6})\s/)?.[1] ?? "100644";
      await git(root, [
        "update-index",
        "--add",
        "--cacheinfo",
        mode,
        hash,
        path,
      ]);
      return;
    }
    case "stage":
    case "unstage": {
      const path = relative(root, workspacePath(root, input));
      if (action === "stage") {
        await git(root, ["--literal-pathspecs", "add", "--", path]);
      } else if (await hasHead(root)) {
        await git(root, [
          "--literal-pathspecs",
          "restore",
          "--staged",
          "--",
          path,
        ]);
      } else {
        await git(root, [
          "--literal-pathspecs",
          "rm",
          "--cached",
          "-r",
          "-f",
          "--ignore-unmatch",
          "--",
          path,
        ]);
      }
      return;
    }
    case "stageAll":
      await git(root, ["add", "-A", "--", "."]);
      return;
    case "unstageAll":
      if (await hasHead(root))
        await git(root, [
          "--literal-pathspecs",
          "restore",
          "--staged",
          "--",
          ".",
        ]);
      else
        await git(root, [
          "--literal-pathspecs",
          "rm",
          "--cached",
          "-r",
          "-f",
          "--ignore-unmatch",
          "--",
          ".",
        ]);
      return;
    case "discard": {
      const path = relative(root, workspacePath(root, input)).split(sep).join("/");
      const file = (await hostGitIndex(root)).files.find(
        (entry) => entry.relative === path && entry.unstaged,
      );
      if (!file) throw new Error("File has no changes to discard");
      await discard(file);
      return;
    }
    case "discardAll":
      for (const file of (await hostGitIndex(root)).files.filter(
        (entry) => entry.unstaged,
      ))
        await discard(file);
      return;
    case "commit": {
      if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 100_000
      )
        throw new Error("Enter a commit message");
      await git(root, ["commit", "-m", message], 1024 * 1024);
      return;
    }
    case "push":
      await git(root, ["push", "-u", "origin", "HEAD"]);
      return;
    case "createPr": {
      const output = await exec("gh", ["pr", "create", "--fill"], {
        cwd: root,
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
        env: {
          ...process.env,
          GH_PROMPT_DISABLED: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
      });
      return output.stdout.trim();
    }
    default:
      throw new Error("Unsupported Git action");
  }
}
