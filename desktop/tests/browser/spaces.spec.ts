import { expect, test, type Page } from "@playwright/test";

const ALPHA = "/fixture/alpha";
const BETA = "/fixture/beta";

const seed = {
  recents: [
    { path: ALPHA, openedAt: 2 },
    { path: BETA, openedAt: 1 },
  ],
  groups: [
    { id: "a", name: "Alpha", collapsed: false },
    { id: "b", name: "Beta", collapsed: false },
  ],
  assignments: { [ALPHA]: "a", [BETA]: "b" },
};

test.use({ viewport: { width: 1400, height: 900 } });

async function boot(page: Page) {
  await page.addInitScript((values) => {
    if (!localStorage.getItem("vibegrid.recentProjects"))
      localStorage.setItem(
        "vibegrid.recentProjects",
        JSON.stringify(values.recents),
      );
    if (!localStorage.getItem("vibegrid.projectGroups"))
      localStorage.setItem(
        "vibegrid.projectGroups",
        JSON.stringify(values.groups),
      );
    if (!localStorage.getItem("vibegrid.projectGroupAssignments"))
      localStorage.setItem(
        "vibegrid.projectGroupAssignments",
        JSON.stringify(values.assignments),
      );
  }, seed);
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
  await expect(page.locator("[data-project-group]")).toHaveCount(2);
}

function groupIds(page: Page) {
  return page
    .locator("[data-project-group]")
    .evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.projectGroup),
    );
}

function spacesUi(page: Page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem("vibegrid.spacesUi");
    return raw ? (JSON.parse(raw) as { activeSpaceId: string | null }) : null;
  });
}

async function openGroupMenu(page: Page, name: string) {
  await page
    .locator("[data-project-group]")
    .filter({ has: page.getByRole("button", { name: new RegExp(`^${name},`) }) })
    .getByRole("button", { name: new RegExp(`^${name},`) })
    .click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Project group actions" });
  await expect(menu).toBeVisible();
  return menu;
}

test("moves the active space to the front and marks it", async ({ page }) => {
  await boot(page);
  expect(await groupIds(page)).toEqual(["a", "b"]);
  await expect(page.locator("[data-active-space]")).toHaveCount(0);

  const menu = await openGroupMenu(page, "Beta");
  await menu.getByRole("menuitem", { name: "Set as active space" }).click();

  await expect(page.locator("[data-project-group]")).toHaveCount(2);
  expect(await groupIds(page)).toEqual(["b", "a"]);
  await expect(
    page.locator('[data-project-group="b"] [data-active-space]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-project-group="a"] [data-active-space]'),
  ).toHaveCount(0);
  await expect.poll(() => spacesUi(page)).toMatchObject({ activeSpaceId: "b" });
});

test("clears the active space from the menu", async ({ page }) => {
  await boot(page);
  let menu = await openGroupMenu(page, "Beta");
  await menu.getByRole("menuitem", { name: "Set as active space" }).click();
  expect(await groupIds(page)).toEqual(["b", "a"]);

  menu = await openGroupMenu(page, "Beta");
  await menu.getByRole("menuitem", { name: "Clear active space" }).click();

  expect(await groupIds(page)).toEqual(["a", "b"]);
  await expect(page.locator("[data-active-space]")).toHaveCount(0);
  await expect.poll(() => spacesUi(page)).toMatchObject({ activeSpaceId: null });
});

test("reconciles the active space when it is deleted", async ({ page }) => {
  await boot(page);
  const menu = await openGroupMenu(page, "Alpha");
  await menu.getByRole("menuitem", { name: "Set as active space" }).click();
  await expect.poll(() => spacesUi(page)).toMatchObject({ activeSpaceId: "a" });

  const deleteMenu = await openGroupMenu(page, "Alpha");
  await deleteMenu.getByRole("menuitem", { name: "Delete group" }).click();

  await expect(page.locator('[data-project-group="a"]')).toHaveCount(0);
  await expect(page.locator("[data-active-space]")).toHaveCount(0);
  expect(await groupIds(page)).toEqual(["b"]);
  await expect.poll(() => spacesUi(page)).toMatchObject({ activeSpaceId: null });
});