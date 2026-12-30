import { expect, test, type Page } from "@playwright/test";

const PROJECT = "/fixture/project";
const ALPHA = "/fixture/alpha";
const NOW = Date.UTC(2026, 10, 9);

const alphaSessions = [
  {
    id: "alpha-1",
    cwd: ALPHA,
    harness: "codex",
    model: "gpt-5-codex",
    runtimeMode: "supervised",
    title: "Alpha planning",
    createdAt: NOW - 60_000,
    updatedAt: NOW - 30_000,
    archived: false,
    pinned: false,
  },
  {
    id: "alpha-2",
    cwd: ALPHA,
    harness: "codex",
    model: "gpt-5-codex",
    runtimeMode: "supervised",
    title: "Alpha review",
    createdAt: NOW - 120_000,
    updatedAt: NOW - 90_000,
    archived: false,
    pinned: false,
  },
];

const seed = {
  recents: [
    { path: PROJECT, openedAt: 2 },
    { path: ALPHA, openedAt: 1 },
  ],
  sessions: {
    [PROJECT]: [],
    [ALPHA]: alphaSessions,
  },
  records: Object.fromEntries(
    alphaSessions.map((session) => [
      session.id,
      {
        ...session,
        modelSettings: {},
        blocks: [
          {
            id: `${session.id}-u`,
            role: "user",
            text: `Work on ${session.title}`,
          },
        ],
      },
    ]),
  ),
};

test.use({ viewport: { width: 1400, height: 900 } });
test.setTimeout(180_000);

async function boot(page: Page) {
  await page.addInitScript((values) => {
    if (!localStorage.getItem("vibegrid.recentProjects"))
      localStorage.setItem(
        "vibegrid.recentProjects",
        JSON.stringify(values.recents),
      );
    if (!localStorage.getItem("vibegrid.fixtureSessions"))
      localStorage.setItem(
        "vibegrid.fixtureSessions",
        JSON.stringify(values.sessions),
      );
    if (!localStorage.getItem("vibegrid.fixtureRecords"))
      localStorage.setItem(
        "vibegrid.fixtureRecords",
        JSON.stringify(values.records),
      );
    if (!localStorage.getItem("vibegrid.sidebarTabOrder"))
      localStorage.setItem(
        "vibegrid.sidebarTabOrder",
        JSON.stringify(["files", "changes"]),
      );
  }, seed);
  await page.goto("/tests/browser/workspace-performance.html", {
    waitUntil: "commit",
  });
  await page.locator("[data-workspace-surface]").waitFor({ timeout: 120_000 });
  await expect(
    page.getByRole("navigation", { name: "Projects" }),
  ).toBeVisible();
}

function rail(page: Page) {
  return page.getByRole("navigation", { name: "Projects" });
}

function chats(page: Page, path: string) {
  return page.locator(`div[data-project-chats="${path}"]`);
}

function caret(page: Page, name: string) {
  return rail(page).getByRole("button", {
    name: new RegExp(`^(Expand|Collapse) ${name}$`),
  });
}

async function expandAlpha(page: Page) {
  await caret(page, "alpha").click();
  await expect(chats(page, ALPHA).locator("[data-session-card]")).toHaveCount(
    2,
  );
}

test("reopens a persisted general chat from recent chats", async ({ page }) => {
  const general = { ...alphaSessions[0], id: "general-1", cwd: "/fixture/chats/general-1", title: "General research" };
  await page.addInitScript((row) => {
    localStorage.setItem("vibegrid.fixtureGeneralSessions", JSON.stringify([row]));
    localStorage.setItem("vibegrid.fixtureRecords", JSON.stringify({ [row.id]: {
      ...row, modelSettings: {}, blocks: [{ id: "general-message", role: "user", text: "Research a topic" }],
    }}));
  }, general);
  await boot(page);
  await rail(page).getByRole("button", { name: /^General research/ }).click();
  await expect(page.getByText("Research a topic", { exact: true })).toBeVisible();
  await page.reload();
  await expect(rail(page).getByRole("button", { name: /^General research/ })).toBeVisible();
});

