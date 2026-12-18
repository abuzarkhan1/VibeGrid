import { expect, test, type Page } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-editor-keys.html");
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

async function focusViewport(page: Page) {
  await page.locator("[data-canvas-viewport]").focus();
}

async function frameState(page: Page) {
  return page.evaluate(() => {
    const win = window as unknown as { __canvasWork: any };
    const frame = win.__canvasWork.pages[0].frames[0];
    return {
      id: frame.id,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      nodes: frame.layers.nodes.length,
      text: frame.layers.nodes.find((node: any) => node.id === "title-text")?.text,
    };
  });
}

async function frameCount(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].frames.length,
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
  const box = await page.locator('[data-canvas-frame-view="frame-1"]').boundingBox();
  if (!box) throw new Error("missing frame-1");
  await page.mouse.click(box.x + box.width - 12, box.y + box.height - 12);
  await expect(page.locator('[data-canvas-selection-frame="frame-1"]')).toBeVisible();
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

test("nudges frames with arrow keys and undoes/redoes from keyboard and toolbar", async ({
  page,
}) => {
  await openEditor(page);
  await focusViewport(page);
  await selectFrameOne(page);

  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await frameState(page)).x).toBe(41);
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await frameState(page)).y).toBe(48);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await frameState(page)).x).toBe(33);

  // Undo/redo through the keyboard.
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await frameState(page)).x).toBe(41);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await frameState(page)).y).toBe(40);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(async () => (await frameState(page)).y).toBe(48);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await frameState(page)).y).toBe(40);

  // Undo/redo through the toolbar buttons.
  await expect(page.locator("[data-canvas-undo]")).toBeEnabled();
  await page.locator("[data-canvas-undo]").click();
  await expect.poll(async () => (await frameState(page)).x).toBe(40);
  await expect(page.locator("[data-canvas-redo]")).toBeEnabled();
  await page.locator("[data-canvas-redo]").click();
  await expect.poll(async () => (await frameState(page)).x).toBe(41);

  const log = await calls(page);
  expect(log.some((call) => call.cmd === "canvas_layout")).toBe(true);
});

test("duplicates and deletes the selected frame with keyboard shortcuts", async ({ page }) => {
  await openEditor(page);
  await focusViewport(page);
  await selectFrameOne(page);
  await expect.poll(() => frameCount(page)).toBe(2);

  await page.keyboard.press("Control+d");
  await expect.poll(() => frameCount(page)).toBe(3);
  const duplicate = await page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
      .frames[2];
    return { x: frame.x, y: frame.y, id: frame.id };
  });
  expect(duplicate).toMatchObject({ x: 64, y: 64 });
  await expect(page.locator("[data-canvas-frame-selected]")).toHaveCount(1);

  await page.keyboard.press("Delete");
  await expect.poll(() => frameCount(page)).toBe(2);
  await page.keyboard.press("Control+z");
  await expect.poll(() => frameCount(page)).toBe(3);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => frameCount(page)).toBe(2);

  const log = await calls(page);
  expect(log.some((call) => call.cmd === "canvas_restore_frames")).toBe(true);
});

