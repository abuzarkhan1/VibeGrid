import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.settingsSection", "appearance");
    localStorage.setItem("vibegrid.chatWidth", "standard");
  });
});

test("chat width and the type scale drive the workspace, and Settings retunes them live", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();

  const rootVars = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      ui: style.getPropertyValue("--app-font-size-ui").trim(),
      column: style.getPropertyValue("--chat-column-max-width").trim(),
    };
  });
  expect(rootVars).toEqual({ ui: "13px", column: "46rem" });

  await page.locator('[data-session-select="workspace-session-1"]').click();
  const content = page.locator(
    '[data-session-drop="workspace-session-1"] [data-transcript-content]',
  );
  await content.waitFor();
  const metrics = await content.evaluate((node) => {
    const column = node.parentElement!;
    const style = getComputedStyle(node);
    return {
      gap: style.rowGap,
      paddingBottom: style.paddingBottom,
      columnWidth: column.getBoundingClientRect().width,
      maxWidth: getComputedStyle(column).maxWidth,
    };
  });
  expect(metrics.gap).toBe("4px");
  expect(metrics.paddingBottom).toBe("40px");
  expect(metrics.maxWidth).toBe("736px");
  expect(metrics.columnWidth).toBeLessThanOrEqual(736.5);

  await page.screenshot({
    path: test.info().outputPath("typography-default.png"),
    fullPage: false,
  });

  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  await page.keyboard.press(`${modifier}+,`);
  await expect(page.locator('[data-setting-id="ui-density"]')).toHaveCount(0);

  const chatWidthRow = page.locator('[data-setting-id="chat-width"]');
  await chatWidthRow.getByRole("radio", { name: "Full" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--chat-column-max-width")
          .trim(),
      ),
    )
    .toBe("100%");

  const baseSize = page.getByRole("slider", { name: "Base font size" });
  await baseSize.evaluate((element) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(element, "16");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--app-font-size-ui")
          .trim(),
      ),
    )
    .toBe("16px");
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--app-font-size-ui-sm")
          .trim(),
      ),
    )
    .toBe("15px");

  const terminalSize = page.getByRole("slider", { name: "Terminal font size" });
  await terminalSize.evaluate((element) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(element, "18");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("vibegrid.terminalFontSize")),
    )
    .toBe("18");

  await page.screenshot({
    path: test.info().outputPath("typography-retuned-settings.png"),
    fullPage: false,
  });

  await page.keyboard.press("Escape");
  await expect(content).toBeVisible();
  const retuned = await content.evaluate((node) => {
    const column = node.parentElement!;
    const style = getComputedStyle(node);
    return {
      gap: style.rowGap,
      paddingBottom: style.paddingBottom,
      columnWidth: column.getBoundingClientRect().width,
    };
  });
  expect(retuned.gap).toBe("4px");
  expect(retuned.paddingBottom).toBe("40px");
  expect(retuned.columnWidth).toBeGreaterThan(737);
});
