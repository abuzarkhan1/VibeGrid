import { expect, test } from "@playwright/test";

test("model picker menus render as compact cards with inset rows", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/model-picker.html", { timeout: 60_000 });

  const trigger = page.locator('button[aria-haspopup="menu"]').first();
  await trigger.click();

  const menu = page.locator('[role="menu"][aria-label="Model and settings"]');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveClass(/\bcompact-popover\b/);
  const content = menu.locator(".compact-popover__content");
  await expect(content).toHaveCount(1);

  await expect(menu).toHaveCSS("border-radius", "16px");
  await expect(menu).toHaveCSS("overflow", "hidden");
  const borderColor = await menu.evaluate(
    (el) => getComputedStyle(el).borderTopColor,
  );
  expect(borderColor).not.toBe("rgba(0, 0, 0, 0)");

  await expect(content).toHaveCSS("padding-top", "8px");
  await expect(content).toHaveCSS("padding-left", "8px");
  await expect(content).toHaveCSS("row-gap", "2px");
  await expect(content).toHaveCSS("font-size", "12px");

  const modeRow = menu.locator("[data-mode-picker-row]");
  await expect(modeRow).toHaveCount(1);
  await expect(modeRow).toHaveCSS("font-size", "12px");
  await expect(modeRow).toHaveCSS("line-height", "18px");
  await expect(modeRow).toHaveCSS("border-radius", "8px");
  await expect(modeRow).toHaveCSS("min-height", "32px");
  const card = await menu.boundingBox();
  const row = await modeRow.boundingBox();
  expect(card).not.toBeNull();
  expect(row).not.toBeNull();
  expect(Math.round(row!.x - card!.x)).toBe(9);
  expect(Math.round(row!.height)).toBe(32);
  expect(row!.x + row!.width).toBeLessThanOrEqual(card!.x + card!.width - 8);

  await expect(modeRow).toHaveClass(/\bbg-selection\b/);

  await modeRow.hover();
  const modeFlyout = page.locator('[role="menu"][aria-label="Modes"]');
  await expect(modeFlyout).toBeVisible();
  await expect(modeFlyout).toHaveClass(/\bcompact-popover\b/);
  await expect(modeFlyout.locator(".compact-popover__content")).toHaveCount(1);
  await expect(modeFlyout.locator(".compact-popover__content")).toHaveCSS(
    "padding-top",
    "8px",
  );

  await page.screenshot({ path: testInfo.outputPath("model-picker.png") });
});
