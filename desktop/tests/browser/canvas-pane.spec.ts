import { expect, test } from "@playwright/test";

interface PaneWindow {
  __canvasPwned?: boolean;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/canvas-pane.html");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector(
          '[data-canvas-frame-host="frame-1"]',
        );
        if (!host?.shadowRoot) return false;
        const inner = host.parentElement?.getBoundingClientRect();
        return Boolean(inner && inner.width > 10 && inner.height > 10);
      }),
    )
    .toBe(true);
});

test("renders a fixture work read-only in CanvasPane", async ({ page }) => {
  const result = await page.evaluate(() => {
    const pane = document.querySelector("[data-canvas-pane]") as HTMLElement;
    const title = (
      pane.querySelector('input[aria-label="Canvas title"]') as HTMLInputElement
    ).value;
    const host = document.querySelector(
      '[data-canvas-frame-host="frame-1"]',
    ) as HTMLElement;
    const shadow = host.shadowRoot!;
    const frameEl = shadow.querySelector("[data-vc-frame]") as HTMLElement;
    const content = frameEl.firstElementChild as HTMLElement;
    return {
      workId: pane.getAttribute("data-canvas-work-id"),
      title,
      cards: document.querySelectorAll("[data-canvas-frame-card]").length,
      shadowMode: shadow.mode,
      frameSize: [frameEl.style.width, frameEl.style.height],
      headingText: shadow.querySelector("h1")?.textContent ?? null,
      contentBackground: getComputedStyle(content).backgroundColor,
      contentColor: getComputedStyle(content).color,
      pwned: (window as unknown as PaneWindow).__canvasPwned ?? false,
    };
  });
  expect(result.workId).toBe("work-fixture");
  expect(result.title).toBe("Fixture Work");
  expect(result.cards).toBe(2);
  expect(result.shadowMode).toBe("open");
  expect(result.frameSize).toEqual(["320px", "200px"]);
  expect(result.headingText).toBe("Fixture frame");
  expect(result.contentBackground).toBe("rgb(16, 32, 48)");
  expect(result.contentColor).toBe("rgb(240, 240, 240)");
  expect(result.pwned).toBe(false);
});

test("switches pages and shows the empty state", async ({ page }) => {
  await page.getByRole("tab", { name: "Empty page" }).click();
  await expect(page.getByText("No frames yet")).toBeVisible();
  await expect(page.locator("[data-canvas-frame-card]")).toHaveCount(0);
  await page.getByRole("tab", { name: "Page 1" }).click();
  await expect(page.locator("[data-canvas-frame-card]")).toHaveCount(2);
});
