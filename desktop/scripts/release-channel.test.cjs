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

test("sidecar preparation builds once per invocation and reuses Tauri config and features", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibegrid-sidecars-"));
  try {
    const scripts = path.join(dir, "scripts");
    const bin = path.join(dir, "bin");
    const targetDir = path.join(dir, "target");
    const logFile = path.join(dir, "cargo-builds.jsonl");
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

    writeExecutable("rustc", 'console.log("host: aarch64-apple-darwin");');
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
if (process.env.MOCK_FAIL === "1") process.exit(7);
const bins = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--bin") bins.push(args[i + 1]);
const targetIndex = args.indexOf("--target");
const target = targetIndex === -1 ? (process.env.TAURI_ENV_TARGET_TRIPLE || "aarch64-apple-darwin") : args[targetIndex + 1];
const profile = args.includes("--release") ? "release" : "debug";
const suffix = target.includes("windows") ? ".exe" : "";
for (const name of ["vibegrid-bridge", "vibegrid-connector", "vibegrid-external"]) {
  const staged = path.join(process.env.MOCK_ROOT, "src-tauri", "binaries", name + "-" + target + suffix);
  if (!fs.existsSync(staged) || fs.statSync(staged).size === 0) {
    console.error("missing externalBin placeholder: " + staged);
    process.exit(3);
  }
}
fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({ args, tauriConfig: process.env.TAURI_CONFIG ?? null, bins }) + "\\n");
for (const bin of bins) {
  const output = path.join(process.env.CARGO_TARGET_DIR, ...(target === "aarch64-apple-darwin" ? [] : [target]), profile, bin + suffix);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, "built sidecar: " + bin + " " + profile);
}
`,
    );

    const script = fs.realpathSync(path.join(scripts, "prepare-bridge.mjs"));
    const baseEnv = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      HOME: dir,
      CARGO_TARGET_DIR: targetDir,
      MOCK_LOG: logFile,
      MOCK_ROOT: dir,
      TAURI_CONFIG: undefined,
      TAURI_ENV_TARGET_TRIPLE: undefined,
      TAURI_ENV_DEBUG: undefined,
      MOCK_FAIL: undefined,
    };
    const sidecars = [
      "vibegrid-bridge",
      "vibegrid-connector",
      "vibegrid-external",
    ];

    execFileSync(process.execPath, [script], {
      env: {
        ...baseEnv,
        TAURI_ENV_TARGET_TRIPLE: "x86_64-pc-windows-msvc",
        TAURI_CONFIG: '{"bundle":{"createUpdaterArtifacts":true}}',
      },
    });

    let records = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(records.length, 1);
    assert.ok(records[0].args.includes("build"));
    assert.equal(records[0].args.includes("xwin"), process.platform !== "win32");
    assert.deepEqual(records[0].bins, sidecars);
    assert.ok(records[0].args.includes("--release"));
    assert.ok(records[0].args.includes("tauri/custom-protocol"));
    assert.equal(records[0].args[records[0].args.indexOf("--target") + 1], "x86_64-pc-windows-msvc");
    assert.equal(records[0].tauriConfig, '{"bundle":{"createUpdaterArtifacts":true}}');
    for (const sidecar of sidecars) {
      assert.equal(
        fs.readFileSync(
          path.join(dir, "src-tauri", "binaries", `${sidecar}-x86_64-pc-windows-msvc.exe`),
          "utf8",
        ),
        `built sidecar: ${sidecar} release`,
      );
    }

    execFileSync(process.execPath, [script, "--debug"], { env: baseEnv });
    records = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(records.length, 2);
    assert.equal(records[1].args.includes("--release"), false);
    assert.equal(records[1].args.includes("tauri/custom-protocol"), false);
    assert.equal(records[1].args.includes("--target"), false);
    assert.equal(records[1].tauriConfig, null);
    for (const sidecar of sidecars) {
      assert.equal(
        fs.readFileSync(
          path.join(dir, "src-tauri", "binaries", `${sidecar}-aarch64-apple-darwin`),
          "utf8",
        ),
        `built sidecar: ${sidecar} debug`,
      );
    }

    assert.throws(() =>
      execFileSync(process.execPath, [script], {
        stdio: "pipe",
        env: {
          ...baseEnv,
          TAURI_ENV_TARGET_TRIPLE: "x86_64-unknown-linux-gnu",
          MOCK_FAIL: "1",
        },
      }),
    );
    assert.equal(
      fs.existsSync(
        path.join(dir, "src-tauri", "binaries", "vibegrid-bridge-x86_64-unknown-linux-gnu"),
      ),
      false,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("connector Unicode folding is available on every target", () => {
  const manifest = fs.readFileSync(
    path.join(__dirname, "..", "crates", "vibegrid-app", "Cargo.toml"),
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
