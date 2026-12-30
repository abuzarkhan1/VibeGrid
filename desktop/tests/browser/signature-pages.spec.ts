import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

type Reply = (args: Record<string, unknown>) => unknown;
type Bridge = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
};
type Seed = "pages" | "crew" | "onboarding";

async function open(page: Page, mode: "light" | "dark", seed: Seed) {
  await page.addInitScript((kind) => {
    const now = Date.now();
    const iso = (minutes: number) =>
      new Date(now - minutes * 60_000).toISOString();
    localStorage.setItem("vibegrid:teammates-intro-seen", "1");
    if (kind === "onboarding") {
      localStorage.removeItem("vibegrid:onboarding:v1");
      localStorage.removeItem("vibegrid.recentProjects");
    }
    const note = (id: string, title: string, body: string, tags: string[]) => ({
      id,
      slug: id,
      title,
      body,
      tags,
      sourceCwd: "/fixture/project",
      slugPending: false,
      createdAt: now - 9_000_000,
      updatedAt: now - 600_000,
    });
    const notes = [
      note(
        "release",
        "Release checklist",
        "# Before release\n\nRun the **full suite** and read `CHANGELOG.md`.\n\n- [x] Unit tests\n- [ ] Native check\n\n> Keep the draft open until review.\n\n```ts\nconst ready = true;\n```\n\n[Release guide](https://example.com)",
        ["release", "qa"],
      ),
      note("ideas", "Sidebar ideas", "Group chats by project.", ["design"]),
      note("standup", "Standup", "Finished the import flow.", []),
    ];
    const label = (name: string, color: string) => ({ name, color });
    const work = (
      kind: string,
      number: number,
      title: string,
      state: string,
      draft = false,
    ) => ({
      kind,
      number,
      title,
      state,
      draft,
      url: `https://github.com/acme/project/${kind === "pr" ? "pull" : "issues"}/${number}`,
      createdAt: iso(4000),
      updatedAt: iso(number),
      labels: [label("bug", "d73a4a"), label("ui", "a2eeef")],
      assignees: [{ login: "octo" }],
      repo: "acme/project",
    });
    const items = [
      work("pr", 12, "Keep drafts when the window reloads", "OPEN"),
      work("pr", 18, "Refresh the settings layout", "OPEN", true),
      work("pr", 24, "Remove the unused splash screen", "MERGED"),
      work("issue", 31, "Search misses renamed files", "OPEN"),
      work("issue", 40, "Terminal cursor blinks twice", "CLOSED"),
    ];
    const comment = (id: string, author: string, body: string) => ({
      id,
      kind: "comment",
      author,
      body,
      createdAt: iso(90),
      url: "",
      state: "",
      path: "",
      line: null,
      resolved: false,
      threadId: "",
      replies: [],
    });
    const check = (name: string, state: string) => ({
      name,
      workflow: "CI",
      state,
      url: null,
      startedAt: iso(30),
      completedAt: state === "pending" ? null : iso(20),
    });
    const mate = (
      id: string,
      kind: string,
      name: string,
      role: string,
      shape: string,
      color: string,
    ) => ({
      id,
      kind,
      name,
      role,
      mascot: { shape, color },
      scope: { projects: "all", paths: [] },
      chatModelSelection: { harness: "claude", model: "" },
      autonomy: "auto",
      pinnedSkills: [],
      pinned: kind === "main",
      sessionId: `${id}-session`,
      status: "idle",
      revision: 1,
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
      instructions: "Work carefully.",
      memory: "",
      rules: [],
    });
    const lead = mate("tm-lead", "main", "Lead", "Routes work", "circle", "#1a80fa");
    const profiles = [
      lead,
      mate("tm-frontend", "specialist", "Frontend", "Builds UI", "square", "#8a63d2"),
      mate("tm-review", "specialist", "Reviewer", "Checks changes", "circle", "#2f9e62"),
    ];
    const task = (taskId: string, teammateId: string, title: string, state: string) => ({
      taskId,
      teammateId,
      targetProjectCwd: "/fixture/project",
      title,
      state,
      stoppedByUser: false,
      workerSessionId: `worker-${taskId}`,
      branch: `crew/${taskId}`,
      brief: title,
      revision: 1,
      createdAt: now - 3_000_000,
      updatedAt: now - 60_000,
    });
    const snapshot = () => ({
      profiles,
      settings: {
        recapMode: "request",
        controlWithoutAsking: true,
        mergeProofEnabled: false,
        maxParallelTasks: 8,
        floatingTrayEnabled: true,
      },
      delegations: [],
      tasks: [
        task("sidebar", "tm-frontend", "Build sidebar", "working"),
        task("contrast", "tm-review", "Review contrast", "done"),
        task("import", "tm-frontend", "Fix import flow", "failed"),
      ],
      cards: [],
      reactions: [],
      watches: [],
      legacyImported: true,
      fetchedAt: now,
    });
    const chat = {
      id: "tm-lead-session",
      cwd: "/fixture/project",
      harness: "claude",
      model: "",
      modelSettings: {},
      runtimeMode: "auto",
      title: "Lead",
      createdAt: now - 10_000,
      updatedAt: now - 5_000,
      blocks: [
        { id: "a", role: "user", text: "Split the sidebar work" },
        {
          id: "b",
          role: "assistant",
          text: "**Frontend** builds it, then **Reviewer** checks contrast.\n\n- Keep `rail-row` spacing\n- Test both themes\n\n| Task | State |\n|---|---|\n| Sidebar | Working |",
        },
        { id: "c", role: "user", text: "Share the result here" },
      ],
    };
    const replies: Record<string, Reply> = {
      notes_list: () => notes,
      notes_get: (args) => notes.find((entry) => entry.id === args.id) ?? notes[0],
      notes_upsert: (args) => ({ ...notes[0], ...(args.note as object) }),
      azure_devops_status: () => ({ connected: false }),
      gitlab_status: () => ({ connected: false }),
      jira_status: () => ({ connected: false }),
      linear_status: () => ({ connected: false }),
      git_github_status: () => ({ connected: true, installed: true, authenticated: true }),
      git_github_repo: () => "acme/project",
      git_github_repositories: () => ["acme/project"],
      git_github_work_items: (args) => {
        const query = (args.query ?? args) as { kind?: string };
        return items.filter((item) => !query.kind || item.kind === query.kind);
      },
      git_github_work_item_details: () => ({
        body: "## Why\n\nReloading lost the draft.\n\n- Save on change\n- Restore after launch\n\n`draftStore` owns the state.",
        author: "octo",
        baseRefName: "main",
        headRefName: "fix/drafts",
        reviewDecision: "REVIEW_REQUIRED",
      }),
      git_github_work_item_thread: () => ({
        comments: [
          comment("1", "octo", "Tested on two windows."),
          comment("2", "reviewer", "Please cover **undo** too."),
        ],
        commits: [
          {
            oid: "abc1234567",
            messageHeadline: "Save drafts on change",
            author: "octo",
            committedDate: iso(120),
            url: "",
          },
        ],
        truncated: false,
        reviewDecision: "REVIEW_REQUIRED",
        baseRefName: "main",
        headRefName: "fix/drafts",
      }),
      git_github_pr_checks: () => ({
        headOid: "abc1234567",
        state: "open",
        checks: [check("unit", "pass"), check("browser", "fail"), check("lint", "pending")],
      }),
      git_github_pr_diff: () => ({
        additions: 1,
        deletions: 1,
        files: [{ path: "src/draft.ts", additions: 1, deletions: 1 }],
        patch:
          "diff --git a/src/draft.ts b/src/draft.ts\n--- a/src/draft.ts\n+++ b/src/draft.ts\n@@ -1 +1 @@\n-const saved = false;\n+const saved = true;\n",
        truncated: false,
      }),
      analytics_available: () => true,
      remote_machines: () => [],
      vibe_chat_take: () => [],
      vibe_session_get: (args) =>
        args.sessionId === chat.id ? chat : null,
      resolve_project_location: (args) => ({
        path: String(args.path ?? ""),
        identity: "unix:1:2",
      }),
    };
    if (kind === "onboarding") replies.default_cwd = () => "~";
    if (kind === "crew") {
      (window as unknown as { isTauri?: boolean }).isTauri = true;
      Object.assign(replies, {
        teammates_ensure_main: () => lead,
        teammates_import_legacy: snapshot,
        teammates_snapshot: snapshot,
        teammates_claim_outbox: () => [],
        teammates_matching_rule: () => [],
      });
    }
    let internals: Bridge | undefined;
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      enumerable: true,
      get: () => internals,
      set: (value: Bridge) => {
        const base = value.invoke;
        internals = {
          ...value,
          invoke: async (command, args = {}) => {
            const reply = replies[command];
            if (reply) return reply(args);
            if (command.startsWith("teammates_")) return null;
            try {
              return await base(command, args);
            } catch (error) {
              if (!String(error).includes("Unavailable fixture service"))
                throw error;
              if (command.startsWith("plugin:window|is_")) return false;
              return /^list_|_list$|machines|pending|requests/.test(command)
                ? []
                : null;
            }
          },
        };
      },
    });
  }, seed);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/tests/browser/workspace-performance.html${seed === "onboarding" ? "?empty" : ""}`,
  );
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate(async (scheme) => {
    const settings = "/src/features/settings/model/appearance.ts";
    const themes = "/src/features/themes/library.ts";
    const appearance = await import(settings);
    const library = await import(themes);
    appearance.saveThemePreference(scheme);
    appearance.applyThemePreference(scheme);
    library.activate("signature");
    await document.fonts.ready;
  }, mode);
}

async function check(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  if (info.project.name !== "chromium") return;
  const result = await new AxeBuilder({ page })
    .withRules(["color-contrast"])
    .analyze();
  expect
    .soft(
      result.violations.flatMap((violation) =>
        violation.nodes.map((node) => [
          name,
          node.html.slice(0, 160),
          node.any[0]?.message,
        ]),
      ),
    )
    .toEqual([]);
}

async function view(page: Page, label: string) {
  const rail = page.getByRole("navigation", {
    name: /^(Projects|Project shortcuts)$/,
  });
  const target = rail.getByRole("button", { name: label, exact: true });
  if (!(await target.isVisible())) {
    if (label === "Notes")
      await rail.getByRole("button", { name: "Toggle Projects", exact: true }).click();
    else await rail.getByRole("button", { name: "More tools", exact: true }).click();
  }
  await target.click();
}

for (const mode of ["light", "dark"] as const) {
  test(`Signature ${mode} notes and pull requests with content`, async ({ page }, info) => {
    test.setTimeout(45_000);
    await open(page, mode, "pages");
    await view(page, "PRs");
    const inbox = page.getByRole("region", { name: "PRs", exact: true });
    await inbox.getByText("Keep drafts when the window reloads").first().click();
    await expect(inbox.getByText("Reloading lost the draft.")).toBeVisible();
    await check(page, info, "pr-overview");
    for (const tab of await inbox.getByRole("tablist").last().getByRole("tab").all()) {
      await tab.click();
      await page.waitForTimeout(250);
      await check(page, info, `pr-${(await tab.innerText()).replace(/\W+/g, "-")}`);
    }
    await view(page, "Notes");
    await page.getByText("Release checklist").first().click();
    await expect(page.locator("[data-app-notes]")).toContainText("full suite");
    await check(page, info, "notes");
  });

  test(`Signature ${mode} Crew with tasks`, async ({ page }, info) => {
    test.setTimeout(45_000);
    await open(page, mode, "crew");
    await page
      .getByRole("group", { name: "Workspace mode" })
      .getByRole("button", { name: "Crew", exact: true })
      .click();
    await expect(page.locator('[data-teammates-page="tm-lead"]')).toContainText(
      "Share the result here",
    );
    await check(page, info, "crew-chat");
    const rail = page.locator('[aria-label="Crew"]').first();
    for (const label of ["Mission Control", "Tasks", "Playbooks", "#crew War Room"]) {
      await rail.getByText(label, { exact: true }).first().click();
      await page.waitForTimeout(400);
      await check(page, info, `crew-${label.replace(/\W+/g, "-")}`);
      if (label === "Playbooks") await page.keyboard.press("Escape");
    }
  });

  test(`Signature ${mode} onboarding steps`, async ({ page }, info) => {
    test.setTimeout(45_000);
    await open(page, mode, "onboarding");
    const dialog = page.getByRole("dialog").filter({ hasText: "Welcome to VibeGrid" });
    await expect(dialog).toBeVisible();
    for (let step = 0; step < 7; step += 1) {
      await check(page, info, `onboarding-${step}`);
      const next = page.getByRole("dialog").getByRole("button", { name: /^(Get started|Continue)$/ });
      if (!(await next.isVisible())) break;
      await next.click();
      await page.waitForTimeout(250);
    }
  });
}
