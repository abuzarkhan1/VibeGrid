const assert = require("node:assert/strict");
const { test } = require("node:test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { releaseChannel, updaterEndpoint } = require("./release-channel.cjs");

test("stable tags, including hyphens in build metadata, use the stable feed", () => {
  for (const tag of ["v0.9.1", "v0.9.1+build-beta"]) {
    assert.deepEqual(releaseChannel(tag), {
      prerelease: false,
      feedKey: "latest.json",
    });
  }
});

test("prerelease tags use only the beta feed", () => {
  for (const tag of ["v0.9.1-beta", "v0.9.1-beta.1+build"]) {
    assert.deepEqual(releaseChannel(tag), {
      prerelease: true,
      feedKey: "beta/latest.json",
    });
  }
});

test("non-release refs are rejected", () => {
  for (const tag of ["main", "vnext", "", "v0.9.1/beta"]) {
    assert.throws(() => releaseChannel(tag), /Expected a release tag/);
  }
});

test("stable builds preserve the configured endpoint", () => {
  assert.equal(
    updaterEndpoint({
      GITHUB_REF_NAME: "v0.9.1",
      TAURI_UPDATER_ENDPOINT: "https://updates.example.com/stable.json",
      R2_PUBLIC_BASE_URL: "https://cdn.example.com",
    }),
    "https://updates.example.com/stable.json",
  );
});

test("stable builds can use the R2 default", () => {
  assert.equal(
    updaterEndpoint({
      GITHUB_REF_NAME: "v0.9.1",
      R2_PUBLIC_BASE_URL: "https://cdn.example.com/",
    }),
    "https://cdn.example.com/latest.json",
  );
});

test("beta builds override a configured production endpoint", () => {
  assert.equal(
    updaterEndpoint({
      GITHUB_REF_NAME: "v0.9.1-beta.1",
      TAURI_UPDATER_ENDPOINT: "https://updates.example.com/stable.json",
      R2_PUBLIC_BASE_URL: "https://cdn.example.com/",
    }),
    "https://cdn.example.com/beta/latest.json",
  );
});

test("beta builds require an isolated R2 endpoint and HTTPS", () => {
  assert.throws(
    () =>
      updaterEndpoint({
        GITHUB_REF_NAME: "v0.9.1-beta.1",
        TAURI_UPDATER_ENDPOINT: "https://updates.example.com/stable.json",
      }),
    /R2_PUBLIC_BASE_URL is required/,
  );
  assert.throws(
    () =>
      updaterEndpoint({
        GITHUB_REF_NAME: "v0.9.1-beta.1",
        R2_PUBLIC_BASE_URL: "http://cdn.example.com",
      }),
    /must use HTTPS/,
  );
});

test("the CLI exports the same channel used for feed publication", () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "vibegrid-release-channel-"),
  );
  try {
    const envFile = path.join(dir, "github-env");
    execFileSync(
      process.execPath,
      [path.join(__dirname, "release-channel.cjs")],
      {
        env: {
          ...process.env,
          GITHUB_REF_NAME: "v0.9.1-beta.1",
          GITHUB_ENV: envFile,
        },
      },
    );
    assert.equal(
      fs.readFileSync(envFile, "utf8"),
      "RELEASE_PRERELEASE=true\nUPDATER_FEED_KEY=beta/latest.json\n",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows sidecar PATH uses semicolons without POSIX LLVM directories", async () => {
  const { buildSidecarPath } = await import("./prepare-bridge.mjs");
  const home = "C:/Users/runner";
  const windowsPath = "C:\\Tools\\Cargo\\bin;C:\\Windows\\System32";
  assert.equal(
    buildSidecarPath("win32", { HOME: home, PATH: windowsPath }, ";"),
    `${path.join(home, ".cargo", "bin")};${windowsPath}`,
  );
});

test("POSIX sidecar PATH keeps LLVM and Cargo lookup directories", async () => {
  const { buildSidecarPath } = await import("./prepare-bridge.mjs");
  assert.equal(
    buildSidecarPath(
      "darwin",
      { HOME: "/Users/runner", PATH: "/usr/bin:/bin" },
      ":",
    ),
    "/opt/homebrew/opt/llvm/bin:/usr/local/opt/llvm/bin:/Users/runner/.cargo/bin:/usr/bin:/bin",
  );
});

