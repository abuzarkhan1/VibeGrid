import { readFile, writeFile, mkdir } from "node:fs/promises";
import { basename } from "node:path";

const root = new URL("../../", import.meta.url);
const target = new URL("website/vibegrid-mock/src/signature/", root);
const check = process.argv.includes("--check");
await readFile(new URL("website/vibegrid-mock/package.json", root));
if (!check) await mkdir(target, { recursive: true });
for (const path of [
  "contracts/signature/palette.json",
  "contracts/signature/surfaces.css",
  "desktop/src/features/themes/signature/terminal.ts",
  "desktop/src/features/themes/signature/Horizon.tsx",
  "desktop/src/assets/fonts/Inter-Latin.woff2",
  "desktop/src/assets/fonts/Inter-LICENSE.txt",
]) {
  const source = await readFile(new URL(path, root));
  const destination = new URL(basename(path), target);
  if (!check) await writeFile(destination, source);
  else if (!source.equals(await readFile(destination))) {
    console.error("Preview needs sync", path);
    process.exitCode = 1;
  }
}
