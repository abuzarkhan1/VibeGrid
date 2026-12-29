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
    ["light", ""],
    ["dark", "summit"],
  ]) {
    await page.evaluate(
      async ([theme, wall]) => {
        const path = "/src/features/settings/model/appearance.ts";
        const a = await import(path);
        a.applyThemePreference(theme);
        a.applyAccentColor("#8952ce");
        a.applyChatBackground(wall ? "builtin:" + wall : null);
        document.documentElement.style.setProperty("--rail-opacity", "72%");
      },
      [theme, wall],
    );
    const shared = page.locator(".liquid-glass-wallpaper-img");
    if (theme === "glass") {
      await expect(shared).toHaveCount(1);
      await expect(shared).toHaveCSS("background-image", /lilac[.]png/);
      await expect.poll(material).toMatchObject({ image: "none" });
      await expect
        .poll(() =>
          pane.evaluate(
            (el) => getComputedStyle(el, "::before").backdropFilter,
          ),
        )
        .toContain("blur(");
    } else {
      await expect(shared).toHaveCount(0);
      if (theme === "dark") {
        await expect
          .poll(material)
          .toMatchObject({
            image: expect.stringContaining(wall + ".png"),
            filter: expect.stringContaining("blur("),
            opacity: "0.24",
            attachment: "fixed",
          });
      } else {
        await expect.poll(material).toMatchObject({ image: "none" });
      }
    }
    if (wall)
      await expect(editor).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    else
      await expect(editor).not.toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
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
  const shared = page.locator(".liquid-glass-wallpaper-img");
  await expect(shared).toHaveCSS("background-image", /lilac[.]png/);
  expect(await library.evaluate(wallpaper)).toBe("none");
  await page
    .locator(
      '[data-canvas-work-card="work-active"] button[aria-label^="Open "]',
    )
    .click();
  const pane = library.locator("[data-canvas-pane]");
  await expect(pane).toBeVisible();
  expect(await pane.evaluate(wallpaper)).toBe("none");
  expect(await library.evaluate(wallpaper)).toBe("none");
  await expect(shared).toHaveCount(1);
  await expect(shared).toHaveCSS("background-image", /lilac[.]png/);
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
