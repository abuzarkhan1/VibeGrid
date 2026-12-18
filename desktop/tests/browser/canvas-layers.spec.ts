import { expect, test, type Page } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-layers.html");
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

async function rowIds(page: Page): Promise<string[]> {
  return page
    .locator("[data-canvas-layer-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-canvas-layer-row") ?? ""));
}

async function cardChildren(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
      .frames[0];
    const card = frame.layers.nodes.find((node: any) => node.id === "card");
    return [...card.children];
  });
}

async function nodeCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].frames[0].layers
        .nodes.length,
  );
}

async function layerAttribute(
  page: Page,
  layerId: string,
  name: string,
): Promise<string | null> {
  return page.evaluate(
    ([id, key]) => {
      const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
        .frames[0];
      const node = frame.layers.nodes.find((entry: any) => entry.id === id);
      return node?.attributes?.[key] ?? null;
    },
    [layerId, name],
  );
}

async function calls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasCalls: Array<{ cmd: string; args: any }> })
        .__canvasCalls,
  );
}

async function selectFrameOne(page: Page) {
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  await expect(
    page.locator('[data-canvas-selection-frame="frame-1"]'),
  ).toBeVisible();
}

test("lists frames without an active frame and shows the layer tree once one is selected", async ({
  page,
}) => {
  await openEditor(page);
  await expect(page.locator("[data-canvas-frame-row]")).toHaveCount(2);
  await expect(page.locator("[data-canvas-layer-row]")).toHaveCount(0);

  await selectFrameOne(page);
  expect(await rowIds(page)).toEqual([
    "card",
    "title",
    "title-text",
    "body",
    "body-text",
  ]);
  const depths = await page
    .locator("[data-canvas-layer-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-canvas-layer-depth")));
  expect(depths).toEqual(["0", "1", "2", "1", "2"]);
  await expect(page.locator('[data-canvas-layer-row="card"]')).toContainText("div");
  await expect(page.locator('[data-canvas-layer-row="title"]')).toContainText("h1");
  await expect(page.locator('[data-canvas-layer-row="title-text"]')).toContainText(
    "Fixture title",
  );
  await expect(page.locator('[data-canvas-layer-row="body"]')).toContainText("p");
  await expect(page.locator('[data-canvas-layer-row="body-text"]')).toContainText(
    "Body copy",
  );

  // Clearing the selection brings the frame list back; selecting frame-2
  // shows its single layer.
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-canvas-frame-row]")).toHaveCount(2);
  await page.locator('[data-canvas-frame-row="frame-2"]').click();
  await expect(page.locator("[data-canvas-layer-row]")).toHaveCount(1);
  expect(await rowIds(page)).toEqual(["box"]);

  // Toggling the panel hides and restores it.
  await page.locator("[data-canvas-layers-toggle]").click();
  await expect(page.locator("[data-canvas-layers-panel]")).toHaveCount(0);
  await page.locator("[data-canvas-layers-toggle]").click();
  await expect(page.locator("[data-canvas-layers-panel]")).toBeVisible();
});

test("selects layers from the panel and draws selection boxes and handles", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrameOne(page);
  await expect(
    page.locator('[data-canvas-layer-action="layer-delete"]'),
  ).toBeDisabled();

  await page.locator('[data-canvas-layer-row="title"]').click();
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await expect(page.locator('[data-canvas-layer-box="title"]')).toHaveCount(1);
  await expect(page.locator('[data-canvas-layer-box="title"]')).toHaveAttribute(
    "data-canvas-layer-frame",
    "frame-1",
  );
  // Eight resize handles plus the rotation handle above the layer box.
  await expect(page.locator('[data-canvas-handle-layer="title"]')).toHaveCount(9);
  await expect(
    page.locator('[data-canvas-handle="rotate"][data-canvas-handle-layer="title"]'),
  ).toHaveCount(1);
  await expect(page.locator("[data-canvas-selection-frame]")).toHaveCount(0);
  await expect(
    page.locator('[data-canvas-layer-action="layer-delete"]'),
  ).toBeEnabled();

  // Shift-click adds the second layer; multi-selection has no resize handles.
  await page
    .locator('[data-canvas-layer-row="body"]')
    .click({ modifiers: ["Shift"] });
  await expect(page.locator("[data-canvas-layer-selected]")).toHaveCount(2);
  await expect(page.locator("[data-canvas-layer-box]")).toHaveCount(2);
  await expect(page.locator("[data-canvas-layer-box]")).toHaveCount(2);
  await expect(page.locator("[data-canvas-handle-layer]")).toHaveCount(0);

  // Text layers select as a box without element resize handles.
  await page.locator('[data-canvas-layer-row="title-text"]').click();
  await expect(page.locator("[data-canvas-layer-selected]")).toHaveCount(1);
  await expect(page.locator('[data-canvas-layer-box="title-text"]')).toHaveCount(1);
  await expect(page.locator("[data-canvas-handle-layer]")).toHaveCount(0);
});

