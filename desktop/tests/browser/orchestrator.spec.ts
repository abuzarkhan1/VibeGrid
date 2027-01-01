import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 760, height: 900 } });

const noSideScroll = () =>
  document.querySelector("[data-orchestration-review]")!.scrollWidth <=
  document.querySelector("[data-orchestration-review]")!.clientWidth;

test("the plan shows its order, can be edited and can be sent back", async ({
  page,
}) => {
  await page.goto("/tests/browser/orchestrator.html");
  const card = page.locator("[data-orchestration-review]");
  await expect(card).toContainText("The schema comes first");
  await expect(card).toContainText("Step 2 · 3 tasks side by side");
  await expect(card).toContainText("Nothing runs until you confirm");
  await card.getByRole("button", { name: "Details for Settings screen" }).click();
  await card.getByLabel("Files for task 2").fill("src/settings/ui\nsrc/forms");
  await expect(card.getByLabel("Files for task 2")).toHaveValue(
    "src/settings/ui\nsrc/forms",
  );
  await card.getByRole("button", { name: "Remove Settings screen" }).click();
  await expect(card).toContainText("Step 2 · 2 tasks side by side");
  await card.getByRole("button", { name: "Ask for changes" }).click();
  await expect(card.getByLabel("What should change in this plan")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    card.getByRole("button", { name: "Ask for changes" }),
  ).toBeFocused();
  expect(await page.evaluate(noSideScroll)).toBe(true);
});

test("a live run reports progress, evidence and time on the card", async ({
  page,
}) => {
  await page.goto("/tests/browser/orchestrator.html?live");
  const card = page.locator("[data-orchestration-review]");
  await expect(card).toContainText(
    "1 of 5 accepted · 1 working · 1 in review · 1 needs attention · 1 waiting",
  );
  await expect(card).toContainText("1m 44s");
  await card.getByRole("button", { name: "Details for Settings schema" }).click();
  await expect(card).toContainText("npm test: 42 passed");
  await card.getByRole("button", { name: "Details for Settings search" }).click();
  await expect(card).toContainText("ran out of context");
  await card.getByRole("button", { name: "Stop run" }).click();
  await expect(
    card.getByRole("button", { name: "Stop all agents?" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 360, height: 900 });
  expect(await page.evaluate(noSideScroll)).toBe(true);
});
