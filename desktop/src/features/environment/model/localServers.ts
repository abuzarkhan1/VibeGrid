// FILE: localServers.ts
// Purpose: Turns raw scanner candidates into panel rows — ignores non-dev
//          listeners (databases, app helpers, system ports), names the dev
//          tool behind a port, and sorts rows by port.
// Layer: Environment panel (pure model)

import type { LocalServerCandidate } from "../../../platform/tauri/localServers";

export type LocalServerRow = {
  id: string;
  pid: number;
  name: string;
  command: string;
  cwd?: string;
  port: number;
  ports: number[];
  addresses: string[];
};

const MAX_PORTS_PER_ROW = 8;

// Chromium/Electron child markers — they can hold a localhost port yet are app
// internals, never dev servers.
const CHROMIUM_CHILD_ARGS =
  /--type=(?:renderer|gpu-process|gpu|utility|zygote|plugin|ppapi|broker|crashpad-handler)\b/i;
const APP_HELPER_COMMAND = /\bhelper\s*\((?:renderer|gpu|plugin|alerts)\)/i;

const DATABASE_OR_SYSTEM_COMMANDS = new Set([
  "airplayxpchelper",
  "controlcenter",
  "memcached",
  "mongod",
  "mysql",
  "mysqld",
  "postgres",
  "postgresql",
  "rapportd",
  "redis-server",
]);

const EXCLUDED_PROCESS_PATTERNS = [
  "cursor helper",
  "figma",
  "google chrome",
  "linear helper",
  "logioptionsplus",
  "raycast",
  "safari",
  "spotify",
  "vibegrid helper",
];

const DEV_COMMAND_LABELS = new Map<string, string>([
  ["air", "Air"],
  ["artisan", "Laravel"],
  ["astro", "Astro"],
  ["bunx", "Bun"],
  ["expo", "Expo"],
  ["flask", "Flask"],
  ["next", "Next.js"],
  ["nuxt", "Nuxt"],
  ["parcel", "Parcel"],
  ["rails", "Rails"],
  ["serve", "Serve"],
  ["vite", "Vite"],
  ["webpack-dev-server", "Webpack"],
]);

const DEV_SCRIPT_NAME =
  /^(?:dev|dev[:_-].+|.+[:_-]dev|electron:dev|dev:electron|dev:desktop|desktop:dev|start:desktop)$/i;

const DEV_ARGS_PATTERN =
  /\b(astro|expo|flask|next\s+dev|nodemon|nuxt|parcel|react-scripts\s+start|remix|rsbuild|rspack|svelte-kit|turbo|vite|webpack-dev-server)\b|(?:manage\.py\s+runserver)|(?:php\s+(?:artisan\s+serve|-S\s+))|(?:rails\s+(?:s|server))|(?:uvicorn\b)|(?:webpack\s+serve)|(?:go\s+run\b)|(?:cargo\s+run\b)|(?:dotnet\s+(?:watch|run)\b)|(?:deno\s+(?:task\s+)?(?:dev|serve|run)\b)|(?:python3?\s+-m\s+http\.server\b)/i;

function tokenizeCommandLine(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .filter((token) => token.length > 0);
}

function commandTokenName(token: string): string {
  const base = token.split("\\").join("/").split("/").pop() ?? token;
  return base.replace(/\.(?:[cm]?js|exe)$/i, "").toLowerCase();
}

function normalizeCommandName(command: string, args: string): string {
  return commandTokenName(tokenizeCommandLine(args)[0] ?? command);
}

