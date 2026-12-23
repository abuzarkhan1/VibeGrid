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

test("renders zero-gradient SVG dot grid, live wheel zoom readout, and Hand pan tool", async ({
  page,
}) => {
  await openEditor(page);

  const dotGrid = page.locator("[data-canvas-dot-grid]");
  await expect(dotGrid).toBeVisible();

  const gradientCount = await page.evaluate(() => {
    const editor = document.querySelector("[data-canvas-editor]");
    if (!editor) return -1;
    let count = 0;
    for (const el of [editor, ...editor.querySelectorAll("*")]) {
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg.includes("gradient(")) count += 1;
    }
    return count;
  });
  expect(gradientCount).toBe(0);

  const initialPatternStep = await page.evaluate(() => {
    const pattern = document.querySelector("[data-canvas-dot-grid] pattern");
    return Number(pattern?.getAttribute("width") ?? "0");
  });
  expect(initialPatternStep).toBeCloseTo(24, 1);

  const viewport = await page.locator("[data-canvas-viewport]").boundingBox();
  if (!viewport) throw new Error("missing viewport");
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");

  const zoomField = page.locator("[data-canvas-zoom-field]");
  await expect
    .poll(async () => {
      const value = await zoomField.inputValue();
      return Number.parseInt(value, 10);
    })
    .toBeGreaterThan(105);

  const zoomedPatternStep = await page.evaluate(() => {
    const pattern = document.querySelector("[data-canvas-dot-grid] pattern");
    return Number(pattern?.getAttribute("width") ?? "0");
  });
  expect(zoomedPatternStep).toBeGreaterThan(initialPatternStep);

  await page.locator("[data-canvas-grid-toggle]").click();
  await expect(dotGrid).toHaveCount(0);
  await page.locator("[data-canvas-grid-toggle]").click();
  await expect(dotGrid).toBeVisible();

  const hand = page.locator('[data-canvas-tool="hand"]');
  await hand.click();
  await expect(hand).toHaveAttribute("aria-pressed", "true");
  const beforePan = await page.evaluate(
    () =>
      (document.querySelector("[data-canvas-world]") as HTMLElement | null)?.style.transform ?? "",
  );
  await page.mouse.move(viewport.x + 120, viewport.y + 120);
  await page.mouse.down();
  await expect(page.locator("[data-canvas-viewport]")).toHaveAttribute("data-canvas-panning", "");
  await page.mouse.move(viewport.x + 200, viewport.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("[data-canvas-viewport]")).not.toHaveAttribute(
    "data-canvas-panning",
    "",
  );
  const afterPan = await page.evaluate(
    () =>
      (document.querySelector("[data-canvas-world]") as HTMLElement | null)?.style.transform ?? "",
  );
  expect(afterPan).not.toBe(beforePan);
});

test("creates preset frames, opens shortcuts dialog, and shows readable inputs and resize cursors", async ({
  page,
}) => {
  await openEditor(page);

  await page.locator("[data-canvas-frame-presets-toggle]").click();
  await expect(page.locator("[data-canvas-frame-presets-menu]")).toBeVisible();
  await page.locator('[data-canvas-frame-preset="mobile"]').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].frames.length,
      ),
    )
    .toBe(3);

  const created = await page.evaluate(() => {
    const frames = (window as unknown as { __canvasWork: any }).__canvasWork.pages[0].frames;
    return frames[frames.length - 1];
  });
  expect(created).toMatchObject({ title: "Mobile", width: 390, height: 844 });

  const cursors = await page.evaluate(() => {
    const handles = Array.from(document.querySelectorAll("[data-canvas-handle]"));
    return Object.fromEntries(
      handles.map((el) => [el.getAttribute("data-canvas-handle"), getComputedStyle(el).cursor]),
    );
  });
  expect(cursors.n).toBe("ns-resize");
  expect(cursors.e).toBe("ew-resize");
  expect(cursors.ne).toBe("nesw-resize");
  expect(cursors.se).toBe("nwse-resize");

  await page.locator("[data-canvas-shortcuts-toggle]").click();
  await expect(page.locator("[data-canvas-shortcuts-dialog]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-canvas-shortcuts-dialog]")).toHaveCount(0);

  await page.locator(`[data-canvas-frame-label="${created.id}"]`).dblclick();
  const renameInput = page.locator(`[data-canvas-frame-rename-input="${created.id}"]`);
  await expect(renameInput).toBeVisible();
  const colors = await renameInput.evaluate((el) => {
    const style = getComputedStyle(el);
    return { bg: style.backgroundColor, color: style.color };
  });
  expect(colors.bg).not.toBe(colors.color);
  await renameInput.press("Escape");
});