test("walks the layer tree with arrow keys and collapses branches", async ({ page }) => {
  await openEditor(page);
  await selectFrameOne(page);
  await page.locator('[data-canvas-layer-row="card"]').click();
  const selected = page.locator("[data-canvas-layer-selected]");

  await page.keyboard.press("ArrowDown");
  await expect(selected).toHaveCount(1);
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );

  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-canvas-layer-row="title-text"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );

  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );

  // ArrowLeft collapses an expanded parent, then moves to the parent itself.
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator('[data-canvas-layer-row="title-text"]')).toHaveCount(0);
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator('[data-canvas-layer-row="card"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );

  // ArrowRight walks to the first child and expands a collapsed branch.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.locator('[data-canvas-layer-row="title-text"]')).toBeVisible();
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-canvas-layer-row="title-text"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
});

test("reorders, duplicates and deletes layers with panel actions and undo", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrameOne(page);
  await page.locator('[data-canvas-layer-row="title"]').click();

  await page.locator('[data-canvas-layer-action="layer-forward"]').click();
  await expect.poll(() => cardChildren(page)).toEqual(["body", "title"]);
  expect(await rowIds(page)).toEqual([
    "card",
    "body",
    "body-text",
    "title",
    "title-text",
  ]);
  await page.locator('[data-canvas-layer-action="layer-back"]').click();
  await expect.poll(() => cardChildren(page)).toEqual(["title", "body"]);

  await page.locator('[data-canvas-layer-row="body"]').click();
  await page.locator('[data-canvas-layer-action="layer-duplicate"]').click();
  await expect.poll(() => nodeCount(page)).toBe(7);
  await expect(page.locator("[data-canvas-layer-selected]")).toHaveCount(1);
  await expect(page.locator("[data-canvas-layer-box]")).toHaveCount(1);
  expect((await cardChildren(page)).length).toBe(3);

  await page.locator('[data-canvas-layer-action="layer-delete"]').click();
  await expect.poll(() => nodeCount(page)).toBe(5);
  await expect(page.locator("[data-canvas-layer-selected]")).toHaveCount(0);
  await expect(
    page.locator('[data-canvas-layer-action="layer-delete"]'),
  ).toBeDisabled();

  await page.locator("[data-canvas-undo]").click();
  await expect.poll(() => nodeCount(page)).toBe(7);
  await page.locator("[data-canvas-redo]").click();
  await expect.poll(() => nodeCount(page)).toBe(5);

  const edits = (await calls(page)).filter((call) => call.cmd === "canvas_edit_layers");
  expect(edits.some((call) => call.args.input.operations[0]?.op === "move")).toBe(true);
});

test("renames layers inline with Enter and cancels with Escape", async ({ page }) => {
  await openEditor(page);
  await selectFrameOne(page);

  // Double-clicking the label opens an inline input seeded with the current label.
  await page.locator('[data-canvas-layer-label="card"]').dblclick();
  const input = page.locator('[data-canvas-layer-rename-input="card"]');
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("div");
  await input.fill("Hero Card");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(page.locator('[data-canvas-layer-label="card"]')).toHaveText("Hero Card");
  expect(await layerAttribute(page, "card", "data-name")).toBe("Hero Card");

  // Undo restores the previous label and removes the custom name.
  await page.locator("[data-canvas-undo]").click();
  await expect(page.locator('[data-canvas-layer-label="card"]')).toHaveText("div");
  expect(await layerAttribute(page, "card", "data-name")).toBeNull();

  // F2 starts renaming the focused row; Escape cancels without a write.
  await page.locator('[data-canvas-layer-row="title"]').click();
  await page.keyboard.press("F2");
  const titleInput = page.locator('[data-canvas-layer-rename-input="title"]');
  await expect(titleInput).toBeVisible();
  await titleInput.fill("Headline");
  await titleInput.press("Escape");
  await expect(titleInput).toHaveCount(0);
  await expect(page.locator('[data-canvas-layer-label="title"]')).toHaveText("h1");
  expect(await layerAttribute(page, "title", "data-name")).toBeNull();
  const edits = (await calls(page)).filter((call) => call.cmd === "canvas_edit_layers");
  expect(
    edits.some((call) =>
      call.args.input.operations.some(
        (operation: any) =>
          operation?.op === "set_attributes" &&
          operation.attributes?.["data-name"] === "Headline",
      ),
    ),
  ).toBe(false);
});

