import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 800 } });

test("canvas follows the workspace wallpaper and accent without recoloring layers", async ({
  page,
}) => {
  await page.goto("/tests/browser/canvas-editor-keys.html");
  const editor = page.locator("[data-canvas-editor]");
  const pane = page.locator("[data-canvas-pane]");
  const card = page.locator('[data-vc-layer="card"]').first();
  await expect(card).toBeVisible();
  const color = await card.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const material = () =>
    pane.evaluate((el) => {
      const layer = getComputedStyle(el, "::before");
      return {
        image: layer.backgroundImage,
        filter: layer.filter,
        opacity: layer.opacity,
        attachment: layer.backgroundAttachment,
      };
    });
  for (const [theme, wall] of [
    ["glass", "lilac"],
    ["light", "tide"],
    ["dark", "summit"],
  ]) {
    await page.evaluate(
      async ([theme, wall]) => {
        const path = "/src/features/settings/model/appearance.ts";
        const a = await import(path);
        a.applyThemePreference(theme);
        a.applyAccentColor("#8952ce");
        a.applyChatBackground("builtin:" + wall);
        document.documentElement.style.setProperty("--rail-opacity", "72%");
      },
      [theme, wall],
    );
    await expect.poll(material).toMatchObject({
      image: expect.stringContaining(wall + ".png"),
      filter: expect.stringContaining("blur("),
      opacity: theme === "glass" ? "0.28" : "0.24",
      attachment: "fixed",
    });
    await expect(editor).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(editor).toHaveCSS("--canvas-accent", "#8952ce");
    await expect(card).toHaveCSS("background-color", color);
  }
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    (await import(path)).applyChatBackground(null);
  });
  await expect.poll(async () => (await material()).image).toBe("none");
  await expect(editor).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("library and opened canvas share one wallpaper layer", async ({
  page,
}) => {
  await page.goto("/tests/browser/canvas-library.html");
  const library = page.locator("[data-app-canvas]");
  await expect(library).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    const a = await import(path);
    a.applyThemePreference("glass");
    a.applyChatBackground("builtin:lilac");
  });
  const wallpaper = (el: Element) =>
    getComputedStyle(el, "::before").backgroundImage;
  await expect.poll(() => library.evaluate(wallpaper)).toContain("lilac.png");
  await page
    .locator(
      '[data-canvas-work-card="work-active"] button[aria-label^="Open "]',
    )
    .click();
  const pane = library.locator("[data-canvas-pane]");
  await expect(pane).toBeVisible();
  expect(await pane.evaluate(wallpaper)).toBe("none");
  expect(await library.evaluate(wallpaper)).toContain("lilac.png");
  await expect(page.locator("[data-canvas-editor]")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
});

test("an authored page fill takes precedence over glass", async ({ page }) => {
  await page.goto("/tests/browser/canvas-pages.html");
  await page.locator('[data-canvas-page-row="page-2"]').click();
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    const a = await import(path);
    a.applyThemePreference("glass");
    a.applyChatBackground("builtin:tide");
  });
  await page
    .locator('[data-inspector-section="page"] [data-inspector-color] button')
    .first()
    .click();
  const picker = page.locator("[data-canvas-color-picker]");
  await picker.locator('[data-color-input="hex"]').fill("#ff3366");
  await picker.locator('[data-color-input="hex"]').press("Enter");
  await picker.locator('[data-color-action="done"]').click();
  await expect(page.locator("[data-canvas-editor]")).toHaveCSS(
    "background-color",
    "rgb(255, 51, 102)",
  );
});
