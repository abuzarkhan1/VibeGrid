import { expect, test, type Page } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-svg-layers.html");
  await expect(page.locator('[data-canvas-frame-view="frame-svg"]')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector(
          '[data-canvas-frame-shadow="frame-svg"]',
        ) as HTMLElement | null;
        return Boolean(host?.shadowRoot?.querySelector('[data-vc-layer="icon-shape"]'));
      }),
    )
    .toBe(true);
}

async function rowIds(page: Page): Promise<string[]> {
  return page
    .locator("[data-canvas-layer-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-canvas-layer-row") ?? ""));
}

async function shapeCenter(page: Page) {
  const center = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-canvas-frame-shadow="frame-svg"]',
    ) as HTMLElement | null;
    const element = host?.shadowRoot?.querySelector('[data-vc-layer="icon-shape"]');
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  if (!center) throw new Error("missing SVG shape");
  return center;
}

async function cardChildren(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
      .frames[0];
    const card = frame.layers.nodes.find((node: any) => node.id === "card");
    return [...card.children];
  });
}

async function iconChildren(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
      .frames[0];
    const icon = frame.layers.nodes.find((node: any) => node.id === "icon");
    return [...icon.children];
  });
}

async function focusViewport(page: Page) {
  await page.locator("[data-canvas-viewport]").focus();
}

test("shows an inline SVG as one leaf row and selects it whole", async ({ page }) => {
  await openEditor(page);
  await page.locator('[data-canvas-frame-row="frame-svg"]').click();
  await expect(page.locator('[data-canvas-frame-view="frame-svg"]')).toHaveAttribute(
    "data-canvas-frame-selected",
    "",
  );

  // The SVG is one row with no expander; its inner shape is not a row.
  expect(await rowIds(page)).toEqual(["card", "label", "label-text", "icon"]);
  await expect(page.locator('[data-canvas-layer-row="icon-shape"]')).toHaveCount(0);
  const iconRow = page.locator('[data-canvas-layer-row="icon"]');
  await expect(iconRow).toContainText("SVG · Star");
  await expect(iconRow).not.toHaveAttribute("aria-expanded", /.*/);
  await expect(
    iconRow.locator('button[aria-label="Expand layer"], button[aria-label="Collapse layer"]'),
  ).toHaveCount(0);

  // Clicking the shape on the canvas selects the SVG as a whole.
  const center = await shapeCenter(page);
  await page.mouse.click(center.x, center.y);
  await expect(iconRow).toHaveAttribute("data-canvas-layer-selected", "");
  await expect(page.locator('[data-canvas-layer-box="icon"]')).toHaveCount(1);
  await expect(page.locator('[data-canvas-layer-box="icon-shape"]')).toHaveCount(0);

  // Double-clicking the shape never opens a text editor inside the SVG.
  await page.mouse.dblclick(center.x, center.y);
  await expect(page.locator("[data-canvas-text-editor]")).toHaveCount(0);
  await expect(iconRow).toHaveAttribute("data-canvas-layer-selected", "");

  // Enter on the SVG selects no inner shape; Shift+Enter selects its parent.
  await focusViewport(page);
  await page.keyboard.press("Enter");
  await expect(iconRow).toHaveAttribute("data-canvas-layer-selected", "");
  await expect(page.locator("[data-canvas-layer-selected]")).toHaveCount(1);
  await page.keyboard.press("Shift+Enter");
  await expect(page.locator('[data-canvas-layer-row="card"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );

  // The context menu's layer chain stops at the SVG, never its shape.
  await page.mouse.click(center.x, center.y, { button: "right" });
  const menu = page.locator("[data-canvas-context-menu]");
  await expect(menu).toBeVisible();
  await menu.locator('[data-canvas-context-submenu-toggle="select-layer"]').hover();
  const submenu = menu.locator('[data-canvas-context-submenu="select-layer"]');
  await expect(submenu).toBeVisible();
  await expect(submenu.locator('[data-canvas-context-action="select-layer:icon"]')).toContainText(
    "SVG · Star",
  );
  await expect(submenu.locator('[data-canvas-context-action="select-layer:card"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-action="select-layer:icon-shape"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("falls back to a sibling reorder when dropping on an inline SVG row", async ({
  page,
}) => {
  await openEditor(page);
  await page.locator('[data-canvas-frame-row="frame-svg"]').click();
  const grip = await page.locator('[data-canvas-layer-grip="label"]').boundingBox();
  const target = await page.locator('[data-canvas-layer-row="icon"]').boundingBox();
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
  // The inside zone of an SVG falls back to a sibling drop.
  await expect(page.locator('[data-canvas-layer-row="icon"]')).toHaveAttribute(
    "data-canvas-layer-drop",
    "after",
  );
  await page.mouse.up();

  await expect.poll(() => cardChildren(page)).toEqual(["icon", "label"]);
  expect(await iconChildren(page)).toEqual(["icon-shape"]);
  const edits = await page.evaluate(
    () =>
      (window as unknown as { __canvasCalls: Array<{ cmd: string; args: any }> })
        .__canvasCalls,
  );
  const move = edits
    .filter((call) => call.cmd === "canvas_edit_layers")
    .map((call) => call.args.input.operations[0])
    .find((operation) => operation?.op === "move");
  expect(move).toMatchObject({
    op: "move",
    layerId: "label",
    parentId: "card",
    beforeId: null,
  });
});
