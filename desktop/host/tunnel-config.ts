import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The Cloudflare tunnel token is host-private: it is written here, passed to
 * cloudflared through its environment, and never returned or logged. */
export type TunnelConfig = { hostname: string; token: string; binary?: string };

const CONFIG_FILE = "tunnel.json";
const MAX_HOSTNAME = 253;
const MAX_TOKEN = 4_096;

export function normalizeHostname(value: string): string {
  const host = value.trim().toLowerCase();
  if (!host) throw new Error("Enter the tunnel's public hostname");
  if (host.length > MAX_HOSTNAME)
    throw new Error("That hostname is too long");
  if (host.startsWith(".") || host.endsWith("."))
    throw new Error("Enter a hostname without a leading or trailing dot");
  const labels = host.split(".");
  if (labels.length < 2)
    throw new Error("Enter the full public hostname, such as mac-mini.example.com");
  if (/^\d+$/.test(labels[labels.length - 1]) || host.startsWith("["))
    throw new Error("Enter a hostname, not an IP address");
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      throw new Error("Enter a hostname with letters, digits, dots, and hyphens only");
  }
  if (labels[labels.length - 1] === "localhost" || host === "localhost")
    throw new Error("Enter the tunnel's public hostname");
  return host;
}

function normalizeToken(value: string): string {
  const token = value.trim();
  if (!token) throw new Error("Enter the Cloudflare tunnel token");
  if (token.length > MAX_TOKEN || /\s/.test(token))
    throw new Error("That tunnel token is not valid");
  return token;
}

export function readTunnelConfig(directory: string): TunnelConfig | undefined {
  let text: string;
  try {
    text = readFileSync(join(directory, CONFIG_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let value: Partial<TunnelConfig>;
  try {
    value = JSON.parse(text) as Partial<TunnelConfig>;
  } catch {
    throw new Error("Tunnel configuration is invalid");
  }
  try {
    return {
      hostname: normalizeHostname(String(value.hostname ?? "")),
      token: normalizeToken(String(value.token ?? "")),
      ...(typeof value.binary === "string" && value.binary.trim()
        ? { binary: value.binary.trim() }
        : {}),
    };
  } catch {
    throw new Error("Tunnel configuration is invalid");
  }
}

export function writeTunnelConfig(directory: string, config: TunnelConfig): void {
  const value: TunnelConfig = {
    hostname: normalizeHostname(config.hostname),
    token: normalizeToken(config.token),
    ...(config.binary?.trim() ? { binary: config.binary.trim() } : {}),
  };
  const path = join(directory, CONFIG_FILE);
  writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(path, 0o600);
}

export function clearTunnelConfig(directory: string): void {
  rmSync(join(directory, CONFIG_FILE), { force: true });
}

/** What a desktop and status output may see: never the token. */
export function publicTunnel(config: TunnelConfig): { hostname: string } {
  return { hostname: config.hostname };
}
