import { expect, test, type Page } from "@playwright/test";

interface QaLayer {
  id: string;
  tag: string;
  parent?: string;
  text?: string;
  focusable?: boolean;
  clipped?: boolean;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
}

interface QaSnapshot {
  width: number;
  height: number;
  layers: QaLayer[];
  axe: unknown[];
}

async function waitForQa(page: Page) {
  await page.goto("/tests/browser/canvas-qa-snapshot.html");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as {
          __qaSnapshot?: unknown;
          __renderAnswer?: unknown;
          __renderAnswerNoQa?: unknown;
          __qaError?: string;
        };
        return (
          Boolean(win.__qaError) ||
          Boolean(
            win.__qaSnapshot && win.__renderAnswer && win.__renderAnswerNoQa,
          )
        );
      }),
    )
    .toBe(true);
  const error = await page.evaluate(
    () => (window as unknown as { __qaError?: string }).__qaError ?? null,
  );
  expect(error).toBeNull();
}

test("QA snapshot captures measured layers, focus and clipping", async ({
  page,
}) => {
  await waitForQa(page);
  const snapshot = await page.evaluate(
    () => (window as unknown as { __qaSnapshot: QaSnapshot }).__qaSnapshot,
  );
  expect(snapshot.width).toBe(240);
  expect(snapshot.height).toBe(160);
  const byId = new Map(snapshot.layers.map((layer) => [layer.id, layer]));

  const card = byId.get("card");
  expect(card).toBeDefined();
  expect(card?.tag).toBe("div");
  expect(card?.styles["background-color"]).toBe("rgb(255, 255, 255)");
  expect(card?.rect.width).toBeCloseTo(200, 0);
  expect(card?.rect.height).toBeCloseTo(100, 0);

  const text = byId.get("title-text");
  expect(text).toMatchObject({
    tag: "span",
    parent: "title",
    text: "Hello QA",
  });
  expect(text?.styles.color).toBe("rgb(17, 17, 17)");

  const button = byId.get("cta");
  expect(button).toMatchObject({ tag: "button", focusable: true, text: "Go" });
  expect(button?.rect.width).toBeCloseTo(20, 0);
  expect(button?.rect.height).toBeCloseTo(12, 0);

  // The clipping container overflows its fixed box; its child does not clip.
  expect(byId.get("clip")?.clipped).toBe(true);
  expect(byId.get("clip-inner")?.clipped).toBeUndefined();

  // The axe pass is optional and always returns an array.
  const axe = await page.evaluate(
    () => (window as unknown as { __qaAxe: unknown[] }).__qaAxe,
  );
  expect(Array.isArray(axe)).toBe(true);
});

test("render requests include the QA snapshot only when asked", async ({
  page,
}) => {
  await waitForQa(page);
  const withQa = await page.evaluate(
    () =>
      (window as unknown as { __renderAnswer: any }).__renderAnswer as {
        requestId: string;
        kind: string;
        mimeType?: string;
        width?: number;
        height?: number;
        qa?: QaSnapshot;
      },
  );
  expect(withQa.requestId).toBe("req-qa");
  expect(withQa.kind).toBe("image");
  expect(withQa.mimeType).toBe("image/png");
  expect((withQa.width ?? 0) > 0).toBe(true);
  expect(withQa.qa).toBeDefined();
  expect(withQa.qa?.layers.some((layer) => layer.id === "cta")).toBe(true);
  expect(withQa.qa?.layers.find((layer) => layer.id === "cta")?.focusable).toBe(
    true,
  );
  expect(withQa.qa?.layers.find((layer) => layer.id === "clip")?.clipped).toBe(
    true,
  );

  const withoutQa = await page.evaluate(
    () =>
      (window as unknown as { __renderAnswerNoQa: any }).__renderAnswerNoQa as {
        requestId: string;
        kind: string;
        qa?: unknown;
      },
  );
  expect(withoutQa.requestId).toBe("req-plain");
  expect(withoutQa.kind).toBe("image");
  expect(withoutQa.qa).toBeUndefined();
});
