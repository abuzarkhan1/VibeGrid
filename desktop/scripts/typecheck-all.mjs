import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const tscBin = require.resolve("typescript/bin/tsc");
const prettyArgs = process.stdout.isTTY ? [] : ["--pretty", "false"];

const checks = [
  { name: "app", args: ["--noEmit"] },
  { name: "tests", args: ["--noEmit", "-p", "tsconfig.test.json"] },
  { name: "browser", args: ["--noEmit", "-p", "tests/browser/tsconfig.json"] },
  { name: "e2e", args: ["--noEmit", "-p", "tests/e2e/tsconfig.json"] },
];

const children = new Set();

function stopAll() {
  for (const child of children) {
    child.kill("SIGTERM");
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopAll();
    process.exit(1);
  });
}

const results = await Promise.all(
  checks.map(
    ({ name, args }) =>
      new Promise((resolvePromise) => {
        const child = spawn(process.execPath, [tscBin, ...args, ...prettyArgs], {
          cwd: root,
          stdio: "inherit",
        });
        children.add(child);
        child.on("error", (error) => {
          children.delete(child);
          console.error(`typecheck:${name} failed to start: ${error.message}`);
          resolvePromise({ name, code: 1 });
        });
        child.on("exit", (code, signal) => {
          children.delete(child);
          resolvePromise({ name, code: code ?? (signal ? 1 : 0) });
        });
      }),
  ),
);

const failed = results.filter((result) => result.code !== 0);
if (failed.length > 0) {
  console.error(
    `Typecheck failed: ${failed.map((result) => result.name).join(", ")}`,
  );
  process.exitCode = 1;
} else {
  console.log(`Typecheck passed (${results.map((r) => r.name).join(", ")})`);
}
