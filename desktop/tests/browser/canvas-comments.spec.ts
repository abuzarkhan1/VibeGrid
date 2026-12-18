import { expect, test, type Page } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, any>;
}

interface MockThread {
  id: string;
  frameId: string;
  layerId?: string;
  x: number;
  y: number;
  status: string;
  readAt?: number;
  messages: Array<{ id: string; author: string; text: string }>;
}

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-comments.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector(
          '[data-canvas-frame-shadow="frame-1"]',
        ) as HTMLElement | null;
        return Boolean(host?.shadowRoot?.querySelector('[data-vc-layer="card"]'));
      }),
    )
    .toBe(true);
}

async function calls(page: Page): Promise<MockCall[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
}

async function commentOps(page: Page) {
  return (await calls(page))
    .filter((call) => call.cmd === "canvas_change_comments")
    .map((call) => call.args.input.operation);
}

async function threads(page: Page): Promise<MockThread[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].comments,
  );
}

async function titleCenter(page: Page) {
  const box = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-canvas-frame-shadow="frame-1"]',
    ) as HTMLElement | null;
    const element = host?.shadowRoot?.querySelector('[data-vc-layer="title"]');
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  if (!box) throw new Error("missing title layer");
  return box;
}

async function placeCommentAtCard(page: Page) {
  await page.locator('[data-canvas-tool="comment"]').click();
  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  // Bottom-right of the card layer: inside the frame, clear of the text.
  await page.mouse.click(viewport.x + 210, viewport.y + 135);
  await expect(page.locator("[data-canvas-comments-panel]")).toBeVisible();
}

