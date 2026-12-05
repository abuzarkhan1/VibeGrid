import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

const dock = (page: Page) =>
  page.locator('aside[aria-label="Workspace panel"]');

async function boot(page: Page, order: string[] = []) {
  await page.addInitScript((tabOrder) => {
    localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify(tabOrder));
    localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  }, order);
  await page.goto("/tests/browser/workspace-performance.html?sidechats");
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(dock(page)).toBeVisible();
}

const launcherRows = (page: Page) =>
  dock(page).locator("[data-workspace-launcher] [data-open-panel]");

test("offers VibeGrid's six panes in order", async ({ page }) => {
  await boot(page);
  await expect(launcherRows(page)).toHaveCount(6);
  await expect
    .poll(() =>
      launcherRows(page).evaluateAll((rows) =>
        rows.map((row) => row.textContent?.trim()),
      ),
    )
    .toEqual([
      "Review",
      "Terminal",
      "Browser",
      "Files",
      "Side chats",
      "Source control",
    ]);
  await expect(
    launcherRows(page).evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset.openPanel),
    ),
  ).resolves.toEqual([
    "review",
    "terminal",
    "browser",
    "files",
    "sidechats",
    "changes",
  ]);
});

test("moves the browser entry from the title bar to the launcher", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator("[data-titlebar-browser-action]")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Open Browser Pane" }),
  ).toHaveCount(0);
  await expect(
    dock(page).locator('[data-open-panel="browser"][data-tour="browser"]'),
  ).toBeVisible();
});

test("opens Review with the working-tree diff", async ({ page }) => {
  await boot(page);
  await launcherRows(page).filter({ hasText: "Review" }).click();
  const tab = dock(page).getByRole("tab", { name: "Review" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(
    dock(page).getByRole("region", { name: "Unified diff" }),
  ).toBeVisible();
  await expect(dock(page).getByText("sample.ts").first()).toBeVisible();
});

test("opens the Terminal pane with a shell tab", async ({ page }) => {
  await boot(page);
  await launcherRows(page).filter({ hasText: "Terminal" }).click();
  const strip = dock(page).getByRole("tablist", { name: "Terminal" });
  await expect(strip).toBeVisible();
  await expect(
    strip.getByRole("tab", { name: "project" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(dock(page).locator(".xterm").first()).toBeVisible();
});

test("opens the Browser pane with a native surface", async ({ page }) => {
  await boot(page);
  await launcherRows(page).filter({ hasText: "Browser" }).click();
  await expect(
    dock(page).getByRole("tablist", { name: "Browser tabs" }),
  ).toBeVisible();
  await expect(dock(page).locator("[data-browser-surface]")).toHaveCount(1);
  await expect(dock(page).locator("[data-browser-surface]")).toBeVisible();
});

test("lists the session's side chats from the launcher", async ({ page }) => {
  await boot(page);
  await launcherRows(page).filter({ hasText: "Side chats" }).click();
  const pane = dock(page).locator("[data-sidechats-pane]");
  await expect(pane).toBeVisible();
  const item = pane.getByRole("button", {
    name: "Show sidechat: Why this change?",
  });
  await expect(item).toBeVisible();
  await item.click();
  await expect(item).toBeVisible();
});
