import { expect, test, type Page } from "@playwright/test";

const PROJECT = "/fixture/fleet-project";

test.use({ viewport: { width: 1400, height: 900 } });

type FixtureWindow = Window & {
  managedFleetCommands: Array<{
    command: string;
    args: Record<string, unknown>;
  }>;
  managedFleetRecords: () => Record<string, Record<string, unknown>>;
  managedFleetSnapshot: () => {
    activeTabId: string;
    tabs: Array<{
      id: string;
      layout: unknown;
      focusedId: string;
      browserPanes: unknown[];
      editorPanes: unknown[];
      terminalPanes: unknown[];
    }>;
    sessions: Array<Record<string, unknown>>;
  } | null;
  managedFleetCompleteTurn: (sessionId: string) => void;
  managedFleetKilledProviders: () => Array<{
    sessionId: string;
    provider: string;
  }>;
  managedFleetHoldProjectLocation: () => void;
  managedFleetResolveProjectLocation: () => void;
  managedFleetHoldTurnAuthorization: () => void;
  managedFleetResolveTurnAuthorization: () => void;
  managedFleetHoldProjectFiles: () => void;
  managedFleetResolveProjectFiles: () => void;
  managedFleetHoldSessionWrites: () => void;
  managedFleetResolveSessionWrites: () => void;
  managedFleetHoldSessionReads: () => void;
  managedFleetResolveSessionRead: (sessionId: string) => void;
};

