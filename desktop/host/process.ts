import { createReadStream } from "node:fs";
import { access, readFile, realpath, readlink, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, extname, join, basename } from "node:path";
import type { RemoteProvider } from "../src/features/connections/model/protocol";

const npmEntries: Record<string, string> = {
  codex: "node_modules/@openai/codex/bin/codex.js",
  claude: "node_modules/@anthropic-ai/claude-code/cli.js",
};

const binaryNames: Record<RemoteProvider, string[]> = {
  codex: ["codex"],
  claude: ["claude"],
  cursor: ["cursor-agent", "agent"],
  grok: ["grok"],
  opencode: ["opencode"],
  pi: ["pi-coding-agent", "pi"],
  omp: ["omp"],
  fx: ["fx"],
  hermes: ["hermes"],
  antigravity: ["agy", "agy_acp_server.par"],
  devin: ["devin"],
  kimi: ["kimi"],
  commandcode: ["commandcode"],
  minimax: ["mcode"],
  alysis: ["alysis"],
  stepcode: ["step"],
  codebuddy: ["codebuddy"],
};

const providerDirectories = (provider: RemoteProvider): string[] => {
  const home = homedir();
  const extra: Partial<Record<RemoteProvider, string[]>> = {
    claude: [
      join(home, ".claude", "local"),
      join(home, ".local", "share", "claude"),
    ],
    grok: [join(home, ".grok", "bin")],
    opencode: [join(home, ".opencode", "bin")],
    fx: [join(home, ".fx", "bin")],
    hermes: [
      join(home, ".hermes", "hermes-agent", "venv", "bin"),
      join(home, ".hermes", "hermes-agent", ".venv", "bin"),
    ],
    antigravity: [join(home, ".local", "share", "agy-acp")],
    devin: [
      process.platform === "win32"
        ? join(
            process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"),
            "devin",
            "cli",
            "bin",
          )
        : join(home, ".local", "bin"),
    ],
    stepcode: [join(home, ".stepcode", "bin")],
    minimax: [join(home, ".minimax-code", "bin"), join(home, ".minimax-code")],
    alysis:
      process.platform === "win32"
        ? [
            join(home, "pipx", "venvs", "alysis-code", "Scripts"),
            join(
              process.env.APPDATA ?? join(home, "AppData", "Roaming"),
              "uv",
              "tools",
              "alysis-code",
              "Scripts",
            ),
            join(
              process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"),
              "uv",
              "tools",
              "alysis-code",
              "Scripts",
            ),
            join(
              process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"),
              "pipx",
              "venvs",
              "alysis-code",
              "Scripts",
            ),
          ]
        : [
            join(home, ".local", "share", "uv", "tools", "alysis-code", "bin"),
            join(home, ".local", "pipx", "venvs", "alysis-code", "bin"),
            join(
              home,
              "Library",
              "Application Support",
              "pipx",
              "venvs",
              "alysis-code",
              "bin",
            ),
          ],
  };
  return [
    ...new Set([
      ...(process.env.PATH ?? "").split(delimiter),
      join(home, ".local", "bin"),
      join(home, ".npm-global", "bin"),
      join(home, ".cargo", "bin"),
      join(home, "n", "bin"),
      join(home, ".bun", "bin"),
      ...(extra[provider] ?? []),
      ...(process.platform === "win32"
        ? [join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "npm")]
        : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin"]),
    ]),
  ];
};

async function matchesProvider(
  candidate: string,
  provider: RemoteProvider,
  name: string,
): Promise<boolean> {
  if (provider === "cursor" && name === "agent") {
    try {
      if ((await readlink(candidate)).toLowerCase().includes("cursor-agent"))
        return true;
    } catch {
    }
    return fileContains(candidate, ["cursor-agent"], 64 * 1024);
  }
  if (provider === "pi" && name === "pi") return isPiLaunchCandidate(candidate);
  if (provider === "fx")
    return fileContains(candidate, [
      "vercel-labs/fx",
      "fx_model",
      "createfxagent",
      "fx acp",
    ]);
  // EXTERNAL(Step Code): Smallstep's certificate CLI also installs a `step` binary.
  if (provider === "stepcode")
    return (
      candidate.split(/[\\/]/).includes(".stepcode") ||
      fileContains(candidate, ["step_coding_agent_dir"])
    );
  // EXTERNAL(WorkBuddy desktop app): The app bundles its own `codebuddy` with a separate sign-in.
  if (provider === "codebuddy")
    return !(await realpath(candidate).catch(() => candidate))
      .split(/[\\/]/)
      .some((part) => part.endsWith(".app"));
  if (provider === "alysis") {
    if (
      await fileContains(
        candidate,
        ["alysis_code", "alysis-code", "alysis code", "alysis acp"],
        4 * 1024 * 1024,
      )
    )
      return true;
    return isVersionManagerShim(candidate);
  }
  return true;
}

// EXTERNAL(Pyenv / mise / asdf): Version-manager shims are generic launchers whose text does
// not name the underlying tool, so resolve them by their shim location or target binary name.
async function isVersionManagerShim(candidate: string): Promise<boolean> {
  const shimPattern = /[\\/](?:\.pyenv|\.asdf|\.local[\\/]share[\\/]mise|\.config[\\/]mise)[\\/]shims[\\/]/i;
  if (shimPattern.test(candidate)) return true;
  try {
    const target = await realpath(candidate);
    const base = basename(target).toLowerCase();
    return base === "mise" || base === "pyenv" || base === "asdf";
  } catch {
    return false;
  }
}

