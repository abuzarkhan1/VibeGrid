import { expect, test, type Page } from "@playwright/test";

async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-gestures.html");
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
  await settle(page);
}

async function frameBox(page: Page, id = "frame-1") {
  const box = await page.locator(`[data-canvas-frame-view="${id}"]`).boundingBox();
  if (!box) throw new Error(`frame ${id} has no box`);
  return box;
}

async function commits(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __canvasCommits?: number }).__canvasCommits ?? 0,
  );
}

async function dragMouse(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 8,
  onMidDrag?: () => Promise<void>,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * index) / steps,
      from.y + ((to.y - from.y) * index) / steps,
    );
    if (index === Math.floor(steps / 2) && onMidDrag) await onMidDrag();
  }
  await page.mouse.up();
}

test("drags a frame without React commits per pointer move", async ({ page }) => {
  await openEditor(page);
  const box = await frameBox(page);
  const start = { x: box.x + box.width - 15, y: box.y + box.height - 15 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await expect(page.locator('[data-canvas-frame-selected=""]')).toHaveCount(1);
  await settle(page);
  const beforeMoves = await commits(page);
  for (let index = 1; index <= 10; index += 1) {
    await page.mouse.move(start.x + index * 8, start.y + index * 5);
  }
  const duringMoves = await commits(page);
  expect(duringMoves).toBe(beforeMoves);
  const liveTransform = await page
    .locator('[data-canvas-frame-view="frame-1"]')
    .evaluate((element) => (element as HTMLElement).style.transform);
  expect(liveTransform).toContain("translate(");
  await page.mouse.up();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const work = (window as unknown as { __canvasWork: any }).__canvasWork;
        return work.pages[0].frames[0];
      }),
    )
    .toMatchObject({ x: 120, y: 90 });
  const calls = await page.evaluate(
    () => (window as unknown as { __canvasCalls: Array<{ cmd: string }> }).__canvasCalls,
  );
  expect(calls.some((call) => call.cmd === "canvas_layout")).toBe(true);
  expect(await commits(page)).toBeGreaterThan(beforeMoves);
});

test("resizes a frame from its southeast handle without commits while dragging", async ({
  page,
}) => {
  await openEditor(page);
  const box = await frameBox(page);
  await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  const handle = page.locator(
    '[data-canvas-handle="se"][data-canvas-handle-frame="frame-1"]',
  );
  await expect(handle).toBeVisible();
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("missing resize handle");
  const from = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const beforeMoves = await commits(page);
  for (let index = 1; index <= 6; index += 1) {
    await page.mouse.move(from.x + index * 10, from.y + index * 7);
  }
  expect(await commits(page)).toBe(beforeMoves);
  const content = page.locator('[data-canvas-frame-view="frame-1"] [data-vc-frame]');
  await expect(content).toHaveCSS("width", "300px");
  await expect(content).toHaveCSS("height", "222px");
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
          .frames[0];
        return { width: frame.width, height: frame.height };
      }),
    )
    .toEqual({ width: 300, height: 222 });
});

test("draws a rectangle layer and creates a frame with the drawing tools", async ({
  page,
}) => {
  await openEditor(page);
  await page.locator('[data-canvas-tool="rect"]').click();
  const box = await frameBox(page);
  await dragMouse(
    page,
    { x: box.x + 40, y: box.y + 120 },
    { x: box.x + 120, y: box.y + 160 },
    6,
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
          .frames[0];
        return frame.layers.nodes.length;
      }),
    )
    .toBe(6);
  await expect(page.locator("[data-canvas-layer-box]")).toHaveCount(1);
  const editCall = await page.evaluate(() => {
    const calls = (
      window as unknown as {
        __canvasCalls: Array<{ cmd: string; args: { input?: { operations?: unknown[] } } }>;
      }
    ).__canvasCalls;
    return calls.find((call) => call.cmd === "canvas_edit_layers")?.args.input
      ?.operations?.[0];
  });
  expect(editCall).toMatchObject({ op: "insert_layers" });

  await page.locator('[data-canvas-tool="frame"]').click();
  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  await dragMouse(
    page,
    { x: viewport.x + 60, y: viewport.y + 320 },
    { x: viewport.x + 260, y: viewport.y + 440 },
    6,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].frames.length,
      ),
    )
    .toBe(3);
  const putCall = await page.evaluate(() => {
    const calls = (
      window as unknown as { __canvasCalls: Array<{ cmd: string }> }
    ).__canvasCalls;
    return calls.some((call) => call.cmd === "canvas_put_frame");
  });
  expect(putCall).toBe(true);
});

