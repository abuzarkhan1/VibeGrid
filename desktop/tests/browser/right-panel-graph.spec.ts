import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

test("renders the git history graph inside the docked Changes tab", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    // The dock starts empty; this test docks the Changes tab it inspects.
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    const sha = (index: number) => index.toString(16).padStart(40, "0");
    const commits = Array.from({ length: 80 }, (_, index) => ({
      sha: sha(index + 1),
      shortSha: sha(index + 1).slice(-7),
      parents: index < 79 ? [sha(index + 2)] : [],
      subject: `Graph commit ${index + 1}`,
      author: "Fixture author",
      timestamp: 1_760_000_000 - index * 60,
      refs: index === 0 ? [{ name: "main", kind: "local" }] : [],
      head: index === 0,
    }));
    // Several merged branches make all lane and label colors visible in previews.
    const parents = [
      [2, 6],
      [3, 8],
      [4, 10],
      [5, 12],
      [14, 16],
      [7],
      [14],
      [9],
      [14],
      [11],
      [14],
      [13],
      [14],
      [15],
      [17],
      [17],
    ];
    parents.forEach((ids, index) => {
      commits[index]!.parents = ids.map(sha);
    });
    for (const [index, name, kind] of [
      [5, "origin/main", "remote"],
      [7, "feature/sidebar", "local"],
      [9, "fix/streaming", "local"],
      [11, "feature/search", "local"],
      [15, "feature/history", "local"],
    ] as const)
      commits[index]!.refs = [{ name, kind }];
    const historyWindow = window as typeof window & {
      historyCommands: string[];
    };
    historyWindow.historyCommands = [];
    let internals: Record<string, unknown>;
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      get: () => internals,
      set: (value) => {
        const original = value.invoke;
        value.invoke = (command: string, args: unknown) => {
          if (command === "git_history") {
            historyWindow.historyCommands.push(command);
            return Promise.resolve({ head: sha(1), commits });
          }
          if (command === "git_commit_files") return Promise.resolve([]);
          return original(command, args);
        };
        internals = value;
      },
    });
  });
  await page.goto("/tests/browser/workspace-performance.html");
  const dock = page.getByRole("tablist", { name: "Workspace" });
  await expect(dock.getByRole("tab")).toHaveCount(2);
  await expect(
    dock.getByRole("tab", { name: "Explorer", exact: true }),
  ).toBeVisible();
  await expect(
    dock.getByRole("tab", { name: "Environment", exact: true }),
  ).toHaveCount(0);
  await expect(
    dock.getByRole("tab", { name: "History", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("complementary", { name: "Project tools" }),
  ).toHaveCount(0);

  const changes = dock.getByRole("tab", { name: /^Changes/ });
  await changes.click();
  await expect(changes).toHaveAttribute("aria-selected", "true");

  // The docked graph folds under its own header; the full History toolbar
  // (branch, search, refresh) belongs to the standalone surface.
  const collapse = page.getByRole("button", {
    name: "Collapse graph",
    exact: true,
  });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("toolbar", { name: "History", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".git-history-item")).toHaveCount(80);
  await expect(page.locator(".git-history-graph path").first()).toBeVisible();
  await expect(
    page.locator(".git-history-item").first(),
  ).toContainText("main");

  await page.locator(".git-history-item").first().click();
  await expect(page.locator(".git-history-item").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const commands = () =>
    page.evaluate(
      () =>
        (window as typeof window & { historyCommands: string[] })
          .historyCommands,
    );
  expect(
    (await commands()).filter((command) => command === "git_history").length,
  ).toBeGreaterThan(0);

  await collapse.click();
  await expect(
    page.getByRole("button", { name: "Expand graph", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".git-history-item")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Expand graph", exact: true })
    .click();
  await expect(page.locator(".git-history-item")).toHaveCount(80);
  await page.screenshot({ path: testInfo.outputPath("docked-history.png") });
});