test("keeps controls reachable across split panes and switches panels without collisions", async ({
  page,
}) => {
  await openEditor(page);
  for (const width of [920, 740, 640, 380, 320]) {
    await page.setViewportSize({ width, height: 520 });
    await expect
      .poll(() =>
        page.locator("[data-canvas-toolbar] button").evaluateAll((buttons) =>
          buttons
            .filter((button) => {
              const rect = button.getBoundingClientRect();
              return !button.contains(
                document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
              );
            })
            .map((button) => button.getAttribute("aria-label")),
        ),
      )
      .toEqual([]);
  }
  await page.locator("[data-canvas-layers-toggle]").click();
  await expect(page.locator("[data-canvas-side-panel]")).toBeVisible();
  await page.locator("[data-canvas-inspector-toggle]").click();
  await expect(page.locator("[data-canvas-side-panel]")).toHaveCount(0);
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
  await expect(page.locator('[data-inspector-section="radius"]')).toHaveCount(0);
});

test("cancels a zoom draft and fits the selection above the floating docks", async ({ page }) => {
  await openEditor(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const field = page.locator("[data-canvas-zoom-field]");
  await field.fill("275");
  await field.press("Escape");
  await expect(field).toHaveValue("100%");
  const toggle = page.locator("[data-canvas-zoom-menu-toggle]");
  await toggle.click();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-canvas-zoom-preset="50"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await page.locator('[data-canvas-frame-label="frame-1"]').click();
  await toggle.click();
  await page.locator('[data-canvas-zoom-action="zoom-selection"]').click();
  await expect.poll(async () => parseInt(await field.inputValue(), 10)).toBeGreaterThan(100);
  const frame = await page.locator('[data-canvas-frame-view="frame-1"]').boundingBox();
  const dock = await page.locator("[data-canvas-navigation]").boundingBox();
  if (!frame || !dock) throw new Error("missing frame or dock");
  expect(frame.y + frame.height).toBeLessThan(dock.y);
});

test("preserves each cursor anchor during a burst of wheel events", async ({ page }) => {
  await openEditor(page);
  const expected = await page.locator("[data-canvas-viewport]").evaluate((viewport) => {
    const rect = viewport.getBoundingClientRect();
    // Start at the actual camera origin, including the toolbar clearance.
    const world = viewport.querySelector("[data-canvas-world]")!;
    const start = new DOMMatrix(getComputedStyle(world).transform);
    let x = start.e,
      y = start.f,
      zoom = start.a;
    for (const [px, py, dy] of [
      [85, 130, -120],
      [300, 250, -120],
      [120, 100, 120],
    ]) {
      const factor = Math.exp(-dy * 0.0018);
      x = px - (px - x) * factor;
      y = py - (py - y) * factor;
      zoom *= factor;
      viewport.dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          clientX: rect.x + px,
          clientY: rect.y + py,
          deltaY: dy,
          cancelable: true,
        }),
      );
    }
    return { x, y, zoom };
  });
  await expect
    .poll(() =>
      page.locator("[data-canvas-world]").evaluate((world, goal) => {
        const matrix = new DOMMatrix(getComputedStyle(world).transform);
        return Math.max(
          Math.abs(matrix.e - goal.x),
          Math.abs(matrix.f - goal.y),
          Math.abs(matrix.a - goal.zoom),
        );
      }, expected),
    )
    .toBeLessThan(0.01);
});

test("keeps frame names readable at low zoom and restores dimensions at actual size", async ({
  page,
}) => {
  await openEditor(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const field = page.locator("[data-canvas-zoom-field]");
  const size = page.locator('[data-canvas-frame-size="frame-1"]');
  await expect(size).toHaveCount(1);
  await field.fill("36");
  await field.press("Enter");
  await expect(size).not.toBeInViewport();
  await expect(page.locator('[data-canvas-frame-label="frame-1"]')).toBeInViewport();
  await field.fill("100");
  await field.press("Enter");
  await expect(size).toBeInViewport();
});

test("empty canvas presets create a frame clear of the toolbar", async ({ page }) => {
  await page.goto("/tests/browser/canvas-pages.html");
  await page.locator('[data-canvas-page-row="page-2"]').click();
  await page.locator('[data-canvas-empty-preset="mobile"]').click();
  await expect(page.locator("[data-canvas-empty-hint]")).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = document.querySelector("[data-canvas-frame-view]")?.getBoundingClientRect();
        const dock = document.querySelector("[data-canvas-navigation]")?.getBoundingClientRect();
        return Boolean(frame && dock && frame.bottom < dock.top && frame.top > 100);
      }),
    )
    .toBe(true);
});
