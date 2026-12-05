// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectorsPage } from "./ConnectorsPage";
import type { ConnectorPreset, ConnectorView } from "../../settings/model/connectors";
import { trackFeatureAction } from "../../telemetry/telemetry";

vi.mock("../../telemetry/telemetry", () => ({ trackFeatureAction: vi.fn() }));

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

let container: HTMLDivElement;
let root: Root;

function preset(
  id: string,
  label: string,
  category: ConnectorPreset["category"],
  requiresOwnApp = false,
): ConnectorPreset {
  return {
    id,
    label,
    url: `https://mcp.${id}.com/mcp`,
    docs: `https://${id}.com/docs`,
    category,
    description: `${label} tools for the model.`,
    requiresOwnApp,
    appSetupUrl: requiresOwnApp ? `https://${id}.com/oauth-apps` : null,
  };
}

function view(
  id: string,
  status: ConnectorView["status"],
  presetId: string | null = id,
): ConnectorView {
  return {
    id,
    preset: presetId,
    label: id[0]!.toUpperCase() + id.slice(1),
    url: `https://mcp.${id}.com/mcp`,
    accountLabel: null,
    status,
    errorCode: null,
    createdAtMs: 1,
    lastUsedAtMs: null,
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  invoke.mockReset();
  vi.mocked(trackFeatureAction).mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(createElement(ConnectorsPage)));
}

function button(label: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`no button labelled ${label}`);
  return found;
}

function headings(): string[] {
  return Array.from(container.querySelectorAll("h2"), (node) => node.textContent ?? "");
}

it("lists presets under their category shelves with a brand mark", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets")
      return [
        preset("supabase", "Supabase", "popular"),
        preset("vercel", "Vercel", "popular"),
        preset("linear", "Linear", "developer"),
        preset("todoist", "Todoist", "productivity"),
      ];
    if (command === "connector_list") return [];
    return undefined;
  });
  await render();

  expect(headings()).toEqual(["Your connectors", "Popular", "Developer", "Productivity", "Custom server"]);
  expect(container.textContent).toContain("Supabase tools for the model.");
  const colorMark = container.querySelector('[data-connector-glyph="supabase"]');
  expect(colorMark?.tagName).toBe("IMG");
  // Near-black marks follow the text color instead of vanishing on a dark tile.
  const monoMark = container.querySelector<HTMLElement>(
    '[data-connector-glyph="vercel"]',
  );
  expect(monoMark?.tagName).toBe("SPAN");
  expect(monoMark?.style.maskImage).toMatch(/^url\(/);
  expect(monoMark?.classList.contains("bg-current")).toBe(true);
  expect(
    container.querySelector('[data-connector-glyph="linear"]'),
  ).not.toBeNull();
  expect(
    container.querySelector('[data-connector-glyph="todoist"]'),
  ).not.toBeNull();
});

it("connects a preset from its shelf into your connectors", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets")
      return [preset("supabase", "Supabase", "popular")];
    if (command === "connector_list") return [];
    if (command === "connector_connect") return view("supabase", "connected");
    return undefined;
  });
  await render();

  // The shelf action names its effect instead of showing a bare icon.
  expect(button("Connect Supabase").textContent?.trim()).toBe("Connect");
  await act(async () => button("Connect Supabase").click());

  expect(invoke).toHaveBeenCalledWith("connector_connect", {
    preset: "supabase",
    url: null,
    clientId: null,
  });
  expect(container.textContent).toContain("Connected");
  expect(vi.mocked(trackFeatureAction).mock.calls).toEqual([["plugins", "connector_connect_requested"], ["plugins", "connector_connected"]]);
  expect(
    container.querySelector('button[aria-label="Connect Supabase"]'),
  ).toBeNull();
});

it("shows a connector needing attention with details and disconnect", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets") return [];
    if (command === "connector_list")
      return [view("linear", "reauth_required")];
    if (command === "connector_disconnect") return undefined;
    return undefined;
  });
  await render();

  expect(container.textContent).toContain("Sign in again");
  expect(container.textContent).toContain("Connection details");
  expect(container.textContent).toContain("https://mcp.linear.com/mcp");
  expect(button("Sign in Linear")).not.toBeNull();

  await act(async () => button("Disconnect Linear").click());
  expect(invoke).toHaveBeenCalledWith("connector_disconnect", { id: "linear" });
  expect(trackFeatureAction).toHaveBeenCalledWith("plugins", "connector_disconnected");
  expect(container.textContent).not.toContain("Linear");
});

it("records a rejected connector attempt without its server details", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets") return [preset("supabase", "Supabase", "popular")];
    if (command === "connector_list") return [];
    if (command === "connector_connect") throw new Error("private server error");
  });
  await render();
  await act(async () => button("Connect Supabase").click());
  expect(vi.mocked(trackFeatureAction).mock.calls).toEqual([["plugins", "connector_connect_requested"], ["plugins", "connector_connect_failed"]]);
});

it("expands an own-app preset before it can connect", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets")
      return [preset("slack", "Slack", "productivity", true)];
    if (command === "connector_list") return [];
    if (command === "connector_connect") return view("slack", "connected");
    return undefined;
  });
  await render();

  expect(
    container.querySelector('button[aria-label="Connect Slack"]'),
  ).toBeNull();
  await act(async () => button("Set up Slack").click());

  expect(button("Connect Slack").disabled).toBe(true);
  expect(container.textContent).toContain("Create an OAuth app");
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Slack client ID"]',
  )!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, "client-123");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("Connect Slack").disabled).toBe(false);

  await act(async () => button("Connect Slack").click());
  expect(invoke).toHaveBeenCalledWith("connector_connect", {
    preset: "slack",
    url: null,
    clientId: "client-123",
  });
});

it("connects a custom server from the form", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets") return [];
    if (command === "connector_list") return [];
    if (command === "connector_connect")
      return view("custom", "connected", null);
    return undefined;
  });
  await render();

  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Custom server URL"]',
  )!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, "https://mcp.example.com/mcp");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Connect custom server").click());

  expect(invoke).toHaveBeenCalledWith("connector_connect", {
    preset: null,
    url: "https://mcp.example.com/mcp",
    clientId: null,
  });
});

it("draws the MCP mark and a Custom badge for a custom connector", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "connector_presets") return [];
    if (command === "connector_list") return [view("custom", "connected", null)];
    return undefined;
  });
  await render();

  expect(container.textContent).toContain("Custom");
  expect(
    container.querySelector('[data-connector-glyph="modelcontextprotocol"]'),
  ).not.toBeNull();
});
