import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearTunnelConfig,
  normalizeHostname,
  publicTunnel,
  readTunnelConfig,
  writeTunnelConfig,
} from "./tunnel-config";

describe("tunnel hostname", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeHostname("  Mac-Mini.Example.COM ")).toBe(
      "mac-mini.example.com",
    );
  });

  it("rejects anything that is not a bare public DNS name", () => {
    for (const value of [
      "",
      "https://mac-mini.example.com",
      "mac-mini.example.com/path",
      "mac-mini.example.com:443",
      "user@mac-mini.example.com",
      "localhost",
      "mac-mini",
      "192.168.1.10",
      "::1",
      "[::1]",
      "mac_mini.example.com",
      "-bad.example.com",
      "bad-.example.com",
      ".example.com",
      "mac-mini..example.com",
      "mac-mini.example.com.",
      "mac-mini.localhost",
      `${"a".repeat(64)}.example.com`,
      Array(60).fill("abcdefgh").join("."),
    ]) {
      expect(() => normalizeHostname(value), value).toThrow();
    }
  });
});

describe("tunnel configuration", () => {
  it("round-trips and never exposes the token in its public view", () => {
    const directory = mkdtempSync(join(tmpdir(), "vibegrid-tunnel-config-"));
    try {
      writeTunnelConfig(directory, {
        hostname: "Mac-Mini.Example.com",
        token: "cloudflare-token-value",
      });
      const config = readTunnelConfig(directory)!;
      expect(config.hostname).toBe("mac-mini.example.com");
      expect(config.token).toBe("cloudflare-token-value");
      expect(publicTunnel(config)).toEqual({ hostname: "mac-mini.example.com" });
      expect(JSON.stringify(publicTunnel(config))).not.toContain(
        "cloudflare-token-value",
      );
      if (process.platform !== "win32")
        expect(statSync(join(directory, "tunnel.json")).mode & 0o777).toBe(
          0o600,
        );
      clearTunnelConfig(directory);
      expect(readTunnelConfig(directory)).toBeUndefined();
      expect(existsSync(join(directory, "tunnel.json"))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects empty or whitespace tokens and invalid stored files", () => {
    const directory = mkdtempSync(join(tmpdir(), "vibegrid-tunnel-config-"));
    try {
      expect(() =>
        writeTunnelConfig(directory, {
          hostname: "mac-mini.example.com",
          token: "   ",
        }),
      ).toThrow("token");
      expect(() =>
        writeTunnelConfig(directory, {
          hostname: "not a host",
          token: "secret-value",
        }),
      ).toThrow();
      expect(existsSync(join(directory, "tunnel.json"))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