test("rotates a layer with the rotation handle without commits while dragging", async ({
  page,
}) => {
  await openEditor(page);
  const box = await frameBox(page);
  await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  await page.locator('[data-canvas-layer-row="card"]').click();

  const handle = page.locator(
    '[data-canvas-handle="rotate"][data-canvas-handle-layer="card"]',
  );
  await expect(handle).toBeVisible();
  const layerBox = await page.locator('[data-canvas-layer-box="card"]').boundingBox();
  const handleBox = await handle.boundingBox();
  if (!layerBox || !handleBox) throw new Error("missing rotation geometry");
  const center = {
    x: layerBox.x + layerBox.width / 2,
    y: layerBox.y + layerBox.height / 2,
  };
  const from = {
    x: handleBox.x + handleBox.width / 2,
    y: handleBox.y + handleBox.height / 2,
  };
  const radius = Math.hypot(from.x - center.x, from.y - center.y);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const beforeMoves = await commits(page);
  await page.keyboard.down("Shift");
  for (let index = 1; index <= 8; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI / 2) * (index / 8);
    await page.mouse.move(
      center.x + radius * Math.cos(angle),
      center.y + radius * Math.sin(angle),
    );
  }
  expect(await commits(page)).toBe(beforeMoves);
  const liveStyle = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-canvas-frame-shadow="frame-1"]',
    ) as HTMLElement | null;
    const element = host?.shadowRoot?.querySelector(
      '[data-vc-layer="card"]',
    ) as HTMLElement | null;
    return element?.getAttribute("style") ?? "";
  });
  expect(liveStyle).toContain("rotate(90deg)");
  await page.mouse.up();
  await page.keyboard.up("Shift");

  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
          .frames[0];
        const node = frame.layers.nodes.find((entry: any) => entry.id === "card");
        return node?.attributes?.style ?? "";
      }),
    )
    .toContain("transform: rotate(90deg)");
  const editCall = await page.evaluate(() => {
    const calls = (
      window as unknown as {
        __canvasCalls: Array<{ cmd: string; args: { input?: { operations?: unknown[] } } }>;
      }
    ).__canvasCalls;
    return calls.find((call) => call.cmd === "canvas_edit_layers")?.args.input
      ?.operations?.[0];
  });
  expect(editCall).toEqual({
    op: "set_styles",
    layerId: "card",
    styles: { transform: "rotate(90deg)" },
  });
  await expect(page.locator('[data-canvas-layer-box="card"]')).toHaveAttribute(
    "style",
    /rotate\(90deg\)/,
  );
});

test("marquee selects every frame it touches", async ({ page }) => {
  await openEditor(page);
  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  const first = await frameBox(page);
  const second = await frameBox(page, "frame-2");
  await dragMouse(
    page,
    { x: first.x - 20, y: first.y - 20 },
    { x: second.x + second.width + 20, y: first.y + first.height + 20 },
    8,
  );
  await expect(page.locator("[data-canvas-frame-selected]")).toHaveCount(2);
  await page.mouse.click(viewport.x + viewport.width - 40, viewport.y + 400);
  await expect(page.locator("[data-canvas-frame-selected]")).toHaveCount(0);
});

async function cardStyle(page: Page): Promise<string> {
  return page.evaluate(() => {
    const frame = (window as unknown as { __canvasWork: any }).__canvasWork
      .pages[0].frames[0];
    const node = frame.layers.nodes.find((entry: any) => entry.id === "card");
    return node?.attributes?.style ?? "";
  });
}

