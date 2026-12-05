import { expect, test } from "@playwright/test";

test("settings controls remain usable and consistently sized", async ({ page }) => {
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
