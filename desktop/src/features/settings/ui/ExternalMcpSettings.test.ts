// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExternalMcpSettings } from "./ExternalMcpSettings";
import type {
  ExternalAuditEntry,
  ExternalIntegration,
} from "../model/externalIntegrations";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

const projects = [
  { id: "/work/alpha", name: "Alpha" },
  { id: "/work/beta", name: "Beta" },
];

let container: HTMLDivElement;
let root: Root;

function view(
  id: string,
  name: string,
  state: ExternalIntegration["state"],
): ExternalIntegration {
  return {
    id,
    name,
    projectIds: ["/work/alpha"],
    scopes: ["projects:read", "tasks:create"],
    state,
    stateLabel:
      state === "waiting"
        ? "Waiting for pairing"
        : state === "paired"
          ? "Paired"
          : state === "expired"
            ? "Expired"
            : "Revoked",
    createdAt: 1_700_000_000_000,
    expiresAt: 1_700_100_000_000,
    lastUsedAt: null,
  };
}

function audit(entry: Partial<ExternalAuditEntry> = {}): ExternalAuditEntry {
  return {
    at: 1_700_000_500_000,
    integration_id: "one",
    tool: "vibegrid_create_task",
    project: "/work/alpha",
    result: "ok",
    ...entry,
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  invoke.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () =>
    root.render(createElement(ExternalMcpSettings, { projects })),
  );
}

function button(label: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`no button labelled ${label}`);
  return found;
}

function toggle(label: string) {
  const found = container.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`no checkbox labelled ${label}`);
  return found;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("lists integrations with their state and audit tail", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "external_integrations")
      return [view("one", "Phone", "waiting"), view("two", "Laptop", "paired")];
    if (command === "external_audit") return [audit()];
    return undefined;
  });
  await render();

  expect(container.textContent).toContain("External integrations");
  expect(container.textContent).toContain("Phone");
  expect(container.textContent).toContain("Waiting for pairing");
  expect(container.textContent).toContain("Paired");
  expect(container.textContent).toContain("create task");
  expect(container.textContent).toContain("ok");
});

it("creates an integration and shows its pairing code and command", async () => {
  invoke.mockImplementation(async (command: string, args: unknown) => {
    if (command === "external_integrations") return [];
    if (command === "external_audit") return [];
    if (command === "external_create") {
      expect(args).toEqual({
        name: "Phone",
        projectIds: ["/work/alpha"],
        scopes: ["projects:read"],
        expiryDays: 30,
      });
      return {
        id: "one",
        pairingCode: "ABCD-EFGH",
        command:
          "/bin/vibegrid-external pair ABCD-EFGH --endpoint /tmp/external-endpoint.json",
      };
    }
    return undefined;
  });
  await render();

  await act(async () => button("New integration").click());
  await act(async () => {
    type(
      container.querySelector<HTMLInputElement>(
        'input[aria-label="Integration name"]',
      )!,
      "Phone",
    );
    toggle("Use project Alpha").click();
    toggle("Use scope Read projects").click();
  });
  await act(async () => button("Create integration").click());

  expect(invoke).toHaveBeenCalledWith("external_create", {
    name: "Phone",
    projectIds: ["/work/alpha"],
    scopes: ["projects:read"],
    expiryDays: 30,
  });
  expect(container.textContent).toContain("ABCD-EFGH");
  expect(
    container.querySelector<HTMLInputElement>(
      'input[aria-label="Pairing command"]',
    )!.value,
  ).toBe(
    "/bin/vibegrid-external pair ABCD-EFGH --endpoint /tmp/external-endpoint.json",
  );
  expect(button("Copy command")).toBeTruthy();
});

it("keeps create disabled input out unless a project and scope are chosen", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "external_integrations") return [];
    if (command === "external_audit") return [];
    return undefined;
  });
  await render();

  await act(async () => button("New integration").click());
  await act(async () => {
    type(
      container.querySelector<HTMLInputElement>(
        'input[aria-label="Integration name"]',
      )!,
      "Phone",
    );
  });
  await act(async () => button("Create integration").click());

  expect(invoke).not.toHaveBeenCalledWith(
    "external_create",
    expect.anything(),
  );
  expect(container.textContent).toContain("Choose at least one project.");
});

it("revokes an integration and drops it from the list", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "external_integrations")
      return [view("one", "Phone", "paired")];
    if (command === "external_audit") return [];
    if (command === "external_revoke") return undefined;
    return undefined;
  });
  await render();

  await act(async () => button("Revoke Phone").click());
  expect(invoke).toHaveBeenCalledWith("external_revoke", { id: "one" });
  expect(container.textContent).not.toContain("Phone");
});

it("mints a fresh pairing code for an existing integration", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "external_integrations")
      return [view("one", "Phone", "waiting")];
    if (command === "external_audit") return [];
    if (command === "external_pairing")
      return {
        pairingCode: "JKLM-NPQR",
        command: "/bin/vibegrid-external pair JKLM-NPQR --endpoint /tmp/e.json",
      };
    return undefined;
  });
  await render();

  await act(async () => button("Pair Phone").click());
  expect(invoke).toHaveBeenCalledWith("external_pairing", { id: "one" });
  expect(container.textContent).toContain("JKLM-NPQR");
});
