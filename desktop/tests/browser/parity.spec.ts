import { expect, test, type Page } from "@playwright/test";

const SESSION_ID = "parity-session";
const PROJECT = "/fixture/parity";

interface ControlRequest {
  requestId: string;
  action: string;
  input?: Record<string, unknown>;
}

interface ControlReply {
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

async function openParityApp(page: Page, query = "") {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.environmentPanelOpen", "1");
  });
  await page.goto(`/tests/browser/workspace-performance.html?parity=1${query}`);
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean((window as any).workspaceHasStore)))
    .toBe(true);
}

async function control(
  page: Page,
  request: ControlRequest,
): Promise<ControlReply> {
  return page.evaluate(
    (payload) =>
      (window as any).workspaceControlRequest(payload) as Promise<ControlReply>,
    request,
  );
}

function request(
  requestId: string,
  action: string,
  input: Record<string, unknown> = {},
): ControlRequest {
  return { requestId, action, input };
}

test("agent goal signals are idempotent and terminal goals persist", async ({
  page,
}) => {
  await openParityApp(page);

  await page.getByRole("button", { name: "Set goal", exact: true }).click();
  await page.getByRole("textbox", { name: "Session goal" }).fill("Ship parity");
  await page.getByRole("button", { name: "Save goal", exact: true }).click();
  await expect(page.locator("[data-session-goal]")).toContainText(
    "Ship parity",
  );

  await page.reload();
  await expect(page.locator("[data-session-goal]")).toContainText(
    "Ship parity",
  );

  const first = await control(
    page,
    request("goal-achieved", "goals.signal", {
      outcome: "achieved",
    }),
  );
  const duplicate = await control(
    page,
    request("goal-achieved", "goals.signal", {
      outcome: "achieved",
    }),
  );
  expect(first.ok).toBe(true);
  expect(duplicate).toEqual(first);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any)
            .workspaceCommands()
            .filter(([command]: [string]) => command === "session_goal_signal")
            .length,
      ),
    )
    .toBe(1);
  await expect(page.locator("[data-session-goal]")).toContainText("achieved");
  await expect(page.getByRole("button", { name: "Pause goal" })).toHaveCount(0);

  await page.reload();
  await expect(page.locator("[data-session-goal]")).toContainText("achieved");
  await expect(page.getByRole("button", { name: "Pause goal" })).toHaveCount(0);
});

test("agent writes reject changed retries and blocked goals need three signals", async ({
  page,
}) => {
  await openParityApp(page);

  await page.getByRole("button", { name: "Set goal", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Session goal" })
    .fill("Verify parity");
  await page.getByRole("button", { name: "Save goal", exact: true }).click();
  await expect(page.locator("[data-session-goal]")).toContainText(
    "Verify parity",
  );

  for (const [index, outcome] of ["active", "active", "blocked"].entries()) {
    const reply = await control(
      page,
      request(`goal-blocked-${index}`, "goals.signal", { outcome: "blocked" }),
    );
    expect(reply.ok).toBe(true);
    const goal = reply.result as { outcome: string; blockedTurns: number };
    expect(goal.outcome).toBe(outcome);
    expect(goal.blockedTurns).toBe(index + 1);
  }
  await expect(page.locator("[data-session-goal]")).toContainText("blocked");

  const todoInput = { title: "Inspect parity", priority: "high" };
  const created = await control(
    page,
    request("todo-create", "todos.create", todoInput),
  );
  const duplicate = await control(
    page,
    request("todo-create", "todos.create", todoInput),
  );
  expect(created.ok).toBe(true);
  expect(duplicate).toEqual(created);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any)
            .workspaceCommands()
            .filter(([command]: [string]) => command === "todos_create").length,
      ),
    )
    .toBe(1);

  const changed = await control(
    page,
    request("todo-create", "todos.create", { ...todoInput, title: "Changed" }),
  );
  expect(changed.ok).toBe(false);
  expect(changed.error).toContain("different input");

  const listed = await control(page, request("todo-list", "todos.list"));
  expect(listed.ok).toBe(true);
  expect(listed.result).toEqual({
    project: PROJECT,
    todos: [
      expect.objectContaining({
        id: `app-${SESSION_ID}-todo-create`,
        title: "Inspect parity",
      }),
    ],
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any)
            .workspaceCommands()
            .filter(([command]: [string]) => command === "todos_update").length,
      ),
    )
    .toBe(1);

  await page.reload();
  await expect(page.locator("[data-session-goal]")).toContainText("blocked");
  const persisted = await control(
    page,
    request("todo-list-after-reload", "todos.list"),
  );
  expect(persisted.result).toEqual({
    project: PROJECT,
    todos: [
      expect.objectContaining({
        id: `app-${SESSION_ID}-todo-create`,
        title: "Inspect parity",
      }),
    ],
  });
});

