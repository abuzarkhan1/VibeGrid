import { expect, test, type Page } from "@playwright/test";

type Call = { command: string; args?: Record<string, unknown> };
type Fixture = Window & {
  slideDone?: boolean;
  callsFor: (command: string) => Call[];
};

const callsFor = (page: Page, command: string) =>
  page.evaluate(
    (name) => (window as unknown as Fixture).callsFor(name),
    command,
  );

test("a pane that slides in is placed and revealed at its settled frame", async ({
  page,
}) => {
  await page.goto("/tests/browser/browser-pane.html?slide=1");
  await expect(page.locator("[data-browser-content]")).toHaveCount(1);
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as Fixture).slideDone === true),
    )
    .toBe(true);

  // The view was created while the frame was still moving: this is the rect an
  // early report would freeze it in.
  const opened = (await callsFor(page, "browser_open_pane"))[0];
  const createdX = (opened.args?.rect as { x: number }).x;
  expect(createdX).toBeGreaterThan(0);

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const target = document.querySelector<HTMLElement>(
          "[data-browser-content]",
        );
        if (!target) return false;
        const rect = target.getBoundingClientRect();
        const settled = {
          x: Math.max(0, Math.round(rect.left)),
          y: Math.max(0, Math.round(rect.top)),
          width: Math.max(1, Math.round(rect.width)),
          height: Math.max(1, Math.round(rect.height)),
        };
        const last = (window as unknown as Fixture).callsFor(
          "browser_set_bounds",
        ).at(-1)?.args?.rect as Record<string, number> | undefined;
        return (
          !!last &&
          last.x === settled.x &&
          last.y === settled.y &&
          last.width === settled.width &&
          last.height === settled.height
        );
      }),
    )
    .toBe(true);

  // The frame moved while it slid in, so the created rect must differ from the
  // settled one; otherwise this test could pass without catching the drift.
  expect(createdX).not.toBe(
    await page.evaluate(() => {
      const target = document.querySelector<HTMLElement>(
        "[data-browser-content]",
      )!;
      return Math.max(0, Math.round(target.getBoundingClientRect().left));
    }),
  );

  // Revealed once, at the settled frame — never mid-slide.
  const visibilities = (await callsFor(page, "browser_set_visible")).map(
    (call) => call.args?.visible,
  );
  expect(visibilities.at(-1)).toBe(true);
  expect(visibilities.filter((visible) => visible === true)).toHaveLength(1);
});
