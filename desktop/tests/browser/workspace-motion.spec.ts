import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

test("motion follows navigation and an interrupted sidebar can reopen", async ({
  page,
}) => {
  await page.goto("/tests/browser/workspace-performance.html");
  const dock = page.locator("[data-sidebar-panel]");
  await expect(dock).toBeVisible();
  const toggle = page
    .locator("header [data-session-sidebar-toggle] button")
    .first();
  await toggle.evaluate(async (button: HTMLButtonElement) => {
    button.click();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    button.click();
  });
  await expect(dock).toHaveAttribute("data-sidebar-panel", "open");
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
  await expect(dock).toHaveCSS("width", "380px");

  await page
    .getByRole("button", { name: /^Settings/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await expect(page.locator(".settings-page")).toHaveCSS(
    "animation-name",
    "workspace-reveal",
  );
  await expect(dock).toHaveCount(0);
  await page.locator(".settings-nav").getByText("Appearance").click();
  await page
    .locator('nav[aria-label="Projects"]')
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(page.locator("[data-workspace-home]")).toHaveCSS(
    "animation-name",
    "surface-return",
  );
  await expect(dock).toHaveAttribute("data-sidebar-panel", "open");
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
});

test("reduced motion skips the panel slide and workspace return", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/workspace-performance.html");
  const home = page.locator("[data-workspace-home]");
  await expect(home).toBeVisible();
  await expect(home).toHaveCSS("animation-name", "none");
  const toggle = page
    .locator("header [data-session-sidebar-toggle] button")
    .first();
  await toggle.click();
  await expect(page.locator("[data-sidebar-panel]")).toHaveCount(0);
  await toggle.click();
  await expect(page.locator("[data-sidebar-panel]")).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
});

test("search dismisses cleanly and the left sidebar slides to hidden", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.collapsedProjectRailMode", "hidden");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  const rail = page.locator('nav[aria-label="Projects"]');
  const search = rail.getByRole("button", { name: "Search sessions" });
  await search.click();
  await expect(page.locator(".modal-panel")).toHaveCSS(
    "animation-name",
    "modal-panel-in",
  );
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(page.locator("[data-app-search]")).toHaveCount(0);
  const toggle = rail.getByRole("button", { name: "Toggle Projects" });
  const slides = await toggle.evaluate(async (button: HTMLButtonElement) => {
    const nav = button.closest("nav")!;
    button.click();
    await new Promise(requestAnimationFrame);
    return nav.hasAttribute("data-rail-animating");
  });
  expect(slides).toBe(true);
  await expect(rail).toBeHidden();
  await expect(page.locator("html")).not.toHaveClass(/is-panel-animating/);
});
