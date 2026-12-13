import { expect, test } from "@playwright/test";

const release = "/tests/browser/workspace-performance.html?release=0.17.6";

test("reads the release summary once and opens the original notes", async ({
  page,
}) => {
  await page.goto(release);
  const dialog = page.getByRole("dialog", {
    name: "What's new in VibeGrid 0.17.6",
  });
  await expect(dialog.getByText("13 Dec 2026")).toBeVisible();
  await expect(dialog.locator("dt")).toHaveCount(5);
  await expect(dialog).not.toContainText("[0.17.6]");
  await dialog.getByRole("button", { name: "Read full notes" }).click();
  const full = page.getByRole("dialog", {
    name: "VibeGrid 0.17.6 release notes",
  });
  await expect(full).toContainText("compact, standard, or roomy");
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-workspace-surface]")).toBeVisible();
  await expect(page.locator(".release-dialog")).toHaveCount(0);
});

test("keeps the title and actions in view as the notes scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 380, height: 400 });
  await page.goto(release);
  const dialog = page.locator(".release-dialog");
  await expect(dialog).toBeVisible();
  await page.evaluate(async () => {
    const typography = "/src/features/settings/model/typography.ts";
    (await import(typography)).applyBaseFontSize(18);
  });
  const content = dialog.getByRole("region");
  await content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await content.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
    0,
  );
  await expect(
    dialog.getByText("What’s new", { exact: true }),
  ).toBeInViewport();
  const done = dialog.getByRole("button", { name: "Got it" });
  await expect(done).toBeInViewport();
  await done.click();
  await expect(dialog).toHaveCount(0);
});
