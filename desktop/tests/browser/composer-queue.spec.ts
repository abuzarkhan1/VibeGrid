import { expect, test } from "@playwright/test";

test("composer shows the follow-up mode and ordered waiting messages", async ({
  page,
}) => {
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(
    () => typeof (window as any).setReplayBlocks === "function",
  );
  await page.evaluate(() =>
    (window as any).setReplayBlocks(
      [{ id: "u", role: "user", text: "Current task" }],
      true,
      [
        { id: "a", text: "First follow-up", attachments: [] },
        { id: "b", text: "Second follow-up", attachments: [] },
      ],
    ),
  );
  const queue = page.locator("[data-message-queue]").first();
  await expect(queue).toContainText("Waiting for current task");
  await expect(queue).toContainText("First follow-up");
  await expect(queue).toContainText("Second follow-up");
  const mode = page.getByRole("button", { name: "Follow-up behavior" });
  await expect(mode).toBeVisible();
  await mode.click();
  await expect(mode).toHaveText("Queue");
  await queue
    .getByRole("button", { name: "Move queued message down" })
    .first()
    .click();
  const rows = queue.locator("[data-queue-message]");
  await expect(rows.first()).toContainText("Second follow-up");
  const composer = page.locator("[data-session-composer] textarea");
  await composer.fill("Third follow-up");
  await composer.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).lastReplaySubmit?.options?.followUpBehavior,
      ),
    )
    .toBe("queue");
  await mode.click();
  await expect(mode).toHaveText("Steer");
});
