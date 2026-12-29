import { expect, test } from "@playwright/test";

test("appearance flyout changes the theme and opens appearance settings", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("vibegrid.colorScheme", "dark"));
  await page.goto("/tests/browser/workspace-performance.html");
  await expect(page.locator("[data-workspace-surface]")).toBeVisible({ timeout: 15_000 });
  const trigger = page.getByRole("button", { name: /^Settings / }).first();
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Settings and shortcuts" });
  await expect(menu).toBeVisible();
  const appearance = menu.getByRole("menuitem", { name: "Appearance", exact: true });
  await appearance.hover();
  const flyout = page.getByRole("menu", { name: "Appearance", exact: true });
  await expect(flyout).toBeVisible();
  await expect(flyout.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: test.info().outputPath("appearance-quick-menu.png") });
  await flyout.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveClass(/theme-light/);
  await expect(menu).toHaveCount(0);
  await trigger.click();
  await menu.getByRole("menuitem", { name: "Appearance", exact: true }).hover();
  await expect(flyout.getByRole("menuitemradio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  await flyout.getByRole("menuitem", { name: "Appearance settings…" }).click();
  await expect(page.locator("[data-app-settings]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Appearance", exact: true }).first()).toHaveAttribute("aria-current", "true");
});
