import { spawn } from "node:child_process";
import { Socket } from "node:net";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { constants, getPriority, setPriority } from "node:os";

// EXTERNAL(Node.js): In Node.js, wrapping a Unix pipe fd in net.Socket allows destroy() to
// cancel its pending read immediately, whereas fs.createReadStream can keep a libuv threadpool
// worker blocked during guard exit.
const parent = process.platform === "win32"
  ? createReadStream("/dev/null", { fd: 3, autoClose: false })
  : new Socket({ fd: 3, readable: true, writable: false });
parent.resume();
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Missing provider command");
const child = spawn(command, args, {
  cwd: process.cwd(),
  env: process.env,
  stdio: "pipe",
  detached: process.platform !== "win32",
  windowsHide: true,
});
if (process.env.VIBEGRID_KEEP_RESPONSIVE === "1" && child.pid) {
  try {
    setPriority(
      child.pid,
      process.platform === "win32"
        ? constants.priority.PRIORITY_BELOW_NORMAL
        : Math.max(getPriority(child.pid), 10),
    );
  } catch {
  }
}
process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.stdin.on("error", () => {});

let stopping = false;
let exitCode = 1;
let escalation;
let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  clearTimeout(escalation);
  parent.destroy();
  process.stdout.write("", () => {
    process.stderr.write("", () => process.exit(exitCode));
  });
}
function stopTree() {
  if (stopping) return;
  stopping = true;
  if (process.platform === "win32") {
    const killer = spawn(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
      ["/PID", String(child.pid), "/T", "/F"],
      {
        stdio: "ignore",
        windowsHide: true,
      },
    );
    killer.on("error", () => child.kill());
    killer.on("close", finish);
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      finish();
      return;
    }
    escalation = setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
      }
      finish();
    }, 1_000);
  }
}
parent.on("end", stopTree);
parent.on("error", stopTree);
process.on("SIGTERM", stopTree);
process.on("SIGINT", stopTree);
child.on("error", (error) => {
  console.error(error.message);
  stopTree();
});
child.on("close", (code) => {
  exitCode = code ?? 1;
  if (stopping && process.platform !== "win32") {
    try { process.kill(-child.pid, 0); }
    catch (error) {
      if (error.code === "ESRCH") finish();
    }
  }
  stopTree();
});
