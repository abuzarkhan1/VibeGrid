import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

test("app views open one at a time from the project rail", async ({ page }) => {
  test.setTimeout(60_000);
  // The dock starts empty; this test needs the Explorer and Changes docked.
  await page.addInitScript(() => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    localStorage.setItem(
      "vibegrid.projectGroups",
      JSON.stringify([{ id: "hub-alpha", name: "Alpha", collapsed: false }]),
    );
    localStorage.setItem(
      "vibegrid.projectGroupAssignments",
      JSON.stringify({ "/fixture/project": "hub-alpha" }),
    );
  });
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate(() => {
    const fixture = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (
          command: string,
          args?: Record<string, unknown>,
        ) => Promise<unknown>;
      };
    };
    const base = fixture.__TAURI_INTERNALS__.invoke;
    fixture.__TAURI_INTERNALS__.invoke = (command, args) => {
      if (command === "session_goal_get") return Promise.resolve(null);
      if (command === "git_worktrees") {
        return Promise.resolve({
          worktrees: [],
          defaultRoot: String(args?.cwd ?? ""),
        });
      }
      if (
        [
          "notes_list",
          "automations_list",
          "automation_runs_list",
          "automation_runs_recover",
        ].includes(command)
      ) {
        return Promise.resolve([]);
      }
      return base(command, args);
    };
  });

  const dock = page.getByRole("tablist", { name: "Workspace" });
  await expect(dock.getByRole("tab")).toHaveCount(2);
  await expect(
    dock.getByRole("tab", { name: "Explorer", exact: true }),
  ).toBeVisible();
  await expect(dock.getByRole("tab", { name: /^Changes/ })).toBeVisible();
  // Environment moved from the dock's tabs to the chrome cluster card.
  await expect(dock.getByRole("tab", { name: "Environment" })).toHaveCount(0);
  await expect(dock.getByRole("tab", { name: "Sessions" })).toHaveCount(0);

  const nav = page.getByRole("navigation", {
    name: /^(Projects|Project shortcuts)$/,
  });
  const visibleViews = page.locator(
    ":is([data-app-hubs],[data-app-inbox],[data-app-notes],[data-app-tasks],[data-app-board],[data-app-automations],[data-app-agents],[data-app-plugins],[data-app-usage]):visible",
  );
  const expandedViews = [
    { view: "hubs", label: "Cockpit" },
    { view: "inbox", label: "PRs" },
    { view: "tasks", label: "Tasks" },
    { view: "board", label: "Board" },
    { view: "automations", label: "Automations" },
    { view: "agents", label: "CLI Agent" },
    { view: "plugins", label: "Plugins" },
    { view: "usage", label: "Usage & Analytics" },
  ] as const;

  await nav.getByRole("button", { name: "More tools", exact: true }).click();
  for (const { view, label } of expandedViews) {
    await nav.getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator(`[data-app-${view}]`)).toBeVisible();
    await expect(visibleViews).toHaveCount(1);
    await expect(nav.locator("button.bg-selection")).toHaveCount(1);
  }

  // Back leaves the view for the session behind it.
  await nav.getByRole("button", { name: /^Back/ }).click();
  await expect(visibleViews).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Session",
  );

  // Search and Notes live on the compact rail rather than the expanded one.
  await nav
    .getByRole("button", { name: "Toggle Projects", exact: true })
    .click();
  const compactNav = page.getByRole("navigation", {
    name: "Project shortcuts",
  });
  await expect(compactNav).toBeVisible();
  for (const { view, label } of [
    { view: "hubs", label: "Cockpit" },
    { view: "search", label: "Search" },
    { view: "notes", label: "Notes" },
  ] as const) {
    const button = compactNav.getByRole("button", {
      name: label === "Search" ? /^Search\b/ : label,
      exact: label !== "Search",
    });
    await button.click();
    await expect(page.locator(`[data-app-${view}]`)).toBeVisible();
    await expect(visibleViews).toHaveCount(1);
    if (view === "search") {
      await expect(page.locator("[data-app-hubs]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-app-search]")).toHaveCount(0);
      continue;
    }
    await expect(button).toHaveClass(/bg-selection/);
  }

  await compactNav
    .getByRole("button", { name: "Expand projects", exact: true })
    .click();
  const projectsNav = page.getByRole("navigation", { name: "Projects" });
  await expect(projectsNav).toBeVisible();
  await projectsNav.getByRole("button", { name: /^Back/ }).click();
  await expect(visibleViews).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Session",
  );

  await projectsNav
    .getByRole("button", { name: "Usage & Analytics", exact: true })
    .click();
  await expect(page.locator("[data-app-usage]")).toBeVisible();
  await expect(visibleViews).toHaveCount(1);
});
