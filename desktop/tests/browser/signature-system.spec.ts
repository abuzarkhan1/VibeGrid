import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Mode = "light" | "dark";
const VIEWS = {
  hubs: "Cockpit",
  inbox: "PRs",
  tasks: "Tasks",
  agents: "CLI Agent",
  board: "Board",
  automations: "Automations",
  plugins: "Connectors",
};

async function open(page: Page, mode: Mode) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vibegrid.projectGroups",
      JSON.stringify([{ id: "hub-alpha", name: "Alpha", collapsed: false }]),
    );
    localStorage.setItem(
      "vibegrid.projectGroupAssignments",
      JSON.stringify({ "/fixture/project": "hub-alpha" }),
    );
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1320, height: 830 });
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate(async (scheme) => {
    const bridge = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (command: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    const base = bridge.invoke;
    bridge.invoke = (command, args) =>
      /^(notes_list|automations_list|automation_runs_list|automation_runs_recover)$/.test(
        command,
      )
        ? Promise.resolve([])
        : base(command, args);
    const settings = "/src/features/settings/model/appearance.ts";
    const themes = "/src/features/themes/library.ts";
    const appearance = await import(settings);
    const library = await import(themes);
    appearance.saveThemePreference(scheme);
    appearance.applyThemePreference(scheme);
    library.activate("signature");
    await document.fonts.ready;
  }, mode);
  await expect(page.locator("html")).toHaveAttribute(
    "data-design",
    "signature",
  );
}

async function openView(page: Page, label: string) {
  const nav = page.getByRole("navigation", {
    name: /^(Projects|Project shortcuts)$/,
  });
  const target = nav.getByRole("button", { name: label, exact: true });
  if (!(await target.isVisible()))
    await nav.getByRole("button", { name: "More tools", exact: true }).click();
  await target.click();
}

for (const mode of ["light", "dark"] as const) {
  test(`every app view stays readable in Signature ${mode}`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Axe reference engine");
    test.setTimeout(90_000);
    await open(page, mode);
    for (const [id, label] of Object.entries(VIEWS)) {
      await openView(page, label);
      await page.locator(`[data-app-${id}]`).first().waitFor();
      const result = await new AxeBuilder({ page })
        .withRules(["color-contrast"])
        .analyze();
      expect(
        result.violations.flatMap((violation) =>
          violation.nodes.map((node) => [
            id,
            node.target.join(" "),
            node.any[0]?.message,
          ]),
        ),
      ).toEqual([]);
    }
  });

  test(`Signature ${mode} keeps its cards, switches and call to action`, async ({
    page,
  }) => {
    await open(page, mode);
    const active = page
      .locator(".rail-row")
      .filter({ has: page.locator('[data-session-select][aria-current="true"]') });
    const row = await active.last().evaluate((node) => {
      const style = getComputedStyle(node);
      return { shadow: style.boxShadow, fill: style.backgroundColor };
    });
    expect(row.shadow).not.toContain("2px 0px 0px 0px inset");
    expect(row.fill).toBe(
      mode === "light" ? "rgb(255, 255, 255)" : "rgb(40, 43, 48)",
    );
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--mode-fill")
          .trim(),
      ),
    ).toBe(mode === "light" ? "white" : "#3a3e44");

    await openView(page, "Board");
    const card = page.locator("[data-board-card-id]").first();
    await expect(card).toHaveCSS("border-radius", "14px");
    expect(await card.evaluate((node) => getComputedStyle(node).boxShadow)).not.toBe(
      "none",
    );
    const primary = page.locator(".vg-board button.primary").first();
    await expect(primary).toHaveCSS("border-radius", "999px");
    expect(
      await primary.evaluate((node) => getComputedStyle(node).backgroundImage),
    ).toContain("linear-gradient");
    await primary.hover();
    await expect(primary).toHaveCSS("background-color", "rgb(181, 227, 107)");
    await expect(primary).toHaveCSS("color", "rgb(10, 10, 10)");
  });
}

test("leaving Signature removes every remapped surface", async ({ page }) => {
  await open(page, "light");
  await openView(page, "Board");
  const card = page.locator("[data-board-card-id]").first();
  await expect(card).toHaveCSS("border-radius", "14px");
  await page.evaluate(async () => {
    const themes = "/src/features/themes/library.ts";
    (await import(themes)).undoTheme();
  });
  await expect(page.locator("html")).not.toHaveAttribute("data-design");
  await expect(card).not.toHaveCSS("border-radius", "14px");
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--vg-card"),
    ),
  ).toBe("");
});
