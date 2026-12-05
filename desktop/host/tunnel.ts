import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import type { TunnelConfig } from "./tunnel-config";

export type TunnelState = "stopped" | "starting" | "running" | "error";

export type TunnelStatus = {
  state: TunnelState;
  hostname: string;
  since: number;
  lastError: string | null;
  restarts: number;
  version: string;
};

type Stream = Pick<EventEmitter, "on">;
export type TunnelChild = {
  stdout: Stream | null;
  stderr: Stream | null;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
};
export type TunnelSpawnImpl = (
  binary: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) => TunnelChild;

type Options = {
  config: TunnelConfig;
  spawnImpl?: TunnelSpawnImpl;
  backoffMs?: (attempt: number) => number;
  readinessMs?: number;
  log?: (line: string) => void;
  now?: () => number;
};

const READY = /Registered tunnel connection/i;
const ARGS = ["tunnel", "--no-autoupdate", "run"];

/** Supervises the host's cloudflared child. The token reaches the child only
 * through its environment; log lines record state, never child output. */
export class TunnelSupervisor {
  private config: TunnelConfig;
  private readonly spawnImpl: TunnelSpawnImpl;
  private readonly backoffMs: (attempt: number) => number;
  private readonly readinessMs: number;
  private readonly logLine: (line: string) => void;
  private readonly now: () => number;
  private child: TunnelChild | null = null;
  private enabled = false;
  private attempt = 0;
  private readiness: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private state: TunnelState = "stopped";
  private lastError: string | null = null;
  private since = 0;
  private restarts = 0;
  private version = "unavailable";
  private versionRequested = false;

  constructor(options: Options) {
    this.config = options.config;
    this.spawnImpl = options.spawnImpl ?? defaultSpawn;
    this.backoffMs = options.backoffMs ?? ((attempt) => Math.min(60_000, 1_000 * 2 ** attempt));
    this.readinessMs = options.readinessMs ?? 30_000;
    this.logLine = options.log ?? (() => {});
    this.now = options.now ?? Date.now;
  }

  status(): TunnelStatus {
    return {
      state: this.state,
      hostname: this.config.hostname,
      since: this.since,
      lastError: this.lastError,
      restarts: this.restarts,
      version: this.version,
    };
  }

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.attempt = 0;
    this.restarts = 0;
    this.probeVersion();
    this.spawnChild();
  }

  reload(config: TunnelConfig): void {
    const wasEnabled = this.enabled;
    this.stop();
    this.config = config;
    this.version = "unavailable";
    this.versionRequested = false;
    this.log(`Configured for ${config.hostname}`);
    if (wasEnabled) this.start();
  }

  async stop(): Promise<void> {
    this.enabled = false;
    if (this.readiness) clearTimeout(this.readiness);
    if (this.retry) clearTimeout(this.retry);
    this.readiness = null;
    this.retry = null;
    const child = this.child;
    this.child = null;
    if (child) {
      try {
        child.kill("SIGTERM");
        const kill = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* already gone */
          }
        }, 5_000);
        kill.unref?.();
      } catch {
        /* already gone */
      }
    }
    this.state = "stopped";
    this.lastError = null;
    this.log("Stopped");
  }

  private log(line: string): void {
    this.logLine(line);
  }

  private probeVersion(): void {
    if (this.versionRequested) return;
    this.versionRequested = true;
    const child = this.spawnImpl(this.config.binary ?? "cloudflared", ["--version"], {
      ...process.env,
    });
    let text = "";
    const finish = (value: string) => {
      this.version = value;
      try {
        child.kill("SIGTERM");
      } catch {
        /* exited */
      }
    };
    child.stdout?.on("data", (chunk: Buffer | string) => {
      text += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      text += String(chunk);
    });
    child.on("exit", () => {
      const line = text.split("\n").find((value) => value.trim());
      if (line) finish(line.trim());
    });
    const timer = setTimeout(() => {
      if (this.version === "unavailable") finish(text.trim() || "unavailable");
    }, 2_000);
    timer.unref?.();
  }

  private spawnChild(): void {
    if (!this.enabled) return;
    this.state = "starting";
    this.lastError = null;
    this.since = this.now();
    let child: TunnelChild;
    try {
      child = this.spawnImpl(this.config.binary ?? "cloudflared", ARGS, {
        ...process.env,
        TUNNEL_TOKEN: this.config.token,
      });
    } catch (error) {
      this.failed(error instanceof Error ? error.message : "cloudflared could not start");
      return;
    }
    this.child = child;
    const ready = () => {
      if (this.child !== child || this.state === "running") return;
      if (this.readiness) clearTimeout(this.readiness);
      this.readiness = null;
      this.state = "running";
      this.attempt = 0;
      this.since = this.now();
      this.log(`Running for ${this.config.hostname}`);
    };
    for (const stream of [child.stdout, child.stderr])
      stream?.on("data", (chunk: Buffer | string) => {
        if (READY.test(String(chunk))) ready();
      });
    this.readiness = setTimeout(() => {
      if (this.child !== child || this.state === "running") return;
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
      this.failed("The tunnel did not connect in time");
    }, this.readinessMs);
    this.readiness.unref?.();
    child.on("exit", () => {
      if (this.child !== child) return;
      this.child = null;
      if (this.readiness) clearTimeout(this.readiness);
      this.readiness = null;
      if (!this.enabled) return;
      this.failed("cloudflared stopped unexpectedly");
    });
  }

  private failed(message: string): void {
    this.state = "error";
    this.lastError = message;
    this.since = this.now();
    this.child = null;
    if (!this.enabled) return;
    const delay = this.backoffMs(this.attempt);
    this.attempt += 1;
    this.restarts += 1;
    this.log(`${message}; retrying in ${Math.round(delay / 1_000)}s`);
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      this.retry = null;
      this.spawnChild();
    }, delay);
    this.retry.unref?.();
  }
}

const defaultSpawn: TunnelSpawnImpl = (binary, args, env) =>
  spawn(binary, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
