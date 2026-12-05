import { expect, test } from "@playwright/test";

async function load(page: import("@playwright/test").Page) {
  await page.goto("/tests/browser/visual-primitives.html");
  await page.getByRole("button", { name: "Secondary", exact: true }).waitFor();
}

test("shared primitives carry VibeGrid's control metrics", async ({ page }) => {
  await load(page);

  const button = page.getByRole("button", { name: "Secondary", exact: true });
  const buttonStyle = await button.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      height: style.height,
      radius: style.borderRadius,
      fontSize: style.fontSize,
    };
  });
  expect(buttonStyle).toEqual({
    height: "32px",
    radius: "10px",
    fontSize: "13px",
  });

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const dialogStyle = await dialog.evaluate((el) => {
    const style = getComputedStyle(el);
    return { radius: style.borderRadius, width: style.width };
  });
  expect(dialogStyle).toEqual({ radius: "22px", width: "512px" });
  const titleStyle = await page
    .getByRole("heading", { name: "Dialog title" })
    .evaluate((el) => getComputedStyle(el).fontSize);
  expect(titleStyle).toBe("18px");

  const popoverFrame = page
    .getByText("Popover body")
    .locator("xpath=ancestor::div[contains(@class,'shadow-float')][1]");
  await expect(popoverFrame).toBeVisible();
  expect(
    await popoverFrame.evaluate((el) => getComputedStyle(el).borderRadius),
  ).toBe("14px");

  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      ui: style.getPropertyValue("--app-font-size-ui").trim(),
      ring: style.getPropertyValue("--color-ring").trim(),
    };
  });
  expect(tokens).toEqual({ ui: "13px", ring: "#737373" });

  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  const focus = await close.evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: style.outlineWidth, offset: style.outlineOffset };
  });
  expect(focus).toEqual({ width: "1px", offset: "1px" });

  await page.screenshot({
    path: test.info().outputPath("foundation-dark.png"),
    fullPage: false,
  });
});

test("the type scale follows the chat-size knob and the light ring swaps", async ({
  page,
}) => {
  await load(page);
  await page.evaluate(() => window.setBaseFontSize(16));
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--app-font-size-ui")
          .trim(),
      ),
    )
    .toBe("16px");
  const buttonSize = await page
    .getByRole("button", { name: "Secondary", exact: true })
    .evaluate((el) => getComputedStyle(el).fontSize);
  expect(buttonSize).toBe("16px");

  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--color-ring")
        .trim(),
    ),
  ).toBe("#a3a3a3");

  await page.screenshot({
    path: test.info().outputPath("foundation-light.png"),
    fullPage: false,
  });
});