test("rendered background stop routes a remote task and updates the row", async ({
  page,
}) => {
  await openParityApp(page);
  await page.evaluate(
    ({ sessionId, project }) =>
      (window as any).workspacePatchSession(sessionId, {
        worktreeCwd: `remote://fixture-machine/${project}`,
        backgroundTaskInfos: [
          {
            id: "task-remote",
            description: "Long fixture command",
            agent: true,
            command: "fixture-command",
            startedAt: 1000,
            status: "running",
          },
        ],
      }),
    { sessionId: SESSION_ID, project: PROJECT },
  );

  await expect(
    page.getByRole("button", { name: "Open background tasks: 1 running" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open background tasks: 1 running" })
    .click();
  const row = page.locator('[data-background-task-row="running"]');
  await expect(row).toContainText("Long fixture command");
  await row.hover();
  await page
    .getByRole("button", { name: "Stop background task: Long fixture command" })
    .click();

  await expect(
    page.locator('[data-background-task-row="stopped"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-background-task-row="running"]'),
  ).toHaveCount(0);
  const stops = await page.evaluate(() =>
    (window as any)
      .workspaceCommands()
      .filter(([command]: [string]) => command === "remote_request")
      .map(([, args]: [string, any]) => args),
  );
  expect(stops).toEqual([
    expect.objectContaining({
      machineId: "fixture-machine",
      method: "tasks.stop",
      params: { sessionId: SESSION_ID, taskId: "task-remote" },
    }),
  ]);
});

test("primary boot interrupts stale Mono runs without changing settled records", async ({
  page,
}) => {
  const settled = {
    id: "settled-run",
    kind: "habit",
    habitId: "settled-habit",
    startedAt: 100,
    finishedAt: 200,
    status: "finished",
    launches: [],
  };
  await page.addInitScript((record) => {
    if (localStorage.getItem("vibegrid:mono-runs")) return;
    localStorage.setItem(
      "vibegrid:mono-runs",
      JSON.stringify({
        version: 1,
        runs: [
          {
            id: "running-run",
            kind: "conversation",
            sessionId: "parity-session",
            startedAt: 1000,
            status: "running",
            launches: [],
          },
          record,
        ],
      }),
    );
  }, settled);
  await page.goto("/tests/browser/workspace-performance.html?parity=1&boot=1");
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();

  const reconciled = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid:mono-runs")!),
  );
  const running = reconciled.runs.find((run: any) => run.id === "running-run");
  expect(running.status).toBe("interrupted");
  expect(running.finishedAt).toBeGreaterThanOrEqual(running.startedAt);
  expect(reconciled.runs.find((run: any) => run.id === settled.id)).toEqual(
    settled,
  );

  await page.reload();
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();
  const reloaded = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid:mono-runs")!),
  );
  expect(reloaded).toEqual(reconciled);
});

for (const [name, query] of [
  ["a transferred primary window", "boot=1&transfer=1"],
  ["a secondary window", "boot=1&window=secondary"],
] as const) {
  test(`Mono boot preserves running records in ${name}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "vibegrid:mono-runs",
        JSON.stringify({
          version: 1,
          runs: [
            {
              id: "running-run",
              kind: "conversation",
              title: "Running conversation",
              startedAt: 1000,
              status: "running",
            },
          ],
        }),
      );
    });
    await page.goto(
      `/tests/browser/workspace-performance.html?parity=1&${query}`,
    );
    await expect(page.locator("[data-workspace-surface]")).toBeVisible();
    const state = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("vibegrid:mono-runs")!),
    );
    expect(state.runs[0]).toMatchObject({ status: "running", startedAt: 1000 });
    expect(state.runs[0].finishedAt).toBeUndefined();
  });
}