test("sidecar cross-build clears externalBin before the binary exists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibegrid-sidecars-"));
  try {
    const scripts = path.join(dir, "scripts");
    const bin = path.join(dir, "bin");
    const targetDir = path.join(dir, "target");
    fs.mkdirSync(scripts, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.join(dir, "src-tauri"), { recursive: true });
    fs.copyFileSync(
      path.join(__dirname, "prepare-bridge.mjs"),
      path.join(scripts, "prepare-bridge.mjs"),
    );

    const writeExecutable = (name, source) => {
      const file = path.join(bin, name);
      fs.writeFileSync(file, `#!/usr/bin/env node\n${source}`, { mode: 0o755 });
      if (process.platform === "win32") {
        fs.writeFileSync(
          `${file}.cmd`,
          `@echo off\r\n"${process.execPath}" "${file}" %*\r\n`,
        );
      }
    };

    writeExecutable(
      "rustc",
      'console.log("host: aarch64-apple-darwin");',
    );
    writeExecutable(
      "cargo",
      `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args[0] === "metadata") {
  console.log(JSON.stringify({ target_directory: process.env.CARGO_TARGET_DIR }));
  process.exit(0);
}
const config = JSON.parse(process.env.TAURI_CONFIG || "{}");
if (!Array.isArray(config.bundle?.externalBin) || config.bundle.externalBin.length !== 0) {
  console.error("sidecar build still requires external binaries");
  process.exit(3);
}
const bin = args[args.indexOf("--bin") + 1];
const target = args[args.indexOf("--target") + 1] || process.env.TAURI_ENV_TARGET_TRIPLE;
const output = path.join(process.env.CARGO_TARGET_DIR, target, "debug", bin + ".exe");
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, "windows sidecar");
`,
    );

    execFileSync(
      process.execPath,
      [fs.realpathSync(path.join(scripts, "prepare-bridge.mjs")), "--debug"],
      {
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          HOME: dir,
          CARGO_TARGET_DIR: targetDir,
          TAURI_ENV_TARGET_TRIPLE: "x86_64-pc-windows-msvc",
        },
      },
    );

    for (const sidecar of ["vibegrid-bridge", "vibegrid-connector", "vibegrid-external"]) {
      assert.equal(
        fs.readFileSync(
          path.join(dir, "src-tauri", "binaries", `${sidecar}-x86_64-pc-windows-msvc.exe`),
          "utf8",
        ),
        "windows sidecar",
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("connector Unicode folding is available on every target", () => {
  const manifest = fs.readFileSync(
    path.join(__dirname, "..", "crates", "vibegrid-app-core", "Cargo.toml"),
    "utf8",
  );
  const section = (name) => {
    const start = manifest.indexOf(`[${name}]\n`);
    assert.notEqual(start, -1, name);
    const end = manifest.indexOf("\n[", start + 1);
    return manifest.slice(start, end === -1 ? manifest.length : end);
  };
  assert.match(
    section("dependencies"),
    /^unicode-normalization = "0\.1"$/m,
  );
  assert.doesNotMatch(
    section("target.'cfg(target_os = \"macos\")'.dependencies"),
    /^unicode-normalization = /m,
  );
});

const expectedSidecars = [
  "binaries/vibegrid-bridge",
  "binaries/vibegrid-connector",
  "binaries/vibegrid-external",
];

test("every Tauri bundle config ships all runtime sidecars", () => {
  for (const config of [
    "tauri.conf.json",
    "tauri.bundle.conf.json",
    "tauri.windows.conf.json",
  ]) {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(__dirname, "..", "src-tauri", config), "utf8"),
    );
    assert.deepEqual(parsed.bundle.externalBin, expectedSidecars, config);
  }
});

test("every release override preserves all runtime sidecars", () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, "..", "..", ".github", "workflows", "release.yml"),
    "utf8",
  );
  const overrides = [
    ...[...workflow.matchAll(/externalBin:\s*\[([^\]]*)\]/g)],
    ...[...workflow.matchAll(/externalBin\s*=\s*@\(([^)]*)\)/g)],
  ];
  assert.equal(overrides.length, 3);
  for (const override of overrides) {
    const sidecars = [
      ...override[1].matchAll(/binaries\/vibegrid-[a-z-]+/g),
    ].map((match) => match[0]);
    assert.deepEqual(sidecars, expectedSidecars);
  }
});
