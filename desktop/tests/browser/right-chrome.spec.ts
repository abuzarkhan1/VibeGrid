import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

async function boot(page: Page) {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(
    page.locator('[data-environment-toggle] button'),
  ).toBeVisible();
}

const environmentToggle = (page: Page) =>
  page.getByRole("button", { name: "Toggle Environment Panel" });

const dockToggle = (page: Page) =>
  page.locator("header [data-session-sidebar-toggle] button");

const environmentCard = (page: Page) =>
  page.locator('[data-environment-card] section[aria-label="Environment"]');

test("stacks the environment toggle ahead of the dock toggle", async ({
  page,
}) => {
  await boot(page);
  const environment = await page
    .locator("[data-environment-toggle] button")
    .boundingBox();
  const dock = await dockToggle(page).boundingBox();
  expect(environment).not.toBeNull();
  expect(dock).not.toBeNull();
  expect(environment!.x + environment!.width).toBeLessThan(dock!.x);
  expect(environment!.height).toBe(28);
  expect(dock!.height).toBe(28);
  await expect(dockToggle(page)).toHaveAttribute("aria-expanded", "true");
});

test("floats the environment card over the chat column's right gutter", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator("[data-environment-card]")).toHaveCount(0);
  await environmentToggle(page).click();

  const card = environmentCard(page);
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.width)).toBe(288);
  const gutter = await card.evaluate((element) => {
    const cardRect = element.getBoundingClientRect();
    const host = element.closest("[data-environment-card]")!.getBoundingClientRect();
    return {
      right: Math.round(host.right - cardRect.right),
      top: Math.round(cardRect.top - host.top),
    };
  });
  expect(gutter).toEqual({ right: 12, top: 12 });

  const column = await page
    .locator("[data-environment-card]")
    .evaluate((element) =>
      Math.round(
        parseFloat(
          getComputedStyle(element.parentElement!).paddingRight,
        ),
      ),
    );
  expect(column).toBe(312);

  await expect(environmentToggle(page)).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await environmentToggle(page).click();
  await expect(page.locator("[data-environment-card]")).toHaveCount(0);
});

test("remembers the environment card being open", async ({ page }) => {
  await boot(page);
  await environmentToggle(page).click();
  await expect(page.locator("[data-environment-card]")).toBeVisible();
  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.locator("[data-environment-card]")).toBeVisible();
});

test("keeps Environment out of the dock tabs", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
  });
  await boot(page);
  const panel = page.locator('aside[aria-label="Workspace panel"]');
  await expect(panel).toBeVisible();
  // The Changes tab swaps its word for diff stats, so compare the leading word
  // of each tab's accessible name rather than its raw text.
  const labels = await panel.getByRole("tab").evaluateAll((elements) =>
    elements.map(
      (element) =>
        (element.getAttribute("aria-label") ?? element.textContent ?? "")
          .trim()
          .split(" ")[0],
    ),
  );
  expect(labels).toEqual(["Explorer", "Changes"]);
});

test("keeps the default environment card compact like the reference", async ({
  page,
}) => {
  await boot(page);
  await environmentToggle(page).click();
  const card = environmentCard(page);
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  const host = await page.locator("[data-environment-card]").boundingBox();
  expect(box!.height).toBeLessThan(480);
  expect(host!.y + host!.height - (box!.y + box!.height)).toBeGreaterThan(200);
  await expect(card.getByText("Notepad", { exact: true })).toHaveCount(0);
  await expect(
    card.getByText("Project instructions", { exact: true }),
  ).toHaveCount(0);
});

test("lays the empty-dock launcher out as a centered row column", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
    localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  });
  await boot(page);
  const dock = await page
    .locator('aside[aria-label="Workspace panel"]')
    .boundingBox();
  const launcher = page.locator("[data-workspace-launcher]");
  await expect(launcher).toBeVisible();
  await expect(launcher.locator('[data-open-panel="files"]')).toBeVisible();
  const files = await launcher
    .locator('[data-open-panel="files"]')
    .boundingBox();
  const next = await launcher
    .locator('[data-open-panel="sidechats"]')
    .boundingBox();
  const glyph = await launcher
    .locator('[data-open-panel="files"] svg')
    .boundingBox();
  expect(Math.round(files!.height)).toBe(44);
  expect(Math.round(files!.width)).toBe(384);
  const insetLeft = files!.x - dock!.x;
  const insetRight = dock!.x + dock!.width - (files!.x + files!.width);
  expect(Math.abs(insetLeft - insetRight)).toBeLessThanOrEqual(1.5);
  expect(insetLeft).toBeGreaterThanOrEqual(47);
  expect(insetLeft).toBeLessThanOrEqual(50);
  expect(Math.round(next!.y - (files!.y + files!.height))).toBe(6);
  expect(Math.round(glyph!.x - files!.x)).toBe(16);
});

test("opens the section manager from the card's gear", async ({ page }) => {
  await boot(page);
  await environmentToggle(page).click();
  const card = environmentCard(page);
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Choose sections" }).click();
  await expect(
    card.getByRole("group", { name: "Environment sections" }),
  ).toBeVisible();
});

test("maximizes the dock over the whole window and restores its width", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files"]),
    );
  });
  await boot(page);
  const panel = page.locator('aside[aria-label="Workspace panel"]');
  const before = await panel.boundingBox();
  expect(before).not.toBeNull();

  await panel.getByRole("button", { name: "Maximize Workspace Panel" }).click();
  await expect(page.locator("[data-workspace-surface]")).toBeHidden();
  await expect(page.locator('nav[aria-label="Projects"]')).toBeHidden();
  await expect
    .poll(async () => Math.round((await panel.boundingBox())!.width))
    .toBe(1400);
  const maximized = await panel.boundingBox();
  expect(Math.round(maximized!.x)).toBe(0);

  await panel.getByRole("button", { name: "Restore Workspace Panel" }).click();
  await expect
    .poll(async () => Math.round((await panel.boundingBox())!.width))
    .toBe(Math.round(before!.width));
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();
  await expect(page.locator('nav[aria-label="Projects"]')).toBeVisible();
});