async function fileContains(
  path: string,
  markers: string[],
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<boolean> {
  let read = 0;
  let carry = "";
  for await (const chunk of createReadStream(path, {
    highWaterMark: 64 * 1024,
  })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const length = Math.min(bytes.length, maxBytes - read);
    const text = (
      carry + bytes.subarray(0, length).toString("latin1")
    ).toLowerCase();
    if (markers.some((marker) => text.includes(marker))) return true;
    carry = text.slice(-64);
    read += length;
    if (read >= maxBytes) break;
  }
  return false;
}

const PI_MARKERS = [
  "pi-coding-agent",
  "@earendil-works/pi",
  "@mariozechner/pi-coding-agent",
  "pi_coding_agent",
];

const PI_PACKAGE_NAMES = new Set([
  "@earendil-works/pi-coding-agent",
  "@mariozechner/pi-coding-agent",
]);

// EXTERNAL(Pi CLI / npm): npm's bin stub for Pi only delegates via createRequire to
// cli-runtime.js, leaving marker strings megabytes deep in bundled chunks beyond a head scan,
// so identification must resolve symlinks and inspect package.json.
async function isPiLaunchCandidate(candidate: string): Promise<boolean> {
  if (await fileContains(candidate, PI_MARKERS, 64 * 1024)) return true;
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    return false;
  }
  let dir = dirname(real);
  for (let hop = 0; hop < 6; hop += 1) {
    const manifest = join(dir, "package.json");
    try {
      const pkg = JSON.parse(await readFile(manifest, "utf8")) as {
        name?: string;
      };
      const name = pkg.name?.toLowerCase();
      return name !== undefined && PI_PACKAGE_NAMES.has(name);
    } catch {
    }
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
  return false;
}

export async function resolveProvider(
  provider: RemoteProvider,
): Promise<string> {
  const windows = process.platform === "win32";
  if (windows && provider === "antigravity")
    throw new Error("Antigravity CLI is not available on Windows");
  for (const directory of providerDirectories(provider)) {
    if (!directory) continue;
    for (const name of binaryNames[provider]) {
      for (const extension of windows
        ? [".exe", ".cmd", ".bat", ".com"]
        : [""]) {
        const candidate = join(
          directory.replace(/^"|"$/g, ""),
          name + extension,
        );
        try {
          await access(candidate, windows ? constants.F_OK : constants.X_OK);
          if (!(await stat(candidate)).isFile()) continue;
          await providerLaunch(candidate, []);
          if (!(await matchesProvider(candidate, provider, name))) continue;
          return candidate;
        } catch {
        }
      }
    }
  }
  throw new Error(
    `${provider} is not installed on this host or is missing from its PATH. Install its native CLI or standard npm package.`,
  );
}

const MINIMAX_VERSIONED_POINTER = 'SET /P MCODE_RELEASE=<"%~dp0current"';
const MINIMAX_VERSIONED_CALL =
  'CALL "%~dp0releases\\%MCODE_RELEASE%\\.mcode-launcher.cmd"';
const MINIMAX_RELEASE_KEY = /^[0-9A-Za-z][0-9A-Za-z._-]*$/;

async function minimaxCmdEntry(
  content: string,
  shimPath: string,
): Promise<string | undefined> {
  const match = /"%~?dp0%?\\?([^"%]+\.(?:c|m)?js)"/iu.exec(content);
  if (!match?.[1]) return undefined;
  const entry = join(
    dirname(shimPath),
    ...match[1].split(/[\\/]/u).filter(Boolean),
  );
  try {
    return (await stat(entry)).isFile() ? entry : undefined;
  } catch {
    return undefined;
  }
}

// EXTERNAL(MiniMax Code): MiniMax Code's official Windows installer writes a versioned
// mcode.cmd that reads the current file and delegates to
// releases/<release>/.mcode-launcher.cmd.
async function minimaxWindowsEntry(
  launcher: string,
): Promise<string | undefined> {
  let content: string;
  try {
    content = await readFile(launcher, "utf8");
  } catch {
    return undefined;
  }
  const shim = await minimaxCmdEntry(content, launcher);
  if (shim) return shim;
  if (
    !content.includes(MINIMAX_VERSIONED_POINTER) ||
    !content.includes(MINIMAX_VERSIONED_CALL)
  )
    return undefined;
  const prefix = dirname(launcher);
  try {
    const release = (await readFile(join(prefix, "current"), "utf8")).trim();
    if (!MINIMAX_RELEASE_KEY.test(release)) return undefined;
    const releaseLauncher = join(
      prefix,
      "releases",
      release,
      ".mcode-launcher.cmd",
    );
    return await minimaxCmdEntry(
      await readFile(releaseLauncher, "utf8"),
      releaseLauncher,
    );
  } catch {
    return undefined;
  }
}

// EXTERNAL(Windows / npm): Windows cannot spawn .cmd wrappers directly without a shell, so npm
// .cmd shims must be parsed to run their underlying JS entry point with Node while preserving
// argv.
export async function providerLaunch(
  command: string,
  args: string[],
  platform = process.platform,
): Promise<{ command: string; args: string[] }> {
  if (platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const name = basename(command, extname(command)).toLowerCase();
    if (name === "mcode") {
      const entry = await minimaxWindowsEntry(command);
      if (!entry) throw new Error("Unsupported Windows provider launcher");
      return { command: process.execPath, args: [entry, ...args] };
    }
    const relative = npmEntries[name];
    if (!relative) throw new Error("Unsupported Windows provider launcher");
    const entry = join(dirname(command), relative);
    if (!(await stat(entry)).isFile())
      throw new Error("Missing npm provider entry point");
    return { command: process.execPath, args: [entry, ...args] };
  }
  if (/\.(cjs|mjs|js)$/i.test(command))
    return { command: process.execPath, args: [command, ...args] };
  return { command, args };
}
