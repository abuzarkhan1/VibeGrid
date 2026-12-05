import { expect, test } from "@playwright/test";

type Opened = { editorId: string; target: string };

test("explorer opens a file in a detected editor", async ({ page }) => {
  // The submenu slides in from its anchored edge; measure it at rest.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/explorer-menu.html");

  const row = page.getByRole("treeitem", { name: "index.ts" });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });

  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(menu).toBeVisible();

  const openInEditor = menu.getByRole("menuitem", {
    name: "Open in editor",
  });
  await expect(openInEditor).toBeEnabled();
  await openInEditor.hover();

  const submenu = page.getByRole("menu", { name: "Open in editor" });
  await expect(submenu).toBeVisible();
  const menuBox = (await menu.boundingBox())!;
  const submenuBox = (await submenu.boundingBox())!;
  expect(submenuBox.x).toBeGreaterThanOrEqual(menuBox.x + menuBox.width);

  for (const editor of ["VS Code", "Zed", "Terminal"])
    await expect(submenu.getByRole("menuitem", { name: editor })).toBeVisible();

  await submenu.getByRole("menuitem", { name: "Zed" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { explorerOpened: Opened[] }).explorerOpened,
      ),
    )
    .toEqual([{ editorId: "zed", target: "/fixture/project/index.ts" }]);
  await expect(menu).toHaveCount(0);
});
