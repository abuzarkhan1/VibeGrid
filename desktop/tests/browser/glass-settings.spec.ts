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
        (el) => getComputedStyle(el).backgroundImage,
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
      (el) => getComputedStyle(el).backgroundImage,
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
  const root = page.locator("html");
  const layer = page.locator(".liquid-glass-wallpaper-img");
  await page.getByText("Glass", { exact: true }).click();
  for (const [name, tone] of [
    ["Obsidian", "dark"], ["Ethereal", "light"], ["Kyoto", "dark"],
    ["Dusk", "light"], ["Midnight", "dark"], ["Glacier", "light"],
  ]) {
    const tile = wallpapers.getByRole("button", { name, exact: true });
    await tile.click();
    await expect(tile).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveAttribute("data-glass-tone", tone);
    await expect(layer).toHaveCSS("background-image", new RegExp(name.toLowerCase() + "\.jpg"));
    const rail = page.locator('nav[data-tour="rail"]');
    const settings = page.locator("[data-app-settings]");
    await expect(rail).toHaveCSS("border-radius", "20px");
    await expect(rail).toHaveCSS("margin-left", "8px");
    await expect.poll(() => rail.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(
      await settings.evaluate(el => getComputedStyle(el).backgroundColor),
    );
    await expect(settings).toHaveCSS("color", tone === "light" ? "rgb(14, 25, 40)" : "rgb(249, 251, 255)");
  }
  await page.getByRole("button", { name: "Blue", exact: true }).first().click();
  await wallpapers.getByRole("button", { name: "Kyoto" }).click();
  await expect(root).toHaveAttribute("data-glass-tone", "dark");
  const accent = () => root.evaluate(el => getComputedStyle(el).getPropertyValue("--color-accent").trim());
  expect(await accent()).toBe("#4da3f5");
  await page.getByRole("button", { name: "Auto", exact: true }).first().click();
  await expect.poll(accent).not.toBe("#4da3f5");
  await nav.getByText("General").click();
  await expect(layer).toHaveCSS("background-image", /kyoto/);
  await nav.getByText("Appearance").click();
  await page.getByText("Light", { exact: true }).click();
  await expect(wallpapers).toHaveCount(0);
  await expect(layer).toHaveCount(0);
  await page.getByText("Glass", { exact: true }).click();
  await expect(layer).toHaveCSS("background-image", /kyoto/);
});

test("Dark remembers its home gradient independently of Glass", async ({ page }) => {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.getByRole("button", { name: /^Settings/ }).first().click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await page.locator(".settings-nav").getByText("Appearance").click();
  const pick = (name: string) =>
    page.getByRole("group", { name: "Wallpapers" }).getByRole("button", { name });
  await page.getByText("Glass", { exact: true }).click();
  await pick("Midnight").click();
  await page.getByText("Dark", { exact: true }).click();
  await pick("Aurora").click();
  await expect(page.locator("html")).not.toHaveClass(/has-chat-background/);
  await page.getByText("Glass", { exact: true }).click();
  await expect(pick("Midnight")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveClass(/has-chat-background/);
  await page.getByText("Dark", { exact: true }).click();
  await expect(pick("Aurora")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveClass(/has-chat-background/);
});

test("Glass composer tracks the pointer and respects reduced motion", async ({ page }) => {
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid:onboarding:v1", '{"completed":true}');
  });
  await page.goto("/tests/browser/workspace-performance.html?empty");
  await page.getByRole("button", { name: /^Settings/ }).first().click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await page.locator(".settings-nav").getByText("Appearance").click();
  await page.getByText("Glass", { exact: true }).click();
  await page.keyboard.press("Escape");
  const box = page.locator("[data-home-visible]:visible [data-composer-box]").first();
  await expect(box).toBeVisible();
  await expect(page.locator('[data-ink-field="ascii"]')).toHaveCount(0);
  const reflection = () => box.evaluate(el => el.style.getPropertyValue("--reflection-x"));
  await box.hover({ position: { x: 25, y: 25 } });
  await expect.poll(reflection).toMatch(/px$/);
  await page.mouse.move(8, 8);
  await expect.poll(reflection).toBe("");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await box.hover();
  expect(await reflection()).toBe("");
});
