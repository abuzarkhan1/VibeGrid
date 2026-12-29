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

// EXTERNAL(WebGL / Canvas): Canvas/WebGL stores pixels with premultiplied 8-bit alpha, causing
// readback RGB values to differ slightly from the source palette due to quantization.
const PALETTE = [
  [88, 64, 40],
  [140, 90, 40],
  [220, 130, 40],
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
    const ascii = el.parentElement?.getAttribute("data-ink-field") === "ascii";
    const gl = ascii ? el.getContext("webgl2") : null;
    let data: Uint8ClampedArray;
    if (gl) {
      const raw = new Uint8Array(el.width * el.height * 4);
      gl.readPixels(0, 0, el.width, el.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      data = raw as unknown as Uint8ClampedArray;
    } else {
      data = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
    }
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

test("hover inks a trail and a click bursts, both in the active theme palette", async ({
  page,
}) => {
  const canvas = await openLanding(page);
  await waitForSleep(canvas);
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--color-background-base", "rgb(20,30,40)");
    root.style.setProperty("--color-accent", "rgb(220,130,40)");
    window.dispatchEvent(new Event("vibegrid:schemechange"));
  });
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
  await page.setViewportSize({width:1920,height:1080});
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
    .toBe(Math.round(Math.sqrt(1_200_000 * 1920 / 1080)));
  const box = await paneBox(page);
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.mouse.move(box.x + 400, box.y + 900, { steps: 12 });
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
  expect(result.pixels).toBeLessThan(1_202_000);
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

test("Dark ASCII renders the drifting shader field and follows theme changes", async ({
  page,
}) => {
  const canvas = await openLanding(page, false, true);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, {
      timeout: 6_000,
      intervals: [60, 120, 200],
    })
    .toBeGreaterThan(0);
  const first = await frame(canvas);
  await page.waitForTimeout(400);
  expect(await frame(canvas)).not.toBe(first);
  const cleared = await canvas.evaluate((el: HTMLCanvasElement) => {
    const gl = el.getContext("webgl2")!;
    const raw = new Uint8Array(4);
    gl.readPixels(
      Math.floor(el.width / 2),
      Math.floor(el.height / 2),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      raw,
    );
    return raw[3];
  });
  expect(cleared).toBe(0);
  for (const theme of ["light", "glass", "dark"]) {
    await page.evaluate(async (theme) => {
      const path = "/src/features/settings/model/appearance.ts";
      (await import(path)).applyThemePreference(theme);
    }, theme);
    await expect(page.locator('[data-ink-field="ascii"]')).toHaveCount(
      theme === "glass" ? 0 : 1,
    );
  }
});

test("Dark ASCII ripples on click instead of hovering and holds still under reduced motion", async ({
  page,
}) => {
  const canvas = await openLanding(page, false, true);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 6_000 })
    .toBeGreaterThan(0);
  const box = await paneBox(page);
  await page.waitForTimeout(1_500);
  const point = { x: box.x + box.width - 150, y: box.y + 150 };
  const ripple = () =>
    canvas.evaluate((el: HTMLCanvasElement) => {
      const gl = el.getContext("webgl2")!;
      const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      if (!program) return null;
      const location = gl.getUniformLocation(program, "uRipples[0]");
      if (!location) return null;
      return Array.from(gl.getUniform(program, location) as Float32Array);
    });
  await page.mouse.move(point.x, point.y, { steps: 4 });
  await page.waitForTimeout(300);
  expect((await ripple())?.[2]).toBe(-1);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => {
    const active = await ripple();
    if (!active || active[2] < 0) return null;
    return [Math.round(active[0]), Math.round(active[1])];
  }, {timeout: 2000}).toEqual([Math.round(point.x - box.x), Math.round(point.y - box.y)]);
  const ink = await page.evaluate(async () => {
    const path = "/src/features/sessions/model/asciiShader.ts";
    const { AsciiShaderRenderer } = await import(path);
    const probe = document.createElement("canvas");
    const renderer = AsciiShaderRenderer.create(probe);
    if (!renderer) return null;
    renderer.resize(400, 300, 1, 400, 300);
    const gl = probe.getContext("webgl2")!;
    const frame = {
      time: 1,
      reveal: 1,
      density: 0.5,
      faint: [0.2, 0.2, 0.2],
      bright: [0.7, 0.7, 0.7],
      accent: [0.8, 0.4, 0.3],
      highlight: [0.9, 0.75, 0.65],
    } as const;
    const inkSum = () => {
      const raw = new Uint8Array(probe.width * probe.height * 4);
      gl.readPixels(0, 0, probe.width, probe.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      let sum = 0;
      for (let i = 3; i < raw.length; i += 4) sum += raw[i];
      return sum;
    };
    renderer.draw({ ...frame, ripples: [] });
    const still = inkSum();
    renderer.draw({
      ...frame,
      ripples: [{ x: 200, y: 150, ageMs: 100, phaseA: 0, phaseB: 0 }],
    });
    const rippled = inkSum();
    renderer.dispose();
    return { still, rippled };
  });
  expect(ink).not.toBeNull();
  expect(ink!.rippled).toBeGreaterThan(ink!.still);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => {
      const a = await frame(canvas);
      await page.waitForTimeout(120);
      return a === (await frame(canvas));
    })
    .toBe(true);
  const still = await frame(canvas);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(250);
  expect(await frame(canvas)).toBe(still);
});

