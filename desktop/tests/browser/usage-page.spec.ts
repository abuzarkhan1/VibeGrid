import { expect, test } from "@playwright/test";

test("usage page matches VibeGrid's card and meter metrics", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.settingsSection", "usage");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  await page.keyboard.press(`${modifier}+,`);

  await expect(
    page.getByRole("heading", { name: "Provider usage" }),
  ).toBeVisible({ timeout: 30_000 });
  const cards = page.locator("article");
  await expect(cards).toHaveCount(4);
  await expect(cards.first().getByText("Claude Code")).toBeVisible();

  const cardStyle = await cards.first().evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      radius: style.borderRadius,
      borderWidth: style.borderTopWidth,
      background: style.backgroundColor,
    };
  });
  expect(cardStyle.radius).toBe("14px");
  expect(cardStyle.borderWidth).toBe("1px");
  expect(cardStyle.background).not.toBe("rgba(0, 0, 0, 0)");

  const body = cards.first().locator(":scope > div");
  expect(await body.evaluate((el) => getComputedStyle(el).padding)).toBe("16px");

  const name = cards.first().getByText("Claude Code");
  expect(await name.evaluate((el) => getComputedStyle(el).fontSize)).toBe(
    "14px",
  );
  expect(await name.evaluate((el) => getComputedStyle(el).fontWeight)).toBe(
    "600",
  );

  const iconWell = cards.first().locator("span.size-7").first();
  const wellBox = (await iconWell.boundingBox())!;
  expect(Math.round(wellBox.width)).toBe(28);
  expect(Math.round(wellBox.height)).toBe(28);
  expect(
    await iconWell.evaluate((el) => getComputedStyle(el).borderRadius),
  ).toBe("10px");

  const track = page
    .getByRole("progressbar", { name: "5h remaining" })
    .first();
  await expect(track).toBeVisible();
  expect(await track.evaluate((el) => getComputedStyle(el).height)).toBe("8px");
  expect(await track.getAttribute("aria-valuenow")).toBe("80");
  const fill = track.locator("div").first();
  const trackBox = (await track.boundingBox())!;
  const fillBox = (await fill.boundingBox())!;
  expect(fillBox.width / trackBox.width).toBeCloseTo(0.8, 1);

  const header = page.locator("h2", { hasText: "Provider usage" });
  expect(await header.evaluate((el) => getComputedStyle(el).fontSize)).toBe(
    "14px",
  );

  const description = page.getByText(
    "Usage is fetched directly from providers using local credentials.",
  );
  await expect(description).toBeVisible();

  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeVisible();
  const refreshBox = (await refresh.boundingBox())!;
  expect(Math.round(refreshBox.height)).toBe(32);

  await page.screenshot({
    path: test.info().outputPath("usage-page.png"),
    fullPage: true,
  });
});
