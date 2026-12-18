import { expect, test, type Page } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, any>;
}

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-inspector.html");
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

async function selectFrame(page: Page, frameId = "frame-1") {
  const row = page.locator(`[data-canvas-frame-row="${frameId}"]`);
  if ((await row.count()) > 0) {
    await row.click();
  } else {
    // The layers panel shows the active frame's tree; click the frame's
    // bottom-right corner in the viewport to switch back to frame selection.
    const box = await page
      .locator(`[data-canvas-frame-view="${frameId}"]`)
      .boundingBox();
    if (!box) throw new Error(`missing frame view ${frameId}`);
    await page.mouse.click(box.x + box.width - 12, box.y + box.height - 12);
  }
  await expect(page.locator(`[data-canvas-frame-view="${frameId}"]`)).toHaveAttribute(
    "data-canvas-frame-selected",
    "",
  );
}

async function selectLayer(page: Page, layerId: string, additive = false) {
  const row = page.locator(`[data-canvas-layer-row="${layerId}"]`);
  if (additive) await row.click({ modifiers: ["Shift"] });
  else await row.click();
  await expect(row).toHaveAttribute("data-canvas-layer-selected", "");
}

async function openInspector(page: Page) {
  if ((await page.locator("[data-canvas-inspector]").count()) === 0) {
    await page.locator("[data-canvas-inspector-toggle]").click();
  }
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
}

async function calls(page: Page): Promise<MockCall[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
}

async function layerEdits(page: Page) {
  return (await calls(page)).filter((call) => call.cmd === "canvas_edit_layers");
}

async function styleOf(page: Page, layerId: string): Promise<string> {
  return page.evaluate((id) => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork
      .pages[0].frames[0];
    const node = frame.layers.nodes.find((entry: any) => entry.id === id);
    return node?.attributes?.style ?? "";
  }, layerId);
}

async function frameStyle(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
        .frames[0].style ?? "",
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

test("edits numeric styles with typing, scrubbing and single-step undo", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "card");
  await openInspector(page);

  await expect(page.locator("[data-inspector-summary]")).toHaveText("div");
  for (const section of [
    "layout",
    "radius",
    "blending",
    "fill",
    "text",
    "selection-colors",
    "export",
  ]) {
    await expect(page.locator(`[data-inspector-section="${section}"]`)).toBeVisible();
  }
  const left = page.locator('[data-inspector-numeric="left"] input');
  await expect(left).toHaveValue("20px");

  // Selection colors list the unique colors used by the selected layer.
  await expect(page.locator('[data-selection-color="#102030"]')).toBeVisible();
  await expect(page.locator('[data-selection-color="#f0f0f0"]')).toBeVisible();

  // Typing a value commits one set_styles edit.
  await left.fill("48");
  await left.press("Enter");
  await expect.poll(() => styleOf(page, "card")).toContain("left: 48px");
  let edits = await layerEdits(page);
  expect(edits).toHaveLength(1);
  expect(edits[0].args.input.operations).toEqual([
    { op: "set_styles", layerId: "card", styles: { left: "48px" } },
  ]);
  await expect(left).toHaveValue("48px");

  // Toolbar undo and redo restore the value in one step.
  await page.locator("[data-canvas-undo]").click();
  await expect.poll(() => styleOf(page, "card")).toContain("left: 20px");
  await expect(left).toHaveValue("20px");
  await page.locator("[data-canvas-redo]").click();
  await expect.poll(() => styleOf(page, "card")).toContain("left: 48px");
  await page.locator("[data-canvas-undo]").click();
  await expect.poll(() => styleOf(page, "card")).toContain("left: 20px");

  // Dragging the scrub handle commits once on release, not per pointer move.
  const before = (await layerEdits(page)).length;
  const scrub = await page.locator('[data-inspector-scrub="width"]').boundingBox();
  if (!scrub) throw new Error("missing width scrub handle");
  const startX = scrub.x + scrub.width / 2;
  const startY = scrub.y + scrub.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 30, startY, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => styleOf(page, "card")).toContain("width: 190px");
  edits = await layerEdits(page);
  expect(edits.length).toBe(before + 1);
  expect(edits[edits.length - 1].args.input.operations).toEqual([
    { op: "set_styles", layerId: "card", styles: { width: "190px" } },
  ]);

  // Clearing a field removes the declaration.
  const width = page.locator('[data-inspector-numeric="width"] input');
  await width.fill("");
  await width.press("Enter");
  await expect.poll(() => styleOf(page, "card")).not.toContain("width:");
});

