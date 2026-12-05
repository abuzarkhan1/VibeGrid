import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

const COLUMNS = ["draft", "inProgress", "awaitingYou", "done"] as const;

async function boot(page: Page) {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
}

function rail(page: Page) {
  return page.getByRole("navigation", { name: "Projects" });
}

function board(page: Page) {
  return page.locator("[data-app-board]");
}

function column(page: Page, key: (typeof COLUMNS)[number]) {
  return board(page).locator(`[data-board-column="${key}"]`);
}

function mode(page: Page, name: "Classic" | "Attention") {
  return board(page)
    .getByRole("radiogroup", { name: "Board mode" })
    .getByRole("radio", { name });
}

async function openBoard(page: Page) {
  await rail(page).getByRole("button", { name: "Board", exact: true }).click();
  await expect(board(page)).toBeVisible();
}

test("opens the board from the rail and projects the project's chats", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  const visibleViews = page.locator(
    ":is([data-app-inbox],[data-app-search],[data-app-notes],[data-app-tasks],[data-app-automations],[data-app-agents],[data-app-usage],[data-app-board]):visible",
  );
  await expect(visibleViews).toHaveCount(0);

  await openBoard(page);
  await expect(visibleViews).toHaveCount(1);

  for (const key of COLUMNS) {
    await expect(column(page, key)).toBeVisible();
  }
  await expect(column(page, "draft")).toHaveAttribute("aria-label", "Draft");
  await expect(column(page, "inProgress")).toHaveAttribute(
    "aria-label",
    "In progress",
  );
  await expect(column(page, "awaitingYou")).toHaveAttribute(
    "aria-label",
    "Review",
  );
  await expect(column(page, "done")).toHaveAttribute("aria-label", "Completed");

  // The six fixture chats have a user turn and are idle, so they settle in Completed.
  await expect(column(page, "done").locator("[data-board-card-id]")).toHaveCount(
    6,
  );
  await expect(column(page, "done")).toContainText("Session 1");
  await expect(column(page, "done")).toContainText("Session 6");
  for (const key of ["draft", "inProgress", "awaitingYou"] as const) {
    await expect(column(page, key).locator("[data-board-card-id]")).toHaveCount(
      0,
    );
  }
});

test("switches between Classic and Attention modes", async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);
  await openBoard(page);

  await expect(mode(page, "Classic")).toHaveAttribute("aria-checked", "true");
  await mode(page, "Attention").click();
  await expect(mode(page, "Attention")).toHaveAttribute("aria-checked", "true");

  // No fixture chat needs attention, so the Attention lane is empty.
  await expect(board(page).locator("[data-board-empty]")).toHaveText(
    "Nothing needs you right now",
  );
  await expect(board(page).locator("[data-board-column]")).toHaveCount(0);

  await mode(page, "Classic").click();
  await expect(mode(page, "Classic")).toHaveAttribute("aria-checked", "true");
  await expect(board(page).locator("[data-board-column]")).toHaveCount(4);
  await expect(column(page, "done").locator("[data-board-card-id]")).toHaveCount(
    6,
  );
});

test("opens a chat from a board card", async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);
  await openBoard(page);

  await column(page, "done")
    .locator('[data-board-card-id="workspace-session-1"]')
    .click();

  await expect(board(page)).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Session 2",
  );
});

test("leaves the board with the rail Back button", async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);
  await openBoard(page);

  // With the rail open the board header omits its own Back; the rail leaves it.
  await expect(
    board(page).locator("[data-app-view-header]").getByRole("button", {
      name: /^Back/,
    }),
  ).toHaveCount(0);
  await rail(page).getByRole("button", { name: /^Back/ }).click();

  await expect(board(page)).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Session 1",
  );
});