test("creates, replies, edits, resolves and reopens a thread from the panel", async ({
  page,
}) => {
  await openEditor(page);

  // The comment tool is reachable from the keyboard shortcut.
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("c");
  await expect(page.locator('[data-canvas-tool="comment"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Clicking inside the frame with the comment tool opens the composer
  // anchored to the layer under the cursor and returns to the select tool.
  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  // Bottom-right of the card layer: inside the frame, clear of the text.
  await page.mouse.click(viewport.x + 210, viewport.y + 135);
  await expect(page.locator("[data-canvas-comments-panel]")).toBeVisible();
  await expect(page.locator('[data-canvas-tool="select"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("[data-comment-new-input]")).toBeVisible();

  // Empty comments are rejected without writing.
  await page.locator("[data-comment-new-submit]").click();
  await expect(page.locator("[data-comment-composer] [role=alert]")).toHaveText(
    "Comment text must not be empty",
  );
  expect(await commentOps(page)).toHaveLength(0);

  await page.locator("[data-comment-new-input]").fill("Increase the title size");
  await page.locator("[data-comment-new-submit]").click();
  await expect(page.locator("[data-canvas-thread-card]")).toBeVisible();
  let ops = await commentOps(page);
  expect(ops).toHaveLength(1);
  expect(ops[0]).toMatchObject({
    op: "create",
    frameId: "frame-1",
    layerId: "card",
    x: 170,
    y: 95,
    author: "user",
    text: "Increase the title size",
  });
  expect(ops[0].threadId).toBeTruthy();
  expect(ops[0].messageId).toBeTruthy();

  const threadId: string = ops[0].threadId;
  let list = await threads(page);
  expect(list).toHaveLength(2);
  const created = list.find((thread) => thread.id === threadId)!;
  expect(created.messages).toHaveLength(1);
  await expect(
    page.locator(`[data-canvas-comment-pin="${threadId}"]`),
  ).toBeVisible();
  await expect(page.locator("[data-canvas-comment-pin]")).toHaveCount(2);

  // Reply.
  await page.locator("[data-comment-reply-input]").fill("On it in the next pass");
  await page.locator("[data-comment-reply-submit]").click();
  await expect
    .poll(async () =>
      (await threads(page)).find((thread) => thread.id === threadId)!.messages.length,
    )
    .toBe(2);
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toMatchObject({
    op: "reply",
    threadId,
    author: "user",
    text: "On it in the next pass",
  });
  const replyId = ops[ops.length - 1].messageId;

  // Edit the first message.
  const firstId = created.messages[0].id;
  await page.locator(`[data-comment-edit-message="${firstId}"]`).click();
  await page.locator("[data-comment-edit-input]").fill("Increase the title to 32px");
  await page.locator("[data-comment-edit-save]").click();
  await expect
    .poll(
      async () =>
        (await threads(page)).find((thread) => thread.id === threadId)!.messages[0]
          .text,
    )
    .toBe("Increase the title to 32px");
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toEqual({
    op: "edit",
    threadId,
    messageId: firstId,
    text: "Increase the title to 32px",
  });
  await expect(page.locator(`[data-canvas-comment-message="${firstId}"]`)).toContainText(
    "Increase the title to 32px",
  );

  // Delete the reply.
  await page.locator(`[data-comment-delete-message="${replyId}"]`).click();
  await expect
    .poll(async () =>
      (await threads(page)).find((thread) => thread.id === threadId)!.messages.length,
    )
    .toBe(1);
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toEqual({ op: "delete", threadId, messageId: replyId });

  // Resolve and reopen.
  await page.locator("[data-comment-resolve]").click();
  await expect(page.locator("[data-comment-resolve]")).toHaveText("Reopen");
  await expect
    .poll(
      async () =>
        (await threads(page)).find((thread) => thread.id === threadId)!.status,
    )
    .toBe("resolved");
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toEqual({ op: "resolve", threadId });

  await page.locator("[data-comment-resolve]").click();
  await expect(page.locator("[data-comment-resolve]")).toHaveText("Resolve");
  await expect
    .poll(
      async () =>
        (await threads(page)).find((thread) => thread.id === threadId)!.status,
    )
    .toBe("open");
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toEqual({ op: "reopen", threadId });

  // Back to the list and close the panel; pins stay on the canvas.
  await page.locator("[data-comment-back]").click();
  await expect(page.locator("[data-canvas-thread]")).toHaveCount(2);
  await page.locator("[data-comment-close]").click();
  await expect(page.locator("[data-canvas-comments-panel]")).toHaveCount(0);
  await expect(
    page.locator(`[data-canvas-comment-pin="${threadId}"]`),
  ).toBeVisible();
});

test("marks threads read, drags pins free, adds comments from the context menu and asks the agent", async ({
  page,
}) => {
  await openEditor(page);

  // The seeded thread has an unread agent reply, shown on the toolbar toggle.
  await expect(page.locator("[data-canvas-comments-unread]")).toHaveText("1");
  await page.locator("[data-canvas-comments-toggle]").click();
  await expect(page.locator("[data-canvas-comments-panel]")).toBeVisible();
  await expect(
    page.locator('[data-canvas-thread="thread-seed"] [data-canvas-thread-unread]'),
  ).toBeVisible();
  await page.locator('[data-canvas-thread="thread-seed"]').click();
  await expect(page.locator('[data-canvas-thread-card="thread-seed"]')).toBeVisible();

  // Selecting an unread thread marks it read.
  await expect.poll(async () => (await commentOps(page)).length).toBe(1);
  let ops = await commentOps(page);
  expect(ops[0]).toEqual({ op: "mark_read", threadId: "thread-seed" });
  await expect
    .poll(async () => (await threads(page))[0].readAt ?? null)
    .not.toBeNull();
  await expect(page.locator("[data-canvas-comments-unread]")).toHaveCount(0);
  await expect(
    page.locator('[data-canvas-comment-message="msg-seed-2"]'),
  ).toHaveAttribute("data-comment-author", "agent");

  // Ask agent seeds the composer draft for the session.
  await page.locator("[data-comment-ask-agent]").click();
  await expect(page.locator("[data-canvas-toast]")).toContainText(
    "Comment added to the composer draft",
  );
  const draft: string = await page.evaluate(
    () =>
      (
        window as unknown as { __getComposerDraft: () => string | undefined }
      ).__getComposerDraft() ?? "",
  );
  expect(draft).toContain('canvas "Fixture Work"');
  expect(draft).toContain('frame "Landing"');
  expect(draft).toContain("Align the card to the grid");
  expect(draft).toContain("Updated the card offset");

  // Close the panel and drag the pin: the thread detaches from its layer and
  // moves to the new frame-local position.
  await page.locator("[data-comment-close]").click();
  const pin = page.locator('[data-canvas-comment-pin="thread-seed"]');
  await expect(pin).toBeVisible();
  const pinBox = await pin.boundingBox();
  if (!pinBox) throw new Error("missing comment pin");
  const startX = pinBox.x + pinBox.width / 2;
  const startY = pinBox.y + pinBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 40, startY + 30, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await threads(page))[0].x)
    .toBeGreaterThan(150);
  const moved = (await threads(page))[0];
  expect(moved.y).toBeGreaterThan(30);
  expect(moved.layerId).toBeUndefined();
  expect(moved.x).toBeLessThanOrEqual(240);
  expect(moved.y).toBeLessThanOrEqual(180);
  ops = await commentOps(page);
  expect(ops[ops.length - 1]).toMatchObject({
    op: "move",
    threadId: "thread-seed",
    x: moved.x,
    y: moved.y,
    layerId: null,
  });

  // Right-clicking a layer offers "Add comment", which opens the composer
  // anchored to that layer.
  const center = await titleCenter(page);
  await page.mouse.click(center.x, center.y, { button: "right" });
  const menu = page.locator("[data-canvas-context-menu]");
  await expect(menu).toBeVisible();
  await menu.locator('[data-canvas-context-action="comment"]').click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator("[data-comment-new-input]")).toBeVisible();
  await page.locator("[data-comment-new-input]").fill("Check the heading spacing");
  await page.locator("[data-comment-new-submit]").click();
  await expect.poll(async () => (await threads(page)).length).toBe(2);
  ops = await commentOps(page);
  const createdOp = ops[ops.length - 1];
  expect(createdOp).toMatchObject({
    op: "create",
    frameId: "frame-1",
    text: "Check the heading spacing",
  });
  expect(createdOp.layerId).toBeTruthy();
});
