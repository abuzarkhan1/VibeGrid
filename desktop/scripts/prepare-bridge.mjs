import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function buildSidecarPath(platform, env, pathDelimiter) {
  return [
    ...(platform === "win32"
      ? []
      : ["/opt/homebrew/opt/llvm/bin", "/usr/local/opt/llvm/bin"]),
    env.HOME ? join(env.HOME, ".cargo", "bin") : "",
    env.PATH,
  ]
    .filter(Boolean)
    .join(pathDelimiter);
}

function prepareSidecars() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const debug = process.argv.includes("--debug");
  const profile = debug ? "debug" : "release";

  const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" })
    .split("\n")
    .find((line) => line.startsWith("host:"))
    ?.slice("host:".length)
    .trim();
  if (!host) throw new Error("Could not read the host triple from `rustc -vV`");

  // EXTERNAL(Tauri): Tauri sets TAURI_ENV_TARGET_TRIPLE during beforeBuildCommand cross-builds
  // and requires externalBin sidecars to be staged as binaries/<name>-<triple>.
  const target = process.env.TAURI_ENV_TARGET_TRIPLE || host;
  const crossArgs = target === host ? [] : ["--target", target];

  const isWindowsTarget =
    target.includes("windows") || (process.platform === "win32" && !target);
  const isCrossWin = isWindowsTarget && process.platform !== "win32";
  const suffix = isWindowsTarget ? ".exe" : "";

  const sidecars = [
    "vibegrid-bridge",
    "vibegrid-connector",
    "vibegrid-external",
  ];

  const env = {
    ...process.env,
    PATH: buildSidecarPath(process.platform, process.env, delimiter),
    // EXTERNAL(Tauri): Tauri validates bundle.externalBin paths during every Cargo binary
    // compilation, so externalBin must be overridden to [] while building the sidecars
    // themselves.
    TAURI_CONFIG: JSON.stringify({ bundle: { externalBin: [] } }),
  };

  const cargoSubcommand = isCrossWin ? ["xwin", "build"] : ["build"];

  for (const sidecar of sidecars) {
    execFileSync(
      "cargo",
      [
        ...cargoSubcommand,
        "--bin",
        sidecar,
        // EXTERNAL(Cargo): cargo build defaults to the debug profile and rejects an explicit
        // --debug flag as an error.
        ...(debug ? [] : ["--release"]),
        ...crossArgs,
        "--manifest-path",
        join(root, "src-tauri", "Cargo.toml"),
      ],
      { stdio: "inherit", env },
    );
  }

  // EXTERNAL(Cargo): In a Cargo workspace, Cargo places build targets under the workspace
  // root's target directory rather than the member crate's directory.
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--no-deps",
        "--manifest-path",
        join(root, "src-tauri", "Cargo.toml"),
      ],
      { encoding: "utf8", env },
    ),
  );
  const targetDir = process.env.CARGO_TARGET_DIR ?? metadata.target_directory;
  const outDir = join(root, "src-tauri", "binaries");
  mkdirSync(outDir, { recursive: true });
  for (const sidecar of sidecars) {
    const source = join(
      targetDir,
      ...(target === host ? [] : [target]),
      profile,
      `${sidecar}${suffix}`,
    );
    const destination = join(outDir, `${sidecar}-${target}${suffix}`);
    copyFileSync(source, destination);
    console.log(`Prepared ${destination} from ${source}`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  prepareSidecars();
}
