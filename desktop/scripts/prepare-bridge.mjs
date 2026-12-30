import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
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
  const debug =
    process.argv.includes("--debug") ||
    process.env.TAURI_ENV_DEBUG === "true" ||
    process.env.TAURI_ENV_DEBUG === "1";
  const profile = debug ? "debug" : "release";

  const env = {
    ...process.env,
    PATH: buildSidecarPath(process.platform, process.env, delimiter),
  };
  // EXTERNAL(Tauri): Keep TAURI_CONFIG identical to the surrounding `tauri build`
  // invocation (or unset outside it) so tauri-build fingerprints and build-script
  // outputs match the main cargo build and compiled dependencies are reused.
  if (process.env.TAURI_CONFIG === undefined) {
    delete env.TAURI_CONFIG;
  }
  // EXTERNAL(Tauri): `tauri build` sets these only for its own cargo step, after
  // beforeBuildCommand. Without them the sidecar build compiles C dependencies with other
  // settings and the app step recompiles them, with everything that depends on them.
  if (!debug) {
    env.STATIC_VCRUNTIME ??= "true";
    if (process.platform === "darwin") env.MACOSX_DEPLOYMENT_TARGET ??= "10.13";
  }

  const host = execFileSync("rustc", ["-vV"], { encoding: "utf8", env })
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

  const outDir = join(root, "src-tauri", "binaries");
  mkdirSync(outDir, { recursive: true });

  // EXTERNAL(Tauri): tauri-build verifies bundle.externalBin sidecar paths exist during
  // Cargo build scripts, so missing placeholders are staged before the build and replaced
  // by the real binaries afterwards.
  const createdPlaceholders = [];
  for (const sidecar of sidecars) {
    const destination = join(outDir, `${sidecar}-${target}${suffix}`);
    if (!existsSync(destination)) {
      writeFileSync(destination, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      createdPlaceholders.push(destination);
    }
  }

  const cargoSubcommand = isCrossWin ? ["xwin", "build"] : ["build"];
  try {
    execFileSync(
      "cargo",
      [
        ...cargoSubcommand,
        ...sidecars.flatMap((sidecar) => ["--bin", sidecar]),
        // EXTERNAL(Cargo): cargo build defaults to the debug profile and rejects an explicit
        // --debug flag as an error.
        ...(debug ? [] : ["--release"]),
        // EXTERNAL(Tauri): Release `tauri build` compiles the app with `tauri/custom-protocol`;
        // matching it here lets the main cargo step reuse tauri and vibegrid artifacts.
        ...(debug ? [] : ["--features", "tauri/custom-protocol"]),
        ...crossArgs,
        "--manifest-path",
        join(root, "src-tauri", "Cargo.toml"),
      ],
      { stdio: "inherit", env },
    );
  } catch (error) {
    for (const placeholder of createdPlaceholders) {
      if (existsSync(placeholder)) unlinkSync(placeholder);
    }
    throw error;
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
  for (const sidecar of sidecars) {
    const source = join(
      targetDir,
      ...(target === host ? [] : [target]),
      profile,
      `${sidecar}${suffix}`,
    );
    if (!existsSync(source)) {
      throw new Error(`Sidecar cargo build did not produce ${source}`);
    }
    const destination = join(outDir, `${sidecar}-${target}${suffix}`);
    const built = readFileSync(source);
    if (!existsSync(destination) || !readFileSync(destination).equals(built)) {
      copyFileSync(source, destination);
    }
    if (!isWindowsTarget) chmodSync(destination, 0o755);
    console.log(`Prepared ${destination} from ${source}`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  prepareSidecars();
}
