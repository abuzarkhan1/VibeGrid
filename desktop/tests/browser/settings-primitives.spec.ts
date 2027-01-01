import { expect, test } from "@playwright/test";

test("settings controls remain usable and consistently sized", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.settingsSection", "appearance");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  await page.keyboard.press(`${modifier}+,`);

  const toggle = page.locator('[role="switch"][aria-label="System UI font"]');
  await expect(toggle).toBeVisible();
  const box = (await toggle.boundingBox())!;
  expect(Math.round(box.width)).toBe(32);
  expect(Math.round(box.height)).toBe(20);

  const slider = page.getByRole("slider", { name: "Terminal font size" });
  expect((await slider.boundingBox())!.height).toBe(12);

  const row = page.locator('[data-setting-id="base-font-size"]');
  expect(await row.evaluate((el) => getComputedStyle(el).paddingTop)).toBe(
    "14px",
  );
});

test("settings pages share a header and keep controls inside the applied theme", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/tests/browser/workspace-performance.html");
  await page
    .getByRole("button", { name: /^Settings/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  const nav = page.locator(".settings-nav");
  const panel = page.locator("[data-app-settings]");
  const sections = nav.locator("button:not([aria-label^='Profile,'])");
  await expect(nav).toBeVisible();
  const count = await sections.count();
  expect(count).toBeGreaterThan(10);

  for (const [width, theme] of [
    [800, "Light"],
    [1080, "Glass"],
    [1320, "Dark"],
    [960, "System"],
  ] as const) {
    await page.setViewportSize({ width, height: 850 });
    await nav.getByText("Appearance").click();
    const option = panel
      .getByRole("radiogroup", { name: "Theme", exact: true })
      .getByRole("radio", { name: theme, exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-checked", "true");
    const header = panel.getByRole("heading", { level: 1 });
    const expected = await header.boundingBox();
    for (let i = 0; i < count; i++) {
      const section = sections.nth(i);
      await section.click();
      const name = await section.innerText();
      await expect(header).toHaveText(name);
      await expect(panel.locator(".settings-surface").first()).toBeVisible();
      const bounds = await header.boundingBox();
      expect(bounds, theme + " / " + name).toEqual(expected);
      const clipped = await panel
        .locator(".settings-page, .settings-surface, .settings-row-control")
        .evaluateAll((items) =>
          items
            .filter((item) => item.scrollWidth > item.clientWidth + 1)
            .map((item) => item.className),
        );
      expect(clipped, theme + " / " + name).toEqual([]);
    }
  }
});
