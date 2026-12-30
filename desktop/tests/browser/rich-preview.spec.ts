import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/rich-preview.html");
});
test("agent output cards open a remote, resizable live table", async ({
  page,
}) => {
  await page.getByText("report.csv", { exact: true }).click();
  const panel = page.getByRole("complementary");
  await expect(panel.getByText("Remote")).toBeVisible();
  await panel.getByRole("button", { name: /Revenue/ }).click();
  await expect(
    panel.locator("tbody tr:not([aria-hidden])").first(),
  ).toContainText("South");
  await panel.getByRole("searchbox").fill("north");
  await expect(panel.getByText("South")).toHaveCount(0);
  await panel.getByRole("searchbox").fill("");
  await page.getByText("Change remote file").click();
  await expect(panel.getByText("East")).toBeVisible({ timeout: 10000 });
  await panel.getByRole("tab", { name: "Source" }).click();
  await expect(panel.locator("pre")).toContainText("North,120");
  const handle = panel.getByRole("separator");
  await handle.press("ArrowLeft");
  await expect(handle).toHaveAttribute("aria-valuenow", "52");
  await panel.getByText(/Open in editor/).click();
  await expect(page).toHaveTitle("remote://test/repo/report.csv");
  await handle.press("Escape");
  await expect(panel).toHaveCount(0);
});
test("HTML runs inline scripts only after opt in", async ({ page }) => {
  await page.getByText("page.html").click();
  const body = page.frameLocator("iframe").locator("body");
  await expect(body).toContainText("Static report");
  await expect(body).not.toContainText("Script ran", { useInnerText: true });
  await page.getByRole("checkbox").check();
  await expect(body).toContainText("Script ran", { useInnerText: true });
});
test("renders interactive Vega-Lite and JSON", async ({ page }) => {
  await page.getByText("sales.vl.json").click();
  await expect(page.frameLocator("iframe").locator("canvas")).toBeVisible({
    timeout: 12000,
  });
  await page.getByText("details.json").click();
  await page.getByRole("button", { name: /meta/ }).click();
  await expect(page.getByText(/nested value/)).toBeVisible();
});
test("notebook saved output remains inert on narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 580, height: 720 });
  await page.getByText("analysis.ipynb").click();
  await expect(page.getByText("print(42)")).toBeVisible();
  await expect(page.getByRole("separator")).toBeHidden();
  await expect(page.frameLocator("iframe").locator("body")).toHaveText(
    "saved output",
    { useInnerText: true },
  );
});