test("applies mixed-value edits and color picker changes to several layers", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "title");
  await selectLayer(page, "body", true);
  await openInspector(page);
  await expect(page.locator("[data-inspector-summary]")).toHaveText("2 layers");

  // Mixed font sizes show a Mixed placeholder and commit to both layers.
  const fontSize = page.locator('[data-inspector-numeric="font-size"] input');
  await expect(fontSize).toHaveAttribute("placeholder", "Mixed");
  await fontSize.fill("20");
  await fontSize.press("Enter");
  await expect.poll(() => styleOf(page, "title")).toContain("font-size: 20px");
  await expect.poll(() => styleOf(page, "body")).toContain("font-size: 20px");
  let edits = await layerEdits(page);
  expect(edits).toHaveLength(1);
  const ops = edits[0].args.input.operations;
  expect(ops).toHaveLength(2);
  expect(ops.map((op: any) => op.layerId).sort()).toEqual(["body", "title"]);
  for (const op of ops) {
    expect(op).toEqual({
      op: "set_styles",
      layerId: op.layerId,
      styles: { "font-size": "20px" },
    });
  }
  await expect(fontSize).toHaveValue("20px");

  // One undo restores both layers.
  await page.locator("[data-canvas-undo]").click();
  await expect.poll(() => styleOf(page, "title")).toContain("font-size: 16px");
  await expect.poll(() => styleOf(page, "body")).toContain("font-size: 12px");
  await expect(page.locator("[data-inspector-summary]")).toHaveText("2 layers");

  // Color picker: mode tabs, hex input and Done commit background-color to
  // every selected layer.
  await page
    .locator('[data-inspector-section="fill"] [data-inspector-color] button')
    .click();
  const picker = page.locator("[data-canvas-color-picker]");
  await expect(picker).toBeVisible();
  await picker.locator('[data-color-mode="oklch"]').click();
  await expect(picker.locator('[data-color-input="oklch-l"]')).toBeVisible();
  await picker.locator('[data-color-mode="hsl"]').click();
  await expect(picker.locator('[data-color-input="hsl-h"]')).toBeVisible();
  await picker.locator('[data-color-mode="rgb"]').click();
  await expect(picker.locator('[data-color-input="r"]')).toBeVisible();
  await picker.locator('[data-color-mode="hex"]').click();
  const hex = picker.locator('[data-color-input="hex"]');
  await hex.fill("#ff0000");
  await hex.press("Enter");
  await picker.locator('[data-color-action="done"]').click();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => styleOf(page, "title")).toContain("background-color: #ff0000");
  await expect.poll(() => styleOf(page, "body")).toContain("background-color: #ff0000");
  edits = await layerEdits(page);
  const colorOps = edits[edits.length - 1].args.input.operations;
  expect(colorOps).toHaveLength(2);
  expect(colorOps[0]).toEqual({
    op: "set_styles",
    layerId: "title",
    styles: { "background-color": "#ff0000" },
  });

  // Clearing the color removes the declaration from both layers.
  await page
    .locator('[data-inspector-section="fill"] [data-inspector-color] button')
    .click();
  await expect(picker).toBeVisible();
  await picker.locator('[data-color-action="clear"]').click();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => styleOf(page, "title")).not.toContain("background-color");
  await expect.poll(() => styleOf(page, "body")).not.toContain("background-color");
  edits = await layerEdits(page);
  expect(edits[edits.length - 1].args.input.operations[0].styles).toEqual({
    "background-color": null,
  });

  // Frame selection edits the frame root style through set_frame_styles.
  await selectFrame(page);
  await expect(page.locator("[data-inspector-summary]")).toHaveText("Landing");
  await page
    .locator('[data-inspector-section="fill"] [data-inspector-color] button')
    .click();
  await expect(picker).toBeVisible();
  await picker.locator('[data-color-input="hex"]').fill("#112233");
  await picker.locator('[data-color-input="hex"]').press("Enter");
  await picker.locator('[data-color-action="done"]').click();
  await expect.poll(() => frameStyle(page)).toContain("background-color: #112233");
  edits = await layerEdits(page);
  expect(edits[edits.length - 1].args.input.operations).toEqual([
    { op: "set_frame_styles", styles: { "background-color": "#112233" } },
  ]);
});