test("Dark ASCII keeps drifting slowly when a blur never gets its focus back", async ({
  page,
}) => {
  const canvas = await openLanding(page, false, true);
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 6_000 })
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
  });
  const first = await frame(canvas);
  await expect
    .poll(() => frame(canvas), { timeout: 4_000, intervals: [100, 200] })
    .not.toBe(first);
  const box = await paneBox(page);
  await page.mouse.move(box.x + 100, box.y + 100, { steps: 4 });
  await expect
    .poll(async () => (await inkPixels(canvas)).count, { timeout: 3_000 })
    .toBeGreaterThan(0);
});

test("ASCII reveal and ripples leave the heading and composer clear", async ({
  page,
}) => {
  await openLanding(page, false, true);
  const frames = await page.evaluate(async () => {
    const path = "/src/features/sessions/model/asciiShader.ts";
    const { AsciiShaderRenderer } = await import(path);
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const renderer = AsciiShaderRenderer.create(canvas);
    if (!renderer) throw new Error("Expected a WebGL2 renderer");
    renderer.resize(640, 480, 1, 640, 480, {
      centerX: 320,
      centerY: 260,
      radiusX: 160,
      radiusY: 120,
      footerHeight: 100,
    });
    const gl = canvas.getContext("webgl2")!;
    const pixels = new Uint8Array(640 * 480 * 4);
    const results = [0.5, 1].map((reveal) => {
      renderer.draw({
        time: 2,
        reveal,
        density: 1,
        faint: [0.2, 0.2, 0.2],
        bright: [0.7, 0.7, 0.7],
        accent: [0.8, 0.4, 0.3],
        highlight: [0.9, 0.75, 0.65],
        ripples: [{ x: 320, y: 220, ageMs: 90, phaseA: 0, phaseB: 0 }],
      });
      gl.readPixels(0, 0, 640, 480, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let visible = 0;
      let obscured = 0;
      for (let i = 0; i < pixels.length / 4; i++) {
        if (!pixels[i * 4 + 3]) continue;
        const x = i % 640;
        const y = Math.floor(i / 640);
        if (y < 100 || (Math.abs(x - 320) < 64 && Math.abs(y - 260) < 40))
          obscured++;
        else visible++;
      }
      return { visible, obscured };
    });
    renderer.dispose();
    return results;
  });
  for (const frame of frames) {
    expect(frame.visible).toBeGreaterThan(0);
    expect(frame.obscured).toBe(0);
  }
});
