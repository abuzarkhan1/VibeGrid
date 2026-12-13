import { expect, test, type Locator, type Page } from "@playwright/test";

const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

// The working spinner's slate, peach and pink. Canvas stores premultiplied
// 8-bit alpha, so colors read back within a few units of the source.
const PALETTE = [
  [111, 132, 163],
  [232, 181, 131],
  [228, 127, 166],
];
const nearPalette = (color: string) => {
  const rgb = color.split(",").map(Number);
  return PALETTE.some((entry) =>
    entry.every((value, channel) => Math.abs(rgb[channel] - value) <= 6),
  );
};

async function openLanding(page: Page, reduced = false, ascii = false) {
  await page.emulateMedia({
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  await page.addInitScript((ascii) => {
    localStorage.clear();
    if (!ascii) localStorage.setItem("vibegrid.composerFrost", "0");
    Math.random = () => 0.5;
  }, ascii);
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(() => "setReplayBlocks" in window);
  await page.evaluate(async (ascii) => {
    const path = "/src/features/settings/model/appearance.ts";
    (await import(path)).applyThemePreference(ascii ? "dark" : "glass");
    document.getElementById("root")!.style.width = "1000px";
    (
      window as unknown as {
        setReplayBlocks(blocks: unknown[], busy: boolean): void;
      }
    ).setReplayBlocks([], false);
  }, ascii);
  await expect(page.getByTestId("empty-landing-heading")).toBeVisible();
  const canvas = page.locator("[data-ink-field] canvas");
  if (!reduced && !ascii) {
    // Heading visibility can precede the greeting's first animation-frame
    // paint. Observe that paint so a later sleep check cannot pass on a canvas
    // that has only ever been blank.
    await expect
      .poll(async () => (await inkPixels(canvas)).count, {
        timeout: 12_000,
        intervals: [16, 50, 100],
      })
      .toBeGreaterThan(0);
  }
  return canvas;
}

async function inkPixels(canvas: Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el
      .getContext("2d")!
      .getImageData(0, 0, el.width, el.height);
    let count = 0;
    const colors = new Set<string>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) {
        count += 1;
        colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      }
    }
    return { count, colors: [...colors] };
  });
}

async function bottomInk(canvas: Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el
      .getContext("2d")!
      .getImageData(
        0,
        Math.floor(el.height * 0.6),
        el.width,
        Math.floor(el.height * 0.4),
      ).data;
    return data.some((byte, index) => index % 4 === 3 && byte > 0);
  });
}

async function waitForSleep(canvas: Locator) {
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 12_000 })
    .toBe(0);
}

async function frame(canvas: Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
}

async function paneBox(page: Page) {
  const box = await page.locator('[data-session-drop="replay"]').boundingBox();
  return box!;
}

async function stir(page: Page) {
  const box = await paneBox(page);
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.move(box.x + 240, box.y + 170, { steps: 12 });
}

test("renders behind the empty landing only", async ({ page }) => {
  const canvas = await openLanding(page);
  await expect(canvas).toBeVisible();
  await page.evaluate(() => {
    (
      window as unknown as {
        setReplayBlocks(blocks: unknown[], busy: boolean): void;
      }
    ).setReplayBlocks(
      [{ id: "sent", role: "user", text: "Start working" }],
      false,
    );
  });
  await expect(page.locator('[data-session-drop="replay"]')).toHaveAttribute(
    "data-session-empty",
    "false",
  );
  await expect(canvas).toHaveCount(0);
});

test("hover inks a trail and a click bursts, both in the spinner palette", async ({
  page,
}) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  await stir(page);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { intervals: [50, 100] })
    .toBeGreaterThan(20);
  const trail = await inkPixels(canvas);
  for (const color of trail.colors) expect(nearPalette(color)).toBe(true);
  await waitForSleep(canvas);
  const box = await paneBox(page);
  await page.mouse.click(box.x + 90, box.y + 90);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { intervals: [50, 100] })
    .toBeGreaterThan(0);
});

test("holding charges a vortex and release bursts it", async ({ page }) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  const box = await paneBox(page);
  await page.mouse.move(box.x + 300, box.y + 260);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, {
      intervals: [100, 200],
    })
    .toBeGreaterThan(0);
  const charged = await frame(canvas);
  await page.mouse.up();
  await expect
    .poll(() => frame(canvas), { intervals: [50, 100] })
    .not.toBe(charged);
});

test("reduced motion keeps the field off and leaves typing alone", async ({
  page,
}) => {
  const canvas = await openLanding(page, true);
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(400);
  expect((await inkPixels(canvas)).count).toBe(0);
  await stir(page);
  const box = await paneBox(page);
  await page.mouse.click(box.x + 90, box.y + 90);
  await page.waitForTimeout(300);
  expect((await inkPixels(canvas)).count).toBe(0);
  const input = page.locator("textarea").first();
  await input.fill("Keep this draft");
  await expect(input).toHaveValue("Keep this draft");
  expect((await inkPixels(canvas)).count).toBe(0);
});

