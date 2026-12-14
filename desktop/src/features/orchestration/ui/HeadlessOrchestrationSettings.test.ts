// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  createHeadlessRun: vi.fn(),
  listHeadlessRuns: vi.fn(),
  revokeHeadlessRun: vi.fn(),
  copyText: vi.fn(async () => {}),
}));

vi.mock("../model/headlessOrchestration", () => ({
  HEADLESS_ACTIONS: [
    "list",
    "delegate",
    "get",
    "steer",
    "message",
    "retry",
    "cancel",
    "wait",
    "review",
    "finish",
    "respond",
    "answer",
  ],
  HEADLESS_READ_ONLY_ACTIONS: ["list", "get", "wait"],
  createHeadlessRun: actions.createHeadlessRun,
  listHeadlessRuns: actions.listHeadlessRuns,
  revokeHeadlessRun: actions.revokeHeadlessRun,
}));
vi.mock("../../../platform/tauri/clipboard", () => ({
  copyText: actions.copyText,
}));
vi.mock("../../../integrations/harness/core/availability", () => ({
  isHarnessAvailable: (id: string) => id === "codex",
}));

import { HeadlessOrchestrationSettings } from "./HeadlessOrchestrationSettings";

const grant = {
  runId: "run-1",
  namespace: "vibegrid-headless",
  endpoint: "http://127.0.0.1:43123",
  token: "secret-token",
  workspaceRoot: "/repo",
  additionalRoots: [],
  actions: ["list", "delegate", "get"],
  timeoutSeconds: 3600,
  expiresInSeconds: 3600,
  attached: false,
};

const status = {
  runId: "run-1",
  workspaceRoot: "/repo",
  additionalRoots: [],
  actions: ["list"],
  attached: false,
  workers: [],
  remainingSeconds: 120,
};

let container: HTMLDivElement;
let root: Root;

async function render(cwd = "/repo") {
  await act(async () =>
    root.render(createElement(HeadlessOrchestrationSettings, { cwd })),
  );
}

const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (entry) => entry.textContent?.trim() === label,
  );

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  actions.createHeadlessRun.mockReset();
  actions.listHeadlessRuns.mockReset();
  actions.revokeHeadlessRun.mockReset();
  actions.copyText.mockClear();
  actions.listHeadlessRuns.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("HeadlessOrchestrationSettings", () => {
  it("requires a project folder before creating a credential", async () => {
    await render("");
    await act(async () => button("Create headless run")!.click());
    expect(actions.createHeadlessRun).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Choose a project folder first.",
    );
  });

  it("creates a credential with the chosen options and shows its token", async () => {
    actions.createHeadlessRun.mockResolvedValueOnce(grant);
    await render("/repo");
    await act(async () => button("Create headless run")!.click());
    expect(actions.createHeadlessRun).toHaveBeenCalledWith({
      cwd: "/repo",
      allowedHarnesses: ["codex"],
      maxWorkers: 2,
      actions: undefined,
      timeoutSeconds: 3600,
    });
    expect(container.textContent).toContain("secret-token");
    expect(container.textContent).toContain("run-1");
    await act(async () => button("Copy token")!.click());
    expect(actions.copyText).toHaveBeenCalledWith("secret-token");
  });

  it("lists active runs and revokes the selected one", async () => {
    actions.listHeadlessRuns.mockResolvedValue([status]);
    actions.revokeHeadlessRun.mockResolvedValueOnce({
      runId: "run-1",
      revoked: true,
      releasedSessions: [],
    });
    await render("/repo");
    expect(container.textContent).toContain("run-1");
    await act(async () => button("Revoke")!.click());
    expect(actions.revokeHeadlessRun).toHaveBeenCalledWith("run-1");
  });

  it("surfaces creation failures", async () => {
    actions.createHeadlessRun.mockRejectedValueOnce(new Error("Denied"));
    await render("/repo");
    await act(async () => button("Create headless run")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Denied",
    );
  });
});
