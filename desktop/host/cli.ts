import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  configureChildBackend,
  acquireHarnessBridge,
} from "../src/integrations/harness/core/child";
import { HostChildBackend } from "./child-backend";
import { HostStore } from "./store";
import { acquireHostOwner } from "./owner";
import { HostEngine } from "./engine";
import { hostProviders } from "./providers";
import { createHostServer } from "./server";
import {
  REMOTE_PROVIDERS,
  type RemoteProvider,
} from "../src/features/connections/model/protocol";
import { connectionInfo, installService, uninstallService } from "./service";
import {
  clearTunnelConfig,
  normalizeHostname,
  readTunnelConfig,
  writeTunnelConfig,
} from "./tunnel-config";
import { TunnelSupervisor } from "./tunnel";
import { version } from "../package.json";
import { protectWindowsDirectory } from "./windows";

process.umask(0o077);
// npm-based providers can launch Node subprocesses without a separate Node
// installation. Keep the packaged runtime first in the host's own PATH.
process.env.PATH = [dirname(process.execPath), process.env.PATH ?? ""].join(
  delimiter,
);
const args = process.argv.slice(2);
const command = args[0] ?? "help";
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith("--"))
    throw new Error(`Missing --${name} value`);
  return args[i + 1];
};
const directory = resolve(
  option("data-dir", join(homedir(), ".vibegrid-host")),
);
const port = Number(option("port", "3774"));
const statePath = join(directory, "running.json");
type Running = { pid: number; port: number; secret: string };
const readRunning = (): Running | undefined => {
  if (!existsSync(statePath)) return;
  return JSON.parse(readFileSync(statePath, "utf8")) as Running;
};
type LifecycleAction =
  | "status"
  | "stop"
  | "tunnel-reload"
  | "tunnel-stop"
  | "tunnel-status";