test("switches tools with letter shortcuts and cancels with Escape", async ({ page }) => {
  await openEditor(page);
  await focusViewport(page);
  const tool = (id: string) => page.locator(`[data-canvas-tool="${id}"]`);

  await page.keyboard.press("r");
  await expect(tool("rect")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("t");
  await expect(tool("text")).toHaveAttribute("aria-pressed", "true");
  await expect(tool("rect")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("f");
  await expect(tool("frame")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("h");
  await expect(tool("select")).toHaveAttribute("aria-pressed", "false");
  await expect(tool("frame")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("v");
  await expect(tool("select")).toHaveAttribute("aria-pressed", "true");

  // Escape cancels the active tool and clears the selection.
  await page.keyboard.press("r");
  await expect(tool("rect")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(tool("select")).toHaveAttribute("aria-pressed", "true");

  await selectFrameOne(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-canvas-selection-frame]")).toHaveCount(0);
});

test("zooms with shortcuts and the zoom field while ignoring shortcuts in inputs", async ({
  page,
}) => {
  await openEditor(page);
  // Fit-all depends on the viewport width; close the inspector column so the
  // fixture frames fit at 100%.
  await page.locator("[data-canvas-inspector-toggle]").click();
  await focusViewport(page);
  const field = page.locator("[data-canvas-zoom-field]");
  const worldTransform = () =>
    page.evaluate(
      () =>
        (document.querySelector("[data-canvas-world]") as HTMLElement | null)?.style
          .transform ?? "",
    );

  await expect(field).toHaveValue("100%");
  await page.keyboard.press("Control+=");
  await expect(field).toHaveValue("120%");
  await page.keyboard.press("Control+-");
  await expect(field).toHaveValue("100%");

  await field.click();
  await field.fill("50");
  await field.press("Enter");
  await expect(field).toHaveValue("50%");
  await expect.poll(worldTransform).toContain("scale(0.5)");

  // Zoom-to-fit and zoom-100 via keyboard.
  await focusViewport(page);
  await page.keyboard.press("Shift+Digit1");
  await expect(field).toHaveValue("100%");
  await page.keyboard.press("Control+=");
  await expect(field).toHaveValue("120%");
  await page.keyboard.press("Control+0");
  await expect(field).toHaveValue("100%");

  // Typing in the title input never triggers canvas shortcuts.
  await selectFrameOne(page);
  await focusViewport(page);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await frameState(page)).x).toBe(41);
  const titleInput = page.locator('input[aria-label="Canvas title"]');
  await titleInput.click();
  await page.keyboard.press("r");
  await expect(page.locator('[data-canvas-tool="rect"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.press("Control+z");
  expect((await frameState(page)).x).toBe(41);
  await focusViewport(page);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await frameState(page)).x).toBe(40);

  // Typing in the zoom field never triggers canvas shortcuts either.
  await field.click();
  await page.keyboard.press("r");
  await expect(page.locator('[data-canvas-tool="rect"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("100%");
});

test("edits text inline on double-click, commits with a shortcut and undoes", async ({
  page,
}) => {
  await openEditor(page);
  const center = await titleCenter(page);
  await page.mouse.dblclick(center.x, center.y);
  const editor = page.locator("[data-canvas-text-editor]");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue("Fixture title");
  await expect(editor).toHaveAttribute("data-canvas-text-layer", "title-text");

  // Shortcuts are ignored while the inline editor is focused: letters type
  // text and Delete does not remove the layer.
  await page.keyboard.press("r");
  await expect(editor).toHaveValue("Fixture titler");
  await expect(page.locator('[data-canvas-tool="select"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect((await frameState(page)).nodes).toBe(5);
  expect((await calls(page)).some((call) => call.cmd === "canvas_edit_layers")).toBe(
    false,
  );

  await editor.fill("Updated title");
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await frameState(page)).text).toBe("Updated title");
  const edits = (await calls(page)).filter((call) => call.cmd === "canvas_edit_layers");
  expect(edits).toHaveLength(1);
  expect(edits[0].args.input.operations).toEqual([
    { op: "set_text", layerId: "title-text", text: "Updated title" },
  ]);

  // Undo restores the original text.
  await focusViewport(page);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await frameState(page)).text).toBe("Fixture title");

  // Escape cancels without writing.
  await page.mouse.dblclick(center.x, center.y);
  await expect(editor).toHaveValue("Fixture title");
  await editor.fill("Discarded");
  await page.keyboard.press("Delete");
  expect((await frameState(page)).nodes).toBe(5);
  const beforeCancel = (await calls(page)).filter(
    (call) => call.cmd === "canvas_edit_layers",
  ).length;
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  expect((await frameState(page)).text).toBe("Fixture title");
  const afterCancel = (await calls(page)).filter(
    (call) => call.cmd === "canvas_edit_layers",
  ).length;
  expect(afterCancel).toBe(beforeCancel);
});

test("frames a selection, toggles flex layout and adjusts text with keys", async ({
  page,
}) => {
  await openEditor(page);
  const menu = page.locator("[data-canvas-context-menu]");

  // Frame selection: Shift+F moves the selected layer into a new frame.
  const center = await titleCenter(page);
  await page.mouse.click(center.x, center.y);
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await focusViewport(page);
  await page.keyboard.press("Shift+F");
  await expect.poll(() => frameCount(page)).toBe(3);
  const framed = await page.evaluate(() => {
    const win = window as unknown as { __canvasWork: any };
    const frames = win.__canvasWork.pages[0].frames;
    return {
      title: frames[2].title,
      roots: frames[2].layers.roots,
      sourceNodes: frames[0].layers.nodes.map((node: any) => node.id),
    };
  });
  expect(framed.title).toBe("Frame 3");
  expect(framed.roots).toHaveLength(1);
  expect(framed.sourceNodes).not.toContain("title");
  await page.keyboard.press("Control+z");
  await expect.poll(() => frameCount(page)).toBe(2);

  // Add flex / remove flex on the card container.
  await page.locator('[data-canvas-layer-row="card"]').click();
  await focusViewport(page);
  await page.keyboard.press("Shift+A");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const card = win.__canvasWork.pages[0].frames[0].layers.nodes.find(
          (node: any) => node.id === "card",
        );
        return card?.attributes?.style ?? "";
      }),
    )
    .toContain("display: flex");
  await page.keyboard.press("Alt+Shift+A");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const card = win.__canvasWork.pages[0].frames[0].layers.nodes.find(
          (node: any) => node.id === "card",
        );
        return card?.attributes?.style ?? "";
      }),
    )
    .not.toContain("display: flex");

  // Wrap in flex (Mod+Alt+G) on the title layer.
  const titleAgain = await titleCenter(page);
  await page.mouse.click(titleAgain.x, titleAgain.y);
  await focusViewport(page);
  await page.keyboard.press("Control+Alt+g");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const frame = win.__canvasWork.pages[0].frames[0];
        const card = frame.layers.nodes.find((node: any) => node.id === "card");
        const containerId = card?.children?.find(
          (id: string) => !["title", "body"].includes(id),
        );
        const container = frame.layers.nodes.find(
          (node: any) => node.id === containerId,
        );
        return container?.attributes?.style ?? "";
      }),
    )
    .toContain("display: flex");
  await page.keyboard.press("Control+z");

  // Text keys: bold, align left and font size step on the selected text block.
  const titleForText = await titleCenter(page);
  await page.mouse.click(titleForText.x, titleForText.y);
  await focusViewport(page);
  await page.keyboard.press("Control+b");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const frame = win.__canvasWork.pages[0].frames[0];
        const title = frame.layers.nodes.find((node: any) => node.id === "title");
        return title?.children
          ?.map((id: string) => {
            const node = frame.layers.nodes.find((entry: any) => entry.id === id);
            return node?.attributes?.style ?? node?.tag ?? "";
          })
          .join("|");
      }),
    )
    .toContain("font-weight: 700");
  await page.keyboard.press("Control+Alt+l");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const frame = win.__canvasWork.pages[0].frames[0];
        const title = frame.layers.nodes.find((node: any) => node.id === "title");
        return title?.attributes?.style ?? "";
      }),
    )
    .toContain("text-align: left");
  await page.keyboard.press("Control+Shift+Period");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __canvasWork: any };
        const frame = win.__canvasWork.pages[0].frames[0];
        const title = frame.layers.nodes.find((node: any) => node.id === "title");
        return title?.attributes?.style ?? "";
      }),
    )
    .toContain("font-size: 17px");

  // The context menu exposes nested Paste and Copy as submenus.
  const rightClick = await titleCenter(page);
  await page.mouse.click(rightClick.x, rightClick.y, { button: "right" });
  await expect(menu).toBeVisible();
  await menu.locator('[data-canvas-context-submenu-toggle="paste"]').click();
  const pasteMenu = menu.locator('[data-canvas-context-submenu="paste"]');
  await expect(pasteMenu.locator('[data-canvas-context-action="paste-on-top"]')).toBeVisible();
  await expect(
    pasteMenu.locator('[data-canvas-context-action="paste-replace"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("opens a context menu for layers, frames and empty canvas", async ({ page }) => {
  await openEditor(page);
  const menu = page.locator("[data-canvas-context-menu]");

  // Right-clicking a layer selects it and offers layer actions.
  const center = await titleCenter(page);
  await page.mouse.click(center.x, center.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(
    menu.locator('[data-canvas-context-submenu-toggle="arrange"]'),
  ).toBeVisible();
  await menu.locator('[data-canvas-context-submenu-toggle="arrange"]').click();
  const arrange = menu.locator('[data-canvas-context-submenu="arrange"]');
  await expect(arrange.locator('[data-canvas-context-action="forward"]')).toBeVisible();
  await expect(arrange.locator('[data-canvas-context-action="backward"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-submenu-toggle="paste"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-submenu-toggle="copy-as"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-submenu-toggle="styles"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-submenu-toggle="select"]')).toBeVisible();
  await expect(page.locator('[data-canvas-layer-row="title"]')).toHaveAttribute(
    "data-canvas-layer-selected",
    "",
  );
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Right-clicking a frame offers frame actions; shortcuts stay disabled
  // while the menu is open.
  const box = await page.locator('[data-canvas-frame-view="frame-1"]').boundingBox();
  if (!box) throw new Error("missing frame-1");
  const frameCorner = { x: box.x + box.width - 12, y: box.y + box.height - 12 };
  await page.mouse.click(frameCorner.x, frameCorner.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-canvas-context-action="forward"]')).toHaveCount(0);
  await expect(menu.locator('[data-canvas-context-action="cover"]')).toBeVisible();
  await page.keyboard.press("Delete");
  expect(await frameCount(page)).toBe(2);
  await menu.locator('[data-canvas-context-action="delete"]').click();
  await expect.poll(() => frameCount(page)).toBe(1);

  // Right-clicking empty canvas offers canvas actions.
  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  await page.mouse.click(viewport.x + viewport.width - 40, viewport.y + 400, {
    button: "right",
  });
  await expect(menu).toBeVisible();
  await expect(
    menu.locator('[data-canvas-context-submenu-toggle="next-frame"]'),
  ).toBeVisible();
  await expect(menu.locator('[data-canvas-context-action="toggle-ui"]')).toBeVisible();
  await expect(menu.locator('[data-canvas-context-action="select-all"]')).toHaveCount(0);
  await menu.locator('[data-canvas-context-action="toggle-ui"]').click();
  await expect(page.locator("[data-canvas-editor]")).toHaveAttribute(
    "data-canvas-ui-hidden",
    "",
  );
  await page.keyboard.press(".");
  await expect(page.locator("[data-canvas-editor]")).not.toHaveAttribute(
    "data-canvas-ui-hidden",
    "",
  );
});