test("formats a text range from the toolbar and inspector in one undo step", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "title");
  await openInspector(page);

  const center = await titleCenter(page);
  await page.mouse.dblclick(center.x, center.y);
  const editor = page.locator("[data-canvas-text-editor]");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue("Fixture title");

  // Select the trailing " title" with real keyboard events so the
  // range-aware controls activate (the caret starts at the end).
  await editor.focus();
  for (let index = 0; index < 6; index += 1) {
    await page.keyboard.press("Shift+ArrowLeft");
  }
  await expect(page.locator("[data-inspector-range-hint]")).toHaveText(
    "Formatting the selected text range",
  );

  const toolbarBold = page.locator('[data-canvas-text-toolbar] [data-text-format="bold"]');
  const toolbarItalic = page.locator('[data-canvas-text-toolbar] [data-text-format="italic"]');
  const inspectorUnderline = page.locator('[data-inspector-button="format-underline"]');

  // Keyboard shortcut toggles bold for the selected range.
  await editor.focus();
  await page.keyboard.press("Control+b");
  await expect(toolbarBold).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-inspector-button="format-bold"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Toolbar click keeps the inline editor open; inspector click keeps the
  // range selection and toggles formatting through the same session.
  await toolbarItalic.click();
  await expect(toolbarItalic).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toBeVisible();
  await inspectorUnderline.click();
  await expect(inspectorUnderline).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toBeVisible();

  // Commit once: a single batch edit replaces the block's text children.
  await editor.focus();
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect
    .poll(() => styleOf(page, "title"))
    .toBe("margin: 0; font-size: 16px");
  const edits = await layerEdits(page);
  expect(edits).toHaveLength(1);
  const operations = edits[0].args.input.operations;
  expect(operations.map((op: any) => op.op)).toEqual(["delete", "insert_layers"]);

  const tree = await page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork
      .pages[0].frames[0];
    const title = frame.layers.nodes.find((node: any) => node.id === "title");
    return {
      children: title.children,
      nodes: frame.layers.nodes.map((node: any) => ({
        id: node.id,
        type: node.type,
        tag: node.tag,
        text: node.text,
        children: node.children,
        style: node.attributes?.style,
      })),
    };
  });
  expect(tree.children).toHaveLength(2);
  const span = tree.nodes.find(
    (node: any) => node.type === "element" && node.tag === "span",
  );
  expect(span?.style).toContain("font-weight: 700");
  expect(span?.style).toContain("font-style: italic");
  expect(span?.style).toContain("text-decoration-line: underline");
  const text = tree.children
    .map((id: string) => {
      const node = tree.nodes.find((entry: any) => entry.id === id);
      if (node?.type === "text") return node.text ?? "";
      if (node?.type === "element") {
        return (node.children ?? [])
          .map(
            (childId: string) =>
              tree.nodes.find((entry: any) => entry.id === childId)?.text ?? "",
          )
          .join("");
      }
      return "";
    })
    .join("");
  expect(text).toBe("Fixture title");

  // One undo restores the original single text child.
  await page.locator("[data-canvas-undo]").click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = (window as unknown as { __canvasWork: any }).__canvasWork
          .pages[0].frames[0];
        const title = frame.layers.nodes.find((node: any) => node.id === "title");
        return title.children.join(",");
      }),
    )
    .toBe("title-text");
  expect(await styleOf(page, "title")).toBe("margin: 0; font-size: 16px");
});