function devScriptNameFromArgs(args: string): string | null {
  const match =
    /\b(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?([A-Za-z0-9:_-]+)\b/i.exec(args);
  return match?.[1] ?? null;
}

/** Rows with every port below 1024 are system listeners, not dev servers. */
export function isIgnoredLocalServerCandidate(
  candidate: LocalServerCandidate,
): boolean {
  if (candidate.ports.length > 0 && candidate.ports.every((port) => port < 1024)) {
    return true;
  }
  const text = `${candidate.command} ${candidate.lineageCommand || candidate.args}`.toLowerCase();
  const commandName = normalizeCommandName(candidate.command, candidate.args);
  if (DATABASE_OR_SYSTEM_COMMANDS.has(commandName)) return true;
  if (CHROMIUM_CHILD_ARGS.test(candidate.args)) return true;
  if (APP_HELPER_COMMAND.test(candidate.command)) return true;
  return EXCLUDED_PROCESS_PATTERNS.some((pattern) => text.includes(pattern));
}

/**
 * Best display name for a listener: the dev tool that owns the port, from the
 * process or its ancestor lineage ("sh -c npm run dev" → the child's script).
 */
export function detectLocalServerName(
  candidate: LocalServerCandidate,
): string | null {
  const args = candidate.lineageCommand || candidate.args;
  const commandName = normalizeCommandName(candidate.command, args);
  const text = `${candidate.command} ${tokenizeCommandLine(args).join(" ")}`
    .toLowerCase()
    .replace(/\.exe\b/g, "");

  if (commandName === "expo" || /node_modules\/@expo\/cli\//.test(text)) {
    return "Expo";
  }
  if (
    /node_modules\/metro\//.test(text) ||
    /\bmetro\b/.test(text) ||
    (/\breact-native\b/.test(text) && /\bstart\b/.test(text))
  ) {
    return "Metro";
  }
  const directToolLabel = DEV_COMMAND_LABELS.get(commandName);
  if (directToolLabel) {
    if (commandName === "next" && !/\bnext\s+dev\b/i.test(args)) return null;
    return directToolLabel;
  }
  if (/(^|[\s/\\])vite(?:\.js|\.mjs|\.cjs)?(?:\s|$)/i.test(text)) return "Vite";
  if (/\bnext\s+dev\b/i.test(text)) return "Next.js";
  if (/\bnuxt\b/i.test(text)) return "Nuxt";
  if (/\bastro\b/i.test(text)) return "Astro";
  if (/\bwebpack(?:-dev-server|\s+serve)\b/i.test(text)) return "Webpack";
  if (/\bparcel\b/i.test(text)) return "Parcel";
  if (/\buvicorn\b/i.test(text)) return "Uvicorn";
  if (/\bflask\b/i.test(text)) return "Flask";
  if (/(?:manage\.py\s+runserver)|\bdjango\b/i.test(text)) return "Django";
  if (/(?:php\s+artisan\s+serve)|\blaravel\b/i.test(text)) return "Laravel";
  if (/\brails\s+(?:s|server)\b/i.test(text)) return "Rails";
  if (/\bgo\s+run\b/i.test(text)) return "Go";
  if (/\bcargo\s+run\b/i.test(text)) return "Cargo";
  if (/\bdotnet\s+(?:watch|run)\b/i.test(text)) return "Dotnet";
  if (/\bdeno\s+(?:task\s+)?(?:dev|serve|run)\b/i.test(text)) return "Deno";
  if (/\bpython3?\s+-m\s+http\.server\b/i.test(text)) return "Python";
  if (/\bphp\s+-S\s+/i.test(text)) return "PHP";
  if (/\breact-scripts\s+start\b/i.test(text)) return "React";

  const scriptName = devScriptNameFromArgs(args);
  if (scriptName && DEV_SCRIPT_NAME.test(scriptName)) return "Dev Server";
  if (DEV_ARGS_PATTERN.test(text)) return "Dev Server";
  return null;
}

/** Raw scanner candidates → panel rows, sorted by primary port. */
export function buildLocalServerRows(
  candidates: readonly LocalServerCandidate[],
): LocalServerRow[] {
  const rows: LocalServerRow[] = [];
  for (const candidate of candidates) {
    if (candidate.ports.length === 0) continue;
    if (isIgnoredLocalServerCandidate(candidate)) continue;
    const name = detectLocalServerName(candidate);
    if (!name) continue;
    rows.push({
      id: `${candidate.pid}:${candidate.ports.join(",")}`,
      pid: candidate.pid,
      name,
      command: candidate.args.slice(0, 200),
      cwd: candidate.cwd,
      port: candidate.ports[0] ?? 0,
      ports: candidate.ports.slice(0, MAX_PORTS_PER_ROW),
      addresses: candidate.addresses,
    });
  }
  return rows.sort(
    (left, right) => left.port - right.port || left.pid - right.pid,
  );
}

/** `vite :5173`, or `Next.js :3000 :3001` when a tool listens twice. */
export function localServerRowTitle(row: LocalServerRow): string {
  if (row.ports.length <= 1) return `${row.name} :${row.port}`;
  return `${row.name} ${row.ports.map((port) => `:${port}`).join(" ")}`;
}
