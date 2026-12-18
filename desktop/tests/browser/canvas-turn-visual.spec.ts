import { expect, test } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, unknown>;
}

test("turn cards show before/after screenshots for visually changed turns", async ({
  page,
}) => {
  await page.goto("/tests/browser/canvas-turn-visual.html");
  await expect(page.locator("[data-canvas-turn-cards]")).toBeVisible();

  // Each card shows the frames its turn changed on the canvas backdrop; past
  // four frames the last place counts the rest.
  const firstCard = page.locator('[data-canvas-turn-card="1"]');
  await expect(firstCard.locator("[data-canvas-frame-strip]")).toBeVisible();
  await expect(firstCard.locator("[data-canvas-frame-preview]")).toHaveCount(3);
  await expect(firstCard.locator('[data-canvas-strip-more="2"]')).toHaveText("+2");
  await expect(firstCard).toContainText("Fixture Work");
  await expect(firstCard).toContainText("Updated 5 frames · Page 1");

  // Unchanged turns fall back to a single frame and show no "+N" tile.
  const secondCard = page.locator('[data-canvas-turn-card="2"]');
  await expect(secondCard.locator("[data-canvas-frame-preview]")).toHaveCount(1);
  await expect(secondCard.locator("[data-canvas-strip-more]")).toHaveCount(0);
  await expect(secondCard).toContainText("Page 1");

  // Only cards whose visual summary changed offer the comparison.
  await expect(page.locator("[data-canvas-turn-visual-toggle]")).toHaveCount(2);
  await expect(page.locator('[data-canvas-turn-visual-toggle="1"]')).toBeVisible();
  await expect(page.locator('[data-canvas-turn-visual-badge="1"]')).toHaveText(
    "Visual changes",
  );
  await expect(page.locator('[data-canvas-turn-card="2"]')).not.toContainText(
    "Visual changes",
  );

  await page.locator('[data-canvas-turn-visual-toggle="1"]').click();
  const panel = page.locator('[data-canvas-turn-visual-panel="1"]');
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-canvas-turn-visual-toggle="1"]')).toHaveText(
    "Hide diff",
  );
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-1"]'),
  ).toHaveAttribute("data-canvas-turn-visual-changed", "true");
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-1"] [data-canvas-turn-visual-before]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-1"] [data-canvas-turn-visual-after]'),
  ).toBeVisible();
  // Unchanged frames keep their single stored shot.
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-2"]'),
  ).toHaveAttribute("data-canvas-turn-visual-changed", "false");
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-2"] [data-canvas-turn-visual-after]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-canvas-turn-visual-frame="frame-2"] [data-canvas-turn-visual-before]'),
  ).toHaveCount(0);

  const calls = await page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
  expect(calls.filter((call) => call.cmd === "canvas_turn_visual")).toEqual([
    { cmd: "canvas_turn_visual", args: { historyId: 1 } },
  ]);

  // Collapsing and reopening reuses the cached lookup.
  await page.locator('[data-canvas-turn-visual-toggle="1"]').click();
  await expect(panel).toHaveCount(0);
  await page.locator('[data-canvas-turn-visual-toggle="1"]').click();
  await expect(panel).toBeVisible();
  expect(
    (
      await page.evaluate(
        () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
      )
    ).filter((call) => call.cmd === "canvas_turn_visual"),
  ).toHaveLength(1);

  // A failed lookup surfaces an error without opening an empty panel.
  await page.locator('[data-canvas-turn-visual-toggle="3"]').click();
  await expect(page.locator("[data-canvas-turn-visual-error]")).toContainText(
    "Turn history not found",
  );
  await expect(page.locator('[data-canvas-turn-visual-panel="3"]')).toHaveCount(0);

  // Restore asks for confirmation first, then puts the turn's frames back.
  const restoreButton = page.locator('[data-canvas-turn-restore="2"]');
  await restoreButton.click();
  const restorePopover = page.locator('[data-canvas-turn-restore-popover="2"]');
  await expect(restorePopover).toBeVisible();
  await expect(restorePopover).toContainText("Restore previous version?");
  await expect(restorePopover).toContainText(
    "Put the frames this turn changed back to how they were before it?",
  );
  await restorePopover.locator("[data-canvas-turn-restore-cancel]").click();
  await expect(restorePopover).toHaveCount(0);
  await restoreButton.click();
  await restorePopover.locator("[data-canvas-turn-restore-confirm]").click();
  await expect(secondCard).toContainText("Restored to the previous version");
  await expect(restoreButton).toHaveCount(0);
  expect(
    (
      await page.evaluate(
        () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
      )
    ).filter((call) => call.cmd === "canvas_restore_turn"),
  ).toEqual([
    { cmd: "canvas_restore_turn", args: { input: { historyId: 2 } } },
  ]);
});
