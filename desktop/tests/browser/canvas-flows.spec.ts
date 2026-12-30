import { expect, test } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/canvas-editor-keys.html");
  await expect(
    page.locator('[data-canvas-frame-view="frame-1"]'),
  ).toBeVisible();
  await page.locator("[data-canvas-viewport]").focus();
});
test("reviews states, follows retry and adds a separately undoable frame", async ({
  page,
}) => {
  await page.keyboard.press("Shift+s");
  const dialog = page.getByRole("dialog", { name: "States & flows" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("group", { name: "Screen states" }).getByRole("button"),
  ).toHaveCount(9);
  await dialog.getByRole("button", { name: "Request data → Loading" }).click();
  await dialog.getByRole("button", { name: "Request failed → Error" }).click();
  await dialog.getByRole("button", { name: "Retry → Loading" }).click();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Error", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Add to canvas" }).click();
  await expect(dialog).toBeHidden();
  const count = () =>
    page.evaluate(() => (window as any).__canvasWork.pages[0].frames.length);
  await expect.poll(count).toBe(3);
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+z");
  await expect.poll(count).toBe(2);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(count).toBe(3);
  await page.getByRole("button", { name: "States & flows" }).click();
  await expect(
    dialog.getByRole("button", { name: "Show on canvas" }),
  ).toBeVisible();
});
test("finds undo from the keyboard and toggles the grid", async ({ page }) => {
  await page.keyboard.press("Shift+g");
  await expect(page.locator("[data-canvas-dot-grid]")).toHaveCount(0);
  await page.keyboard.press("Shift+/");
  const search = page.getByRole("searchbox", { name: "Search shortcuts" });
  await expect(search).toBeFocused();
  await page.keyboard.type("undo");
  await expect(
    page
      .locator("[data-canvas-shortcuts-dialog]")
      .getByText("Undo", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
});
test("progressively reveals a written frame and skips motion on request", async ({
  page,
}) => {
  const write = () =>
    page.evaluate(async () => {
      const path = "/src/features/canvas/model/canvasActivity.ts";
      const { recordCanvasActivity } = await import(path);
      recordCanvasActivity({
        workId: "work-fixture",
        pageId: "page-1",
        threadId: "agent",
        frameIds: ["frame-1"],
        kind: "write",
        frameRevision: 1,
      });
    });
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    const held: Animation[] = [];
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      animation.pause();
      held.push(animation);
      return animation;
    };
    (window as any).__releaseReveal = () => {
      Element.prototype.animate = animate;
      for (const animation of held) animation.play();
    };
  });
  await write();
  const tip = page.locator("[data-canvas-agent-cursor]");
  await expect(tip).toHaveCount(1);
  const status = page.locator("[data-canvas-render-status]");
  await expect(status).toContainText("Drawing screen");
  await expect(status).toContainText("Landing");
  await expect(
    page.locator('[data-canvas-frame-view="frame-1"]'),
  ).not.toHaveCSS("clip-path", "none");
  await page.evaluate(() => (window as any).__releaseReveal());
  await expect(tip).toHaveCount(0);
  await expect(status).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await write();
  await expect(tip).toHaveCount(0);
});

test("adds all missing states in a single history entry", async ({ page }) => {
  await page.getByRole("button", { name: "States & flows" }).click();
  await page.getByRole("button", { name: "Add missing states (8)" }).click();
  const count = () =>
    page.evaluate(() => (window as any).__canvasWork.pages[0].frames.length);
  await expect.poll(count).toBe(10);
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+z");
  await expect.poll(count).toBe(2);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(count).toBe(10);
});

test("shows a pending revision until the agent cancels, including with motion off", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const notify = async (ended: boolean) =>
    page.evaluate(async (ended) => {
      const path = "/src/features/canvas/model/canvasActivity.ts";
      const { recordCanvasActivity } = await import(path);
      recordCanvasActivity({
        workId: "work-fixture",
        pageId: "page-1",
        threadId: "agent",
        frameIds: ["frame-1"],
        kind: "write",
        frameRevision: 2,
        ended,
      });
    }, ended);
  const status = page.locator("[data-canvas-render-status]");
  await notify(false);
  await expect(status).toContainText("Loading layers");
  await expect(page.locator("[data-canvas-agent-cursor]")).toHaveCount(0);
  await notify(true);
  await expect(status).toHaveCount(0);
});

test("keeps the right screen visible while two render requests finish independently", async ({
  page,
}) => {
  await page.evaluate(async () => {
    const path = "/src/features/canvas/export/canvasRenderChannel.ts";
    const { handleCanvasRenderRequest } = await import(path);
    for (const id of ["1", "2"]) {
      void handleCanvasRenderRequest(
        {
          workId: "work-fixture",
          pageId: "page-1",
          frameId: "frame-" + id,
          requestId: id,
          measure: true,
          maxSide: 1024,
        },
        () =>
          new Promise((resolve) => {
            (window as any)["release" + id] = () => resolve(true);
          }),
      );
    }
  });
  const status = page.locator("[data-canvas-render-status]");
  await expect(status).toContainText("Sending measurements");
  await expect(status).toContainText("Landing");
  await expect(status).toContainText("Second");
  await page.waitForFunction(
    () => !!(window as any).release1 && !!(window as any).release2,
  );
  await page.evaluate(() => (window as any).release1());
  await expect(status).not.toContainText("Landing");
  await expect(status).toContainText("Second");
  await page.evaluate(() => (window as any).release2());
  await expect(status).toHaveCount(0);
});

test("shows image counts until pending assets settle", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/slow-image-*", async (route) => {
    await pending;
    await route.abort();
  });
  await page.evaluate(async () => {
    const path = "/src/features/canvas/model/canvasRenderProgress.ts";
    const { trackFrameImages } = await import(path);
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    for (const n of [1, 2]) {
      const img = new Image();
      img.src = "/slow-image-" + n;
      shadow.append(img);
    }
    trackFrameImages(host, {
      requestId: "images",
      workId: "work-fixture",
      pageId: "page-1",
      frameId: "frame-1",
    });
    (window as any).firstAsset = shadow.firstChild;
  });
  const status = page.locator("[data-canvas-render-status]");
  await expect(status).toContainText("Loading images · 0/2");
  await page.evaluate(() => {
    (window as any).firstAsset.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  });
  await expect(status).toContainText("Loading images · 1/2");
  release();
  await expect(status).toHaveCount(0);
});

test("a failed preview clears without leaving a busy indicator", async ({
  page,
}) => {
  await page.evaluate(async () => {
    const path = "/src/features/canvas/export/canvasRenderChannel.ts";
    const { handleCanvasRenderRequest } = await import(path);
    await handleCanvasRenderRequest(
      {
        workId: "work-fixture",
        pageId: "page-1",
        frameId: "frame-1",
        requestId: "missing-layer",
        layerId: "missing",
        maxSide: 1024,
      },
      async () => true,
    );
  });
  const status = page.locator("[data-canvas-render-status]");
  await expect(status).toContainText("Preview failed");
  await expect(status.locator("svg")).toHaveCount(0);
  await expect(status).toHaveCount(0, { timeout: 6000 });
});
