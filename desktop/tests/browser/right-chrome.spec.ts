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

test("centers the search and action grid inside the right dock", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("vibegrid.workspaceSidebarWidth","480"));
  await boot(page);
  const launcher=page.locator("[data-workspace-launcher]");
  await expect(launcher).toBeVisible();
  const bounds = (await launcher.boundingBox())!;
  const grid = (await launcher.locator(".dock-actions").boundingBox())!;
  const field = (await launcher.getByRole("combobox").boundingBox())!;
  expect(Math.abs(grid.x + grid.width/2 - bounds.x - bounds.width/2)).toBeLessThan(1);
  expect(field.y).toBeLessThan(grid.y);
  await expect(launcher.locator("[data-open-panel]")).toHaveCount(4);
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

test("drags past half the window and restores the preferred dock width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await boot(page);
  const panel = page.locator("#workspace-panel");
  const handle = panel.getByRole("separator", { name: "Resize sidebar" });
  const width = async () => Math.round((await panel.boundingBox())!.width);
  const dragTo = async (target: number) => {
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (await width()) - target, y, { steps: 8 });
    await page.mouse.up();
  };
  await dragTo(900);
  await expect.poll(width).toBe(900);
  await page.reload();
  await expect(panel).toBeVisible();
  await expect.poll(width).toBe(900);
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(width).toBeLessThan(900);
  await dragTo(400);
  await expect.poll(width).toBe(400);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect.poll(width).toBe(400);
  await handle.dblclick();
  await expect.poll(width).toBe(380);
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

test("aligns the window title and all four pane actions in each theme", async ({
  page,
}) => {
  await page.goto("/tests/browser/workspace-performance.html?parity");
  const title = page.locator("[data-title-tab][aria-current=page]");
  const actions = page.locator("header .titlebar-tools button");
  await expect(actions).toHaveCount(4);
  await expect(title).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["light", "dark", "glass"]) {
    await page.evaluate(async (theme) => {
      const path = "/src/features/settings/model/appearance.ts";
      (await import(path)).applyThemePreference(theme);
    }, theme);
    await expect(title).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(title).toHaveCSS("box-shadow", "none");
    const bounds = (await title.boundingBox())!;
    const strip = (await page.locator("[data-title-tab-strip]").boundingBox())!;
    expect(bounds.width).toBeLessThan(strip.width / 2);
    for (const button of await actions.all()) {
      const rect = (await button.boundingBox())!;
      expect(rect.width).toBe(28);
      expect(rect.height).toBe(28);
      expect(rect.y).toBeCloseTo(bounds.y, 0);
      await expect(button).toHaveAttribute("data-tauri-drag-region", "false");
    }
  }
  await title.hover();
  await expect(page.locator("[data-title-tab-id] [data-no-drag]")).toHaveCSS(
    "opacity",
    "1",
  );
});