test("rotates the selected layer from the inspector", async ({ page }) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "card");
  await openInspector(page);

  const rotate = page.locator('[data-inspector-numeric="rotate"] input');
  await expect(rotate).toHaveAttribute("aria-label", "Rotation");
  await expect(rotate).toHaveValue("0deg");

  await rotate.fill("45");
  await rotate.press("Enter");
  await expect.poll(() => styleOf(page, "card")).toContain("transform: rotate(45deg)");
  const edits = await layerEdits(page);
  expect(edits).toHaveLength(1);
  expect(edits[0].args.input.operations).toEqual([
    {
      op: "set_styles",
      layerId: "card",
      styles: { transform: "rotate(45deg)" },
    },
  ]);
  await expect(rotate).toHaveValue("45deg");

  // Clearing the field removes the rotation again.
  await rotate.fill("");
  await rotate.press("Enter");
  await expect.poll(() => styleOf(page, "card")).not.toContain("transform");
  await expect(rotate).toHaveValue("0deg");
  const cleared = await layerEdits(page);
  expect(cleared[cleared.length - 1].args.input.operations).toEqual([
    {
      op: "set_styles",
      layerId: "card",
      styles: { transform: null },
    },
  ]);
});

test("requires a local WOFF2 import before non-bundled font families can be applied", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "title");
  await openInspector(page);

  const fontSelect = page.locator('select[aria-label="Font family"]');
  await expect(fontSelect).toBeVisible();
  const inter = fontSelect.locator('option[value="Inter"]');
  await expect(inter).toHaveAttribute("disabled", "");
  await expect(inter).toHaveText("Inter · import WOFF2");
  const geist = fontSelect.locator('option[value="Geist"]');
  await expect(geist).not.toHaveAttribute("disabled", "");

  // A bundled family applies normally.
  await fontSelect.selectOption("Georgia");
  await expect.poll(() => styleOf(page, "title")).toContain("Georgia");

  // Even if the disabled option is force-selected, the inspector refuses to
  // apply a non-bundled family that has no local WOFF2 import.
  await page.evaluate(() => {
    const select = document.querySelector(
      'select[aria-label="Font family"]',
    ) as HTMLSelectElement;
    const option = select.querySelector(
      'option[value="Inter"]',
    ) as HTMLOptionElement;
    option.disabled = false;
    select.value = "Inter";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(150);
  const style = await styleOf(page, "title");
  expect(style).toContain("Georgia");
  expect(style).not.toContain("Inter");
});

