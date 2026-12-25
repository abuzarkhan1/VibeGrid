import { expect, test } from "@playwright/test";

const SHAPES = [
  "circle",
  "square",
  "pill",
  "triangle",
  "hexagon",
  "gem",
  "clover",
  "star",
  "drop",
  "heart",
  "vibegrid",
] as const;

test.describe("Strays mascots", () => {
  test("render inline SVG across shapes, moods and sizes with unique defs and working colors", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    await page.setViewportSize({ width: 1240, height: 1000 });
    await page.goto("/tests/browser/strays-mascots.html");

    const darkMates = page.locator('[data-panel="dark-moods"] .tm-mate');
    await expect(darkMates).toHaveCount(66);
    await expect(page.locator("svg.tm-mate__svg")).toHaveCount(145);

    const ids = await page.locator("svg.tm-mate__svg [id]").evaluateAll((els) => els.map((el) => el.id));
    expect(new Set(ids).size).toBe(ids.length);

    const brokenRefs = await page.evaluate(() => {
      const idsSet = new Set(Array.from(document.querySelectorAll("svg [id]")).map((el) => el.id));
      const broken: string[] = [];
      for (const el of Array.from(document.querySelectorAll("svg *"))) {
        for (const attr of Array.from(el.attributes)) {
          const m = attr.value.match(/^url\(#([^)]+)\)$/);
          if (m && !idsSet.has(m[1]!)) broken.push(m[1]!);
        }
      }
      return broken;
    });
    expect(brokenRefs).toEqual([]);

    await expect(page.locator('[data-cell="circle-working"] .tm-spin')).toHaveCount(1);
    await expect(page.locator('[data-cell="heart-paused"] .tm-zzz')).toHaveCount(1);
    await expect(page.locator('[data-cell="gem-done"] [data-mood="done"]')).toHaveCount(1);

    const blinkDelays = await page.locator('[data-cell="star-idle"] .tm-mate__blink').evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).animationDelay),
    );
    expect(blinkDelays).toHaveLength(2);
    expect(blinkDelays[0]).toBe(blinkDelays[1]);
    expect(blinkDelays[0]).not.toBe("0s");

    for (const shape of SHAPES) {
      const compact = page.locator(`[data-compact="${shape}"] .tm-mate`).first();
      await expect(compact).toHaveAttribute("data-framing", "full");
    }

    const preview = page.getByTestId("live-preview").locator(".tm-mate");
    const baseStop = preview.locator("radialGradient.tm-mate__grad stop").nth(2);
    const before = await baseStop.evaluate((el) => getComputedStyle(el).stopColor);
    await page.getByRole("group", { name: "Mascot color" }).getByRole("button", { name: "Green color", exact: true }).click();
    await expect.poll(() => baseStop.evaluate((el) => getComputedStyle(el).stopColor)).not.toBe(before);

    await page.locator('[data-panel="dark-moods"]').screenshot({ path: testInfo.outputPath("strays-dark-moods.png") });
    await page.locator('[data-panel="light-moods"]').screenshot({ path: testInfo.outputPath("strays-light-moods.png") });
    await page.locator('[data-panel="picker-and-main"]').screenshot({ path: testInfo.outputPath("strays-picker-main.png") });

    expect(errors).toEqual([]);
  });

  test("tracks cursor gaze on active mascots and stops cleanly under reduced motion", async ({ page }) => {
    await page.goto("/tests/browser/strays-mascots.html");
    const preview = page.getByTestId("live-preview");
    await expect(preview).toBeVisible();
    const mate = preview.locator(".tm-mate");
    const box = (await mate.boundingBox())!;

    await page.mouse.move(box.x + box.width + 120, box.y + box.height / 2, { steps: 4 });
    await expect.poll(() => mate.evaluate((el) => el.style.getPropertyValue("--tm-trk-x"))).not.toBe("");
    const trkTransform = await mate.locator(".tm-mate__trk").first().evaluate((el) => getComputedStyle(el).transform);
    expect(trkTransform).not.toBe("none");

    await page.emulateMedia({ reducedMotion: "reduce" });
    const blinkName = await mate.locator(".tm-mate__blink").first().evaluate((el) => getComputedStyle(el).animationName);
    expect(blinkName).toBe("none");
    const bobName = await mate.locator(".tm-mate__bob").evaluate((el) => getComputedStyle(el).animationName);
    expect(bobName).toBe("none");
  });
});