const lifecycle = async (
  state: Running,
  action: LifecycleAction,
): Promise<Record<string, unknown>> => {
  const response = await fetch(`http://127.0.0.1:${state.port}/lifecycle`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${state.secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error("Could not verify the running host");
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

async function main() {
  if (command === "--version") {
    console.log(version);
    return;
  }
  if (command === "help" || command === "--help") {
    console.log(`VibeGrid Host (experimental; Node 24+; Windows/Linux/macOS)
  serve                 Run in foreground on 127.0.0.1
  start                 Run detached from this terminal
  service install       Install/start the persistent user service
  service uninstall     Stop the host and remove its service; keeps data
  connection-info       Print the running host's port (JSON)
  status                Check the running host
  stop                  Stop the host and interrupt its running turns
  pair-code [--ttl <minutes>]  Issue a single-use pairing code (default 9)
  pair --name <device>  Issue a device credential (shown once)
  devices               List paired devices
  revoke <device-id>    Revoke a device credential
  tunnel setup --token <token> --hostname <host>
                        Run a Cloudflare tunnel for this host
  tunnel status         Show the tunnel state (never the token)
  tunnel stop           Stop cloudflared for this host run
  tunnel disable        Stop the tunnel and delete its configuration
Options: --data-dir <directory> --port <port> (default 3774)
Connect another computer over a Cloudflare tunnel, or use an SSH forward to
the loopback port.`);
    return;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") await protectWindowsDirectory(directory);
  else chmodSync(directory, 0o700);
  if (command === "connection-info") {
    console.log(JSON.stringify(await connectionInfo(directory)));
    return;
  }
  if (command === "service" && args[1] === "uninstall") {
    const notes = await uninstallService();
    // Also stops a manually started host, or one the service manager left.
    const state = readRunning();
    if (state) {
      await lifecycle(state, "stop").catch(() => undefined);
      for (let i = 0; i < 200 && existsSync(statePath); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    console.log(
      [
        existsSync(statePath)
          ? "The host service was removed, but the host is still running. Run stop, or end its process."
          : "The host is stopped and will not start automatically.",
        `Sessions, logs and device credentials are kept in ${directory}. Delete that directory only if you want to erase them.`,
        ...notes,
      ].join("\n"),
    );
    return;
  }
  if (command === "service") {
    if (args[1] !== "install")
      throw new Error("Use: service install, or service uninstall");
    console.log(
      JSON.stringify(
        await installService({
          directory,
          port,
          executable: process.execPath,
          entry: fileURLToPath(import.meta.url),
        }),
      ),
    );
    return;
  }
  if (command === "tunnel") {
    const action = args[1];
    if (action === "setup") {
      const hostname = normalizeHostname(option("hostname", ""));
      writeTunnelConfig(directory, { hostname, token: option("token", "") });
      const state = readRunning();
      let reloaded = false;
      if (state) {
        try {
          await lifecycle(state, "tunnel-reload");
          reloaded = true;
        } catch {
          /* the tunnel starts with the next host start */
        }
      }
      console.log(
        [
          `Cloudflare tunnel configured for ${hostname}.`,
          `In the Cloudflare dashboard, point ${hostname} at http://127.0.0.1:${port} and add a catch-all 404 rule.`,
          reloaded
            ? "The running host is starting the tunnel now."
            : "Start the host to run the tunnel.",
        ].join("\n"),
      );
      return;
    }
    if (action === "status") {
      const config = readTunnelConfig(directory);
      if (!config) {
        console.log(JSON.stringify({ state: "not-configured" }, null, 2));
        return;
      }
      const state = readRunning();
      if (!state) {
        console.log(
          JSON.stringify(
            { state: "host-stopped", hostname: config.hostname },
            null,
            2,
          ),
        );
        return;
      }
      console.log(
        JSON.stringify(await lifecycle(state, "tunnel-status"), null, 2),
      );
      return;
    }
    if (action === "stop" || action === "disable") {
      const state = readRunning();
      if (action === "disable") clearTunnelConfig(directory);
      if (state) {
        await lifecycle(state, "tunnel-stop").catch(() => undefined);
        console.log(
          action === "disable"
            ? "Tunnel disabled; the running host has been asked to stop it."
            : "Tunnel is stopping",
        );
      } else {
        console.log(action === "disable" ? "Tunnel disabled" : "Host is stopped");
      }
      return;
    }
    throw new Error(
      "Use: tunnel setup --token <token> --hostname <host>, tunnel status, tunnel stop, or tunnel disable",
    );
  }
  if (command === "status" || command === "stop") {
    const state = readRunning();
    if (!state) {
      console.log("Host is stopped");
      return;
    }
    await lifecycle(state, command);
    console.log(
      command === "stop"
        ? "Host is stopping"
        : `Host is running (PID ${state.pid}, port ${state.port})`,
    );
    return;
  }
  if (command === "start") {
    const log = openSync(join(directory, "host.log"), "a", 0o600);
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "serve",
        "--data-dir",
        directory,
        "--port",
        String(port),
      ],
      {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", log, log],
        env: process.env,
      },
    );
    child.unref();
    closeSync(log);
    for (let i = 0; i < (process.platform === "win32" ? 150 : 50); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const state = readRunning();
      if (state && state.pid === child.pid) {
        console.log(
          `Host started on 127.0.0.1:${state.port}. It will continue after this terminal closes.`,
        );
        return;
      }
    }
    throw new Error(`Host did not start. See ${join(directory, "host.log")}`);
  }
  const store = new HostStore(join(directory, "host.db"));
  if (command === "pair-code") {
    const minutes = Number(option("ttl", "9"));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) {
      store.close();
      throw new Error("Use --ttl between 1 and 60 minutes");
    }
    const code = store.issuePairingCode(
      Date.now(),
      Math.round(minutes * 60_000),
    );
    const config = readTunnelConfig(directory);
    store.close();
    console.log(
      [
        code,
        `Single use; expires in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        config
          ? `On the desktop, pair through the tunnel hostname ${config.hostname}.`
          : "On the desktop, pair with this host's SSH forward or URL.",
      ].join("\n"),
    );
    return;
  }
  if (command === "pair") {
    const device = store.issueDevice(option("name", "Desktop"));
    console.log(
      JSON.stringify(
        { ...device, environmentId: store.environmentId },
        null,
        args.includes("--json") ? undefined : 2,
      ),
    );
    store.close();
    return;
  }
  if (command === "devices") {
    console.log(
      JSON.stringify(
        store.db.prepare("SELECT id, name FROM devices").all(),
        null,
        2,
      ),
    );
    store.close();
    return;
  }
  if (command === "revoke") {
    if (!args[1] || args[1].startsWith("--"))
      throw new Error("Provide a device ID to revoke");
    const revoked = store.revokeDevice(args[1]);
    store.close();
    if (!revoked) throw new Error("Device not found");
    console.log("Device revoked");
    return;
  }
  if (command !== "serve") {
    store.close();
    throw new Error("Unknown command; run with --help");
  }
  const releaseOwner = await acquireHostOwner(directory);
  const backend = new HostChildBackend();
  let cleanup = () => {
    rmSync(statePath, { force: true });
    store.close();
    releaseOwner();
  };
  try {
    configureChildBackend(backend);
    const release = await acquireHarnessBridge();
    const available: RemoteProvider[] = [];
    for (const provider of REMOTE_PROVIDERS) {
      try {
        await backend.resolve(provider);
        available.push(provider);
      } catch {
        /* report via descriptor */
      }
    }
    const engine = new HostEngine(store, hostProviders);
    const secret = randomBytes(32).toString("base64url");
    let stopping = false;
    let stop: () => Promise<void>;
    const supervisor = (config: ReturnType<typeof readTunnelConfig>) =>
      config &&
      new TunnelSupervisor({
        config,
        log: (line) => console.log(`Tunnel: ${line}`),
      });
    let tunnel: TunnelSupervisor | undefined;
    try {
      tunnel = supervisor(readTunnelConfig(directory));
    } catch {
      console.log("Tunnel configuration is invalid; the tunnel stays off");
    }
    // A separate local administrative credential cannot be used as a paired
    // client credential, and is never sent to the desktop.
    const server = createHostServer(engine, available, (request, response) => {
      if (
        request.method !== "POST" ||
        request.headers.origin ||
        request.headers.authorization !== `Bearer ${secret}`
      ) {
        response.writeHead(403).end();
        return;
      }
      let body = "";
      request.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 128) request.destroy();
      });
      request.on("end", () => {
        try {
          const action = JSON.parse(body).action;
          if (
            action !== "status" &&
            action !== "stop" &&
            action !== "tunnel-reload" &&
            action !== "tunnel-stop" &&
            action !== "tunnel-status"
          ) {
            response.writeHead(400).end();
            return;
          }
          if (action === "tunnel-status") {
            response.end(
              JSON.stringify(
                tunnel?.status() ?? { state: "not-configured" },
              ),
            );
            return;
          }
          response.end("{}");
          if (action === "stop") void stop();
          else if (action === "tunnel-stop") void tunnel?.stop();
          else if (action === "tunnel-reload") {
            try {
              const config = readTunnelConfig(directory);
              if (!config) {
                void tunnel?.stop();
              } else if (tunnel) {
                tunnel.reload(config);
              } else {
                tunnel = supervisor(config);
                tunnel?.start();
              }
            } catch {
              /* an invalid configuration never starts the tunnel */
            }
          }
        } catch {
          response.writeHead(400).end();
        }
      });
    });
    stop = async () => {
      if (stopping) return;
      stopping = true;
      server.close();
      server.closeAllConnections();
      await tunnel?.stop();
      await engine.close();
      await backend.close();
      release();
      cleanup();
    };
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    writeFileSync(
      statePath,
      JSON.stringify({ pid: process.pid, port, secret }),
      { mode: 0o600 },
    );
    process.once("SIGTERM", () => {
      void stop();
    });
    process.once("SIGINT", () => {
      void stop();
    });
    console.log(
      `VibeGrid Host ${store.environmentId} listening on 127.0.0.1:${port}`,
    );
    console.log(
      `Providers: ${available.join(", ") || "none found; install and authenticate a supported provider on this host"}`,
    );
    if (tunnel) {
      tunnel.start();
      console.log(`Tunnel: starting for ${tunnel.status().hostname}`);
    }
    cleanup = () => {
      rmSync(statePath, { force: true });
      store.close();
      releaseOwner();
    };
  } catch (error) {
    await backend.close();
    cleanup();
    throw error;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
