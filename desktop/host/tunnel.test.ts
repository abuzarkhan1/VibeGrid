import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TunnelSupervisor, type TunnelChild } from "./tunnel";

class FakeChild extends EventEmitter implements TunnelChild {
  stdout = new EventEmitter() as TunnelChild["stdout"];
  stderr = new EventEmitter() as TunnelChild["stderr"];
  ready = vi.fn();
  killed: string[] = [];
  kill(signal?: NodeJS.Signals) {
    this.killed.push(signal ?? "SIGTERM");
    return true;
  }
}

const emitReady = (child: FakeChild) =>
  queueMicrotask(() => child.stderr.emit("data", "INF Registered tunnel connection connIndex=0\n"));

const versionChild = () => {
  const child = new FakeChild();
  queueMicrotask(() => {
    child.stdout.emit("data", "cloudflared version 2025.2.0 (fake)\n");
    child.emit("exit", 0);
  });
  return child;
};

const fakeSpawn = () => {
  const calls: { binary: string; args: string[]; env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
  const spawnImpl = vi.fn((binary: string, args: string[], env: NodeJS.ProcessEnv) => {
    const child = args[0] === "--version" ? versionChild() : new FakeChild();
    calls.push({ binary, args, env, child });
    return child;
  });
  return { spawnImpl, calls, runs: () => calls.filter((call) => call.args[0] !== "--version") };
};

const config = { hostname: "mac-mini.example.com", token: "cloudflare-secret" };

afterEach(() => vi.useRealTimers());

describe("tunnel supervisor", () => {
  it("runs pinned cloudflared with the token only in its environment", async () => {
    const { spawnImpl, runs } = fakeSpawn();
    const supervisor = new TunnelSupervisor({
      config,
      spawnImpl,
      log: () => {},
    });
    supervisor.start();
    const run = runs()[0];
    expect(run.args).toEqual(["tunnel", "--no-autoupdate", "run"]);
    expect(run.env.TUNNEL_TOKEN).toBe("cloudflare-secret");
    expect(run.args.join(" ")).not.toContain("cloudflare-secret");
    expect(run.binary).toBe("cloudflared");
    emitReady(run.child);
    await vi.waitFor(() => expect(supervisor.status().state).toBe("running"));
    expect(supervisor.status()).toMatchObject({
      hostname: "mac-mini.example.com",
      lastError: null,
    });
    expect(JSON.stringify(supervisor.status())).not.toContain("cloudflare-secret");
    await supervisor.stop();
    expect(run.child.killed).toEqual(["SIGTERM"]);
    expect(supervisor.status().state).toBe("stopped");
  });

  it("backs off 1s, 2s, 4s after unexpected exits and stops retrying when stopped", async () => {
    vi.useFakeTimers();
    const { spawnImpl, runs } = fakeSpawn();
    const supervisor = new TunnelSupervisor({ config, spawnImpl, log: () => {} });
    supervisor.start();
    runs()[0].child.emit("exit", 1);
    expect(supervisor.status().state).toBe("error");
    await vi.advanceTimersByTimeAsync(999);
    expect(runs()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs()).toHaveLength(2);
    expect(supervisor.status().restarts).toBe(1);
    runs()[1].child.emit("exit", 1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(runs()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs()).toHaveLength(3);
    runs()[2].child.emit("exit", 1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(runs()).toHaveLength(4);
    await supervisor.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(runs()).toHaveLength(4);
  });

  it("kills a child that never connects and reports the timeout", async () => {
    vi.useFakeTimers();
    const { spawnImpl, runs } = fakeSpawn();
    const supervisor = new TunnelSupervisor({
      config,
      spawnImpl,
      readinessMs: 5_000,
      log: () => {},
    });
    supervisor.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runs()[0].child.killed).toEqual(["SIGTERM"]);
    expect(supervisor.status()).toMatchObject({
      state: "error",
      lastError: "The tunnel did not connect in time",
    });
    await supervisor.stop();
  });

  it("reloads a new hostname and token without leaving the old child running", async () => {
    const { spawnImpl, runs } = fakeSpawn();
    const supervisor = new TunnelSupervisor({ config, spawnImpl, log: () => {} });
    supervisor.start();
    emitReady(runs()[0].child);
    await vi.waitFor(() => expect(supervisor.status().state).toBe("running"));
    supervisor.reload({ hostname: "other.example.com", token: "next-token" });
    expect(runs()[0].child.killed).toEqual(["SIGTERM"]);
    expect(runs()[1].env.TUNNEL_TOKEN).toBe("next-token");
    expect(supervisor.status().hostname).toBe("other.example.com");
    emitReady(runs()[1].child);
    await vi.waitFor(() => expect(supervisor.status().state).toBe("running"));
    await supervisor.stop();
  });

  it("requires an explicit cloudflared binary when one is configured", async () => {
    const { spawnImpl, runs } = fakeSpawn();
    const supervisor = new TunnelSupervisor({
      config: { ...config, binary: "/opt/cloudflared" },
      spawnImpl,
      log: () => {},
    });
    supervisor.start();
    expect(runs()[0].binary).toBe("/opt/cloudflared");
    await supervisor.stop();
  });
});

describe("tunnel supervisor with a real child", () => {
  it("delivers the token through the environment only and reports readiness", async () => {
    const directory = mkdtempSync(join(tmpdir(), "vibegrid-tunnel-child-"));
    const script = join(directory, "fake-cloudflared.mjs");
    const record = join(directory, "record.json");
    writeFileSync(
      script,
      `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("cloudflared version 2025.2.0 (fake)");
  process.exit(0);
}
writeFileSync(process.env.FAKE_RECORD, JSON.stringify({ args, token: process.env.TUNNEL_TOKEN ?? null }));
setTimeout(() => process.stderr.write("INF Registered tunnel connection connIndex=0\\n"), 20);
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 1000);
`,
    );
    const supervisor = new TunnelSupervisor({
      config,
      log: () => {},
      spawnImpl: (_binary, args, env) =>
        spawn(process.execPath, [script, ...args], {
          env: { ...env, FAKE_RECORD: record },
          stdio: ["ignore", "pipe", "pipe"],
        }),
    });
    try {
      supervisor.start();
      await vi.waitFor(() => expect(supervisor.status().state).toBe("running"), {
        timeout: 10_000,
      });
      const captured = JSON.parse(readFileSync(record, "utf8"));
      expect(captured.args).toEqual(["tunnel", "--no-autoupdate", "run"]);
      expect(captured.args.join(" ")).not.toContain("cloudflare-secret");
      expect(captured.token).toBe("cloudflare-secret");
      await vi.waitFor(() =>
        expect(supervisor.status().version).toContain("2025.2.0"),
      );
    } finally {
      await supervisor.stop();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
