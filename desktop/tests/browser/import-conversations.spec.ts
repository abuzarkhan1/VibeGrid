import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

declare global {
  interface Window {
    importFixtureApplyArgs: () => Record<string, unknown> | undefined;
  }
}

async function boot(page: Page) {
  await page.goto("/tests/browser/import-conversations.html");
  await page.locator("[data-workspace-surface]").waitFor();
}

async function openImportDialog(page: Page) {
  // The in-app menu bar reveals on a lone Alt tap (fixture presents as Linux).
  await page.keyboard.press("Alt");
  await page.getByRole("button", { name: "File", exact: true }).click();
  const menu = page.getByRole("menu", { name: "file menu" });
  await menu.getByRole("menuitem", { name: "Import Conversations" }).click();
  const dialog = page.getByRole("dialog", { name: "Import conversations" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("imports a conversation from the File menu and opens it", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);
  const dialog = await openImportDialog(page);

  await expect(dialog).toContainText("Refactor the parser");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();

  // Applying closes the dialog and opens the imported conversation.
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Imported chat",
  );

  const args = await page.evaluate(() => window.importFixtureApplyArgs());
  expect(args).toMatchObject({
    provider: "claude",
    providerId: "claude-conv-1",
  });
});

test("marks already-imported conversations and opens them", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);
  const dialog = await openImportDialog(page);

  await expect(dialog).toContainText("Imported");
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const args = await page.evaluate(() => window.importFixtureApplyArgs());
  expect(args).toMatchObject({ providerId: "claude-conv-2" });
});

test("switches provider catalogs and filters by search", async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);
  const dialog = await openImportDialog(page);

  await dialog.getByRole("button", { name: "Codex", exact: true }).click();
  await expect(dialog).toContainText("Codex task");
  await expect(dialog).not.toContainText("Refactor the parser");

  await dialog.getByRole("button", { name: "Claude Code", exact: true }).click();
  await expect(dialog).toContainText("Refactor the parser");

  await dialog
    .getByRole("searchbox", { name: "Search conversations" })
    .fill("release");
  await expect(dialog).toContainText("Write release notes");
  await expect(dialog).not.toContainText("Refactor the parser");
});