test("hides and shows layers from the panel and updates the renderer", async ({ page }) => {
  await openEditor(page);
  await selectFrameOne(page);
  const cardDisplay = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '[data-canvas-frame-shadow="frame-1"]',
      ) as HTMLElement | null;
      const element = host?.shadowRoot?.querySelector(
        '[data-vc-layer="card"]',
      ) as HTMLElement | null;
      return element ? getComputedStyle(element).display : null;
    });

  await page.locator('[data-canvas-layer-visibility="card"]').click();
  await expect(page.locator('[data-canvas-layer-row="card"]')).toHaveAttribute(
    "data-canvas-layer-hidden",
    "",
  );
  await expect(
    page.locator('[data-canvas-layer-visibility="card"]'),
  ).toHaveAttribute("aria-label", "Show layer");
  await expect.poll(cardDisplay).toBe("none");
  expect(await layerAttribute(page, "card", "hidden")).toBe("");

  // Undo removes the hidden attribute and brings the layer back.
  await page.locator("[data-canvas-undo]").click();
  await expect(page.locator('[data-canvas-layer-row="card"]')).not.toHaveAttribute(
    "data-canvas-layer-hidden",
    "",
  );
  await expect.poll(cardDisplay).not.toBe("none");
  expect(await layerAttribute(page, "card", "hidden")).toBeNull();

  // Toggling twice returns to the visible state with the button restored.
  await page.locator('[data-canvas-layer-visibility="card"]').click();
  await expect(page.locator('[data-canvas-layer-row="card"]')).toHaveAttribute(
    "data-canvas-layer-hidden",
    "",
  );
  await page.locator('[data-canvas-layer-visibility="card"]').click();
  await expect(page.locator('[data-canvas-layer-row="card"]')).not.toHaveAttribute(
    "data-canvas-layer-hidden",
    "",
  );
  await expect.poll(cardDisplay).not.toBe("none");
  await expect(
    page.locator('[data-canvas-layer-visibility="card"]'),
  ).toHaveAttribute("aria-label", "Hide layer");
});

test("hides and locks frames from the panel and suppresses handles", async ({ page }) => {
  await openEditor(page);
  const frameField = (field: "hidden" | "locked") =>
    page.evaluate((key) => {
      const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
        .frames.find((item: any) => item.id === "frame-1");
      return frame?.[key] ?? null;
    }, field);

  await page.locator('[data-canvas-frame-visibility="frame-1"]').click();
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeHidden();
  await expect(page.locator('[data-canvas-frame-row="frame-1"]')).toHaveAttribute(
    "data-canvas-frame-hidden",
    "",
  );
  await expect(page.locator('[data-canvas-frame-visibility="frame-1"]')).toHaveAttribute(
    "aria-label",
    "Show frame",
  );
  expect(await frameField("hidden")).toBe(true);
  const layoutCalls = (await calls(page)).filter((call) => call.cmd === "canvas_layout");
  expect(
    layoutCalls.some((call) =>
      call.args.input.frames.some(
        (patch: any) => patch.frameId === "frame-1" && patch.hidden === true,
      ),
    ),
  ).toBe(true);

  await page.locator("[data-canvas-undo]").click();
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  expect(await frameField("hidden")).toBeNull();

  // Lock the selected frame: the selection box stays but resize handles drop.
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  await expect(page.locator('[data-canvas-handle-frame="frame-1"]')).toHaveCount(8);
  await page.locator('[data-canvas-frame-lock="frame-1"]').click();
  expect(await frameField("locked")).toBe(true);
  await expect(page.locator('[data-canvas-frame-lock="frame-1"]')).toHaveAttribute(
    "aria-label",
    "Unlock frame",
  );
  await expect(page.locator('[data-canvas-selection-frame="frame-1"]')).toBeVisible();
  await expect(page.locator('[data-canvas-handle-frame="frame-1"]')).toHaveCount(0);

  await page.locator("[data-canvas-undo]").click();
  await expect(page.locator('[data-canvas-handle-frame="frame-1"]')).toHaveCount(8);
  expect(await frameField("locked")).toBeNull();
});

test("reorders layers by dragging a row grip to a drop zone", async ({ page }) => {
  await openEditor(page);
  await selectFrameOne(page);
  const grip = await page.locator('[data-canvas-layer-grip="title"]').boundingBox();
  const target = await page.locator('[data-canvas-layer-row="body"]').boundingBox();
  if (!grip || !target) throw new Error("missing drag rows");

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 4 },
  );
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height - 2,
    { steps: 4 },
  );
  await expect(page.locator('[data-canvas-layer-row="body"]')).toHaveAttribute(
    "data-canvas-layer-drop",
    "after",
  );
  await page.mouse.up();

  await expect.poll(() => cardChildren(page)).toEqual(["body", "title"]);
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  const edits = (await calls(page)).filter((call) => call.cmd === "canvas_edit_layers");
  const move = edits
    .map((call) => call.args.input.operations[0])
    .find((operation) => operation?.op === "move");
  expect(move).toMatchObject({
    op: "move",
    layerId: "title",
    parentId: "card",
    beforeId: null,
  });
});
