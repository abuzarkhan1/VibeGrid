import { expect, test, type Page } from "@playwright/test";
import type {
  Block,
  QueuedMessage,
} from "../../src/features/sessions/model/session";

type Fixture = Window & {
  setReplayBlocks(
    blocks: Block[],
    busy: boolean,
    queuedMessages?: QueuedMessage[],
  ): void;
};

const user: Block = { id: "u1", role: "user", text: "Do the work" };

function tasks(items: Block["taskList"]): Block {
  return { id: "k1", role: "tasks", text: "", taskList: items };
}

const mixed = tasks({
  key: "todo-1",
  items: [
    { id: "t1", text: "Read the file", status: "completed" },
    { id: "t2", text: "Edit the file", status: "in_progress" },
    { id: "t3", text: "Run the tests", status: "pending" },
  ],
});
const settled = tasks({
  key: "todo-1",
  items: [
    { id: "t1", text: "Read the file", status: "completed" },
    { id: "t2", text: "Edit the file", status: "completed" },
  ],
});

async function openPane(
  page: Page,
  blocks: Block[],
  busy: boolean,
  queuedMessages?: QueuedMessage[],
) {
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(
    () => typeof (window as Fixture).setReplayBlocks === "function",
  );
  await page.evaluate(
    ({ blocks, busy, queuedMessages }) =>
      (window as Fixture).setReplayBlocks(blocks, busy, queuedMessages),
    { blocks, busy, queuedMessages },
  );
}

function strip(page: Page) {
  return page.locator('section[aria-label="Task progress"]');
}

function toggle(page: Page) {
  return strip(page).locator("button[aria-expanded]");
}

function panel(page: Page) {
  return page.locator('[role="dialog"][aria-label="Task steps"]');
}

test("reopening a finished turn shows the final list above the composer", async ({
  page,
}) => {
  await openPane(page, [user, settled], false);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText("2 completed");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  const stripBox = (await strip(page).boundingBox())!;
  const composerBox = (await page
    .locator("[data-session-composer] textarea")
    .boundingBox())!;
  expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(composerBox.y);
});

test("an empty session never renders the strip", async ({ page }) => {
  await openPane(page, [], true);
  await expect(page.locator("[data-session-composer]")).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
});

test("a busy turn keeps the step pill collapsed until clicked", async ({
  page,
}) => {
  await openPane(page, [user, mixed], true);
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page).locator("ol li")).toHaveCount(3);
  await expect(
    panel(page).locator('[aria-label="In progress"] svg').first(),
  ).toHaveClass(/motion-safe:animate-spin/);
  await expect(strip(page).locator("[aria-live]")).toHaveText(
    "1 of 3 complete. In progress: Edit the file",
  );
});

test("the open panel stays put while the list updates", async ({ page }) => {
  await openPane(page, [user, mixed], true);
  await toggle(page).click();
  await expect(panel(page)).toBeVisible();
  await page.evaluate(
    ({ user, settled }) =>
      (window as Fixture).setReplayBlocks([user, settled], false),
    { user, settled },
  );
  await expect(strip(page)).toContainText("2 completed");
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator("ol li")).toHaveCount(2);
});

test("the panel opens above the pill and stays centered on it", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await toggle(page).click();
  await expect(panel(page)).toBeVisible();
  const panelBox = (await panel(page).boundingBox())!;
  const pillBox = (await toggle(page).boundingBox())!;
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(pillBox.y);
  expect(
    Math.abs(panelBox.x + panelBox.width / 2 - (pillBox.x + pillBox.width / 2)),
  ).toBeLessThanOrEqual(2);
});

test("the collapsed pill toggles the panel while work is pending", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page).locator("ol li")).toHaveCount(3);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toHaveCount(0);
});

test("Escape closes the panel and returns focus to the pill", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await toggle(page).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(toggle(page)).toBeFocused();
});

test("a pointer outside the panel closes it", async ({ page }) => {
  await openPane(page, [user, mixed], false);
  await toggle(page).click();
  await expect(panel(page)).toBeVisible();
  await page.locator("[data-session-composer] textarea").click();
  await expect(panel(page)).toHaveCount(0);
});

test("a new user message turns the strip over to the new list", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await expect(strip(page)).toContainText("1 of 3 complete");
  const nextUser: Block = { id: "u2", role: "user", text: "Now do more" };
  await page.evaluate(
    ({ user, mixed, nextUser }) =>
      (window as Fixture).setReplayBlocks([user, mixed, nextUser], false),
    { user, mixed, nextUser },
  );
  await expect(strip(page)).toHaveCount(0);
  const nextTasks = tasks({
    key: "todo-2",
    items: [{ id: "n1", text: "New step", status: "pending" }],
  });
  await page.evaluate(
    ({ user, mixed, nextUser, nextTasks }) =>
      (window as Fixture).setReplayBlocks(
        [user, mixed, nextUser, nextTasks],
        false,
      ),
    { user, mixed, nextUser, nextTasks },
  );
  await expect(strip(page)).toContainText("0 of 1 complete");
  await toggle(page).click();
  await expect(panel(page)).toContainText("New step");
});

