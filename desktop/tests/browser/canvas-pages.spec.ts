import { expect, test, type Page } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-pages.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  await expect(page.locator("[data-canvas-pages-section]")).toBeVisible();
}

async function workPages(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasWork: any }).__canvasWork as {
        pages: Array<{ id: string; title: string; icon?: string; color?: string }>;
        dividers?: Array<{ id: string; beforePageId: string | null }>;
      },
  );
}

async function calls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as {
        __canvasCalls: Array<{ cmd: string; args: any }>;
      }).__canvasCalls,
  );
}

test("lists pages and dividers and switches pages from the header menu", async ({
  page,
}) => {
  await openEditor(page);
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(2);
  await expect(page.locator('[data-canvas-page-divider="divider-1"]')).toBeVisible();
  await expect(
    page.locator('[data-canvas-page-row="page-1"]'),
  ).toHaveAttribute("aria-current", "page");

  await page.locator("[data-canvas-page-switcher]").click();
  await expect(page.locator("[data-canvas-page-switcher-menu]")).toBeVisible();
  await expect(
    page.locator('[data-canvas-page-switcher-menu] [data-canvas-page-switcher-divider="divider-1"]'),
  ).toBeVisible();
  await page.locator('[data-canvas-page-option="page-2"]').click();
  await expect(
    page.locator('[data-canvas-page-row="page-2"]'),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No frames yet")).toBeVisible();

  await page.locator('[data-canvas-page-row="page-1"]').click();
  await expect(
    page.locator('[data-canvas-page-row="page-1"]'),
  ).toHaveAttribute("aria-current", "page");
});

test("adds, renames and deletes pages with confirmation", async ({ page }) => {
  await openEditor(page);
  await page.locator("[data-canvas-page-add]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(3);
  const added = (await workPages(page)).pages[2];
  expect(added.title).toBe("Page 3");
  await expect(
    page.locator(`[data-canvas-page-row="${added.id}"]`),
  ).toHaveAttribute("aria-current", "page");

  await page.locator(`[data-canvas-page-row="${added.id}"]`).dblclick();
  const rename = page.locator("[data-canvas-page-rename-input]");
  await expect(rename).toBeVisible();
  await rename.fill("Flow");
  await rename.press("Enter");
  await expect(
    page.locator(`[data-canvas-page-row="${added.id}"]`),
  ).toContainText("Flow");
  expect((await workPages(page)).pages[2].title).toBe("Flow");

  await page.locator('[data-canvas-page-row="page-2"]').click({ button: "right" });
  await page.locator('[data-canvas-context-action="delete"]').click();
  await expect(page.locator("[data-canvas-page-delete-dialog]")).toBeVisible();
  await page.locator("[data-canvas-page-delete-cancel]").click();
  await expect(page.locator("[data-canvas-page-delete-dialog]")).toHaveCount(0);
  expect((await workPages(page)).pages).toHaveLength(3);

  await page.locator('[data-canvas-page-row="page-2"]').click({ button: "right" });
  await page.locator('[data-canvas-context-action="delete"]').click();
  await page.locator("[data-canvas-page-delete-confirm]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(2);
  const after = await workPages(page);
  expect(after.pages.map((item) => item.id)).toEqual(["page-1", added.id]);
  expect(after.dividers).toEqual([{ id: "divider-1", beforePageId: null }]);
});

test("sets page icons and colors from the page row and inspector", async ({
  page,
}) => {
  await openEditor(page);
  await page.locator('[data-canvas-page-icon-button="page-1"]').click();
  await expect(page.locator("[data-canvas-page-icon-picker]")).toBeVisible();
  await page.locator('[data-canvas-page-icon-option="dashboard"]').click();
  await expect(page.locator("[data-canvas-page-icon-picker]")).toHaveCount(0);
  await expect
    .poll(async () => (await workPages(page)).pages[0].icon)
    .toBe("dashboard");

  await page.locator('[data-canvas-page-row="page-2"]').click();
  const pageSection = page.locator('[data-inspector-section="page"]');
  await expect(pageSection).toBeVisible();
  await pageSection.locator('[data-inspector-color] button').first().click();
  const picker = page.locator("[data-canvas-color-picker]");
  await picker.locator('[data-color-input="hex"]').fill("#ff3366");
  await picker.locator('[data-color-input="hex"]').press("Enter");
  await picker.locator('[data-color-action="done"]').click();
  await expect
    .poll(async () => (await workPages(page)).pages[1].color)
    .toBe("#ff3366");
  await expect(
    page.locator('[data-canvas-page-color-swatch="#ff3366"]'),
  ).toBeVisible();

  await pageSection.locator('[data-inspector-page-icon="pen"]').click();
  await expect
    .poll(async () => (await workPages(page)).pages[1].icon)
    .toBe("pen");
  await pageSection.locator("[data-inspector-page-color-reset]").click();
  await expect
    .poll(async () => (await workPages(page)).pages[1].color)
    .toBeUndefined();
});

test("adds and removes dividers and moves pages with the keyboard", async ({
  page,
}) => {
  await openEditor(page);
  await page.locator('[data-canvas-page-row="page-1"]').click({ button: "right" });
  await page.locator('[data-canvas-context-action="add-divider"]').click();
  await expect
    .poll(async () => (await workPages(page)).dividers?.length ?? 0)
    .toBe(2);

  const divider = page.locator('[data-canvas-page-divider]').first();
  await divider.click({ button: "right" });
  await page.locator('[data-canvas-context-action="delete-divider"]').click();
  await expect
    .poll(async () => (await workPages(page)).dividers?.length ?? 0)
    .toBe(1);

  const row = page.locator('[data-canvas-page-row="page-1"]');
  await row.focus();
  await row.press("Alt+ArrowDown");
  await expect
    .poll(async () => (await workPages(page)).pages.map((item) => item.id))
    .toEqual(["page-2", "page-1"]);

  const pageCalls = (await calls(page)).filter(
    (call) => call.cmd === "canvas_change_pages",
  );
  expect(pageCalls.length).toBeGreaterThanOrEqual(3);
});

test("undoes and redoes deleting the open page, with its content and place", async ({
  page,
}) => {
  await openEditor(page);
  const before = await workPages(page);
  await page.locator('[data-canvas-page-row="page-1"]').click({ button: "right" });
  await page.locator('[data-canvas-context-action="delete"]').click();
  await page.locator("[data-canvas-page-delete-confirm]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(1);
  await expect(page.locator("[data-canvas-undo]")).toBeEnabled();

  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(2);
  const restored = await workPages(page);
  expect(restored.pages).toEqual(before.pages);
  expect(restored.dividers).toEqual(before.dividers);

  await page.locator("[data-canvas-redo]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(1);
  await page.locator("[data-canvas-undo]").click();
  await page.locator('[data-canvas-page-row="page-1"]').click();
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
});

test("undoes page and frame edits in the order they were made", async ({ page }) => {
  await openEditor(page);
  await page.locator("[data-canvas-page-add]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(3);
  await page.locator('[data-canvas-page-row="page-1"]').click();
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("ArrowRight");
  const x = async () => ((await workPages(page)).pages[0] as any).frames[0].x;
  await expect.poll(x).not.toBe(40);

  await page.locator("[data-canvas-undo]").click();
  await expect.poll(x).toBe(40);
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(3);
  await page.locator("[data-canvas-undo]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(2);

  await page.locator("[data-canvas-redo]").click();
  await expect(page.locator("[data-canvas-page-row]")).toHaveCount(3);
  await expect.poll(x).toBe(40);
  await page.locator("[data-canvas-redo]").click();
  await expect.poll(x).not.toBe(40);
});
