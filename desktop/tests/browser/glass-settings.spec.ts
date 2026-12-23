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

test("Settings follows the rail wallpaper across sections and themes", async ({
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
  const wallpapers = page.getByRole("group", { name: "Wallpapers" });
  const surface = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const layer = getComputedStyle(el, "::before");
        return {
          tint: getComputedStyle(el).backgroundColor,
          image: layer.backgroundImage,
          attachment: layer.backgroundAttachment,
          filter: layer.filter,
          opacity: layer.opacity,
        };
      });
  const settings = () => surface("[data-app-settings]");
  const expectMatch = async () => {
    const rail = await surface(".project-rail-surface");
    expect(rail.image).toContain("url(");
    expect(rail.attachment).toBe("fixed");
    expect(rail.filter).toContain("blur");
    expect(await settings()).toEqual(rail);
  };
  await page.getByText("Glass", { exact: true }).click();
  await wallpapers.getByRole("button", { name: "Lilac dusk" }).click();
  await expect(page.locator("html")).toHaveClass(/has-chat-background/);
  await expectMatch();
  const lilac = await settings();
  await nav.getByText("General").click();
  expect(await settings()).toEqual(lilac);
  await nav.getByText("Appearance").click();
  await wallpapers.getByRole("button", { name: "Morning tide" }).click();
  await expect.poll(async () => (await settings()).image).not.toBe(lilac.image);
  for (const theme of ["Dark", "Light", "Glass"]) {
    await page.getByText(theme, { exact: true }).click();
    await expectMatch();
  }
  await wallpapers.getByRole("button", { name: "None" }).click();
  await expect(page.locator("html")).not.toHaveClass(/has-chat-background/);
  expect((await settings()).image).toContain("linear-gradient");
});
