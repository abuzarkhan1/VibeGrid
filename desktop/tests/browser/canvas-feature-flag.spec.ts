import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

async function openSettings(page: Page) {
  const modifier = /Mac|iPhone|iPad/.test(
    await page.evaluate(() => navigator.platform),
  )
    ? "Meta"
    : "Control";
  await page.keyboard.press(`${modifier}+,`);
  await expect(page.locator('[data-setting-id="canvas-enabled"]')).toBeVisible();
}

test("hides Canvas entry points when the flag is off and restores them when on", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.settingsSection", "general");
    localStorage.setItem("vibegrid.canvasEnabled", "0");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();

  const projectsNav = page.getByRole("navigation", { name: "Projects" });
  await projectsNav
    .getByRole("button", { name: "Toggle Projects", exact: true })
    .click();
  const compactNav = page.getByRole("navigation", {
    name: "Project shortcuts",
  });
  await expect(compactNav).toBeVisible();
  const canvasButton = compactNav.getByRole("button", {
    name: "Canvas",
    exact: true,
  });
  await expect(canvasButton).toHaveCount(0);

  await openSettings(page);
  const row = page.locator('[data-setting-id="canvas-enabled"]');
  const toggle = row.getByRole("switch", { name: "Design Canvas" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  // Strict QA only matters while the feature is on.
  await expect(page.locator('[data-setting-id="canvas-qa-strict"]')).toHaveCount(
    0,
  );

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(
    await page.evaluate(() => localStorage.getItem("vibegrid.canvasEnabled")),
  ).toBe("1");
  await expect(
    page.locator('[data-setting-id="canvas-qa-strict"]'),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(canvasButton).toBeVisible();
});

test("shows Canvas entry points by default", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();

  await page
    .getByRole("navigation", { name: "Projects" })
    .getByRole("button", { name: "Toggle Projects", exact: true })
    .click();
  const compactNav = page.getByRole("navigation", {
    name: "Project shortcuts",
  });
  await expect(
    compactNav.getByRole("button", { name: "Canvas", exact: true }),
  ).toBeVisible();
});