test("pauses hidden canvas work and resumes when the landing returns", async ({
  page,
}) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  const box = await paneBox(page);
  await page.mouse.move(box.x + 300, box.y + 260);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.locator("#root").evaluate((el) => {
    el.style.visibility = "hidden";
  });
  await page.waitForTimeout(200);
  const hidden = await frame(canvas);
  await page.waitForTimeout(1200);
  expect(await frame(canvas)).toBe(hidden);
  await page.locator("#root").evaluate((el) => {
    el.style.visibility = "visible";
  });
  await expect.poll(() => frame(canvas), { timeout: 3000 }).not.toBe(hidden);
  await page.mouse.up();
});

test("bounds Retina allocation and inks a resized field", async ({ page }) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  await page.evaluate(() => {
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 3,
    });
    document.getElementById("root")!.style.width = "1920px";
    document.getElementById("root")!.style.height = "1080px";
  });
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width))
    .toBeGreaterThan(1900);
  const box = await paneBox(page);
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.mouse.move(box.x + 900, box.y + 700, { steps: 10 });
  // ResizeObserver has already run, but the pointer trail still needs its next
  // animation-frame paint before the lower region can be sampled.
  await expect
    .poll(() => bottomInk(canvas), { timeout: 4_000, intervals: [16, 50, 100] })
    .toBe(true);
  const result = await canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el
      .getContext("2d")!
      .getImageData(
        0,
        Math.floor(el.height * 0.6),
        el.width,
        Math.floor(el.height * 0.4),
      ).data;
    return {
      width: el.getBoundingClientRect().width,
      pixels: el.width * el.height,
      bottom: data.some((byte, index) => index % 4 === 3 && byte > 0),
    };
  });
  expect(result.width).toBe(1920);
  expect(result.pixels).toBeLessThan(4_010_000);
  expect(result.bottom).toBe(true);
});

test("responds to reduced-motion changes without reloading", async ({
  page,
}) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  await stir(page);
  await expect
    .poll(async () => (await inkPixels(canvas)).count)
    .toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 4000 })
    .toBe(0);
  await stir(page);
  await page.waitForTimeout(300);
  expect((await inkPixels(canvas)).count).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await stir(page);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 4000 })
    .toBeGreaterThan(0);
});

test("preserves custom project and global wallpaper precedence", async ({
  page,
}) => {
  const canvas = await openLanding(page, true);
  await page.route("**/__wallpaper.png*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path fill="#334455" d="M0 0h4v4H0z"/></svg>',
    }),
  );
  await page.evaluate(async () => {
    Object.assign(
      (window as unknown as { __TAURI_INTERNALS__: object })
        .__TAURI_INTERNALS__,
      {
        convertFileSrc: () => "/__wallpaper.png",
      },
    );
    const path = "/src/features/projects/model/projectChatBackground.ts";
    const backgrounds = await import(path);
    backgrounds.saveProjectChatBackgroundSettings("/repo", {
      path: "/wallpaper.png",
      emptyOpacity: 0.5,
      sessionOpacity: 0.2,
      scope: "empty",
      effect: "none",
    });
  });
  await expect(page.locator('[data-session-drop="replay"]')).toHaveAttribute(
    "data-project-chat-background",
    "true",
  );
  await expect(canvas).toHaveCount(0);
  await page.evaluate(async () => {
    const path = "/src/features/projects/model/projectChatBackground.ts";
    const backgrounds = await import(path);
    backgrounds.clearProjectChatBackgroundSetting("/repo");
  });
  await expect(canvas).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    const appearance = await import(path);
    appearance.saveChatBackgroundPath("/global-wallpaper.png");
  });
  await expect(canvas).toHaveCount(0);
});

test("Dark ASCII trail and pane-wide wave coexist with frost and follow theme changes", async ({
  page,
}) => {
  const canvas = await openLanding(page, false, true);
  await expect(page.locator('[data-ink-field="ascii"]')).toBeVisible();
  await expect(page.locator("[data-composer-winter-crown]")).toBeAttached();
  await stir(page);
  await expect
    .poll(async () => (await inkPixels(canvas)).count)
    .toBeGreaterThan(0);
  await waitForSleep(canvas);
  await page.mouse.click(60, 80);
  await expect
    .poll(
      () =>
        canvas.evaluate((el: HTMLCanvasElement) =>
          el
            .getContext("2d")!
            .getImageData(el.width * 0.8, 0, el.width * 0.2, el.height)
            .data.some((byte, i) => i % 4 === 3 && byte > 0),
        ),
      { intervals: [40, 60] },
    )
    .toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stir(page);
  await expect.poll(async () => (await inkPixels(canvas)).count).toBe(0);
  for (const theme of ["light", "glass", "dark"]) {
    await page.evaluate(async (theme) => {
      const path = "/src/features/settings/model/appearance.ts";
      (await import(path)).applyThemePreference(theme);
    }, theme);
    await expect(page.locator('[data-ink-field="ascii"]')).toHaveCount(
      theme === "dark" ? 1 : 0,
    );
  }
});
