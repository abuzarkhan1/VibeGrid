import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function expectNoViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.map((node) => ({
      target: node.target,
      summary: node.failureSummary,
    })),
  }));
  expect(violations, `${surface} accessibility violations`).toEqual([]);
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

test("shared dialogs meet WCAG A/AA in both themes", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html");
  await expect(
    page.getByRole("dialog", { name: "Dialog title" }),
  ).toBeVisible();
  await settle(page);
  await expectNoViolations(page, "shared primitives (dark)");

  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  await expectNoViolations(page, "shared primitives (light)");
});

test("modal focus starts inside, traps Tab, and makes the background inert", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html");
  const dialog = page.getByRole("dialog", { name: "Dialog title" });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const first = dialog.getByRole("button", {
    name: "First action",
    exact: true,
  });
  const second = dialog.getByRole("button", {
    name: "Second action",
    exact: true,
  });
  const opener = dialog.getByRole("button", { name: "Open nested dialog" });
  const disclosure = dialog.locator("summary", { hasText: "Process details" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(opener).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(disclosure).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(disclosure).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(opener).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(second).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  expect(
    await page
      .getByRole("button", { name: "Secondary", exact: true })
      .evaluate((element) => element.closest("[inert]") != null),
  ).toBe(true);
});

test("a dialog restores its opener when content uses React autofocus", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html?autofocus");
  const opener = page.getByRole("button", { name: "Open autofocus dialog" });
  await opener.press("Enter");
  const input = page.getByRole("textbox", {
    name: "Autofocused dialog input",
  });
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("an ordinary menu releases Tab in either direction", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html?menu");
  const before = page.getByRole("button", { name: "Before menu" });
  const opener = page.getByRole("button", { name: "Open ordinary menu" });
  const after = page.getByRole("button", { name: "After menu" });

  await opener.focus();
  await opener.press("Enter");
  const menu = page.getByRole("menu", { name: "Ordinary menu" });
  const first = menu.getByRole("menuitem", { name: "First item" });
  await expect(first).toBeFocused();
  await expect(menu.getByRole("menuitem").first()).toHaveAttribute(
    "tabindex",
    "-1",
  );
  await expectNoViolations(page, "ordinary menu");

  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(after).toBeFocused();

  await opener.focus();
  await opener.press("Enter");
  await expect(first).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(menu).toHaveCount(0);
  await expect(before).toBeFocused();
});

test("a settings submenu owns focus and Tab exits the picker", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html?model-menu");
  const trigger = page.getByRole("button", {
    name: "Cursor Fixture Model",
    exact: true,
  });
  const before = page.getByRole("button", { name: "Before model picker" });
  const after = page.getByRole("button", { name: "After model picker" });
  await trigger.click();
  const parent = page.getByRole("menu", { name: "Model and settings" });
  await parent.getByRole("menuitem", { name: /Context/ }).hover();
  const submenu = page.getByRole("menu", { name: "Context", exact: true });
  await expect(submenu).toBeVisible();
  await expect(submenu).toBeFocused();
  const items = submenu.getByRole("menuitemradio");
  await expect(items).toHaveCount(3);
  expect(
    await items.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("tabindex")),
    ),
  ).toEqual(["-1", "-1", "-1"]);
  const firstId = await items.nth(0).getAttribute("id");
  const secondId = await items.nth(1).getAttribute("id");
  await page.keyboard.press("Home");
  await expect(submenu).toHaveAttribute("aria-activedescendant", firstId!);
  await page.keyboard.press("ArrowDown");
  await expect(submenu).toHaveAttribute("aria-activedescendant", secondId!);
  await expectNoViolations(page, "settings submenu");

  await page.keyboard.press("Tab");
  await expect(submenu).toHaveCount(0);
  await expect(parent).toHaveCount(0);
  await expect(after).toBeFocused();

  await trigger.click();
  await expect(parent).toBeVisible();
  await parent.getByRole("menuitem", { name: /Context/ }).hover();
  await expect(submenu).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(submenu).toHaveCount(0);
  await expect(parent).toHaveCount(0);
  await expect(before).toBeFocused();

  await trigger.click();
  await expect(parent).toBeVisible();
  await parent.getByRole("menuitem", { name: /Context/ }).hover();
  await expect(submenu).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(submenu).toHaveCount(0);
  await expect(parent).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(parent).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("a models submenu closes one Escape layer at a time", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html?model-menu");
  const trigger = page.getByRole("button", {
    name: "Cursor Fixture Model",
    exact: true,
  });
  await trigger.click();
  const parent = page.getByRole("menu", { name: "Model and settings" });
  await parent.getByRole("menuitem", { name: /^Model/ }).hover();
  const models = page.getByRole("dialog", { name: "Models", exact: true });
  await expect(models).toBeVisible();
  await expect(models.getByRole("textbox", { name: "Search models" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(models).toHaveCount(0);
  await expect(parent).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(parent).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("a portalled nested dialog owns Tab until it closes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/visual-primitives.html");
  const dialog = page.getByRole("dialog", { name: "Dialog title" });
  const opener = dialog.getByRole("button", { name: "Open nested dialog" });
  await opener.click();

  const nested = page.getByRole("dialog", { name: "Nested dialog" });
  const first = nested.getByRole("button", { name: "Nested first" });
  const second = nested.getByRole("button", { name: "Nested second" });
  await expect(first).toBeFocused();
  expect(
    await nested.evaluate(
      (element) => element.parentElement?.closest('[role="dialog"]') != null,
    ),
  ).toBe(false);

  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nested).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("workspace and Settings meet WCAG A/AA in both themes and restore focus", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/tests/browser/workspace-performance.html");
  await expect(page.locator("[data-workspace-surface]")).toBeVisible({
    timeout: 15_000,
  });
  await settle(page);
  await expectNoViolations(page, "workspace (dark)");

  const returnTarget = page.locator("[data-title-tab]").first();
  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  const openSettings = async () => {
    await returnTarget.focus();
    await page.keyboard.press(`${modifier}+,`);
    const settings = page.locator("[data-app-settings]");
    await expect(settings).toBeVisible();
    await expect(
      settings.getByRole("combobox", { name: "Search settings" }),
    ).toBeFocused();
    await expect
      .poll(() =>
        returnTarget.evaluate((element) => element.closest("[inert]") != null),
      )
      .toBe(true);
    await settle(page);
    return settings;
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-app-settings]")).toHaveCount(0);
    await expect(returnTarget).toBeFocused();
  };

  await openSettings();
  await expectNoViolations(page, "Settings (dark)");
  await closeSettings();

  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  await settle(page);
  await expectNoViolations(page, "workspace (light)");
  await openSettings();
  await expectNoViolations(page, "Settings (light)");
  await closeSettings();
});

test("Design Canvas editor meets WCAG A/AA in both themes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/tests/browser/canvas-editor-keys.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  await expect(page.locator('[data-canvas-layer-row="card"]')).toBeVisible();
  await page.locator('[data-canvas-layer-row="card"]').click();
  await expect(
    page.locator('[data-canvas-layer-row="card"]'),
  ).toHaveAttribute("data-canvas-layer-selected", "");
  if ((await page.locator("[data-canvas-inspector]").count()) === 0) {
    await page.locator("[data-canvas-inspector-toggle]").click();
  }
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
  await settle(page);
  await expectNoViolations(page, "Design Canvas editor (dark)");

  await page.locator("[data-canvas-export-open]").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await settle(page);
  await expectNoViolations(page, "Design Canvas export dialog (dark)");

  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  await settle(page);
  await expectNoViolations(page, "Design Canvas export dialog (light)");
  await dialog.getByRole("button", { name: "Close export dialog" }).click();
  await expect(dialog).toHaveCount(0);
  await expectNoViolations(page, "Design Canvas editor (light)");
});