test("edits text formatting, stroke placement, blending, rotation and sizing from the inspector", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "title");
  await openInspector(page);

  // Letter case buttons toggle text-transform.
  await page.locator('[data-inspector-button="case-uppercase"]').click();
  await expect.poll(() => styleOf(page, "title")).toContain("text-transform: uppercase");
  await expect(page.locator('[data-inspector-button="case-uppercase"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator('[data-inspector-button="case-none"]').click();
  await expect.poll(() => styleOf(page, "title")).not.toContain("text-transform");

  // Wrap maps No wrapping / Pretty / Balanced onto text-wrap.
  const wrap = page.locator('select[aria-label="Text wrap"]');
  await wrap.selectOption("none");
  await expect.poll(() => styleOf(page, "title")).toContain("text-wrap: nowrap");
  await wrap.selectOption("pretty");
  await expect.poll(() => styleOf(page, "title")).toContain("text-wrap: pretty");
  await wrap.selectOption("normal");
  await expect.poll(() => styleOf(page, "title")).not.toContain("text-wrap");

  // Keep words whole writes word-break: keep-all.
  const keepWords = page.locator('[data-inspector-checkbox="keep-words"]');
  await keepWords.click();
  await expect.poll(() => styleOf(page, "title")).toContain("word-break: keep-all");
  await expect(keepWords).toHaveAttribute("aria-checked", "true");

  // Truncate with an ellipsis clamps lines; Max lines edits the clamp.
  const truncate = page.locator('[data-inspector-checkbox="text-truncate"]');
  const maxLines = page.locator('[data-inspector-numeric="-webkit-line-clamp"] input');
  await expect(maxLines).toBeDisabled();
  await truncate.click();
  await expect.poll(() => styleOf(page, "title")).toContain("display: -webkit-box");
  await expect.poll(() => styleOf(page, "title")).toContain("-webkit-line-clamp: 1");
  await expect(maxLines).toBeEnabled();
  await maxLines.fill("3");
  await maxLines.press("Enter");
  await expect.poll(() => styleOf(page, "title")).toContain("-webkit-line-clamp: 3");
  await truncate.click();
  await expect.poll(() => styleOf(page, "title")).not.toContain("-webkit-line-clamp");

  // Text stroke starts dimmed and adds a default stroke on header click.
  const strokeSection = page.locator('[data-inspector-section="text-stroke"]');
  await expect(strokeSection).toHaveAttribute("data-inspector-dimmed", "");
  await strokeSection.locator("button").first().click();
  await expect.poll(() => styleOf(page, "title")).toContain("-webkit-text-stroke-width: 1px");
  const placement = page.locator('select[aria-label="Text stroke placement"]');
  await placement.selectOption("below");
  await expect.poll(() => styleOf(page, "title")).toContain("paint-order: stroke fill");
  await placement.selectOption("above");
  await expect.poll(() => styleOf(page, "title")).not.toContain("paint-order");

  // Fill blend writes background-blend-mode.
  await page.locator('select[aria-label="Fill blend mode"]').selectOption("multiply");
  await expect.poll(() => styleOf(page, "title")).toContain("background-blend-mode: multiply");

  await selectLayer(page, "card");

  // Rotate 90° rotates clockwise; Alt rotates counterclockwise.
  const rotate90 = page.locator('[data-inspector-button="rotate-90"]');
  await rotate90.click();
  await expect.poll(() => styleOf(page, "card")).toContain("transform: rotate(90deg)");
  await rotate90.click();
  await expect.poll(() => styleOf(page, "card")).toContain("transform: rotate(180deg)");
  await rotate90.click({ modifiers: ["Alt"] });
  await expect.poll(() => styleOf(page, "card")).toContain("transform: rotate(90deg)");
  await rotate90.click({ modifiers: ["Alt"] });
  await expect.poll(() => styleOf(page, "card")).not.toContain("transform");

  // Relative sizing converts the rendered size to a percentage of the frame.
  const widthMode = page.locator('select[aria-label="Width mode"]');
  await widthMode.selectOption("relative");
  await expect.poll(() => styleOf(page, "card")).toMatch(/width: \d+(\.\d+)?%/);
  await expect(widthMode).toHaveValue("relative");
  await widthMode.selectOption("fixed");
  await expect.poll(() => styleOf(page, "card")).not.toMatch(/width: \d+(\.\d+)?%/);

  // Other styles lists declarations without dedicated controls and removes them.
  const otherStyle = page.locator('[data-inspector-other-style="z-index"]');
  await expect(otherStyle).toContainText("z-index: 1");
  await page.locator('[data-inspector-button="remove-style-z-index"]').click();
  await expect.poll(() => styleOf(page, "card")).not.toContain("z-index");
  await expect(page.locator('[data-inspector-section="other-styles"]')).toHaveCount(0);
});

