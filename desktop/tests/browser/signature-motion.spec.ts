import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

async function open(page: Page, signature = true) {
  await page.goto("/tests/browser/workspace-performance.html");
  await expect(page.locator("[data-sidebar-panel]")).toBeVisible();
  await page.evaluate(async (on) => {
    const url = "/src/features/themes/library.ts";
    const library = await import(url);
    library.activate(on ? "signature" : null);
  }, signature);
}

async function record(page: Page, key: string) {
  await page.evaluate(() => {
    const heights: number[] = [];
    Object.assign(window, { dockHeights: heights, dockRecording: true });
    const sample = () => {
      const host = [
        ...document.querySelectorAll<HTMLElement>("[data-project-terminal-dock]"),
      ]
        .map((dock) => dock.parentElement!)
        .find((element) => getComputedStyle(element).display !== "none");
      heights.push(Math.round(host?.getBoundingClientRect().height ?? 0));
      if ((window as unknown as { dockRecording: boolean }).dockRecording)
        requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.keyboard.press(key);
  await page.waitForTimeout(600);
  const heights = await page.evaluate(() => {
    const state = window as unknown as {
      dockHeights: number[];
      dockRecording: boolean;
    };
    state.dockRecording = false;
    return state.dockHeights;
  });
  const full = Math.max(...heights);
  return {
    full,
    last: heights.at(-1)!,
    between: heights.filter((height) => height > 0 && height < full).length,
  };
}

const toggle =
  process.platform === "darwin" ? "Meta+j" : "Control+j";

test("the terminal slides open and closed", async ({ page }) => {
  await open(page);
  await record(page, toggle);
  const closed = await record(page, toggle);
  expect(closed.between).toBeGreaterThan(2);
  expect(closed.last).toBe(0);
  const opened = await record(page, toggle);
  expect(opened.between).toBeGreaterThan(2);
  expect(opened.last).toBe(opened.full);
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
});

test("a reversed terminal slide ends open and leaves no inline state", async ({
  page,
}) => {
  await open(page);
  await record(page, toggle);
  await page.keyboard.press(toggle);
  await page.waitForTimeout(60);
  await page.keyboard.press(toggle);
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
  const dock = page.locator("[data-project-terminal-dock]");
  await expect(dock).toBeVisible();
  expect(
    await dock.evaluate((element) => [
      element.style.height,
      element.style.width,
      element.parentElement!.style.display,
    ]),
  ).toEqual(["", "", ""]);
});

test("reduced motion opens the terminal at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  expect((await record(page, toggle)).between).toBe(0);
  const closed = await record(page, toggle);
  expect(closed.between).toBe(0);
  expect(closed.last).toBe(0);
});

test("other themes keep their terminal toggle", async ({ page }) => {
  await open(page, false);
  await record(page, toggle);
  expect((await record(page, toggle)).between).toBe(0);
});

test("menus grow from their anchor with a single animation", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: /^Settings/ }).first().click();
  const popover = page.locator(".popover-open").first();
  await expect(popover).toBeVisible();
  expect(
    await popover.evaluate(
      (element) =>
        element
          .getAnimations({ subtree: true })
          .filter((animation) => animation instanceof CSSAnimation).length,
    ),
  ).toBeLessThanOrEqual(1);
  const origin = await popover.evaluate((element) => ({
    side: element.getAttribute("data-popover-side"),
    y: parseFloat(getComputedStyle(element).transformOrigin.split(" ")[1]),
    height: element.offsetHeight,
  }));
  if (origin.side === "top") expect(origin.y).toBeCloseTo(origin.height, 0);
  if (origin.side === "bottom") expect(origin.y).toBeCloseTo(0, 0);
});

test("a project folds and unfolds its sessions", async ({ page }) => {
  await open(page);
  const rail = page.locator('nav[aria-label="Projects"]');
  const chats = rail.locator(".reveal-height");
  await expect(chats).toBeVisible();
  const folding = await chats.evaluateHandle((element) => element);
  await rail.getByRole("button", { name: /^Collapse / }).first().click();
  await expect(chats).toHaveCount(0);
  expect(await folding.evaluate((el) => el.getAttribute("data-reveal-state"))).toBe("closed");
  await folding.dispose();
  await rail.getByRole("button", { name: /^Expand / }).first().click();
  await expect(chats).toHaveAttribute("data-reveal-state", "open");
});

test("the code language label clears its icon", async ({ page }) => {
  await open(page);
  const header = page
    .locator('[data-streamdown="code-block-header"]:visible')
    .first();
  await expect(header).toBeVisible();
  await expect
    .poll(() =>
      header.evaluate((element) => {
        const icon = element
          .closest(".markdown-code-shell")!
          .querySelector(".markdown-code-icon")!;
        return (
          element.querySelector("span")!.getBoundingClientRect().left -
          icon.getBoundingClientRect().right
        );
      }),
    )
    .toBeGreaterThan(0);
});