test("a typed Markdown checklist fills the strip as the agent's plan", async ({
  page,
}) => {
  const reply: Block = {
    id: "a1",
    role: "assistant",
    text: "Here is the plan:\n- [x] Read it\n- [ ] Edit it",
  };
  await openPane(page, [user, reply], false);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText("1 of 2 complete");
  await expect(strip(page)).not.toContainText("Inferred");
});

test("a single tool call does not manufacture a task strip", async ({
  page,
}) => {
  const call: Block = {
    id: "t1",
    role: "tool",
    text: "Read the file",
    tool: { kind: "read", status: "completed" },
  };
  await openPane(page, [user, call], false);
  await expect(strip(page)).toHaveCount(0);
});

test("meaningful tool activity discloses that it is inferred", async ({
  page,
}) => {
  const read: Block = {
    id: "t1",
    role: "tool",
    text: "Read the file",
    tool: { kind: "read", status: "completed" },
  };
  const note: Block = {
    id: "a1",
    role: "assistant",
    text: "Now I will run the checks.",
  };
  const run: Block = {
    id: "t2",
    role: "tool",
    text: "Run tests",
    tool: { kind: "execute", status: "completed" },
  };
  await openPane(page, [user, read, note, run], false);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText("Inferred");
  await toggle(page).click();
  await expect(panel(page)).toContainText("not a plan");
});

test("a fully cancelled list reads Cancelled, not Complete", async ({
  page,
}) => {
  const cancelled = tasks({
    items: [
      { id: "t1", text: "Skipped one", status: "cancelled" },
      { id: "t2", text: "Skipped two", status: "cancelled" },
    ],
  });
  await openPane(page, [user, cancelled], false);
  await expect(strip(page)).toContainText("2 cancelled");
  await expect(strip(page)).not.toContainText("completed");
  await toggle(page).click();
  await expect(
    panel(page).locator('[aria-label="Cancelled"]').first(),
  ).toBeVisible();
});

test("a long list scrolls inside the panel and keeps the composer on screen", async ({
  page,
}) => {
  const long = tasks({
    items: Array.from({ length: 30 }, (_, i) => ({
      id: `t${i}`,
      text: `Step number ${i + 1}`,
      status: i === 0 ? ("in_progress" as const) : ("pending" as const),
    })),
  });
  await openPane(page, [user, long], false);
  await toggle(page).click();
  await expect(panel(page).locator("ol")).toBeVisible();
  const overflow = await panel(page)
    .locator(".task-strip-scroll")
    .evaluate(
      (el) => el.scrollHeight > el.clientHeight && el.clientHeight <= 360,
    );
  expect(overflow).toBe(true);
  const scrollbar = await panel(page)
    .locator(".task-strip-scroll")
    .evaluate((el) => {
      const style = getComputedStyle(el, "::-webkit-scrollbar");
      return {
        display: style.display,
        width: style.width,
        height: style.height,
      };
    });
  expect(scrollbar).toEqual({ display: "block", width: "6px", height: "auto" });
  const composerBox = (await page
    .locator("[data-session-composer] textarea")
    .boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(
    viewport.height,
  );
});

test("a failed save surfaces an accessible retryable alert", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await toggle(page).click();
  const save = panel(page).getByRole("button", { name: "Save as task" });
  await expect(save).toBeVisible();
  await save.click();
  await expect(save).toBeEnabled();
  const alert = panel(page).getByRole("alert");
  await expect(alert).toHaveText("Couldn't save the task");
  await expect(save).toHaveAttribute(
    "aria-describedby",
    await alert.getAttribute("id"),
  );
});

test("the live list appears once: in the strip, not in the chat", async ({
  page,
}) => {
  await openPane(page, [user, mixed], true);
  await expect(strip(page)).toContainText("1 of 3 complete");
  await expect(page.locator('section[aria-label="Task list"]')).toHaveCount(0);
});

test("the chat keeps a list whose turn has ended", async ({ page }) => {
  const nextUser: Block = { id: "u2", role: "user", text: "Now do more" };
  await openPane(page, [user, mixed, nextUser], false);
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator('section[aria-label="Task list"]')).toHaveCount(1);
});

test("queued and steered follow-ups do not reset the active task strip", async ({
  page,
}) => {
  const queued: Block = {
    id: "q1",
    role: "user",
    text: "Queued follow-up",
    sentAt: 2,
  };
  await openPane(page, [user, mixed, queued], true, [
    { id: "q1", blockId: "q1", text: "Queued follow-up", attachments: [] },
  ]);
  await expect(strip(page)).toContainText("1 of 3 complete");

  const steered: Block = {
    id: "s1",
    role: "user",
    text: "Steer the current turn",
    sentAt: 3,
  };
  await page.evaluate(
    ({ blocks }) => (window as Fixture).setReplayBlocks(blocks, true),
    { blocks: [user, mixed, queued, steered] },
  );
  await expect(strip(page)).toContainText("1 of 3 complete");
});