async function boot(page: Page, query = "") {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/tests/browser/managed-fleet.html${query}`);
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(
    page.getByRole("navigation", { name: "Projects" }),
  ).toBeVisible();
  return errors;
}

async function sessionIds(page: Page) {
  return page
    .locator("[data-session-drop]:visible")
    .evaluateAll((panes) =>
      panes.map((pane) => pane.getAttribute("data-session-drop")!),
    );
}

async function submit(page: Page, sessionId: string, prompt: string) {
  const composer = sessionId
    ? page.locator(`[data-session-drop="${sessionId}"]`).locator("textarea")
    : page.locator("[data-session-composer]:visible textarea").first();
  await composer.fill(prompt);
  await composer.press("Enter");
}

function commandCount(page: Page, command: string) {
  return page.evaluate(
    (name) =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) => entry.command === name,
      ).length,
    command,
  );
}

test("fleet panes are durable managed sessions with independent turns", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = await boot(page, "?restoreFleet=1");

  const ids = await sessionIds(page);
  expect(ids).toHaveLength(4);
  expect(
    await page.evaluate(
      (fleetIds) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            fleetIds.includes(String(entry.args.sessionId)),
        ),
      ids,
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(() =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) => entry.command.startsWith("pty_"),
      ),
    ),
  ).toEqual([]);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "4× Claude Code · Ready",
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(
            (window as unknown as FixtureWindow).managedFleetRecords(),
          ).length,
      ),
    )
    .toBe(4);
  const initial = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetRecords(),
  );
  expect(Object.values(initial).map((record) => record.blocks)).toEqual([
    [],
    [],
    [],
    [],
  ]);
  expect(
    Object.values(initial).every(
      (record) => record.runtimeMode === "supervised",
    ),
  ).toBe(true);
  expect(
    Object.values(initial)
      .map((record) => (record.fleet as { paneIndex: number }).paneIndex)
      .sort(),
  ).toEqual([0, 1, 2, 3]);
  expect(
    Object.values(initial).every(
      (record) =>
        (record.fleet as { autonomous: boolean }).autonomous === false,
    ),
  ).toBe(true);
  const groupIds = Object.values(initial).map(
    (record) => (record.fleet as { launchGroupId: string }).launchGroupId,
  );
  expect(new Set(groupIds).size).toBe(1);
  await expect(
    page.locator(`[data-project-chats="${PROJECT}"] [data-session-card]`),
  ).toHaveCount(4);

  for (const [index, id] of ids.entries()) {
    await submit(page, id, `Inspect managed pane ${index + 1}`);
    const pane = page.locator(`[data-session-drop="${id}"]`);
    await expect(pane).toContainText(`Inspect managed pane ${index + 1}`);
    await expect(pane).toContainText(
      `Managed reply: Inspect managed pane ${index + 1}`,
    );
  }

  expect(
    await page.evaluate(
      (fleetIds) =>
        (window as unknown as FixtureWindow).managedFleetCommands
          .filter(
            (entry) =>
              entry.command === "harness_spawn" &&
              fleetIds.includes(String(entry.args.sessionId)),
          )
          .map((entry) => entry.args.sessionId)
          .sort(),
      ids,
    ),
  ).toEqual([...ids].sort());
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "4× Claude Code · Completed",
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.values(
            (window as unknown as FixtureWindow).managedFleetRecords(),
          ).filter(
            (record) =>
              Array.isArray(record.blocks) &&
              record.blocks.some(
                (block) => (block as { role: string }).role === "assistant",
              ),
          ).length,
      ),
    )
    .toBe(4);

  const snapshot = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetSnapshot(),
  );
  const fleetTab = snapshot?.tabs.find(
    (tab) => tab.id === snapshot.activeTabId,
  );
  expect(fleetTab?.browserPanes).toEqual([]);
  expect(fleetTab?.editorPanes).toEqual([]);
  expect(fleetTab?.terminalPanes).toEqual([]);
  expect(
    snapshot?.sessions
      .filter((session) => session.fleet)
      .map((session) => session.id)
      .sort(),
  ).toEqual([...ids].sort());

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.locator("[data-session-drop]:visible")).toHaveCount(4);
  await expect(page.locator("[data-session-composer]:visible")).toHaveCount(4);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "4× Claude Code · Completed",
  );
  for (const [index, id] of ids.entries())
    await expect(page.locator(`[data-session-drop="${id}"]`)).toContainText(
      `Managed reply: Inspect managed pane ${index + 1}`,
    );
  expect(
    await page.evaluate(
      (fleetIds) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            fleetIds.includes(String(entry.args.sessionId)),
        ),
      ids,
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test("Codex fleet panes run through the managed app-server adapter", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = await boot(page, "?restoreFleet=1&harness=codex");
  const ids = await sessionIds(page);
  const initial = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetRecords(),
  );
  expect(Object.values(initial).map((record) => record.harness)).toEqual([
    "codex",
    "codex",
    "codex",
    "codex",
  ]);
  expect(
    await page.evaluate(
      (fleetIds) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            fleetIds.includes(String(entry.args.sessionId)),
        ),
      ids,
    ),
  ).toEqual([]);

  await submit(page, ids[0], "Inspect the Codex managed pane");
  const pane = page.locator(`[data-session-drop="${ids[0]}"]`);
  await expect(pane).toContainText(
    "Managed reply: Inspect the Codex managed pane",
  );
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "4× Codex · 1/4 completed",
  );
  expect(
    await page.evaluate(
      (sessionId) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            entry.args.sessionId === sessionId,
        ).length,
      ids[0],
    ),
  ).toBe(1);
  expect(
    await page.evaluate(() =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) => entry.command.startsWith("pty_"),
      ),
    ),
  ).toEqual([]);

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.locator(`[data-session-drop="${ids[0]}"]`)).toContainText(
    "Managed reply: Inspect the Codex managed pane",
  );
  expect(
    await page.evaluate(
      (sessionId) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            entry.args.sessionId === sessionId,
        ),
      ids[0],
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test("Kill Fleet cancels a first prompt waiting for project location sync", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  const targetId = ids[0];
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetHoldProjectLocation(),
  );
  const syncsBefore = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) => entry.command === "resolve_project_location",
      ).length,
  );
  await submit(page, targetId, "Do not start after the fleet is killed");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) => entry.command === "resolve_project_location",
          ).length,
      ),
    )
    .toBeGreaterThan(syncsBefore);

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  for (const id of ids)
    await expect(page.locator(`[data-session-drop="${id}"]`)).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetResolveProjectLocation(),
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );

  expect(
    await page.evaluate(
      (sessionId) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            entry.args.sessionId === sessionId,
        ),
      targetId,
    ),
  ).toEqual([]);
  const record = await page.evaluate(
    (sessionId) =>
      (window as unknown as FixtureWindow).managedFleetRecords()[sessionId],
    targetId,
  );
  expect(record.blocks).toEqual([]);
  expect(errors).toEqual([]);
});

test("Kill Fleet prevents dispatch while turn authorization is pending", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  const targetId = ids[0];
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetHoldTurnAuthorization(),
  );
  await submit(page, targetId, "Do not dispatch after authorization");
  await expect
    .poll(() =>
      page.evaluate(
        (sessionId) =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) =>
              entry.command === "control_authorize_turn" &&
              entry.args.sessionId === sessionId,
          ).length,
        targetId,
      ),
    )
    .toBe(1);

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  for (const id of ids)
    await expect(page.locator(`[data-session-drop="${id}"]`)).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetResolveTurnAuthorization(),
  );
  await expect
    .poll(() =>
      page.evaluate(
        (sessionId) =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) =>
              entry.command === "control_turn_finished" &&
              entry.args.sessionId === sessionId,
          ).length,
        targetId,
      ),
    )
    .toBe(1);

  expect(
    await page.evaluate(
      (sessionId) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            (entry.command === "harness_spawn" ||
              entry.command === "harness_write") &&
            entry.args.sessionId === sessionId,
        ),
      targetId,
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test("Kill Fleet leaves a usable blank tab when it owns every open tab", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  const fleetTabId = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow).managedFleetSnapshot()?.activeTabId,
  );
  expect(fleetTabId).toBeTruthy();

  await page
    .getByRole("button", { name: /^New session/ })
    .first()
    .click();
  await page
    .locator(`[data-title-tab-id="${fleetTabId}"]`)
    .click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Close Other Tabs", exact: true })
    .click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetSnapshot()?.tabs
            .length,
      ),
    )
    .toBe(1);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "4× Claude Code",
  );

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  for (const id of ids)
    await expect(page.locator(`[data-session-drop="${id}"]`)).toHaveCount(0);
  await expect(page.locator("[data-session-composer]:visible")).toHaveCount(1);
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a managed fleet pane resumes its group on the next real prompt", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  await submit(page, ids[0], "Complete the first fleet turn");
  const pane = page.locator(`[data-session-drop="${ids[0]}"]`);
  await expect(pane).toContainText(
    "Managed reply: Complete the first fleet turn",
  );

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  await expect(page.locator(`[data-session-drop="${ids[0]}"]`)).toHaveCount(0);
  await page.locator(`[data-session-select="${ids[0]}"]`).click();
  await expect(page.locator(`[data-session-drop="${ids[0]}"]`)).toContainText(
    "Managed reply: Complete the first fleet turn",
  );

  await submit(page, ids[0], "Resume this managed fleet pane");
  await expect(page.locator(`[data-session-drop="${ids[0]}"]`)).toContainText(
    "Managed reply: Resume this managed fleet pane",
  );
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "1× Claude Code · Completed",
  );
  expect(errors).toEqual([]);
});

test("Kill Fleet stops an idle outgoing handoff provider", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  const targetId = ids[0];
  await submit(page, targetId, "Finish the outgoing provider turn");
  const pane = page.locator(`[data-session-drop="${targetId}"]`);
  await expect(pane).toContainText(
    "Managed reply: Finish the outgoing provider turn",
  );

  await pane.getByRole("button", { name: /^Claude Code/ }).click();
  await page.getByRole("menuitem", { name: /^Model/ }).click();
  await page.getByRole("tab", { name: "Codex", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Models" })
    .getByRole("option", { name: /GPT-5\.4, Codex/ })
    .click();
  await expect(pane.getByRole("button", { name: /^Codex/ })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        (sessionId) =>
          (window as unknown as FixtureWindow).managedFleetRecords()[sessionId]
            ?.harness,
        targetId,
      ),
    )
    .toBe("codex");

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        (sessionId) =>
          (window as unknown as FixtureWindow)
            .managedFleetKilledProviders()
            .some(
              (entry) =>
                entry.sessionId === sessionId && entry.provider === "claude",
            ),
        targetId,
      ),
    )
    .toBe(true);
  expect(await commandCount(page, "session_delete")).toBe(0);
  expect(errors).toEqual([]);
});

test("Kill Fleet stops busy and idle providers without deleting history", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = await boot(page, "?restoreFleet=1&hold=1&autonomous=1");
  const ids = await sessionIds(page);
  await submit(page, ids[0], "Finish this managed pane");
  await submit(page, ids[1], "Keep this managed pane running");

  const first = page.locator(`[data-session-drop="${ids[0]}"]`);
  const second = page.locator(`[data-session-drop="${ids[1]}"]`);
  await expect(
    first.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  await expect(
    second.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      (fleetIds) =>
        (window as unknown as FixtureWindow).managedFleetCommands.filter(
          (entry) =>
            entry.command === "harness_spawn" &&
            fleetIds.includes(String(entry.args.sessionId)),
        ).length,
      ids,
    ),
  ).toBe(2);

  await page.evaluate(
    (sessionId) =>
      (window as unknown as FixtureWindow).managedFleetCompleteTurn(sessionId),
    ids[0],
  );
  await expect(first).toContainText("Managed reply: Finish this managed pane");
  await expect(
    first.getByRole("button", { name: "Send", exact: true }),
  ).toBeVisible();
  await expect(
    second.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();

  const records = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetRecords(),
  );
  expect(records[ids[0]].runtimeMode).toBe("full-access");
  expect(records[ids[1]].runtimeMode).toBe("full-access");

  await page
    .locator('[data-title-tab-active="true"]')
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();

  for (const id of ids)
    await expect(page.locator(`[data-session-drop="${id}"]`)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        (fleetIds) =>
          fleetIds
            .slice(0, 2)
            .every((sessionId) =>
              (window as unknown as FixtureWindow).managedFleetCommands.some(
                (entry) =>
                  entry.command === "harness_kill" &&
                  entry.args.sessionId === sessionId,
              ),
            ),
        ids,
      ),
    )
    .toBe(true);
  const killed = await page.evaluate(
    (fleetIds) =>
      (window as unknown as FixtureWindow).managedFleetCommands
        .filter(
          (entry) =>
            entry.command === "harness_kill" &&
            fleetIds.includes(String(entry.args.sessionId)),
        )
        .map((entry) => entry.args.sessionId),
    ids,
  );
  expect(new Set(killed)).toEqual(new Set(ids.slice(0, 2)));
  expect(await commandCount(page, "session_delete")).toBe(0);
  await expect(
    page.locator(`[data-project-chats="${PROJECT}"] [data-session-card]`),
  ).toHaveCount(4);

  await page.locator(`[data-session-select="${ids[0]}"]`).click();
  await expect(page.locator(`[data-session-drop="${ids[0]}"]`)).toContainText(
    "Managed reply: Finish this managed pane",
  );
  await expect(page.locator(`[data-session-drop="${ids[1]}"]`)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("CLI Agent shows the launch cover and resumes each saved Antigravity conversation", async ({
  page,
}) => {
  const errors = await boot(page);
  const nav = page.getByRole("navigation", { name: "Projects" });
  await nav.getByRole("button", { name: "CLI Agent", exact: true }).click();
  const agents = page.getByRole("region", { name: "Agents" });
  await agents.getByRole("button", { name: /Antigravity/ }).click();
  await agents.getByRole("radio", { name: "4", exact: true }).click();
  const launch = agents.getByRole("button", { name: "Launch 4× Antigravity" });
  await expect(launch).toBeEnabled();
  await launch.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

  const cover = page.locator("[data-fleet-launch-cover]");
  await expect(cover).toContainText("Launching 4× Antigravity");
  await expect(cover).toContainText("Approval mode");
  await expect(page.locator(".vibegrid-terminal:visible")).toHaveCount(4);
  await expect(cover).toHaveCount(0, { timeout: 8_000 });
  await expect(page.locator("[data-session-composer]:visible")).toHaveCount(0);
  await expect.poll(() => commandCount(page, "pty_spawn")).toBe(4);
  const commands = await page.evaluate(
    () => (window as unknown as FixtureWindow).managedFleetCommands,
  );
  const spawns = commands.filter((entry) => entry.command === "pty_spawn");
  const ids = spawns.map(({ args }) => args.id);
  expect(new Set(ids).size).toBe(4);
  expect(spawns.map(({ args }) => args.cwd)).toEqual(Array(4).fill(PROJECT));
  const nativeIds = spawns.map(({ args }) => {
    const match =
      /^clear; exec '\/fixture\/agent tools\/agy' --conversation ([0-9a-f-]+)\r$/i.exec(
        String(args.initialInput),
      );
    expect(match).not.toBeNull();
    return match![1];
  });
  expect(new Set(nativeIds).size).toBe(4);
  expect(await commandCount(page, "session_upsert")).toBe(0);

  const project = page.locator(`[data-project-card="${PROJECT}"]`);
  const expand = project.getByRole("button", { name: "Expand fleet-project" });
  if (await expand.count()) await expand.click();
  const rows = project.getByRole("list", { name: "CLI Agent sessions" });
  await expect(rows.locator("[data-terminal-agent-session]")).toHaveCount(4);
  await rows
    .getByRole("button", { name: "Antigravity 2", exact: true })
    .click();
  await expect(
    rows.getByRole("button", { name: "Antigravity 2", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  expect(await commandCount(page, "pty_spawn")).toBe(4);
  const secondId = await rows
    .getByRole("button", { name: "Antigravity 2", exact: true })
    .getAttribute("data-terminal-agent-session");
  const expectedResume = spawns.find(({ args }) => args.savedId === secondId)
    ?.args.initialInput;
  expect(expectedResume).toBeDefined();

  const activeTab = page.locator('[data-title-tab-active="true"]');
  await expect(activeTab).toContainText("4× Antigravity");
  await activeTab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Kill Fleet", exact: true }).click();
  await expect(page.locator(".vibegrid-terminal")).toHaveCount(0);
  await expect.poll(() => commandCount(page, "pty_stop_saved")).toBe(4);
  const killed = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetCommands
      .filter((entry) => entry.command === "pty_stop_saved")
      .map(({ args }) => args.id),
  );
  expect(killed.sort()).toEqual([...ids].sort());
  await expect(rows.locator("[data-terminal-agent-session]")).toHaveCount(4);

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  if (await expand.count()) await expand.click();
  await rows
    .getByRole("button", { name: "Antigravity 2", exact: true })
    .click();
  await expect(page.locator(".vibegrid-terminal:visible")).toHaveCount(1);
  await expect.poll(() => commandCount(page, "pty_spawn")).toBe(1);
  const resumed = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow).managedFleetCommands.find(
        (entry) => entry.command === "pty_spawn",
      )?.args.initialInput,
  );
  expect(resumed).toBe(expectedResume);
  expect(errors).toEqual([]);
});

test("a non-Antigravity CLI session detaches on close and reattaches after restart", async ({
  page,
}) => {
  const errors = await boot(page);
  const nav = page.getByRole("navigation", { name: "Projects" });
  await nav.getByRole("button", { name: "CLI Agent", exact: true }).click();
  const agents = page.getByRole("region", { name: "Agents" });
  await agents.getByRole("button", { name: /Claude Code/ }).click();
  await agents.getByRole("radio", { name: "1", exact: true }).click();
  await agents.getByRole("button", { name: "Launch 1× Claude Code" }).click();
  await expect(page.locator(".vibegrid-terminal:visible")).toHaveCount(1);
  const project = page.locator(`[data-project-card="${PROJECT}"]`);
  const row = project
    .locator("[data-terminal-agent-session]")
    .filter({ hasText: "Claude Code 1" });
  const expand = project.getByRole("button", { name: "Expand fleet-project" });
  if (await expand.count()) await expand.click();
  await expect(row).toBeVisible();
  const savedId = await row.getAttribute("data-terminal-agent-session");
  await expect.poll(() => commandCount(page, "pty_spawn")).toBe(1);

  const activeTab = page.locator('[data-title-tab-active="true"]');
  await activeTab.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: /^Close Tab(?: (?:Ctrl\+|⌘)W)?$/ })
    .click();
  await expect.poll(() => commandCount(page, "pty_detach")).toBe(1);
  expect(await commandCount(page, "pty_stop_saved")).toBe(0);
  await expect(row).toBeVisible();

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  if (await expand.count()) await expand.click();
  await row.click();
  await expect(page.locator(".vibegrid-terminal:visible")).toHaveCount(1);
  await expect.poll(() => commandCount(page, "pty_spawn")).toBe(1);
  const attach = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow).managedFleetCommands.find(
        (entry) => entry.command === "pty_spawn",
      )?.args,
  );
  expect(attach?.savedId).toBe(savedId);
  expect(attach?.initialInput).toBeUndefined();
  expect(errors).toEqual([]);
});

test("rapid history selection ignores a stale session read", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = await boot(page);
  await submit(page, "", "History race first");
  await expect(page.locator("[data-session-drop]:visible")).toContainText(
    "Managed reply: History race first",
  );
  const firstId = await page
    .locator("[data-session-drop]:visible")
    .getAttribute("data-session-drop");
  expect(firstId).toBeTruthy();
  if (!firstId) throw new Error("The first history session was not created");

  await page
    .getByRole("button", { name: /^New session/ })
    .first()
    .click();
  await submit(page, "", "History race second");
  await expect(page.locator("[data-session-drop]:visible")).toContainText(
    "Managed reply: History race second",
  );
  const secondId = await page
    .locator("[data-session-drop]:visible")
    .getAttribute("data-session-drop");
  expect(secondId).toBeTruthy();
  expect(secondId).not.toBe(firstId);
  if (!secondId) throw new Error("The second history session was not created");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetSnapshot()?.tabs
            .length,
      ),
    )
    .toBe(2);

  await page
    .getByRole("button", { name: /^New session/ })
    .first()
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetSnapshot()?.tabs
            .length,
      ),
    )
    .toBe(3);

  const openTabIds = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow)
        .managedFleetSnapshot()
        ?.tabs.map((tab) => tab.id) ?? [],
  );
  for (const tabId of openTabIds.slice(0, -1)) {
    await page
      .locator(`[data-title-tab-id="${tabId}"] [data-title-tab]`)
      .click({ button: "right" });
    await page
      .getByRole("menuitem", { name: /^Close Tab(?: (?:Ctrl\+|⌘)W)?$/ })
      .click();
  }
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetSnapshot()?.tabs
            .length,
      ),
    )
    .toBe(1);

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(
    page.locator(`[data-session-select="${firstId}"]`),
  ).toBeVisible();
  await expect(
    page.locator(`[data-session-select="${secondId}"]`),
  ).toBeVisible();
  const readsBefore = await page.evaluate(
    (ids) =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) =>
          entry.command === "session_get" &&
          ids.includes(String(entry.args.sessionId)),
      ).length,
    [firstId, secondId],
  );
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetHoldSessionReads(),
  );
  await page.evaluate(
    ([first, second]) => {
      document
        .querySelector<HTMLButtonElement>(`[data-session-select="${first}"]`)
        ?.click();
      document
        .querySelector<HTMLButtonElement>(`[data-session-select="${second}"]`)
        ?.click();
    },
    [firstId, secondId],
  );
  await expect
    .poll(() =>
      page.evaluate(
        (ids) =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) =>
              entry.command === "session_get" &&
              ids.includes(String(entry.args.sessionId)),
          ).length,
        [firstId, secondId],
      ),
    )
    .toBe(readsBefore + 2);

  await page.evaluate(
    (second) =>
      (window as unknown as FixtureWindow).managedFleetResolveSessionRead(
        second,
      ),
    secondId,
  );
  await expect
    .poll(async () => {
      const snapshot = await page.evaluate(() =>
        (window as unknown as FixtureWindow).managedFleetSnapshot(),
      );
      return snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId)
        ?.focusedId;
    })
    .toBe(secondId);
  await page.evaluate(
    (first) =>
      (window as unknown as FixtureWindow).managedFleetResolveSessionRead(
        first,
      ),
    firstId,
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const snapshot = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetSnapshot(),
  );
  expect(
    snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId)?.focusedId,
  ).toBe(secondId);
  expect(snapshot?.tabs).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("an async file open stays with the fleet tab that started it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = await boot(page, "?restoreFleet=1");
  const fleetTabId = await page
    .locator('[data-title-tab-active="true"]')
    .evaluate((tab) =>
      tab.closest("[data-title-tab-id]")?.getAttribute("data-title-tab-id"),
    );
  expect(fleetTabId).toBeTruthy();

  await page
    .getByRole("button", { name: /^New session/ })
    .first()
    .click();
  await expect(page.locator("[data-session-composer]:visible")).toHaveCount(1);
  const ordinaryTabId = await page
    .locator('[data-title-tab-active="true"]')
    .evaluate((tab) =>
      tab.closest("[data-title-tab-id]")?.getAttribute("data-title-tab-id"),
    );
  expect(ordinaryTabId).toBeTruthy();
  expect(ordinaryTabId).not.toBe(fleetTabId);

  await page
    .locator(`[data-title-tab-id="${fleetTabId}"] [data-title-tab]`)
    .click();
  const targetId = (await sessionIds(page))[0];
  await submit(page, targetId, "Managed reply: [README](README.md)");
  const pane = page.locator(`[data-session-drop="${targetId}"]`);
  await expect(
    pane.getByRole("link", { name: "README", exact: true }),
  ).toBeVisible();
  const beforeOpen = await page.evaluate(
    () =>
      (window as unknown as FixtureWindow).managedFleetCommands.filter(
        (entry) => entry.command === "list_project_files",
      ).length,
  );
  await page.evaluate(async (cwd) => {
    const modulePath = "/src/features/files/model/fileIndex.ts";
    const fileIndex = await import(modulePath);
    fileIndex.invalidateProjectFiles(cwd);
    (window as unknown as FixtureWindow).managedFleetHoldProjectFiles();
  }, PROJECT);
  await pane.getByRole("link", { name: "README", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) => entry.command === "list_project_files",
          ).length,
      ),
    )
    .toBeGreaterThan(beforeOpen);

  await page
    .locator(`[data-title-tab-id="${ordinaryTabId}"] [data-title-tab]`)
    .click();
  await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetResolveProjectFiles(),
  );
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "README.md",
  );

  await expect
    .poll(async () => {
      const snapshot = await page.evaluate(() =>
        (window as unknown as FixtureWindow).managedFleetSnapshot(),
      );
      return snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId)
        ?.editorPanes.length;
    })
    .toBe(1);

  const snapshot = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetSnapshot(),
  );
  expect(snapshot?.tabs).toHaveLength(4);
  expect(
    snapshot?.tabs.find((tab) => tab.id === fleetTabId)?.editorPanes,
  ).toEqual([]);
  expect(
    snapshot?.tabs.find((tab) => tab.id === ordinaryTabId)?.editorPanes,
  ).toEqual([]);
  expect(
    snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId)?.editorPanes,
  ).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("native tombstones keep deleted fleet panes out of a stale workspace", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const ids = await sessionIds(page);
  const deletedId = ids[1];
  await page.evaluate((sessionId) => {
    localStorage.setItem(
      "vibegrid.fixtureDeletedSessions",
      JSON.stringify([sessionId]),
    );
    const records = JSON.parse(
      localStorage.getItem("vibegrid.fixtureRecords") ?? "{}",
    ) as Record<string, unknown>;
    delete records[sessionId];
    localStorage.setItem("vibegrid.fixtureRecords", JSON.stringify(records));
  }, deletedId);

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.locator("[data-session-drop]:visible")).toHaveCount(3);
  await expect(page.locator(`[data-session-drop="${deletedId}"]`)).toHaveCount(
    0,
  );
  await expect(
    page.locator(`[data-project-chats="${PROJECT}"] [data-session-card]`),
  ).toHaveCount(3);
  const readSnapshot = () =>
    page.evaluate(() =>
      (window as unknown as FixtureWindow).managedFleetSnapshot(),
    );
  await expect
    .poll(async () =>
      (await readSnapshot())?.sessions.some(
        (session) => session.id === deletedId,
      ),
    )
    .toBe(false);
  const restored = await readSnapshot();
  expect(
    restored?.sessions
      .filter((session) => session.fleet)
      .map((session) => (session.fleet as { paneIndex: number }).paneIndex)
      .sort(),
  ).toEqual([0, 2, 3]);
  expect(errors).toEqual([]);
});

test("project relocation drains stale writes and flattens chained moves", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = await boot(page, "?restoreFleet=1");
  const sessionId = (await sessionIds(page))[0];
  const moved = "/fixture/fleet-project-moved";
  const final = "/fixture/fleet-project-final";

  await page.evaluate(async (id) => {
    const fixture = window as unknown as FixtureWindow & {
      managedFleetFirstWrite?: Promise<unknown>;
      managedFleetRelocation?: Promise<unknown>;
      managedFleetSecondWrite?: Promise<unknown>;
    };
    fixture.managedFleetHoldSessionWrites();
    const modulePath = "/src/features/sessions/data/sessionStore.ts";
    const store = await import(modulePath);
    fixture.managedFleetFirstWrite = store.upsertSession({
      ...fixture.managedFleetRecords()[id],
      title: "Queued before relocation",
    });
  }, sessionId);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as FixtureWindow).managedFleetCommands.filter(
            (entry) =>
              entry.command === "session_upsert" &&
              (entry.args.session as { title?: string }).title ===
                "Queued before relocation",
          ).length,
      ),
    )
    .toBe(1);

  await page.evaluate(
    async ({ id, from, to }) => {
      const fixture = window as unknown as FixtureWindow & {
        managedFleetFirstWrite?: Promise<unknown>;
        managedFleetRelocation?: Promise<unknown>;
        managedFleetSecondWrite?: Promise<unknown>;
      };
      const modulePath = "/src/features/sessions/data/sessionStore.ts";
      const store = await import(modulePath);
      fixture.managedFleetRelocation = store.rebaseProjectSessions(from, to);
      fixture.managedFleetSecondWrite = store.upsertSession({
        ...fixture.managedFleetRecords()[id],
        cwd: from,
        title: "Queued after relocation",
      });
    },
    { id: sessionId, from: PROJECT, to: moved },
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  expect(await commandCount(page, "project_relocate")).toBe(0);

  await page.evaluate(async () => {
    const fixture = window as unknown as FixtureWindow & {
      managedFleetFirstWrite?: Promise<unknown>;
      managedFleetRelocation?: Promise<unknown>;
      managedFleetSecondWrite?: Promise<unknown>;
    };
    fixture.managedFleetResolveSessionWrites();
    await Promise.all([
      fixture.managedFleetFirstWrite,
      fixture.managedFleetRelocation,
      fixture.managedFleetSecondWrite,
    ]);
  });
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          (window as unknown as FixtureWindow).managedFleetRecords()[id]?.cwd,
        sessionId,
      ),
    )
    .toBe(moved);

  const ordered = await page.evaluate(() =>
    (window as unknown as FixtureWindow).managedFleetCommands
      .filter(
        (entry) =>
          entry.command === "project_relocate" ||
          (entry.command === "session_upsert" &&
            ["Queued before relocation", "Queued after relocation"].includes(
              String((entry.args.session as { title?: string }).title),
            )),
      )
      .map((entry) =>
        entry.command === "project_relocate"
          ? entry.command
          : (entry.args.session as { title: string }).title,
      ),
  );
  expect(ordered).toEqual([
    "Queued before relocation",
    "project_relocate",
    "Queued after relocation",
  ]);

  await page.evaluate(
    async ({ id, from, to, staleFrom }) => {
      const modulePath = "/src/features/sessions/data/sessionStore.ts";
      const store = await import(modulePath);
      const fixture = window as unknown as FixtureWindow;
      await store.rebaseProjectSessions(from, to);
      await store.upsertSession({
        ...fixture.managedFleetRecords()[id],
        cwd: staleFrom,
        title: "Stale after chained relocation",
      });
    },
    { id: sessionId, from: moved, to: final, staleFrom: PROJECT },
  );
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          (window as unknown as FixtureWindow).managedFleetRecords()[id]?.cwd,
        sessionId,
      ),
    )
    .toBe(final);
  expect(errors).toEqual([]);
});
