import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { startReceiver } from "./feedback-receiver.mjs";

function logPath() {
  return join(mkdtempSync(join(tmpdir(), "feedback-receiver-")), "reports.jsonl");
}

function report(details = "The model picker shows a stale name.") {
  return {
    category: "bug",
    details,
    summary: "I ran into a bug in VibeGrid 0.1.4.",
    diagnostics: { appVersion: "0.1.4", submittedAt: "2026-11-10T09:30:00.000Z" },
  };
}

async function post(endpoint, payload) {
  return fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

test("acknowledges a report and appends one JSON line per submission", async (t) => {
  const log = logPath();
  const receiver = await startReceiver({ log });
  t.after(() => receiver.close());
  const first = report();
  const second = report("Second report.");
  for (const payload of [first, second]) {
    const response = await post(receiver.endpoint, payload);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json");
    assert.deepEqual(await response.json(), { ok: true });
  }
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), first);
  assert.deepEqual(JSON.parse(lines[1]), second);
});

test("serves the path feedback::submit posts to", async (t) => {
  const receiver = await startReceiver({ log: logPath() });
  t.after(() => receiver.close());
  assert.equal(new URL(receiver.endpoint).pathname, "/feedback");
});

test("--fail mode refuses the report and records nothing", async (t) => {
  const log = logPath();
  const receiver = await startReceiver({ log, fail: true });
  t.after(() => receiver.close());
  const response = await post(receiver.endpoint, report());
  assert.equal(response.status, 500);
  const payload = await response.json();
  assert.equal(typeof payload.error, "string");
  assert.equal(existsSync(log), false);
});

test("the CLI prints the endpoint a reporter can export", async (t) => {
  const log = join(mkdtempSync(join(tmpdir(), "feedback-receiver-cli-")), "reports.jsonl");
  const child = spawn(
    process.execPath,
    ["scripts/feedback-receiver.mjs", "--port", "0", "--log", log],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => child.kill());
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("The receiver did not print its endpoint.")),
      5_000,
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = /^POST (http:\S+)$/m.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`The receiver exited with ${code}.`));
    });
  });
  const response = await post(endpoint, report());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(JSON.parse(lines[0]).details, "The model picker shows a stale name.");
});
