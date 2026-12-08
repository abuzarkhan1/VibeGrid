import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { execFileSync } from "node:child_process";

const [artifacts, output, tag, repository] = process.argv.slice(2);
const match = /^v(\d+\.\d+\.\d+)-beta\.\d+$/.exec(tag ?? "");
if (!match || !artifacts || !output || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) {
  throw new Error("Usage: assemble-beta-update.mjs <artifacts> <output> <beta tag> <owner/repo>");
}
const [, version] = match;
const config = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
if (config.version !== version) throw new Error("Beta tag does not match the source version");

const files = await readdir(artifacts, { recursive: true });
function artifact(pattern, versioned = true) {
  const matches = files.filter((path) => pattern.test(basename(path)));
  if (matches.length !== 1) throw new Error(`Expected one artifact matching ${pattern}; got ${matches.length}`);
  const path = join(artifacts, matches[0]);
  if (versioned && !basename(path).includes(version)) throw new Error(`Unexpected artifact version: ${path}`);
  return path;
}

const targets = {
  "darwin-aarch64": artifact(/\.app\.tar\.gz$/, false),
  "windows-x86_64": artifact(/_x64-setup\.exe$/),
  "linux-x86_64": artifact(/_amd64\.AppImage$/),
};
const installers = [artifact(/_aarch64\.dmg$/), artifact(/_amd64\.deb$/)];
const platforms = {};
const scratch = await mkdtemp(join(tmpdir(), "vibegrid-verify-"));
try {
  const publicKey = join(scratch, "update.pub");
  const signaturePath = join(scratch, "update.sig");
  await writeFile(publicKey, Buffer.from(config.plugins.updater.pubkey, "base64"));
  for (const [target, path] of Object.entries(targets)) {
    const signature = (await readFile(`${path}.sig`, "utf8")).trim();
    await writeFile(signaturePath, Buffer.from(signature, "base64"));
    execFileSync("minisign", ["-Vm", path, "-p", publicKey, "-x", signaturePath], { stdio: "inherit" });
    platforms[target] = {
      signature,
      url: `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(basename(path))}`,
    };
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}

const packages = [...installers, ...Object.values(targets)];
const sums = [];
for (const path of packages) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  sums.push(`${hash.digest("hex")}  ${basename(path)}`);
}
await writeFile(join(output, "SHA256SUMS.txt"), sums.join("\n") + "\n");
await writeFile(join(output, "beta.json"), JSON.stringify({ version, platforms }, null, 2) + "\n");
