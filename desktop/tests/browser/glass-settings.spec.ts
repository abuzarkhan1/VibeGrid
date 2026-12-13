import { expect, test } from "@playwright/test";

test("Liquid Glass keeps the reading surface when switching settings sections", async ({
  page,
}) => {
  await page.goto("/tests/browser/workspace-performance.html");
  await page
    .getByRole("button", { name: /^Settings/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  const nav = page.locator(".settings-nav");
  await nav.getByText("Appearance").click();
  await page.getByText("Glass", { exact: true }).click();
  const settings = page.locator("[data-app-settings]");
  await expect(page.locator("html")).toHaveClass(/theme-glass/);
  const buttons = nav.getByRole("button");
  const count = await buttons.count();
  expect(count).toBeGreaterThan(10);
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    await button.click();
    await expect(button).toHaveAttribute("aria-current", "true");
    await expect(settings).toBeVisible();
    expect(
      await settings.evaluate(
        (el) => getComputedStyle(el, "::before").backgroundImage,
      ),
    ).toContain("linear-gradient");
    expect(
      await settings.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  await nav.getByText("Appearance").click();
  await page.getByText("Light", { exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/theme-light/);
  expect(
    await settings.evaluate(
      (el) => getComputedStyle(el, "::before").backgroundImage,
    ),
  ).toBe("none");
});
