import { describe, expect, it } from "vitest";
import {
  auditToolLabel,
  scopeOptions,
  sortIntegrations,
  stateLabel,
  validateCreate,
  type ExternalIntegration,
} from "./externalIntegrations";

function view(
  id: string,
  createdAt: number,
  state: ExternalIntegration["state"] = "waiting",
): ExternalIntegration {
  return {
    id,
    name: id,
    projectIds: ["/work/alpha"],
    scopes: ["projects:read"],
    state,
    stateLabel: stateLabel(state),
    createdAt,
    expiresAt: createdAt + 1,
    lastUsedAt: null,
  };
}

describe("stateLabel", () => {
  it("matches the host's shared status copy", () => {
    expect(stateLabel("waiting")).toBe("Waiting for pairing");
    expect(stateLabel("paired")).toBe("Paired");
    expect(stateLabel("expired")).toBe("Expired");
    expect(stateLabel("revoked")).toBe("Revoked");
  });
});

describe("scopeOptions", () => {
  it("lists the frozen scope set with the host's labels", () => {
    expect(scopeOptions.map((option) => option.key)).toEqual([
      "projects:read",
      "tasks:create",
      "tasks:reply",
      "checkout:path",
    ]);
    expect(scopeOptions[0].label).toBe("Read projects");
    expect(scopeOptions[3].label).toBe("Check out a project path");
  });
});

describe("validateCreate", () => {
  const valid = {
    name: "Phone",
    projectIds: ["/work/alpha"],
    scopes: ["projects:read"],
    expiryDays: 30,
  };

  it("accepts a complete draft", () => {
    expect(validateCreate(valid)).toBeNull();
  });

  it("rejects a blank name", () => {
    expect(validateCreate({ ...valid, name: "   " })).toBe("Enter a name.");
  });

  it("requires at least one project and one scope", () => {
    expect(validateCreate({ ...valid, projectIds: [] })).toBe(
      "Choose at least one project.",
    );
    expect(validateCreate({ ...valid, scopes: [] })).toBe(
      "Choose at least one scope.",
    );
  });

  it("pins expiry to 1..365 days", () => {
    expect(validateCreate({ ...valid, expiryDays: 0 })).toBe(
      "Choose an expiry between 1 and 365 days.",
    );
    expect(validateCreate({ ...valid, expiryDays: 366 })).toBe(
      "Choose an expiry between 1 and 365 days.",
    );
    expect(validateCreate({ ...valid, expiryDays: 1 })).toBeNull();
    expect(validateCreate({ ...valid, expiryDays: 365 })).toBeNull();
  });
});

describe("sortIntegrations", () => {
  it("lists the newest integration first", () => {
    const sorted = sortIntegrations([
      view("older", 1),
      view("newest", 3, "paired"),
      view("middle", 2, "revoked"),
    ]);
    expect(sorted.map((entry) => entry.id)).toEqual([
      "newest",
      "middle",
      "older",
    ]);
  });
});

describe("auditToolLabel", () => {
  it("reads a tool name as a short action", () => {
    expect(auditToolLabel("vibegrid_create_task")).toBe("create task");
    expect(auditToolLabel("vibegrid_read_thread")).toBe("read thread");
    expect(auditToolLabel("custom")).toBe("custom");
  });
});
