import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

test("keeps the workspace opaque when the color scheme changes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  const surface = page.locator("[data-workspace-surface]");
  await expect(surface).toBeVisible({ timeout: 15_000 });
  await page.evaluate(async () => {
    // The workspace fixture skips the native boot splash, so initialize the
    // real appearance controller before exercising its theme settings.
    const path = "/src/features/settings/model/appearance.ts";
    const appearance = await import(path);
    appearance.initAppearance();
  });
  const root = page.locator("html");
  const background = () =>
    surface.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toBe("rgb(15, 15, 15)");

  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  await page.keyboard.press(`${modifier}+,`);
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  const scheme = page.getByRole("radiogroup", { name: "Theme", exact: true });
  await expect(
    scheme.getByRole("radio", { name: "Dark", exact: true }),
  ).toBeChecked();

  await scheme.getByRole("radio", { name: "Light", exact: true }).click();
  await expect(root).toHaveClass(/theme-light/);
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toBe("rgb(252, 252, 252)");

  await scheme.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(root).not.toHaveClass(/theme-light/);
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toBe("rgb(15, 15, 15)");
});
