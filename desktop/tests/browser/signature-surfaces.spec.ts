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
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((item) => item instanceof CSSTransition)
        .map((item) => item.finished),
    );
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

test("Signature cancels pending travel on scroll and ignores unrelated selections", async ({
  page,
}) => {
  await page.goto("/tests/browser/visual-primitives.html");
  await page.bringToFront();
  await apply(page, "light");
  const markers = await page.evaluate(async () => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;top:0";
    host.innerHTML =
      '<div aria-current="true">Other</div><div class="rail-row" aria-current="true">Start</div><div class="rail-row">Finish</div>';
    document.body.append(host);
    const [other, start, finish] = host.children;
    let seen = 0;
    const observer = new MutationObserver((records) => {
      for (const r of records)
        for (const node of r.addedNodes)
          if (node instanceof HTMLElement && node.dataset.signatureMarker)
            seen++;
    });
    observer.observe(document.body, { childList: true });
    const paint = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    other.removeAttribute("aria-current");
    finish.setAttribute("aria-current", "true");
    await paint();
    finish.removeAttribute("aria-current");
    await paint();
    start.removeAttribute("aria-current");
    finish.setAttribute("aria-current", "true");
    await Promise.resolve();
    host.dispatchEvent(new Event("scroll"));
    await paint();
    observer.disconnect();
    return seen;
  });
  expect(markers).toBe(0);
});

for (const mode of ["light", "dark"] as const) {
  test(`Signature ${mode} keeps sidebar preview text readable`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1350, height: 850 });
    await page.goto("/tests/browser/workspace-performance.html");
    await page.locator("[data-workspace-surface]").waitFor();
    await apply(page, mode);
    for (const [anchor, preview] of [
      ["[data-session-card]", "[data-session-preview]"],
      ["[data-project-card]", "[data-project-preview]"],
      ["[data-rail-tip]", "[data-rail-tooltip]"],
    ]) {
      await page.mouse.move(900, 600);
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await page
        .locator(anchor + ":visible")
        .first()
        .hover(
          anchor === "[data-rail-tip]" ? {} : { position: { x: 70, y: 14 } },
        );
      const tip = page.locator(preview);
      await expect(tip).toBeVisible();
      const ratios = await tip.evaluate((el) => {
        const backdrop = el
          .closest(".popover-open")!
          .querySelector(".popover-backdrop")!;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        function paint(color: string) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(
            ctx.getImageData(0, 0, 1, 1).data,
            (byte) => {
              const c = byte / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            },
          );
          return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
        }
        const values: number[] = [];
        for (const node of el.querySelectorAll("p,dt,dd,span")) {
          if (node.childElementCount || !node.textContent?.trim()) continue;
          for (const behind of ["white", "black"]) {
            paint(behind);
            paint(getComputedStyle(backdrop).backgroundColor);
            const bg = paint(getComputedStyle(el).backgroundColor);
            const fg = paint(getComputedStyle(node).color);
            values.push(Math.max(bg, fg) / Math.min(bg, fg));
          }
        }
        return values;
      });
      expect(ratios.length).toBeGreaterThan(0);
      expect(Math.min(...ratios), preview).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("Signature usage tooltip paints a single card in both modes", async ({
  page,
}) => {
  await page.goto("/tests/browser/usage-analytics.html");
  const chart = page.getByRole("img", {
    name: /per .*Use arrow keys to inspect buckets/,
  });
  for (const mode of ["light", "dark"] as const) {
    await apply(page, mode);
    await chart.press("End");
    const wrapper = page.locator("[data-usage-tooltip]");
    await expect(wrapper).toBeVisible();
    await expect(wrapper).toHaveCSS("box-shadow", "none");
    await expect(wrapper).toHaveCSS("border-top-width", "0px");
    await expect(wrapper.locator(":scope > div")).toHaveCSS(
      "border-top-width",
      "1px",
    );
    await chart.press("Escape");
    await expect(wrapper).toHaveCount(0);
  }
});
