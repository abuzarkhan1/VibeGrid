import { expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exec = promisify(execFile);

it(
  "starts detached, authenticates a device, revokes it, and stops independently of the launcher",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "vibegrid-cli-test-"));
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", resolve);
    });
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const cli = resolve("build/host/vibegrid-host.mjs");
    const run = (...args: string[]) =>
      exec(
        process.execPath,
        [cli, ...args, "--data-dir", directory, "--port", String(port)],
        { timeout: process.platform === "win32" ? 25_000 : 10_000 },
      );
    try {
      // A stale legacy PID now belongs to this unrelated test process.
      writeFileSync(join(directory, "owner.lock"), String(process.pid));
      expect((await run("start")).stdout).toContain("Host started");
      expect((await run("status")).stdout).toContain("Host is running");
      await expect(run("serve")).rejects.toThrow("A host already owns");
      const before = JSON.parse((await run("connection-info")).stdout);
      // Connecting to an existing host must not install a service or restart it.
      expect(JSON.parse((await run("service", "install")).stdout)).toEqual(
        before,
      );
      const device = JSON.parse(
        (await run("pair", "--name", "Test laptop")).stdout,
      ) as { id: string; token: string; environmentId: string };
      const describe = () =>
        fetch(`http://127.0.0.1:${port}/rpc`, {
          method: "POST",
          headers: { Authorization: `Bearer ${device.token}` },
          body: JSON.stringify({
            version: 1,
            method: "environment.describe",
            params: {},
          }),
        });
      const response = await describe();
      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as { result: { environmentId: string } })
          .result.environmentId,
      ).toBe(device.environmentId);
      if (process.platform !== "win32") {
        expect(statSync(directory).mode & 0o777).toBe(0o700);
        expect(statSync(join(directory, "running.json")).mode & 0o777).toBe(
          0o600,
        );
      }
      await run("revoke", device.id);
      await expect(run("revoke", device.id)).rejects.toThrow(
        "Device not found",
      );
      expect((await describe()).status).toBe(401);
      expect((await run("stop")).stdout).toContain("Host is stopping");
      await vi.waitFor(() =>
        expect(existsSync(join(directory, "running.json"))).toBe(false),
      );
      expect((await run("status")).stdout).toContain("Host is stopped");
    } finally {
      if (existsSync(join(directory, "running.json"))) {
        const state = JSON.parse(
          readFileSync(join(directory, "running.json"), "utf8"),
        ) as { pid: number };
        try {
          await run("stop");
        } catch {
          try {
            process.kill(state.pid, "SIGTERM");
          } catch {
            /* gone */
          }
        }
        await vi.waitFor(() =>
          expect(existsSync(join(directory, "running.json"))).toBe(false),
        );
      }
      rmSync(directory, { recursive: true, force: true });
    }
  },
  process.platform === "win32" ? 60_000 : 20_000,
);

it(
  "configures, reports, and disables a Cloudflare tunnel without printing its token",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "vibegrid-cli-tunnel-"));
    const actions: string[] = [];
    const secret = "lifecycle-secret";
    const fake = createHttpServer((request, response) => {
      if (request.headers.authorization !== `Bearer ${secret}`) {
        response.writeHead(403).end();
        return;
      }
      let body = "";
      request.on("data", (chunk) => (body += String(chunk)));
      request.on("end", () => {
        const action = (JSON.parse(body) as { action: string }).action;
        actions.push(action);
        response.setHeader("Content-Type", "application/json");
        response.end(
          action === "tunnel-status"
            ? JSON.stringify({
                state: "running",
                hostname: "mac-mini.example.com",
                since: 1,
                lastError: null,
                restarts: 0,
                version: "2025.2.0",
              })
            : "{}",
        );
      });
    });
    await new Promise<void>((resolve, reject) => {
      fake.once("error", reject);
      fake.listen(0, "127.0.0.1", resolve);
    });
    const port = (fake.address() as AddressInfo).port;
    writeFileSync(
      join(directory, "running.json"),
      JSON.stringify({ pid: 1, port, secret }),
      { mode: 0o600 },
    );
    const cli = resolve("build/host/vibegrid-host.mjs");
    const run = (...args: string[]) =>
      exec(
        process.execPath,
        [cli, ...args, "--data-dir", directory, "--port", String(port)],
        { timeout: 10_000 },
      );
    const token = "cloudflare-tunnel-token";
    try {
      const setup = await run(
        "tunnel",
        "setup",
        "--token",
        token,
        "--hostname",
        "Mac-Mini.Example.com",
      );
      expect(setup.stdout).toContain("mac-mini.example.com");
      expect(setup.stdout).toContain(`http://127.0.0.1:${port}`);
      expect(setup.stdout).not.toContain(token);
      expect(actions).toEqual(["tunnel-reload"]);
      expect(
        JSON.parse(readFileSync(join(directory, "tunnel.json"), "utf8")),
      ).toEqual({ hostname: "mac-mini.example.com", token });
      if (process.platform !== "win32")
        expect(statSync(join(directory, "tunnel.json")).mode & 0o777).toBe(
          0o600,
        );
      const status = await run("tunnel", "status");
      expect(status.stdout).not.toContain(token);
      expect(JSON.parse(status.stdout)).toMatchObject({
        state: "running",
        hostname: "mac-mini.example.com",
      });
      const code = await run("pair-code");
      expect(code.stdout).toMatch(
        /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{8}$/m,
      );
      expect(code.stdout).not.toContain(token);
      await expect(run("pair-code", "--ttl", "0")).rejects.toThrow(
        "between 1 and 60",
      );
      expect((await run("tunnel", "disable")).stdout).toContain(
        "Tunnel disabled",
      );
      expect(existsSync(join(directory, "tunnel.json"))).toBe(false);
      expect(actions).toEqual([
        "tunnel-reload",
        "tunnel-status",
        "tunnel-stop",
      ]);
      expect(JSON.parse((await run("tunnel", "status")).stdout)).toEqual({
        state: "not-configured",
      });
      rmSync(join(directory, "running.json"));
      await run(
        "tunnel",
        "setup",
        "--token",
        token,
        "--hostname",
        "mac-mini.example.com",
      );
      expect(JSON.parse((await run("tunnel", "status")).stdout)).toEqual({
        state: "host-stopped",
        hostname: "mac-mini.example.com",
      });
    } finally {
      fake.closeAllConnections();
      await new Promise<void>((resolve) => fake.close(() => resolve()));
      rmSync(directory, { recursive: true, force: true });
    }
  },
  20_000,
);
