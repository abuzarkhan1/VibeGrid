import { expect, test, type Page } from "@playwright/test";

const PRIMARY = "/fixture/main";
const API = "/fixture/api";

test.use({ viewport: { width: 420, height: 860 } });

async function boot(page: Page, seedFolders?: string[]) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (seedFolders) {
    await page.addInitScript((folders) => {
      localStorage.setItem(
        "vibegrid.projectFolders.v1",
        JSON.stringify({ "/fixture/main": folders }),
      );
    }, seedFolders);
  }
  await page.goto("/tests/browser/project-folders.html");
  await expect(page.locator(`[data-explorer-root][title="${PRIMARY}"]`)).toBeVisible();
}

function dialog(page: Page) {
  return page.locator('[role="dialog"]');
}

async function openManager(page: Page) {
  await page.getByRole("button", { name: "Manage folders" }).click();
  await expect(dialog(page)).toBeVisible();
}

function openedFiles(page: Page) {
  return page.evaluate(
    () => (window as unknown as { projectFoldersOpened: string[] }).projectFoldersOpened,
  );
}

test("adds a folder and spans the explorer and search across it", async ({ page }) => {
  await boot(page);
  await expect(page.locator("[data-explorer-root]")).toHaveCount(1);
  await expect(page.getByRole("treeitem", { name: "main.ts" })).toBeVisible();

  await openManager(page);
  await dialog(page).getByLabel("Folder path").fill(API);
  await dialog(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog(page).locator(`[data-folder-row="${API}"]`)).toBeVisible();
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(page.locator("[data-explorer-root]")).toHaveCount(2);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("vibegrid.projectFolders.v1")),
    )
    .toContain(API);

  await page.locator(`[data-explorer-root][title="${API}"]`).click();
  const apiFile = page.getByRole("treeitem", { name: "api.ts" });
  await expect(apiFile).toBeVisible();
  await expect(apiFile.locator(".text-state-modified")).toHaveCount(1);
  await apiFile.click();
  await expect.poll(() => openedFiles(page)).toContain(`${API}/api.ts`);

  await page.getByLabel("Search", { exact: true }).fill("needle");
  await expect(page.getByText("2 results in 2 files")).toBeVisible();
  await expect(page.locator("section")).toHaveCount(2);
});

test("removes a folder and the explorer and search shrink back", async ({ page }) => {
  await boot(page, [API]);
  await expect(page.locator("[data-explorer-root]")).toHaveCount(2);

  await openManager(page);
  await dialog(page).getByRole("button", { name: `Remove ${API}` }).click();
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(page.locator("[data-explorer-root]")).toHaveCount(1);
  await page.getByLabel("Search", { exact: true }).fill("needle");
  await expect(page.getByText("1 result in 1 file")).toBeVisible();
  await expect(page.locator("section")).toHaveCount(1);
});

test("refuses a folder nested inside the primary", async ({ page }) => {
  await boot(page);
  await openManager(page);
  await dialog(page).getByLabel("Folder path").fill(`${PRIMARY}/src`);
  await dialog(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("inside");
  await expect(dialog(page).locator("[data-folder-row]")).toHaveCount(1);
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("[data-explorer-root]")).toHaveCount(1);
});