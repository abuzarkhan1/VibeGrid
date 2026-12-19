import { expect, test, type Page } from "@playwright/test";

type Probe = {
  loopErrors: string[];
  syncWrites: string[];
};

declare global {
  interface Window {
    __roProbe?: Probe;
  }
}

async function openComposer(page: Page) {
  await page.addInitScript(() => {
    const probe: Probe = { loopErrors: [], syncWrites: [] };
    window.__roProbe = probe;
    window.addEventListener("error", (event) => {
      if (/ResizeObserver loop/.test(event.message)) {
        probe.loopErrors.push(event.message);
      }
    });
    const Native = window.ResizeObserver;
    window.ResizeObserver = class extends Native {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          const fields = entries
            .map((entry) => entry.target)
            .filter(
              (target): target is HTMLTextAreaElement =>
                target instanceof HTMLTextAreaElement,
            );
          const before = fields.map((field) => field.style.height);
          callback(entries, observer);
          fields.forEach((field, index) => {
            if (field.style.height !== before[index]) {
              probe.syncWrites.push(field.style.height);
            }
          });
        });
      }
    };
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.clear();
  });
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(() => "setReplayBlocks" in window);
  await page.evaluate(() => {
    document.getElementById("root")!.style.width = "1000px";
    (
      window as unknown as {
        setReplayBlocks(blocks: unknown[], busy: boolean): void;
      }
    ).setReplayBlocks([], false);
  });
  const textarea = page.locator("textarea").first();
  await expect(textarea).toBeVisible();
  return textarea;
}

async function settleFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

test("resizing the composer defers textarea measurement out of the ResizeObserver callback", async ({
  page,
}) => {
  const textarea = await openComposer(page);
  await settleFrames(page);

  await textarea.fill(
    Array.from(
      { length: 6 },
      (_, index) =>
        `Line ${index + 1}: a deliberately long prompt line that wraps differently as the composer narrows.`,
    ).join(" "),
  );
  await settleFrames(page);
  const before = await textarea.evaluate((el) => el.style.height);
  await page.evaluate(() => {
    document.getElementById("root")!.style.width = "400px";
  });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  await settleFrames(page);

  const probe = await page.evaluate(() => window.__roProbe!);
  expect(probe.loopErrors).toEqual([]);
  expect(probe.syncWrites).toEqual([]);
  const after = await textarea.evaluate((el) => el.style.height);
  expect(after).not.toEqual(before);
});
