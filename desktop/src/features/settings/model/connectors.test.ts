import { describe, expect, it } from "vitest";
import {
  connectErrorCopy,
  groupConnectors,
  statusLabel,
  type ConnectorPreset,
  type ConnectorView,
} from "./connectors";

function preset(id: string, requiresOwnApp = false): ConnectorPreset {
  return {
    id,
    label: id[0].toUpperCase() + id.slice(1),
    url: `https://mcp.${id}.com/mcp`,
    docs: `https://${id}.com/docs/mcp`,
    category: "popular",
    description: `${id} tools`,
    requiresOwnApp,
    appSetupUrl: requiresOwnApp ? `https://${id}.com/oauth-apps` : null,
  };
}

function view(id: string, status: ConnectorView["status"], presetId: string | null = id): ConnectorView {
  return {
    id,
    preset: presetId,
    label: id,
    url: `https://mcp.${id}.com/mcp`,
    accountLabel: null,
    status,
    errorCode: null,
    createdAtMs: 1,
    lastUsedAtMs: null,
  };
}

describe("groupConnectors", () => {
  it("splits connected, needs attention and unconnected presets", () => {
    const groups = groupConnectors(
      [
        view("supabase", "connected"),
        view("linear", "reauth_required"),
        view("sentry", "expired"),
        view("acme", "connected", null),
      ],
      [
        preset("supabase"),
        preset("linear"),
        preset("sentry"),
        preset("vercel"),
        preset("notion"),
      ],
    );
    expect(groups.connected.map((entry) => entry.id)).toEqual(["supabase", "acme"]);
    expect(groups.needsAttention.map((entry) => entry.id)).toEqual([
      "linear",
      "sentry",
    ]);
    expect(groups.available.map((entry) => entry.id)).toEqual([
      "vercel",
      "notion",
    ]);
  });

  it("keeps a catalog entry available when only a custom connector exists", () => {
    const groups = groupConnectors([view("custom-one", "connected", null)], [preset("supabase")]);
    expect(groups.available.map((entry) => entry.id)).toEqual(["supabase"]);
  });
});

describe("statusLabel", () => {
  it("names every status", () => {
    expect(statusLabel("connected")).toBe("Connected");
    expect(statusLabel("expired")).toBe("Expired");
    expect(statusLabel("reauth_required")).toBe("Sign in again");
    expect(statusLabel("error")).toBe("Error");
  });
});

describe("connectErrorCopy", () => {
  it("maps every stable host code to copy", () => {
    expect(connectErrorCopy("required")).toBe("Enter a server URL.");
    expect(connectErrorCopy("https-required")).toBe("Use an HTTPS server URL.");
    expect(connectErrorCopy("own-app-required")).toBe(
      "This server needs an OAuth app you registered.",
    );
    expect(connectErrorCopy("already-connected")).toBe(
      "This connector is already connected.",
    );
  });

  it("passes host prose through and falls back for non-strings", () => {
    expect(connectErrorCopy("Acme refused the sign-in.")).toBe(
      "Acme refused the sign-in.",
    );
    expect(connectErrorCopy(undefined)).toBe("The connector could not connect.");
  });
});