test("a new general chat does not become a project", async ({ page }) => {
  await boot(page);
  await rail(page).getByRole("button", { name: "New session", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What would you like to build?" })).toBeVisible();
  await expect(rail(page).getByRole("region", { name: "Recent chats" })).toBeVisible();
  await expect(rail(page).locator('[data-project-card^="/fixture/chats/"]')).toHaveCount(0);
});

test("opens project options without crashing the workspace", async ({
  page,
}) => {
  await boot(page);
  const project = rail(page).locator(`[data-project-card="${ALPHA}"]`);

  await project.hover();
  await project.getByRole("button", { name: "Project options" }).click();

  await expect(page.getByRole("menu")).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Archive", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("VibeGrid stopped unexpectedly", { exact: true }),
  ).toHaveCount(0);
});

test("nests each project's chats under its rail row", async ({ page }) => {
  await boot(page);

  await expect(chats(page, PROJECT).locator("[data-session-card]")).toHaveCount(
    6,
  );
  await expect(chats(page, PROJECT)).toContainText("Session 1");
  await expect(chats(page, ALPHA)).toHaveCount(0);

  await expandAlpha(page);
  await expect(chats(page, ALPHA)).toContainText("Alpha planning");
  await expect(chats(page, ALPHA)).toContainText("Alpha review");
  await expect(caret(page, "alpha")).toHaveAttribute("aria-expanded", "true");

  const dock = page.getByRole("tablist", { name: "Workspace" });
  await expect(dock.getByRole("tab")).toHaveCount(2);
  await expect(dock.getByRole("tab", { name: "Sessions" })).toHaveCount(0);
});

test("opens a conversation from another project's chats", async ({ page }) => {
  await boot(page);
  await expandAlpha(page);

  await chats(page, ALPHA).locator('[data-session-select="alpha-1"]').click();

  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Alpha planning",
  );
  await expect(
    rail(page).locator(`[data-project-card="${ALPHA}"] [data-selected]`),
  ).toBeVisible();
  await expect(chats(page, ALPHA)).toContainText("Alpha planning");
});

test("remembers an expanded project across a reload", async ({ page }) => {
  await boot(page);
  await expandAlpha(page);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("vibegrid.projectRailExpanded")),
    )
    .toContain(ALPHA);

  await page.reload();
  await page.locator("[data-workspace-surface]").waitFor();
  await expect(chats(page, ALPHA).locator("[data-session-card]")).toHaveCount(
    2,
  );
  await expect(caret(page, "alpha")).toHaveAttribute("aria-expanded", "true");
});

test("keeps project chats visible without the old rail filter", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vibegrid.sessionSidebarFilters",
      JSON.stringify({ hiddenHarnesses: ["codex"] }),
    );
  });
  await boot(page);
  await expandAlpha(page);

  await expect(
    rail(page).getByRole("button", { name: /^Filter sessions/ }),
  ).toHaveCount(0);
  await expect(rail(page).getByRole("button", { name: "Library" })).toHaveCount(
    0,
  );
  await rail(page).getByRole("button", { name: "PRs" }).click();
  await expect(page.getByRole("region", { name: "PRs" })).toBeVisible();
});

test("search opens a conversation from a project the rail has not loaded", async ({
  page,
}) => {
  await boot(page);
  await expect(chats(page, ALPHA)).toHaveCount(0);

  const trigger = rail(page).getByRole("button", { name: /^Search/ });
  await trigger.click();
  const search = page.locator("[data-app-search]");
  await expect(search).toBeVisible();
  const input = search.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(search.getByRole("option", { name: /Session 1/ })).toBeVisible();
  await expect(search.getByRole("option", { name: "New session" })).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowDown");
  await expect(search.getByRole("option", { name: /Open folder/ })).toHaveAttribute("aria-selected", "true");
  await search.getByRole("button", { name: "Actions" }).click();
  await expect(search.getByRole("option")).toHaveCount(2);
  await input.press("Escape");
  await expect(trigger).toBeFocused();

  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("Alpha planning");

  const hit = search.getByRole("option", { name: /Alpha planning/ });
  await expect(hit).toBeVisible();
  await expect(hit).toContainText("alpha");
  await hit.click();

  await expect(page.locator("[data-app-search]")).toHaveCount(0);
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText(
    "Alpha planning",
  );
  await expect(
    rail(page).locator(`[data-project-card="${ALPHA}"] [data-selected]`),
  ).toBeVisible();
  await expect(chats(page, ALPHA).locator("[data-session-card]")).toHaveCount(
    2,
  );
});