test("Design Canvas turn cards meet WCAG A/AA", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/tests/browser/canvas-turn-visual.html");
  const toggle = page.locator("[data-canvas-turn-visual-toggle]").first();
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(
    page.locator("[data-canvas-turn-visual-panel]").first(),
  ).toBeVisible();
  await settle(page);
  await expectNoViolations(page, "Design Canvas turn cards (dark)");

  await page.evaluate(() =>
    document.documentElement.classList.add("theme-light"),
  );
  await settle(page);
  await expectNoViolations(page, "Design Canvas turn cards (light)");
});

test("Design Canvas editor is operable by keyboard alone", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/canvas-editor-keys.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();

  // Every toolbar button exposes an accessible name.
  const unnamed = await page.evaluate(() => {
    const toolbar = document.querySelector("[data-canvas-toolbar]");
    if (!toolbar) return ["missing toolbar"];
    const missing: string[] = [];
    for (const button of toolbar.querySelectorAll("button")) {
      const name = (
        button.getAttribute("aria-label") ||
        button.textContent ||
        ""
      ).trim();
      if (!name) missing.push(button.outerHTML.slice(0, 80));
    }
    return missing;
  });
  expect(unnamed).toEqual([]);

  // The viewport is focusable and labelled.
  const viewport = page.locator("[data-canvas-viewport]");
  await expect(viewport).toHaveAttribute("tabindex", "0");
  expect(await viewport.getAttribute("aria-label")).toBeTruthy();

  // Tab from the viewport reaches a labelled toolbar control.
  await viewport.focus();
  let reachedToolbar = false;
  for (let index = 0; index < 60; index += 1) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active) return null;
      return {
        inToolbar: Boolean(active.closest("[data-canvas-toolbar]")),
        name: (
          active.getAttribute("aria-label") ||
          active.textContent ||
          ""
        ).trim(),
      };
    });
    if (focused?.inToolbar) {
      reachedToolbar = true;
      expect(focused.name.length).toBeGreaterThan(0);
      break;
    }
  }
  expect(reachedToolbar).toBe(true);

  // The layers panel is reachable and arrow keys move through the tree.
  await page.locator('[data-canvas-frame-row="frame-1"]').click();
  const layersPanel = page.locator("[data-canvas-layers-panel]");
  const firstRow = layersPanel.locator("[data-canvas-layer-row]").first();
  await expect(firstRow).toBeVisible();
  await firstRow.focus();
  const before = await firstRow.getAttribute("data-canvas-layer-row");
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        return active?.getAttribute("data-canvas-layer-row") ?? null;
      }),
    )
    .not.toBe(before);
});
