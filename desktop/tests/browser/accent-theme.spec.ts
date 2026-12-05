import { expect, test } from "@playwright/test";

const BLUE = "rgb(77, 163, 245)";
const INK = "rgb(252, 252, 252)";
const ORANGE = "rgb(242, 97, 45)";

test("a picked accent recolors plates and orange marks everywhere", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/accent-theme.html", { timeout: 60_000 });
  const token = (name: string) =>
    page.evaluate(
      (property) =>
        getComputedStyle(document.documentElement)
          .getPropertyValue(property)
          .trim(),
      name,
    );
  const toggle = page.getByRole("switch", { name: "Sounds" });
  const primary = page.locator("[data-primary]");
  const mention = page.locator("[data-mention]");
  const link = page.locator("[data-link]");
  const usage = page.locator("[data-usage]");

  // Default keeps the monochrome plates and VibeGrid's orange marks.
  await expect(toggle).toHaveCSS("background-color", INK);
  await expect(primary).toHaveCSS("background-color", INK);
  await expect(primary).toHaveCSS("color", "rgb(17, 17, 17)");
  await expect(mention).toHaveCSS("color", ORANGE);
  await expect(usage).toHaveCSS("background-color", ORANGE);
  await expect(link).toHaveCSS("color", ORANGE);
  expect(await token("--color-accent")).toBe("#fcfcfc");

  await page.getByRole("button", { name: "Blue" }).click();
  await expect(page.locator("html")).toHaveClass(/has-user-accent/);

  // Every accent role paints the picked color.
  expect(await token("--color-accent")).toBe("#4da3f5");
  expect(await token("--color-usage-accent")).toBe("#4da3f5");
  expect(await token("--color-mention")).toBe("#4da3f5");
  expect(await token("--link-color")).toBe("#4da3f5");
  await expect(toggle).toHaveCSS("background-color", BLUE);
  await expect(primary).toHaveCSS("background-color", BLUE);
  await expect(primary).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(mention).toHaveCSS("color", BLUE);
  await expect(usage).toHaveCSS("background-color", BLUE);
  await expect(link).toHaveCSS("color", BLUE);
  await page.screenshot({ path: testInfo.outputPath("accent.png") });

  // The override sits after the light-theme block at equal weight, so a light
  // theme keeps the picked accent instead of the light orange.
  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  expect(await token("--color-accent")).toBe("#4da3f5");
  expect(await token("--color-usage-accent")).toBe("#4da3f5");
  await expect(primary).toHaveCSS("background-color", BLUE);
  await page.evaluate(() =>
    document.documentElement.classList.remove("theme-light"),
  );

  // Default restores the ink plates and the orange marks.
  await page.getByRole("button", { name: "Default" }).click();
  await expect(page.locator("html")).not.toHaveClass(/has-user-accent/);
  await expect(toggle).toHaveCSS("background-color", INK);
  await expect(mention).toHaveCSS("color", ORANGE);
});
