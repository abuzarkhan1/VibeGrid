import { expect, test, type Page } from "@playwright/test";

// Performance budgets for Design Canvas. Budgets are generous multiples of the
// measured numbers on a laptop so slow CI runners do not flake while real
// regressions (accidental O(n^2) work, commits per pointer move) still fail.

const LAYERS = 1000;
const WORKS = 100;

async function perfStart(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __perfStart?: number }).__perfStart ?? 0,
  );
}

async function commits(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasCommits?: number }).__canvasCommits ?? 0,
  );
}

test("renders, selects and drags a 1000-layer frame within budget", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/tests/browser/canvas-perf.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();

  // Paint: the shadow root holds the grid plus all 1000 cells.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const host = document.querySelector(
            '[data-canvas-frame-shadow="frame-1"]',
          ) as HTMLElement | null;
          return host?.shadowRoot?.querySelectorAll("[data-vc-layer]").length ?? 0;
        }),
      { timeout: 30_000 },
    )
    .toBe(LAYERS + 1);
  const mountMs = await page.evaluate(
    () => performance.now() - (window as unknown as { __perfStart: number }).__perfStart,
  );
  console.log(`canvas perf: 1000-layer mount ${Math.round(mountMs)}ms`);
  expect(mountMs).toBeLessThan(8000);

  // Layers panel: selecting the frame lists all 1000 rows.
  const panelStart = Date.now();
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  await expect(page.locator("[data-canvas-layer-row]")).toHaveCount(LAYERS + 1);
  const panelMs = Date.now() - panelStart;
  console.log(`canvas perf: 1000-row layers panel ${panelMs}ms`);
  expect(panelMs).toBeLessThan(5000);

  // Drag: pointer moves update the live transform without React commits.
  const box = await page
    .locator('[data-canvas-frame-view="frame-1"]')
    .boundingBox();
  if (!box) throw new Error("missing frame-1");
  const start = { x: box.x + 8, y: box.y + 120 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const beforeMoves = await commits(page);
  const dragStart = Date.now();
  for (let index = 1; index <= 20; index += 1) {
    await page.mouse.move(start.x + index * 6, start.y + index * 3);
  }
  const dragMs = Date.now() - dragStart;
  const duringMoves = await commits(page);
  console.log(`canvas perf: 20 drag moves ${dragMs}ms`);
  expect(duringMoves).toBe(beforeMoves);
  expect(dragMs).toBeLessThan(4000);

  const releaseStart = Date.now();
  await page.mouse.up();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const work = (window as unknown as { __canvasWork: any }).__canvasWork;
          return work.pages[0].frames[0].x;
        }),
      { timeout: 15_000 },
    )
    .toBe(40 + 20 * 6);
  const releaseMs = Date.now() - releaseStart;
  console.log(`canvas perf: drag commit ${releaseMs}ms`);
  expect(releaseMs).toBeLessThan(5000);
});

test("renders a library of 100 works within budget", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/tests/browser/canvas-perf-library.html");
  await expect(page.locator("[data-canvas-work-card]")).toHaveCount(WORKS, {
    timeout: 30_000,
  });
  const elapsed = await page.evaluate(
    () => performance.now() - (window as unknown as { __perfStart: number }).__perfStart,
  );
  console.log(`canvas perf: 100-work library ${Math.round(elapsed)}ms`);
  expect(elapsed).toBeLessThan(6000);
  expect(await perfStart(page)).toBeGreaterThan(0);
});

test("loads an 8 MiB work payload within budget", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/canvas-perf.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();

  const result = await page.evaluate(() => {
    const text = "lorem ipsum dolor sit amet ".repeat(340_000);
    const work = {
      version: 1,
      kind: "work",
      id: "work-large",
      title: "Large payload",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      pages: [
        {
          id: "page-1",
          title: "Page 1",
          viewport: { x: 0, y: 0, zoom: 1 },
          comments: [],
          frames: [
            {
              id: "frame-1",
              title: "Large",
              x: 0,
              y: 0,
              width: 1200,
              height: 800,
              revision: 1,
              layers: {
                roots: ["text"],
                nodes: [{ type: "text", id: "text", text }],
              },
            },
          ],
        },
      ],
    };
    const json = JSON.stringify(work);
    const started = performance.now();
    const parsed = JSON.parse(json);
    const parseMs = performance.now() - started;
    return {
      bytes: new TextEncoder().encode(json).length,
      parseMs,
      textLength: parsed.pages[0].frames[0].layers.nodes[0].text.length,
    };
  });
  console.log(
    `canvas perf: ${Math.round(result.bytes / 1024)} KiB work parse ${Math.round(result.parseMs)}ms`,
  );
  expect(result.bytes).toBeGreaterThan(8 * 1024 * 1024);
  expect(result.textLength).toBeGreaterThan(7_000_000);
  expect(result.parseMs).toBeLessThan(2000);
});