test("an idle replay never shows a stale in-progress spinner", async ({
  page,
}) => {
  await openPane(page, [user, mixed], false);
  await toggle(page).click();
  await expect(panel(page).locator('[aria-label="In progress"]')).toHaveCount(
    0,
  );
  await expect(panel(page).locator('[aria-label="Pending"]')).toHaveCount(2);
});

test("mixed completed and cancelled work reports the skipped count", async ({
  page,
}) => {
  const partiallySkipped = tasks({
    items: [
      { id: "t1", text: "Finished", status: "completed" },
      { id: "t2", text: "Not needed", status: "cancelled" },
    ],
  });
  await openPane(page, [user, partiallySkipped], false);
  await expect(strip(page)).toContainText("1 completed · 1 skipped");
  await expect(strip(page)).toContainText("Completed with 1 skipped");
});

test("keyboard focus is visible on the collapsed strip", async ({ page }) => {
  await openPane(page, [user, mixed], true);
  await toggle(page).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(toggle(page)).toBeFocused();
  const ring = await toggle(page).evaluate((element) => {
    const style = getComputedStyle(element);
    return `${style.outlineStyle}:${style.boxShadow}`;
  });
  expect(ring).not.toBe("none:none");
});

test("opening a long panel focuses the current row and traps Tab", async ({
  page,
}) => {
  const long = tasks({
    items: Array.from({ length: 30 }, (_, index) => ({
      id: `t${index}`,
      text: `Step number ${index + 1}`,
      status: index === 0 ? ("in_progress" as const) : ("pending" as const),
    })),
  });
  await openPane(page, [user, long], true);
  await toggle(page).click();
  const current = panel(page).locator('[aria-current="step"]');
  await expect(current).toBeFocused();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() =>
      Boolean(
        document.activeElement?.closest(
          '[role="dialog"][aria-label="Task steps"]',
        ),
      ),
    ),
  ).toBe(true);
  await page.keyboard.press("Shift+Tab");
  expect(
    await page.evaluate(() =>
      Boolean(
        document.activeElement?.closest(
          '[role="dialog"][aria-label="Task steps"]',
        ),
      ),
    ),
  ).toBe(true);
});

test("a long explanation can be expanded without leaving the panel", async ({
  page,
}) => {
  const explained = tasks({
    explanation: "First line\nSecond line\nThird line\nFourth line",
    items: [runningForBrowser()],
  });
  await openPane(page, [user, explained], true);
  await toggle(page).click();
  const text = panel(page).locator("p").first();
  await expect(text).toHaveClass(/line-clamp-2/);
  await panel(page).getByRole("button", { name: "Show more" }).click();
  await expect(text).not.toHaveClass(/line-clamp-2/);
  await expect(
    panel(page).getByRole("button", { name: "Show less" }),
  ).toBeVisible();
});

test("the strip stays inside a 320px viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openPane(page, [user, mixed], true);
  await toggle(page).click();
  const box = (await panel(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(640);
});

test("strip typography follows the user font-size variable", async ({
  page,
}) => {
  await openPane(page, [user, mixed], true);
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--app-font-size-ui-sm", "18px"),
  );
  const sizes = await toggle(page).evaluate((element) =>
    Array.from(element.querySelectorAll("span")).map(
      (span) => getComputedStyle(span).fontSize,
    ),
  );
  expect(sizes).toContain("18px");
});

test("reduced motion disables the chevron transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPane(page, [user, mixed], true);
  await toggle(page).click();
  const duration = await toggle(page)
    .locator("svg")
    .last()
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(duration).toBe("0s");
});

test("completed summaries can be dismissed and return when work resumes", async ({
  page,
}) => {
  await openPane(page, [user, settled], false);
  await toggle(page).click();
  await panel(page).getByRole("button", { name: "Dismiss summary" }).click();
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator("[data-session-composer] textarea")).toBeFocused();
  await page.evaluate(
    ({ blocks }) => (window as Fixture).setReplayBlocks(blocks, true),
    { blocks: [user, mixed] },
  );
  await expect(strip(page)).toBeVisible();
});

test("the composer owns the /btw morph origin when a strip is present", async ({
  page,
}) => {
  await openPane(page, [{ ...user, durationMs: 1000 }, mixed], false);
  await expect(
    page.locator("[data-session-composer] [data-composer-origin]"),
  ).toHaveCount(1);
  await expect(strip(page).locator("[data-composer-box]")).toHaveCount(0);
  await page.locator("[data-session-composer] textarea").fill("/btw ");
  await expect(
    page.getByRole("dialog", { name: "By-the-way conversations" }),
  ).toBeVisible();
});

function runningForBrowser(): NonNullable<Block["taskList"]>["items"][number] {
  return { id: "t1", text: "Edit the file", status: "in_progress" };
}