test("drags flex padding and gap handles on the canvas", async ({ page }) => {
  await openEditor(page);
  const box = await frameBox(page);
  await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  await page.locator('[data-canvas-layer-row="card"]').click();
  if ((await page.locator("[data-canvas-inspector]").count()) === 0) {
    await page.locator("[data-canvas-inspector-toggle]").click();
  }
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
  await page.locator('select[aria-label="Display"]').selectOption("flex");
  await expect(page.locator("[data-canvas-spacing]")).toHaveCount(5);
  await expect(page.locator('[data-canvas-spacing="gap"]')).toBeVisible();

  const gap = page.locator('[data-canvas-spacing="gap"]');
  const gapBox = await gap.boundingBox();
  if (!gapBox) throw new Error("missing gap handle");
  const gapFrom = {
    x: gapBox.x + gapBox.width / 2,
    y: gapBox.y + gapBox.height / 2,
  };
  await page.mouse.move(gapFrom.x, gapFrom.y);
  await page.mouse.down();
  const beforeMoves = await commits(page);
  await page.mouse.move(gapFrom.x + 10, gapFrom.y, { steps: 4 });
  expect(await commits(page)).toBe(beforeMoves);
  const liveStyle = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-canvas-frame-shadow="frame-1"]',
    ) as HTMLElement | null;
    return (
      host?.shadowRoot
        ?.querySelector('[data-vc-layer="card"]')
        ?.getAttribute("style") ?? ""
    );
  });
  expect(liveStyle).toContain("column-gap: 10px");
  await page.mouse.up();
  await expect.poll(() => cardStyle(page)).toContain("column-gap: 10px");

  const pad = page.locator('[data-canvas-spacing="padding-left"]');
  const padBox = await pad.boundingBox();
  if (!padBox) throw new Error("missing padding handle");
  const padFrom = {
    x: padBox.x + padBox.width / 2,
    y: padBox.y + padBox.height / 2,
  };
  await page.mouse.move(padFrom.x, padFrom.y);
  await page.mouse.down();
  await page.mouse.move(padFrom.x - 4, padFrom.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => cardStyle(page)).toContain("padding-left: 4px");
  expect(await cardStyle(page)).toContain("padding-top: 8px");
  expect(await cardStyle(page)).not.toContain("padding: 8px");
});

test("double-clicking a resize handle fits or fills the layer", async ({ page }) => {
  await openEditor(page);
  const box = await frameBox(page);
  await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  await page.locator('[data-canvas-layer-row="card"]').click();

  const east = page.locator(
    '[data-canvas-handle="e"][data-canvas-handle-layer="card"]',
  );
  await expect(east).toBeVisible();
  const eastBox = await east.boundingBox();
  if (!eastBox) throw new Error("missing east handle");
  await page.mouse.dblclick(
    eastBox.x + eastBox.width / 2,
    eastBox.y + eastBox.height / 2,
  );
  await expect.poll(() => cardStyle(page)).toContain("width: fit-content");
  expect(await cardStyle(page)).not.toContain("height: fit-content");

  const se = page.locator(
    '[data-canvas-handle="se"][data-canvas-handle-layer="card"]',
  );
  const seBox = await se.boundingBox();
  if (!seBox) throw new Error("missing corner handle");
  await page.keyboard.down("Alt");
  await page.mouse.dblclick(
    seBox.x + seBox.width / 2,
    seBox.y + seBox.height / 2,
  );
  await page.keyboard.up("Alt");
  await expect.poll(() => cardStyle(page)).toContain("width: 100%");
  expect(await cardStyle(page)).toContain("height: 100%");
});

test("Alt-hover measures distances to the hovered layer", async ({ page }) => {
  await openEditor(page);
  const box = await frameBox(page);
  await page.mouse.click(box.x + box.width - 15, box.y + box.height - 15);
  await page.locator('[data-canvas-layer-row="card"]').click();
  await expect(page.locator('[data-canvas-layer-box="card"]')).toBeVisible();

  const title = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-canvas-frame-shadow="frame-1"]',
    ) as HTMLElement | null;
    const element = host?.shadowRoot?.querySelector('[data-vc-layer="title"]');
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  if (!title) throw new Error("missing title element");
  await page.mouse.move(title.x, title.y);
  await expect(page.locator('[data-canvas-hover-box="title"]')).toBeVisible();

  await page.keyboard.down("Alt");
  await expect(page.locator("[data-canvas-measure-line]")).not.toHaveCount(0);
  const chips = await page.locator("[data-canvas-measure-chip]").allTextContents();
  expect(chips).toContain("8");
  await page.keyboard.up("Alt");
  await expect(page.locator("[data-canvas-measure-line]")).toHaveCount(0);
});

test("keeps the design visible behind the tools in the Signature theme", async ({
  page,
}) => {
  await openEditor(page);
  await page.evaluate(() => {
    document.documentElement.dataset.design = "signature";
  });
  await expect(page.locator("[data-canvas-toolbar]")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
});