test("opens saved connectors from the rail instead of Settings", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.settingsSection", "connectors");
    localStorage.setItem(
      "vibegrid.fixtureConnectors",
      JSON.stringify([
        {
          id: "supabase-saved",
          preset: "supabase",
          label: "Supabase",
          url: "https://mcp.supabase.com/mcp",
          accountLabel: null,
          status: "connected",
          errorCode: null,
          createdAtMs: 1,
          lastUsedAtMs: null,
        },
      ]),
    );
  });
  await boot(page);

  await rail(page).getByRole("button", { name: "More tools" }).click();
  await rail(page)
    .getByRole("button", { name: "Connectors", exact: true })
    .click();
  const plugins = page.getByRole("region", { name: "Connectors" });
  await expect(plugins.getByText("Supabase", { exact: true })).toBeVisible();
  await expect(
    plugins.getByRole("button", { name: "Connect custom server" }),
  ).toBeVisible();

  await rail(page)
    .getByRole("button", { name: /^Settings\b/ })
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
  await expect(
    rail(page).locator('[aria-label="Settings"]').getByRole("button", { name: "Connectors" }),
  ).toHaveCount(0);
  await expect(
    rail(page).getByRole("button", { name: "MCP", exact: true }),
  ).toBeVisible();

  await rail(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(plugins).toBeVisible();
  await rail(page).getByRole("button", { name: "PRs" }).click();
  await expect(plugins).toHaveCount(0);
  await expect(page.getByRole("region", { name: "PRs" })).toBeVisible();
});

test("switches between Connectors and Usage without showing both", async ({
  page,
}) => {
  await boot(page);
  await rail(page).getByRole("button", { name: "More tools" }).click();
  await rail(page)
    .getByRole("button", { name: "Connectors", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "Connectors" })).toBeVisible();

  await rail(page)
    .getByRole("button", { name: "Usage & Analytics", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Usage & Analytics" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Connectors" })).toHaveCount(0);

  await rail(page)
    .getByRole("button", { name: "Connectors", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "Connectors" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Usage & Analytics" }),
  ).toHaveCount(0);
});

test("ships the Classic layout alone: no inset root and no layout picker", async ({
  page,
}) => {
  await boot(page);

  const rootClass = await page.evaluate(
    () => document.documentElement.className,
  );
  expect(rootClass).not.toContain("layout-inset");
  await expect(page.locator("html.layout-inset")).toHaveCount(0);

  await rail(page)
    .getByRole("button", { name: /^Settings\b/ })
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  const settings = page.locator("[data-app-settings]");
  await expect(settings).toBeVisible();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await expect(settings).toContainText("Collapsed project rail");
  await expect(settings.getByText("Focused", { exact: true })).toHaveCount(0);
  await expect(settings.getByText("Boxy", { exact: true })).toHaveCount(0);
  await expect(
    settings.getByRole("button", { name: /Focused|Boxy/ }),
  ).toHaveCount(0);
});

test("browses recent sessions across projects without duplicate rows", async ({ page }) => {
  await boot(page);
  const browse = async (view: string) => {
    await rail(page).getByRole("button", { name: /^Browse sessions/ }).click();
    await page.getByRole("menuitemcheckbox", { name: view, exact: true }).click();
  };
  await browse("Recent");
  const recent = rail(page).getByRole("region", { name: "Recent sessions" });
  await expect(recent.getByText("Session 1", { exact: true })).toHaveCount(1);
  await recent.getByText("Alpha planning", { exact: true }).click();
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText("Alpha planning");
  await browse("By project");
  await expect(chats(page, ALPHA)).toContainText("Alpha planning");
});

test("returns from review without losing the thread at narrow widths", async ({ page }) => {
  await boot(page);
  await page.setViewportSize({ width: 900, height: 620 });
  const panel = page.locator("#workspace-panel");
  await panel.getByRole("button", { name: "Back to chat" }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('[data-title-tab-active="true"]')).toContainText("Session 1");
});
