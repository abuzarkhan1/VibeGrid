import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function apply(page: Page, mode: "dark" | "light") {
  await page.evaluate(async (mode) => {
    const path = "/src/features/themes/library.ts";
    const settings = "/src/features/settings/model/appearance.ts";
    const appearance = await import(settings);
    const library = await import(path);
    appearance.saveThemePreference(mode);
    appearance.applyThemePreference(mode);
    library.activate("signature");
    await document.fonts.ready;
  }, mode);
  await expect(page.locator("html")).toHaveAttribute(
    "data-design",
    "signature",
  );
}

for (const [fixture, selector] of [
  ["session-pane.html", ".chat-landing-title"],
  ["workspace-performance.html?parity", "[data-workspace-surface]"],
  ["usage-analytics.html", '[data-usage-stat="Total tokens"]'],
  ["unified-diff.html", "[data-diff-code]"],
]) {
  test(
    "Signature accessibility on " + fixture,
    async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "Axe reference engine");
      test.setTimeout(90000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1350, height: 850 });
      await page.goto("/tests/browser/" + fixture);
      await page.locator(selector).first().waitFor();
      for (const mode of ["light", "dark"] as const) {
        await apply(page, mode);
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(
          result.violations.map((v) => [
            mode,
            v.id,
            v.nodes.map((n) => n.target),
          ]),
        ).toEqual([]);
      }
    },
  );
}

test("a live terminal survives switching Signature appearance and leaving it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() =>
    localStorage.setItem("vibegrid.workspaceSidebarWidth", "480"),
  );
  await page.goto("/tests/browser/workspace-performance.html?sidechats");
  await page
    .locator("[data-workspace-launcher] [data-open-panel]")
    .filter({ hasText: "Terminal" })
    .click();
  const shell = page.locator(".xterm").first();
  await expect(shell).toBeVisible();
  const original = await shell.elementHandle();
  await apply(page, "dark");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await apply(page, "light");
  await page.evaluate(async () => {
    const path = "/src/features/themes/library.ts";
    (await import(path)).activate(null);
  });
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-design",
    "signature",
  );
  expect(await shell.evaluate((el, old) => el === old, original)).toBe(true);
});

test("Signature usage keeps measured totals and supports keyboard access", async ({
  page,
}) => {
  await page.goto("/tests/browser/usage-analytics.html");
  await apply(page, "dark");
  await expect(page.locator('[data-usage-stat="Total turns"]')).toContainText(
    "283",
  );
  await expect(page.locator('[data-usage-stat="Total tokens"]')).toContainText(
    "1.6M",
  );
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  const days = page.locator("[data-heatmap-grid]").getByRole("button");
  await expect(days).toHaveCount(365);
  const day = days.last();
  await days.nth(363).focus();
  await page.keyboard.press("Tab");
  await expect(day).toBeFocused();
  await expect(day).toHaveAccessibleName(/\d{4}-\d{2}-\d{2}/);
  await expect(day).toHaveCSS("outline-style", "solid");
  expect(
    await day.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth)),
  ).toBeGreaterThanOrEqual(2);
  await day.press("Enter");
  await expect(
    page.getByRole("button", { name: "Custom date range picker" }),
  ).toBeVisible();
});

test("navigation markers follow selection and cancel on reduced motion or exit", async ({
  page,
}) => {
  await page.goto("/tests/browser/visual-primitives.html");
  await page.bringToFront();
  await apply(page, "dark");
  await page.evaluate(() => {
    const strip = document.createElement("div");
    strip.style.cssText = "position:fixed;left:20px;top:20px;display:flex";
    for (let i = 0; i < 2; i++) {
      const tab = document.createElement("button");
      tab.setAttribute("data-title-tab", "");
      tab.style.cssText = "width:100px;height:30px";
      tab.textContent = "Panel " + i;
      strip.append(tab);
    }
    strip.firstElementChild!.setAttribute("data-title-tab-active", "true");
    document.body.append(strip);
    const seen = new MutationObserver((records) => {
      for (const record of records) {
        for (const el of Array.from(record.addedNodes)) {
          if (el instanceof HTMLElement && el.dataset.signatureMarker === "tab")
            strip.setAttribute("data-seen", "true");
        }
      }
    });
    seen.observe(document.body, { childList: true });
    strip.firstElementChild!.removeAttribute("data-title-tab-active");
    strip.lastElementChild!.setAttribute("data-title-tab-active", "true");
  });
  await expect(page.locator("[data-seen=true]")).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("[data-signature-marker]")).toHaveCount(0);
  await page.evaluate(async () => {
    const path = "/src/features/themes/library.ts";
    (await import(path)).activate(null);
  });
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-signature-paused",
    "",
  );
});
