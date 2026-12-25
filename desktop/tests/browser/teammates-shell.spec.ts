import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 960 } });

type HarnessInternals = {
  invoke: (
    command: string,
    args?: Record<string, unknown>,
  ) => Promise<unknown>;
  [key: string]: unknown;
};

type TeammateWindowState = {
  __tmCalls: string[];
  __tmUpdates: Array<Record<string, unknown>>;
  __tmUpserts: Array<Record<string, unknown>>;
  __tmVibeLoads: string[];
  __tmPageErrors: string[];
  __tmRejections: string[];
  __tmConsoleErrors: string[];
  __TAURI_INTERNALS__: HarnessInternals;
  isTauri?: boolean;
};

test("Crew shell mode loads teammates, runs their chat surface, and returns to Chat", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(String(error));
  });

  await page.addInitScript(() => {
    const state = window as unknown as TeammateWindowState;
    state.isTauri = true;
    state.__tmCalls = [];
    state.__tmUpdates = [];
    state.__tmUpserts = [];
    state.__tmVibeLoads = [];
    state.__tmPageErrors = [];
    state.__tmRejections = [];
    state.__tmConsoleErrors = [];
    localStorage.setItem("vibegrid:teammates-intro-seen", "1");
    localStorage.removeItem("vibegrid:open-teammate");

    window.addEventListener("unhandledrejection", (event) => {
      state.__tmRejections.push(String(event.reason?.stack ?? event.reason));
    });
    const originalConsoleError = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      const first = args[0] as { stack?: string } | undefined;
      state.__tmConsoleErrors.push(
        args.map((item) => String(item)).join(" ") +
          (first?.stack ? `\nSTACK:${first.stack.slice(0, 900)}` : ""),
      );
      originalConsoleError(...args);
    };

    const now = Date.now();
    const lead = {
      id: "tm-lead",
      kind: "main",
      name: "Lead",
      role: "Coordinates your crew and routes work",
      mascot: { shape: "circle", color: "#1a80fa" },
      scope: { projects: "all", paths: [] },
      chatModelSelection: { harness: "claude", model: "" },
      autonomy: "auto",
      pinnedSkills: [],
      pinned: true,
      sessionId: "tm-lead-session",
      status: "idle",
      revision: 1,
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
      instructions: "Coordinate the crew.",
      memory: "",
      rules: [],
    };
    const frontend = {
      id: "tm-frontend",
      kind: "specialist",
      name: "Frontend",
      role: "Builds UI features",
      mascot: { shape: "square", color: "#1a80fa" },
      scope: { projects: "all", paths: [] },
      chatModelSelection: { harness: "claude", model: "" },
      autonomy: "auto",
      pinnedSkills: [],
      pinned: false,
      sessionId: "tm-frontend-session",
      status: "idle",
      revision: 1,
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
      instructions: "Build clean interfaces.",
      memory: "",
      rules: [],
    };
    let profiles = [lead, frontend];
    const settings = {
      recapMode: "request",
      controlWithoutAsking: true,
      mergeProofEnabled: false,
      maxParallelTasks: 8,
      floatingTrayEnabled: true,
    };
    const snapshot = () => ({
      profiles,
      settings,
      delegations: [],
      tasks: [],
      cards: [],
      reactions: [],
      watches: [],
      legacyImported: true,
      fetchedAt: Date.now(),
    });
    const records: Record<string, Record<string, unknown>> = {
      "tm-lead-session": {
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
          { id: "lead-b1", role: "user", text: "Hello Lead" },
          { id: "lead-b2", role: "assistant", text: "Lead is ready to coordinate." },
        ],
      },
    };

    let internals: HarnessInternals | undefined;
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      enumerable: true,
      get: () => internals,
      set: (value: HarnessInternals) => {
        const baseInvoke = value.invoke;
        const wrappedInvoke = async (
          command: string,
          args: Record<string, unknown> = {},
        ): Promise<unknown> => {
          state.__tmCalls.push(command);
          if (command === "teammates_ensure_main") return lead;
          if (command === "teammates_import_legacy") return snapshot();
          if (command === "teammates_snapshot") return snapshot();
          if (command === "teammates_update") {
            state.__tmUpdates.push(args);
            const patch = (args.patch ?? {}) as Record<string, unknown>;
            const id = String(args.id ?? "");
            profiles = profiles.map((profile) => {
              if (profile.id !== id) return profile;
              const next = { ...profile };
              if (typeof patch.role === "string") next.role = patch.role;
              if (typeof patch.instructions === "string")
                next.instructions = patch.instructions;
              next.revision += 1;
              return next;
            });
            const updated = profiles.find((profile) => profile.id === id);
            return updated ?? lead;
          }
          if (
            command === "teammates_claim_outbox" ||
            command === "teammates_matching_rule"
          )
            return [];
          if (command.startsWith("teammates_")) return null;
          if (command === "vibe_session_get") {
            const sessionId = String(args.sessionId ?? "");
            state.__tmVibeLoads.push(sessionId);
            return records[sessionId] ?? null;
          }
          if (command === "vibe_session_upsert") {
            state.__tmUpserts.push(args);
            const session = args.session as Record<string, unknown>;
            const id = String(session.id);
            const previous = records[id];
            const previousBlocks = Array.isArray(previous?.blocks)
              ? (previous?.blocks as Array<{ id: string }>)
              : [];
            const incoming = Array.isArray(session.blocks)
              ? (session.blocks as Array<{ id: string }>)
              : [];
            const blocks =
              args.blocksChanged === false
                ? previousBlocks
                : args.appendOnly && previousBlocks.length > 0
                  ? [...previousBlocks, ...incoming]
                  : incoming;
            records[id] = { ...(previous ?? {}), ...session, blocks };
            return {
              id,
              cwd: session.cwd,
              harness: session.harness,
              model: session.model,
              runtimeMode: session.runtimeMode,
              title: session.title,
              createdAt: session.createdAt ?? now,
              updatedAt: Date.now(),
            };
          }
          if (command === "remote_machines") return [];
          if (command === "resolve_project_location") {
            return { path: String(args.path ?? ""), identity: "unix:1:2" };
          }
          if (command === "vibe_chat_take") return [];
          try {
            return await baseInvoke(command, args);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message.startsWith("Unavailable fixture service")
            ) {
              if (command.startsWith("plugin:window|is_")) return false;
              if (
                command.startsWith("list_") ||
                command.endsWith("_list") ||
                command.includes("machines") ||
                command.includes("pending") ||
                command.includes("requests")
              ) {
                return [];
              }
              return null;
            }
            throw error;
          }
        };
        internals = { ...value, invoke: wrappedInvoke };
      },
    });
  });

  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();

  const modes = page.getByRole("group", { name: "Workspace mode" });
  await modes.waitFor();
  const chatButton = modes.getByRole("button", { name: "Chat", exact: true });
  const crewButton = modes.getByRole("button", { name: "Crew", exact: true });
  await expect(chatButton).toHaveAttribute("aria-pressed", "true");
  await expect(crewButton).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[aria-label="Crew"]')).toHaveCount(0);

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as TeammateWindowState).__tmCalls.indexOf(
            "teammates_snapshot",
          ),
      ),
    )
    .toBeGreaterThanOrEqual(0);
  const initOrder = await page.evaluate(() => {
    const calls = (window as unknown as TeammateWindowState).__tmCalls;
    return [
      calls.indexOf("teammates_ensure_main"),
      calls.indexOf("teammates_import_legacy"),
      calls.indexOf("teammates_snapshot"),
    ];
  });
  expect(initOrder[0]).toBeGreaterThanOrEqual(0);
  expect(initOrder[1]).toBeGreaterThan(initOrder[0]);
  expect(initOrder[2]).toBeGreaterThan(initOrder[1]);

  await crewButton.click();
  const crewRail = page.locator('[aria-label="Crew"]');
  await expect(crewRail).toBeVisible();
  await expect(crewButton).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-teammates-page="tm-lead"]')).toBeVisible();
  const leadThread = page.getByRole("region", { name: "Chat with Lead" });
  await expect(leadThread).toBeVisible();
  await expect(leadThread).toContainText("Hello Lead");
  await expect(leadThread).toContainText("Lead is ready to coordinate.");
  await expect(page.locator("[data-workspace-home]")).toBeHidden();
  await expect(page.locator("[data-workspace-home]")).toHaveAttribute(
    "aria-hidden",
    "true",
  );

  await crewRail.locator("button", { hasText: "Frontend" }).first().click();
  await expect(page.locator('[data-teammates-page="tm-frontend"]')).toBeVisible();
  const frontendThread = page.getByRole("region", { name: "Chat with Frontend" });
  await expect(frontendThread).toBeVisible();
  await expect(frontendThread.locator('[data-greeting="true"]')).toContainText(
    "I'm Frontend.",
  );

  await expect(
    frontendThread.locator('[data-session-key="tm-frontend-session"]'),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as TeammateWindowState).__tmVibeLoads.includes(
          "tm-frontend-session",
        ),
      ),
    )
    .toBe(true);

  const composer = page.getByRole("textbox", { name: "Message Frontend" });
  await composer.fill("Summarize the repo layout");
  await composer.press("Enter");
  await expect(frontendThread).toContainText("Summarize the repo layout");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const upserts = (window as unknown as TeammateWindowState).__tmUpserts;
        return upserts.some((entry) => {
          const session = entry.session as
            | { id?: string; blocks?: Array<{ text?: string }> }
            | undefined;
          return (
            session?.id === "tm-frontend-session" &&
            (session.blocks ?? []).some((block) =>
              String(block.text ?? "").includes("Summarize the repo layout"),
            )
          );
        });
      }),
    )
    .toBe(true);

  await frontendThread.getByRole("button", { name: "Edit Frontend" }).click();
  const editDialog = page.getByRole("dialog").filter({ hasText: "Save changes" });
  await expect(editDialog).toBeVisible();
  await expect(editDialog.getByText("Projects", { exact: true })).toBeVisible();
  await editDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editDialog).toHaveCount(0);

  await crewRail.locator("button", { hasText: "Lead" }).first().click();
  await expect(page.locator('[data-teammates-page="tm-lead"]')).toBeVisible();
  await leadThread.getByRole("button", { name: "Edit Lead", exact: true }).click();
  const leadDialog = page.getByRole("dialog").filter({ hasText: "Save changes" });
  await expect(leadDialog).toBeVisible();
  await expect(leadDialog.getByLabel("Teammate name")).toBeDisabled();
  await expect(leadDialog.getByText("Projects", { exact: true })).toHaveCount(0);
  await leadDialog.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(leadDialog).toHaveCount(0);
  const mainUpdate = await page.evaluate(() => {
    const updates = (window as unknown as TeammateWindowState).__tmUpdates;
    return updates.find((entry) => entry.id === "tm-lead") ?? null;
  });
  expect(mainUpdate).not.toBeNull();
  expect((mainUpdate?.patch as Record<string, unknown>) ?? {}).not.toHaveProperty(
    "scope",
  );
  expect(mainUpdate?.patch).not.toHaveProperty("name");

  await chatButton.click();
  await expect(chatButton).toHaveAttribute("aria-pressed", "true");
  await expect(crewButton).toHaveAttribute("aria-pressed", "false");
  await expect(crewRail).toHaveCount(0);
  await expect(page.locator("[data-teammates-page]")).toHaveCount(0);
  await expect(page.locator("[data-workspace-home]")).not.toHaveAttribute(
    "aria-hidden",
    "true",
  );

  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("vibegrid:teammates-new-dialog", { detail: {} }),
    );
  });
  await expect(page.getByLabel("Teammate name")).toBeVisible();
  await page
    .getByRole("dialog")
    .filter({ has: page.getByLabel("Teammate name") })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(page.getByLabel("Teammate name")).toHaveCount(0);

  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("vibegrid:teammates-open", {
        detail: { teammateId: "tm-frontend" },
      }),
    );
  });
  await expect(page.locator('[data-teammates-page="tm-frontend"]')).toBeVisible();
  await expect(crewButton).toHaveAttribute("aria-pressed", "true");

  const diagnostics = await page.evaluate(() => {
    const state = window as unknown as TeammateWindowState;
    return {
      rejections: state.__tmRejections,
      consoleErrors: state.__tmConsoleErrors,
    };
  });
  expect(pageErrors).toEqual([]);
  expect(diagnostics.rejections).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
});