test("edits absolute constraints, absolute position and clipping from the inspector", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "card");
  await openInspector(page);

  const horizontal = page.locator('select[aria-label="Horizontal constraint"]');
  const vertical = page.locator('select[aria-label="Vertical constraint"]');
  await expect(horizontal).toHaveValue("start");
  await expect(vertical).toHaveValue("start");
  await expect(page.locator("[data-inspector-pins] option")).toHaveText([
    "Left",
    "Right",
    "Left and right",
    "Centre",
    "Top",
    "Bottom",
    "Top and bottom",
    "Centre",
  ]);

  // Pin right: left is cleared and right becomes 60px (240 - 20 - 160).
  await horizontal.selectOption("end");
  await expect.poll(() => styleOf(page, "card")).toContain("right: 60px");
  expect(await styleOf(page, "card")).not.toContain("left:");
  await expect(horizontal).toHaveValue("end");

  // Typing X keeps the right pin: moving from 20 to 30 reduces right to 50.
  const xInput = page.locator('[data-inspector-numeric="left"] input');
  await expect(xInput).toHaveValue("20px");
  await xInput.fill("30");
  await xInput.press("Enter");
  await expect.poll(() => styleOf(page, "card")).toContain("right: 50px");
  expect(await styleOf(page, "card")).not.toContain("left:");

  // Stretch writes both insets and clears the width.
  await horizontal.selectOption("stretch");
  await expect.poll(() => styleOf(page, "card")).toContain("left: 30px");
  expect(await styleOf(page, "card")).toContain("right: 50px");
  expect(await styleOf(page, "card")).not.toContain("width:");

  // Centre writes calc(50% ± Npx) and restores the size it had while stretched.
  await horizontal.selectOption("center");
  await expect.poll(() => styleOf(page, "card")).toContain("left: calc(50% - 90px)");
  expect(await styleOf(page, "card")).toContain("width: 160px");
  expect(await styleOf(page, "card")).not.toContain("right:");

  // Vertical stretch writes both insets and clears the height.
  await vertical.selectOption("stretch");
  await expect.poll(() => styleOf(page, "card")).toContain("bottom: 80px");
  expect(await styleOf(page, "card")).not.toContain("height:");

  // Clip content toggles overflow: hidden.
  const clip = page.locator('[data-inspector-checkbox="clip-content"]');
  await expect(clip).toHaveAttribute("aria-checked", "false");
  await clip.click();
  await expect.poll(() => styleOf(page, "card")).toContain("overflow: hidden");
  await expect(clip).toHaveAttribute("aria-checked", "true");
  await clip.click();
  await expect.poll(() => styleOf(page, "card")).not.toContain("overflow");

  // A non-absolute child gets absolute placement relative to its positioned parent.
  await selectLayer(page, "title");
  const absolute = page.locator('[data-inspector-checkbox="absolute-position"]');
  await expect(absolute).toHaveAttribute("aria-checked", "false");
  await absolute.click();
  await expect.poll(() => styleOf(page, "title")).toContain("position: absolute");
  expect(await styleOf(page, "title")).toContain("left: 8px");
  expect(await styleOf(page, "title")).toContain("top: 8px");
  await expect(absolute).toHaveAttribute("aria-checked", "true");
});

test("shows a line gap field for a wrapping flex container", async ({ page }) => {
  await openEditor(page);
  await selectFrame(page);
  await selectLayer(page, "card");
  await openInspector(page);

  await page.locator('select[aria-label="Display"]').selectOption("flex");
  await expect.poll(() => styleOf(page, "card")).toContain("display: flex");
  await expect(page.locator('[data-inspector-numeric="row-gap"]')).toHaveCount(0);
  await page.locator('select[aria-label="Flex wrap"]').selectOption("wrap");
  await expect.poll(() => styleOf(page, "card")).toContain("flex-wrap: wrap");

  const lineGap = page.locator('[data-inspector-numeric="row-gap"] input');
  await expect(lineGap).toBeVisible();
  await lineGap.fill("6");
  await lineGap.press("Enter");
  await expect.poll(() => styleOf(page, "card")).toContain("row-gap: 6px");
});
