// Puts the browser sidecar where Tauri's externalBin lookup expects it.
//
// `tauri build` resolves `binaries/vibegrid-bridge-<host-triple>` before it
// starts, then copies that file beside the app binary (Contents/MacOS on
// macOS), which is the first place `browser::sidecar_binary` looks. The sidecar
// is its own bin target and links nothing from the app crate, so building it
// here does not rebuild the app.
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

  // `tauri build --target` runs this script as beforeBuildCommand, and Tauri
  // exposes the triple so a cross-arch release can stage the matching sidecar.
  // The CLI looks for binaries/vibegrid-bridge-<that triple>.
  const target = process.env.TAURI_ENV_TARGET_TRIPLE || host;
  const crossArgs = target === host ? [] : ["--target", target];

  const isWindowsTarget =
    target.includes("windows") || (process.platform === "win32" && !target);
  const isCrossWin = isWindowsTarget && process.platform !== "win32";
  const suffix = isWindowsTarget ? ".exe" : "";

  // Both sidecars ship beside the app: the browser bridge and the MCP
  // connector relay. Each is its own bin target.
  const sidecars = [
    "vibegrid-bridge",
    "vibegrid-connector",
    "vibegrid-external",
  ];

  const env = {
    ...process.env,
    PATH: buildSidecarPath(process.platform, process.env, delimiter),
    // Tauri validates externalBin while compiling any package binary, including
    // the sidecars themselves. Bundle staging happens after they are built.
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
        // Debug is cargo's default, and passing `--debug` is an error.
        ...(debug ? [] : ["--release"]),
        ...crossArgs,
        "--manifest-path",
        join(root, "src-tauri", "Cargo.toml"),
      ],
      { stdio: "inherit", env },
    );
  }

  // The manifest belongs to a workspace, so cargo's target directory is the
  // workspace root's — not src-tauri/target. Ask cargo instead of guessing.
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
