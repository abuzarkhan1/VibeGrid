import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1360, height: 890 } });
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const nav = page.getByRole("navigation", {
    name: /^(Projects|Project shortcuts)$/,
  });
  await nav.getByRole("button", { name: "More tools", exact: true }).click();
  await nav.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.locator("[data-app-board]")).toBeVisible();
});

test("plans, accepts and reopens a shared task without creating a chat", async ({
  page,
}) => {
  const board = page.locator("[data-app-board]");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  await button("+ New task").click();
  await modal.getByLabel("Title", { exact: true }).fill("Board test task");
  await modal.getByLabel("Priority").selectOption("urgent");
  await modal.getByLabel("Column").selectOption("ready");
  await button("Save draft").click();
  await expect(board.locator('[data-board-column="ready"]')).toContainText(
    "Board test task",
  );
  await button("Board test task").click();
  await button("Accept & complete").click();
  await expect(board.locator('[data-board-column="done"]')).toContainText(
    "Board test task",
  );
  await button("Board test task").click();
  await button("Reopen").click();
  await button("Task list").click();
  await expect(page.locator("[data-app-tasks]")).toContainText(
    "Board test task",
  );
  await page
    .locator("[data-app-tasks]")
    .getByRole("button", { name: "Board", exact: true })
    .click();
  await expect(board.locator('[data-board-column="ready"]')).toContainText(
    "Board test task",
  );
});

test("reviews a finished chat and saves a project view", async ({ page }) => {
  const board = page.locator("[data-app-board]");
  const chat = board.locator('[data-board-card-id="workspace-session-0"]');
  await expect(
    board.locator('[data-board-column="awaitingYou"]'),
  ).toContainText("Session 1");
  await chat.click();
  await page.getByRole("button", { name: "Accept & complete" }).click();
  await expect(board.locator('[data-board-column="done"]')).toContainText(
    "Session 1",
  );
  await board.getByLabel("Search board").fill("Session 1");
  await board.getByText("Views & tools").click();
  await page.getByLabel("View name").fill("Triage");
  await page.getByText("Save current filters").click();
  await page.getByText("Reset filters").click();
  await page.getByRole("button", { name: "Triage" }).click();
  await expect(board.getByLabel("Search board")).toHaveValue("Session 1");
  await expect(board.locator("[data-board-card-id]")).toHaveCount(1);
});

test("links a chat once and opens its review without sending a turn", async ({
  page,
}) => {
  const board = page.locator("[data-app-board]");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("+ New task").click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Title", { exact: true }).fill("Review linked work");
  await modal
    .getByRole("combobox", { name: "Target", exact: true })
    .selectOption("workspace-session-0");
  await button("Link only").click();
  await expect(
    board.locator('[data-board-card-id="workspace-session-0"]'),
  ).toHaveCount(1);
  await expect(
    board.locator('[data-board-column="awaitingYou"]'),
  ).toContainText("Review linked work");
  await button("Review linked work").click();
  await button("Review changes").click();
  await expect(
    modal.getByText("Session report", { exact: true }),
  ).toBeVisible();
});

test("queues a draft without launching it", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("+ New task").click();
  await page
    .getByRole("dialog")
    .getByLabel("Title", { exact: true })
    .fill("Wait for approval");
  await button("Add to queue").click();
  await expect(page.locator('[data-board-column="ready"]')).toContainText(
    "Wait for approval",
  );
  await button("Queue · 1").click();
  await expect(button("Start queued tasks")).toBeEnabled();
  await page.keyboard.press("Escape");
  await button("Wait for approval").click();
  await button("Dequeue").click();
  await expect(button("Queue · 1")).toHaveCount(0);
});

test("keeps one editable draft when a launch cannot link its chat", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    const bridge = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (
            cmd: string,
            args?: { patch?: { threadId?: string } },
          ) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    const invoke = bridge.invoke.bind(bridge);
    bridge.invoke = async (cmd, args) => {
      if (cmd === "todos_update" && args?.patch?.threadId)
        throw new Error("Fixture link failed");
      return invoke(cmd, args);
    };
  });
  await button("+ New task").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title", { exact: true }).fill("Recoverable draft");
  await button("Run with AI").click();
  await expect(dialog.getByRole("alert")).toContainText("Fixture link failed");
  await dialog.getByLabel("Title", { exact: true }).fill("Corrected draft");
  await button("Save draft").click();
  await expect(button("Corrected draft")).toBeVisible();
  await expect(button("Recoverable draft")).toHaveCount(0);
});
