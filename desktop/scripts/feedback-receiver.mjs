#!/usr/bin/env node
// Local receiver for in-app feedback, so delivery can be verified end to end
// without the public endpoint. Each report is appended as one JSON line.
//
//   node scripts/feedback-receiver.mjs --log ~/vibegrid-feedback.jsonl
//
// The script prints the URL to hand to the app, either as the environment for
// a dev run or through the inline default at build time:
//
//   VIBEGRID_FEEDBACK_ENDPOINT=<printed POST URL> npm run tauri dev
//   VIBEGRID_FEEDBACK_ENDPOINT=<printed POST URL> npm run build:native
//
// `--fail` refuses every report with the endpoint's own error shape, which
// exercises the dialog's failure path.

import { appendFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

/** Starts a receiver on `127.0.0.1`; port 0 picks a free one. */
export async function startReceiver({ port = 0, log, fail = false } = {}) {
  if (!log) throw new Error("startReceiver needs a log path");
  mkdirSync(dirname(log), { recursive: true });
  const server = createServer((request, response) => {
    if (request.method !== "POST") {
      response.writeHead(405, { "content-type": "application/json" });
      response.end('{"error":"The feedback receiver only accepts POST."}');
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (fail) {
        response.writeHead(500, { "content-type": "application/json" });
        response.end('{"error":"The receiver is in --fail mode."}');
        return;
      }
      appendFileSync(log, `${body.trim()}\n`);
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: bound } = server.address();
  return {
    endpoint: `http://127.0.0.1:${bound}/feedback`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (flag, fallback) => {
    const position = args.indexOf(flag);
    return position >= 0 ? args[position + 1] : fallback;
  };
  const log = valueOf("--log", "feedback.jsonl");
  const port = Number(valueOf("--port", "0"));
  const receiver = await startReceiver({ port, log, fail: args.includes("--fail") });
  console.log("Feedback receiver is up.");
  console.log(`POST ${receiver.endpoint}`);
  console.log(`Reports are appended to ${log}`);
  if (args.includes("--fail")) console.log("Every report will be refused.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
