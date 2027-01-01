import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 960 } });

type HarnessInternals = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  [key: string]: unknown;
};

type VerifyWindowState = {
  __tmUpdates: Array<Record<string, unknown>>;
  __tmSettingsUpdates: Array<Record<string, unknown>>;
  __tmCreateInputs: Array<Record<string, unknown>>;
  __tmCreateManyInputs: Array<Array<Record<string, unknown>>>;
  __tmCreatedIds: string[];
  __tmLastCreatedId: string;
  __tmPageErrors: string[];
  __tmSnapshot: () => {
    profiles: Array<Record<string, unknown>>;
    tasks: Array<Record<string, unknown>>;
    reactions: Array<Record<string, unknown>>;
  };
  __TAURI_INTERNALS__: HarnessInternals;
  isTauri?: boolean;
};

type SeedOptions = {
  scheme?: string;
  onlyLead?: boolean;
  intro?: boolean;
  leadBlocks?: Array<Record<string, unknown>>;
  frontendBlocks?: Array<Record<string, unknown>>;
  tasks?: Array<Record<string, unknown>>;
  conflictProfileId?: string;
  conflictRevision?: number;
};

async function seedApp(page: Page, options: SeedOptions = {}): Promise<void> {
  await page.addInitScript((opts: SeedOptions) => {
    const state = window as unknown as VerifyWindowState;
    state.isTauri = true;
    state.__tmUpdates = [];
    state.__tmSettingsUpdates = [];
    state.__tmCreateInputs = [];
    state.__tmCreateManyInputs = [];
    state.__tmCreatedIds = [];
    state.__tmLastCreatedId = "";
    state.__tmPageErrors = [];
    localStorage.setItem("vibegrid:teammates-intro-seen", opts.intro?"0":"1");
    if (!localStorage.getItem("__tmSeedCleared")) {
      localStorage.removeItem("vibegrid:open-teammate");
      localStorage.removeItem("vibegrid:teammates-view-open");
      localStorage.setItem("__tmSeedCleared", "1");
    }
    if (opts.scheme) localStorage.setItem("vibegrid.colorScheme", opts.scheme);

    window.addEventListener("unhandledrejection", (event) => {
      state.__tmPageErrors.push(`rejection: ${String(event.reason?.stack ?? event.reason)}`);
    });
    window.addEventListener("error", (event) => {
      state.__tmPageErrors.push(`error: ${String(event.message)}`);
    });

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
    let profiles: Array<Record<string, unknown>> = opts.onlyLead ? [lead] : [lead, frontend];
    const settings = {
      recapMode: "request",
      controlWithoutAsking: true,
      mergeProofEnabled: false,
      maxParallelTasks: 8,
      floatingTrayEnabled: true,
    };
    let tasks: Array<Record<string, unknown>> = (opts.tasks ?? []).map((t) => ({ ...t }));
    let reactions: Array<Record<string, unknown>> = [];
    const snapshot = () => ({
      profiles,
      settings,
      delegations: [],
      tasks,
      cards: [],
      reactions,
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
        blocks: opts.leadBlocks ?? [
          { id: "lead-b1", role: "user", text: "Hello Lead", sentAt: now - 8_000 },
          { id: "lead-b2", role: "assistant", text: "Lead is ready to coordinate.", sentAt: now - 7_000 },
        ],
      },
      "tm-frontend-session": {
        id: "tm-frontend-session",
        cwd: "/fixture/project",
        harness: "claude",
        model: "",
        modelSettings: {},
        runtimeMode: "auto",
        title: "Frontend",
        createdAt: now - 10_000,
        updatedAt: now - 5_000,
        blocks: opts.frontendBlocks ?? [
          { id: "front-b1", role: "user", text: "Hello Frontend", sentAt: now - 8_000 },
        ],
      },
      "w-lead-1": {
        id: "w-lead-1",
        cwd: "/fixture/project-wt/task-1",
        harness: "claude",
        model: "",
        modelSettings: {},
        runtimeMode: "auto",
        title: "Build sidebar",
        createdAt: now - 5_000,
        updatedAt: now - 2_000,
        blocks: [
          { id: "w-b1", role: "user", text: "Implement the sidebar", sentAt: now - 5_000 },
          { id: "w-b2", role: "assistant", text: "Sidebar layout is in progress.", sentAt: now - 3_000 },
        ],
      },
    };

    let seq = 0;
    const buildProfile = (input: Record<string, unknown>): Record<string, unknown> => {
      seq += 1;
      const id = `tm-created-${seq}`;
      const name = String(input.name ?? `Mate ${seq}`);
      return {
        id,
        kind: "specialist",
        name,
        role: String(input.role ?? ""),
        mascot: input.mascot ?? { shape: "circle", color: "#1a80fa" },
        scope: input.scope ?? { projects: "all", paths: [] },
        chatModelSelection: {
          harness: input.chatHarness ?? "claude",
          model: input.chatModel ?? "",
        },
        autonomy: input.autonomy ?? "auto",
        pinnedSkills: input.pinnedSkills ?? [],
        pinned: input.pinned ?? true,
        sessionId: `s-${id}`,
        status: "idle",
        revision: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        instructions: String(input.instructions ?? ""),
        memory: "",
        rules: [],
      };
    };

    let internals: HarnessInternals | undefined;
    let conflictFired = false;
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
          if (command === "teammates_ensure_main")
            return profiles.find((p) => p.kind === "main") ?? lead;
          if (command === "teammates_import_legacy") return snapshot();
          if (command === "teammates_snapshot") return snapshot();
          if (command === "teammates_claim_outbox" || command === "teammates_matching_rule") return [];
          if (command === "teammates_create_task") {
            const input=args.input as Record<string,unknown>;
            const saved={...input,taskId:"created-task",state:"queued",revision:1,createdAt:Date.now(),updatedAt:Date.now(),stoppedByUser:false};
            tasks.push(saved);
            return saved;
          }
          if (command==="teammates_read_shared_memory")return "";
          if (command === "teammates_create") {
            const input = (args.input ?? {}) as Record<string, unknown>;
            state.__tmCreateInputs.push(input);
            const created = buildProfile(input);
            profiles = [...profiles, created];
            state.__tmCreatedIds.push(String(created.id));
            state.__tmLastCreatedId = String(created.id);
            return created;
          }
          if (command === "teammates_create_many") {
            const inputs = (args.inputs ?? []) as Array<Record<string, unknown>>;
            state.__tmCreateManyInputs.push(inputs);
            const createdList = inputs.map(buildProfile);
            profiles = [...profiles, ...createdList];
            state.__tmCreatedIds.push(...createdList.map((p) => String(p.id)));
            state.__tmLastCreatedId = String(createdList[0]?.id ?? "");
            return createdList;
          }
          if (command === "teammates_update") {
            const id = String(args.id ?? "");
            const current = profiles.find((p) => p.id === id);
            if (opts.conflictProfileId === id && !conflictFired && current) {
              conflictFired = true;
              const nextRev = opts.conflictRevision ?? 7;
              profiles = profiles.map((p) =>
                p.id === id ? { ...p, revision: nextRev } : p,
              );
              const serverProfile = profiles.find((p) => p.id === id)!;
              throw JSON.stringify({
                code: "conflict",
                currentRevision: nextRev,
                profile: serverProfile,
              });
            }
            state.__tmUpdates.push(args);
            const patch = (args.patch ?? {}) as Record<string, unknown>;
            profiles = profiles.map((p) => {
              if (p.id !== id) return p;
              return {
                ...p,
                ...patch,
                ...(patch.clearTaskModel === true ? { taskModelSelection: null } : {}),
                revision: Number(p.revision ?? 1) + 1,
                updatedAt: Date.now(),
              };
            });
            return profiles.find((p) => p.id === id) ?? current ?? lead;
          }
          if (command === "teammates_upsert_task") {
            const task = args.task as Record<string, unknown>;
            tasks = tasks.some((t) => t.taskId === task.taskId)
              ? tasks.map((t) => (t.taskId === task.taskId ? task : t))
              : [...tasks, task];
            return task;
          }
          if (command === "teammates_react") {
            const sessionId = String(args.sessionId);
            const messageId = String(args.messageId);
            const emoji = String(args.emoji);
            const actor = String(args.actor ?? "user");
            const exists = reactions.some(
              (r) =>
                r.sessionId === sessionId &&
                r.messageId === messageId &&
                r.emoji === emoji &&
                r.actor === actor,
            );
            reactions = exists
              ? reactions.filter(
                  (r) =>
                    !(
                      r.sessionId === sessionId &&
                      r.messageId === messageId &&
                      r.emoji === emoji &&
                      r.actor === actor
                    ),
                )
              : [...reactions, { sessionId, messageId, emoji, actor, createdAt: Date.now() }];
            return null;
          }
          if (command === "teammates_update_settings") {
            const patch = (args.patch ?? {}) as Record<string, unknown>;
            Object.assign(settings, patch);
            state.__tmSettingsUpdates.push(patch);
            return { ...settings };
          }
          if (command.startsWith("teammates_")) return null;
          if (command === "vibe_session_get") {
            const sessionId = String(args.sessionId ?? "");
            return records[sessionId] ?? null;
          }
          if (command === "vibe_session_upsert") {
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

    state.__tmSnapshot = () => ({ profiles, tasks, reactions });
  }, options);

  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const modes = page.getByRole("group", { name: "Workspace mode" });
  await modes.getByRole("button", { name: "Crew", exact: true }).click();
  await expect(page.locator('[data-teammates-page="tm-lead"]')).toBeVisible();
}

async function openCrewMate(page: Page, mateId: string): Promise<void> {
  await page.evaluate((id) => {
    window.dispatchEvent(
      new CustomEvent("vibegrid:teammates-open", { detail: { teammateId: id } }),
    );
  }, mateId);
  await expect(page.locator(`[data-teammates-page="${mateId}"]`)).toBeVisible();
}

test.describe("M2-Verify Crew visual, theme, responsive and motion checks", () => {
  test("Dark, Light and Glass themes apply Crew surface styles via Settings menu", async ({ page }) => {
    await seedApp(page, {});
    const bgs: Record<string, string> = {};
    for (const item of [
      { value: "dark", label: "Dark" },
      { value: "light", label: "Light" },
      { value: "glass", label: "Liquid Glass" },
    ]) {
      const trigger = page.locator('button[aria-haspopup="menu"][aria-label^="Settings"]:visible').first();
      await trigger.click();
      const menu = page.getByRole("menu", { name: "Settings and shortcuts" });
      await menu.getByRole("menuitem", { name: "Appearance" }).click();
      await page.getByRole("menu", { name: "Appearance" }).getByRole("menuitemradio", { name: item.label, exact: true }).click();
      await expect
        .poll(() =>
          page.evaluate((v) => {
            const c = document.documentElement.classList;
            return v === "light"
              ? c.contains("theme-light") && !c.contains("theme-glass")
              : v === "glass"
                ? c.contains("theme-glass") && !c.contains("theme-light")
                : !c.contains("theme-light") && !c.contains("theme-glass");
          }, item.value),
        )
        .toBe(true);
      const shellStyle = await page.locator('[data-teammates-page="tm-lead"]').evaluate((el) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, text: cs.color };
      });
      bgs[item.value] = shellStyle.bg;
      expect(shellStyle.text).not.toBe("");
      if (item.value === "glass") expect(shellStyle.bg).toBe("rgba(0, 0, 0, 0)");
    }
    expect(bgs.dark).not.toBe(bgs.light);
  });

  test("narrow viewport renders InfoPanel scrim below panel and scrim click dismisses", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await seedApp(page);
    await page.getByRole("button", { name: "Toggle Lead details" }).click();
    const panel = page.locator(".tm-info-panel");
    await expect(panel).toBeVisible();
    const scrim = page.locator(".tm-shell__scrim--info");
    await expect(scrim).toBeVisible();

    const metrics = await page.evaluate(() => {
      const p = document.querySelector(".tm-info-panel")!;
      const s = document.querySelector(".tm-shell__scrim--info")!;
      const pcs = getComputedStyle(p);
      const scs = getComputedStyle(s);
      return { pos: pcs.position, pz: Number(pcs.zIndex), sz: Number(scs.zIndex), szDisplay: scs.display };
    });
    expect(metrics.pos).toBe("absolute");
    expect(metrics.pz).toBe(31);
    expect(metrics.szDisplay).toBe("block");
    expect(metrics.sz).toBeLessThan(metrics.pz);

    const scrimBox = await scrim.boundingBox();
    const panelBox = await panel.boundingBox();
    expect(scrimBox && panelBox).toBeTruthy();
    const x = scrimBox!.x + (panelBox!.x - scrimBox!.x) / 2;
    await page.mouse.click(x, scrimBox!.y + 200);
    await expect(panel).toHaveCount(0);
  });

  test("bubble joining, reactions toggle, earlier-message folding and reduced motion work", async ({ page }) => {
    const now = Date.now();
    await seedApp(page, {
      leadBlocks: [
        { id: "u-1", role: "user", text: "First thought", sentAt: now - 40_000 },
        { id: "u-2", role: "user", text: "Second thought", sentAt: now - 38_000 },
        { id: "u-fold", role: "user", text: "Start multi-part reply", sentAt: now - 30_000 },
        { id: "f-1", role: "assistant", text: "Part one answer", sentAt: now - 29_000 },
        { id: "f-2", role: "assistant", text: "Part two answer", sentAt: now - 28_000 },
        { id: "f-3", role: "assistant", text: "Part three final answer", sentAt: now - 27_000 },
      ],
    });

    await expect(page.locator('[data-block-id="u-2"]')).toHaveAttribute("data-joined-above", "true");
    await expect(page.locator('[data-block-id="u-1"]')).toHaveAttribute("data-joined-below", "true");

    await expect(page.locator('[data-block-id="f-1"]')).toHaveCount(0);
    const foldButton = page.getByRole("button", { name: /2 earlier messages/ });
    await expect(foldButton).toBeVisible();
    await foldButton.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await foldButton.click({ timeout: 10_000 });
    await expect(page.locator('[data-block-id="f-1"]')).toBeVisible();
    await expect(page.locator('[data-block-id="f-2"]')).toBeVisible();

    const target = page.locator('[data-block-id="f-3"]');
    await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await target.hover();
    await target.getByRole("button", { name: "React", exact: true }).click();
    const quick = page.getByRole("group", { name: "Quick reactions" });
    await quick.getByRole("button", { name: "👍", exact: true }).click();
    const badge = target.locator(".tm-reaction-badge").filter({ hasText: "👍" });
    await expect(badge).toBeVisible();
    await badge.click();
    await expect(target.locator(".tm-reaction-badge")).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    const anim = await page.locator(".tm-mate").first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { duration: cs.animationDuration, transition: cs.transitionDuration };
    });
    const toMs = (raw: string) => {
      const v = raw.trim();
      return v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000;
    };
    expect(toMs(anim.duration) === 0 || toMs(anim.duration) <= 0.001).toBe(true);
    expect(toMs(anim.transition.split(",")[0]!)).toBeLessThanOrEqual(0.001);
  });
});

test.describe("M5-Verify TaskPane breakpoints and InfoPanel jump-flash", () => {
  const seedTask = {
    taskId: "task-1",
    teammateId: "tm-lead",
    targetProjectCwd: "/fixture/project",
    title: "Build sidebar",
    state: "working",
    stoppedByUser: false,
    workerSessionId: "w-lead-1",
    branch: "crew/build-sidebar",
    brief: "Build the sidebar",
    revision: 1,
    createdAt: Date.now() - 30_000,
    updatedAt: Date.now() - 5_000,
  };

  test("TaskPane wide, overlay and full-width layouts with scrim dismissal and InfoPanel task open", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedApp(page, { tasks: [seedTask] });

    await page.getByRole("button", { name: "Toggle Lead details" }).click();
    const taskRow = page.locator('[data-task-row="task-1"]');
    await expect(taskRow).toBeVisible();
    await taskRow.click();
    const pane = page.locator('[data-task-pane="task-1"]');
    await expect(pane).toBeVisible();
    await page.getByRole("button", { name: "Close details", exact: true }).first().click();
    await expect(page.locator(".tm-info-panel")).toHaveCount(0);

    const wideBox = await pane.boundingBox();
    expect(wideBox!.width).toBeGreaterThanOrEqual(379);
    expect(wideBox!.width).toBeLessThanOrEqual(705);
    expect(await pane.evaluate((el) => getComputedStyle(el).position)).toBe("relative");
    await expect(page.locator(".tm-shell__scrim--task")).toBeHidden();

    await page.setViewportSize({ width: 800, height: 900 });
    await expect(pane).toBeVisible();
    expect(await pane.evaluate((el) => getComputedStyle(el).position)).toBe("absolute");
    const shellOverlay = await page.locator(".tm-shell").boundingBox();
    const overlayBox = await pane.boundingBox();
    expect(Math.round(overlayBox!.width)).toBe(Math.min(560, Math.round(shellOverlay!.width)));
    const zValues = await page.evaluate(() => {
      const pz = Number(getComputedStyle(document.querySelector(".tm-task-pane")!).zIndex);
      const sz = Number(getComputedStyle(document.querySelector(".tm-shell__scrim--task")!).zIndex);
      return { pz, sz };
    });
    expect(zValues.pz).toBe(30);
    expect(zValues.sz).toBeLessThan(zValues.pz);

    await page.locator(".tm-shell__scrim--task").dispatchEvent("click");
    await expect(pane).toHaveCount(0);

    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("vibegrid:teammates-open", {
          detail: { teammateId: "tm-lead", taskId: "task-1" },
        }),
      );
    });
    await expect(pane).toBeVisible();
    await page.setViewportSize({ width: 460, height: 900 });
    const narrowShell = await page.locator(".tm-shell").boundingBox();
    const narrowPane = await pane.boundingBox();
    expect(Math.abs(narrowPane!.width - narrowShell!.width)).toBeLessThanOrEqual(2);
    expect(await pane.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
  });

  test("InfoPanel library link click jumps back to message and flashes it", async ({ page }) => {
    const now = Date.now();
    await seedApp(page, {
      frontendBlocks: [
        { id: "front-u1", role: "user", text: "Share the design link", sentAt: now - 10_000 },
        {
          id: "front-link-b1",
          role: "assistant",
          text: "Design spec is at https://example.com/design-spec",
          sentAt: now - 5_000,
        },
      ],
    });
    await openCrewMate(page, "tm-frontend");
    await page.getByRole("button", { name: "Toggle Frontend details" }).click();
    await page.getByRole("group", { name: "Details view" }).getByRole("button", { name: "Library" }).click();
    const row = page.locator(".tm-lib-item").filter({ hasText: "example.com" }).first();
    await expect(row).toBeVisible();
    await row.locator("button").first().click();
    await expect(page.locator(".tm-info-panel")).toHaveCount(0);
    await expect(page.locator('[data-block-id="front-link-b1"]')).toHaveClass(/tm-flash/);
  });
});

test.describe("M3-Verify creation, edit conflict rebase and dialog flows", () => {
  test("preset, blank custom, and 3-team Coding Team submit flows work end-to-end", async ({ page }) => {
    await seedApp(page, { onlyLead: true });

    await page.getByRole("button", { name: "New teammate", exact: true }).first().click();
    const presetDialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(presetDialog).toBeVisible();
    await presetDialog.getByRole("button", { name: /Use a preset/ }).click();
    await page.getByRole("menu", { name: "Teammate presets" }).getByRole("button", { name: "Backend" }).click();
    await expect(presetDialog.getByLabel("Teammate name")).toHaveValue("Backend");
    await presetDialog.getByRole("button", { name: "Create teammate", exact: true }).click();
    await expect(presetDialog).toHaveCount(0);

    const firstId = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmLastCreatedId,
    );
    await expect(page.locator(`[data-teammates-page="${firstId}"]`)).toBeVisible();
    const firstInput = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmCreateInputs[0],
    );
    expect(firstInput?.name).toBe("Backend");
    expect(String(firstInput?.role ?? "").length).toBeGreaterThan(0);

    await page.getByRole("button", { name: "New teammate", exact: true }).first().click();
    const blankDialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await blankDialog.getByRole("button", { name: /Use a preset/ }).click();
    await page.getByRole("menu", { name: "Teammate presets" }).getByRole("button", { name: /Blank teammate/ }).click();
    await blankDialog.getByLabel("Teammate name").fill("Security");
    await blankDialog.getByLabel("Teammate role").fill("Security reviewer");
    await blankDialog.getByRole("button", { name: "Create teammate", exact: true }).click();
    await expect(blankDialog).toHaveCount(0);

    const customInput = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmCreateInputs[1],
    );
    expect(customInput).toMatchObject({ name: "Security", role: "Security reviewer" });

    await page.getByRole("button", { name: "New teammate", exact: true }).first().click();
    const teamDialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await teamDialog.getByRole("button", { name: /Use a preset/ }).click();
    await page.getByRole("menu", { name: "Teammate presets" }).getByRole("button", { name: "Coding team (3 teammates)" }).click();
    await expect(teamDialog.getByLabel("Teammate role")).toHaveValue("Coding team: Frontend, Backend, QA");
    await teamDialog.getByRole("button", { name: "Create coding team", exact: true }).click();
    await expect(teamDialog).toHaveCount(0);

    const manyInputs = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmCreateManyInputs,
    );
    expect(manyInputs).toHaveLength(1);
    expect(manyInputs[0]?.map((i) => i.name)).toEqual(["Frontend", "Backend 2", "QA"]);

    const snap = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmSnapshot().profiles.map((p) => p.name),
    );
    expect(snap).toEqual(expect.arrayContaining(["Lead", "Backend", "Security", "Frontend", "Backend 2", "QA"]));
    const pageErrors = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmPageErrors,
    );
    expect(pageErrors).toEqual([]);
  });

  test("edit conflict banner supports Rebase my edits and saves with current revision", async ({ page }) => {
    await seedApp(page, { conflictProfileId: "tm-frontend", conflictRevision: 7 });
    await openCrewMate(page, "tm-frontend");

    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("vibegrid:teammates-edit-dialog", { detail: { teammateId: "tm-frontend" } }),
      );
    });
    const dialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Teammate role").fill("Senior Frontend engineer");
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();

    await expect(dialog.getByText("This teammate changed elsewhere.")).toBeVisible();
    await expect(dialog).toContainText("revision 7");
    await dialog.getByRole("button", { name: "Rebase my edits", exact: true }).click();
    await expect(dialog.getByText("This teammate changed elsewhere.")).toHaveCount(0);
    await expect(dialog.getByLabel("Teammate role")).toHaveValue("Senior Frontend engineer");

    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const updates = await page.evaluate(
      () => (window as unknown as VerifyWindowState).__tmUpdates,
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      id: "tm-frontend",
      expectedRevision: 7,
      patch: expect.objectContaining({ role: "Senior Frontend engineer" }),
    });
    const frontRevision = await page.evaluate(
      () =>
        (window as unknown as VerifyWindowState)
          .__tmSnapshot()
          .profiles.find((p) => p.id === "tm-frontend")?.revision,
    );
    expect(frontRevision).toBe(8);
  });
});

test.describe("M8-Verify Crew desktop checklist (automatable)", () => {
  const seedTask = {
    taskId: "task-1",
    teammateId: "tm-lead",
    targetProjectCwd: "/fixture/project",
    title: "Build sidebar",
    state: "working",
    stoppedByUser: false,
    workerSessionId: "w-lead-1",
    branch: "crew/build-sidebar",
    brief: "Build the sidebar",
    revision: 1,
    createdAt: Date.now() - 30_000,
    updatedAt: Date.now() - 5_000,
  };

  test("notification click routes to Crew teammate or worker TaskPane from another rail mode", async ({ page }) => {
    await seedApp(page, { tasks: [seedTask] });
    const modes = page.getByRole("group", { name: "Workspace mode" });
    await modes.getByRole("button", { name: "Chat", exact: true }).click();
    await expect(page.locator('[data-teammates-page="tm-lead"]')).toHaveCount(0);

    await page.evaluate(() => {
      (window as unknown as { workspaceEmitEvent: (event: string, payload: unknown) => void })
        .workspaceEmitEvent("vibegrid:notification-click", "teammate-open:tm-frontend");
    });
    await expect(page.locator('[data-teammates-page="tm-frontend"]')).toBeVisible();

    await modes.getByRole("button", { name: "Chat", exact: true }).click();
    await page.evaluate(() => {
      (window as unknown as { workspaceEmitEvent: (event: string, payload: unknown) => void })
        .workspaceEmitEvent("vibegrid:notification-click", "teammate-task:tm-lead:task-1");
    });
    await expect(page.locator('[data-task-pane="task-1"]')).toBeVisible();
  });

  test("window reload restores Crew view and last-open teammate", async ({ page }) => {
    await seedApp(page);
    await openCrewMate(page, "tm-frontend");
    await expect
      .poll(() =>
        page.evaluate(() => ({
          mate: localStorage.getItem("vibegrid:open-teammate"),
          view: localStorage.getItem("vibegrid:teammates-view-open"),
        })),
      )
      .toEqual({ mate: "tm-frontend", view: "1" });

    await page.reload();
    await page.locator("[data-workspace-surface]").waitFor();
    await expect(page.locator('[data-teammates-page="tm-frontend"]')).toBeVisible();
  });

  test("Settings Crew page renders and persists all controls and opens dialogs", async ({ page }) => {
    await seedApp(page);
    const trigger = page.locator('button[aria-haspopup="menu"][aria-label^="Settings"]:visible').first();
    await trigger.click();
    const menu = page.getByRole("menu", { name: "Settings and shortcuts" });
    await menu.getByRole("menuitem", { name: /All settings/ }).click();
    await page.locator(".settings-nav").getByText("Crew", { exact: true }).click();

    await expect(page.getByRole("button", { name: "Edit Frontend" })).toBeVisible();
    const select = page.getByLabel("Parallel tasks");
    await expect(select.locator("option")).toHaveCount(12);

    const mergeProof = page.getByRole("switch", { name: "Merge proof" });
    await expect(mergeProof).toHaveAttribute("aria-checked", "false");
    await mergeProof.click();
    await expect(mergeProof).toHaveAttribute("aria-checked", "true");

    await page.getByRole("radio", { name: "One line per task" }).click();
    await expect(page.getByRole("radio", { name: "One line per task" })).toHaveAttribute("aria-checked", "true");

    await select.selectOption("12");

    const control = page.getByRole("switch", { name: "Control chats without asking" });
    await control.click();
    await expect(control).toHaveAttribute("aria-checked", "false");

    const tray = page.getByRole("switch", { name: "Menu bar floating chat" });
    await tray.click();
    await expect(tray).toHaveAttribute("aria-checked", "false");

    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as VerifyWindowState).__tmSettingsUpdates,
        ),
      )
      .toEqual([
        { mergeProofEnabled: true },
        { recapMode: "task" },
        { maxParallelTasks: 12 },
        { controlWithoutAsking: false },
        { floatingTrayEnabled: false },
      ]);

    await page.getByRole("button", { name: "Edit Frontend" }).click();
    await expect(page.getByLabel("Teammate role")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Teammate role")).toHaveCount(0);

    await page.getByRole("button", { name: "New…", exact: true }).click();
    await expect(page.getByRole("dialog").last()).toBeVisible();
  });
});

function openNewTeammateViaBus(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("vibegrid:teammates-new-dialog"));
  });
}

test.describe("Crew dialog layout polish checks", () => {
  test("New teammate aligns insets, focus, single-row shapes and readable CTA states", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedApp(page, { onlyLead: true });
    await openNewTeammateViaBus(page);
    const dialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Teammate name")).toBeFocused();

    const metrics = await dialog.evaluate((el) => {
      const dRect = el.getBoundingClientRect();
      const nameInput = el.querySelector<HTMLInputElement>('[aria-label="Teammate name"]')!;
      const nRect = nameInput.getBoundingClientRect();
      const rows = el.querySelector<HTMLElement>(".tm-field-rows")!.getBoundingClientRect();
      const shapes = Array.from(el.querySelectorAll<HTMLElement>(".tm-picker__shape")).map((s) => Math.round(s.getBoundingClientRect().top));
      const surf = getComputedStyle(el).backgroundColor;
      const cta = el.querySelector<HTMLButtonElement>(".tm-dialog__footer .tm-btn--primary")!;
      const parse = (str: string): [number, number, number, number] => {
        const nums = str.match(/-?\d*\.?\d+/g)?.map(Number) ?? [0, 0, 0, 1];
        if (str.startsWith("color(srgb")) return [nums[0]! * 255, nums[1]! * 255, nums[2]! * 255, nums[3] ?? 1];
        return [nums[0]!, nums[1]!, nums[2]!, nums[3] ?? 1];
      };
      const blend = (fg: [number, number, number, number], bg: [number, number, number, number]): [number, number, number] => [
        fg[0] * fg[3] + bg[0] * (1 - fg[3]),
        fg[1] * fg[3] + bg[1] * (1 - fg[3]),
        fg[2] * fg[3] + bg[2] * (1 - fg[3]),
      ];
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (a: number[], b: number[]) => {
        const l1 = lum(a);
        const l2 = lum(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const surfParsed = parse(surf);
      const panelBg: [number, number, number, number] = [surfParsed[0], surfParsed[1], surfParsed[2], 1];
      const cs = getComputedStyle(cta);
      const ctaBg = blend(parse(cs.backgroundColor), panelBg);
      const ctaFg = blend(parse(cs.color), [ctaBg[0], ctaBg[1], ctaBg[2], 1]);
      return {
        hasSurfaceClass: el.classList.contains("modal-surface"),
        surfAlpha: surfParsed[3],
        nameLeftInset: nRect.left - dRect.left,
        fieldRowRightInset: dRect.right - rows.right,
        uniqueShapeRows: new Set(shapes).size,
        ctaDisabled: cta.disabled,
        ctaOpacity: cs.opacity,
        ctaContrast: ratio(ctaFg, ctaBg),
      };
    });

    expect(metrics.hasSurfaceClass).toBe(true);
    expect(metrics.surfAlpha).toBeGreaterThanOrEqual(0.9);
    expect(metrics.nameLeftInset).toBeGreaterThanOrEqual(20);
    expect(metrics.fieldRowRightInset).toBeGreaterThanOrEqual(20);
    expect(metrics.uniqueShapeRows).toBe(1);
    expect(metrics.ctaDisabled).toBe(true);
    expect(metrics.ctaOpacity).toBe("1");
    expect(metrics.ctaContrast).toBeGreaterThanOrEqual(4.5);

    await dialog.getByLabel("Teammate name").fill("Nova");
    const enabled = await dialog.getByRole("button", { name: "Create teammate", exact: true }).isEnabled();
    expect(enabled).toBe(true);
  });

  test("Narrow dialog forms two equal shape rows and keeps fixed footer clear of fields", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 680 });
    await seedApp(page, { onlyLead: true });
    await openNewTeammateViaBus(page);
    const dialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(dialog).toBeVisible();

    const readGeometry = () =>
      dialog.evaluate((el) => {
        const dRect = el.getBoundingClientRect();
        const fRect = el.querySelector<HTMLElement>(".tm-dialog__footer")!.getBoundingClientRect();
        const rRect = el.querySelector<HTMLElement>(".tm-field-rows")!.getBoundingClientRect();
        const rowBottoms = Array.from(el.querySelectorAll<HTMLElement>(".tm-field-row:last-child")).map((r) =>
          r.getBoundingClientRect().bottom,
        );
        const groups = new Map<number, number>();
        for (const s of el.querySelectorAll<HTMLElement>(".tm-picker__shape")) {
          const top = Math.round(s.getBoundingClientRect().top);
          groups.set(top, (groups.get(top) ?? 0) + 1);
        }
        return {
          footerGap: Math.abs(fRect.bottom - dRect.bottom),
          cardVsFooter: fRect.top - rRect.bottom,
          scrollBottom: el.querySelector<HTMLElement>(".tm-dialog__scroll")!.getBoundingClientRect().bottom,
          lastRowBottom: Math.max(...rowBottoms),
          footerTop: fRect.top,
          footerBottom: fRect.bottom,
          viewportH: window.innerHeight,
          rowCounts: Array.from(groups.values()),
        };
      });

    const before = await readGeometry();
    expect(before.rowCounts).toEqual([5, 5]);
    expect(before.footerGap).toBeLessThanOrEqual(2);
    expect(before.scrollBottom).toBeLessThanOrEqual(before.footerTop + 1);
    expect(before.footerBottom).toBeLessThanOrEqual(before.viewportH + 1);

    await dialog.locator(".tm-dialog__scroll").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const after = await readGeometry();
    expect(after.footerGap).toBeLessThanOrEqual(2);
    expect(after.cardVsFooter).toBeGreaterThanOrEqual(-1);
    expect(after.lastRowBottom).toBeLessThanOrEqual(after.footerTop + 1);
  });

  test("Edit sheet preserves natural section heights and glass modal surface opacity", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedApp(page, {});
    const trigger = page.locator('button[aria-haspopup="menu"][aria-label^="Settings"]:visible').first();
    await trigger.click();
    await page.getByRole("menu", { name: "Settings and shortcuts" }).getByRole("menuitem", { name: "Appearance" }).click();
    await page.getByRole("menu", { name: "Appearance" }).getByRole("menuitemradio", { name: "Liquid Glass", exact: true }).click();

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("vibegrid:teammates-edit-dialog", { detail: { teammateId: "tm-frontend" } }));
    });
    const sheet = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(sheet).toBeVisible();

    const info = await sheet.evaluate((el) => {
      const dRect = el.getBoundingClientRect();
      const fRect = el.querySelector<HTMLElement>(".tm-dialog__footer")!.getBoundingClientRect();
      const rRect = el.querySelector<HTMLElement>(".tm-field-rows")!.getBoundingClientRect();
      const bg = getComputedStyle(el).backgroundColor;
      const alpha = bg.startsWith("color(srgb") ? Number(bg.match(/\/\s*([\d.]+)/)?.[1] ?? 1) : Number(bg.match(/rgba\([^)]*,\s*([\d.]+)\)/)?.[1] ?? 1);
      return {
        rowsHeight: rRect.height,
        autonomyVisible: rRect.top >= el.querySelector(".tm-dialog__scroll")!.getBoundingClientRect().top,
        footerGap: Math.abs(fRect.bottom - dRect.bottom),
        bg,
        alpha,
      };
    });
    expect(info.rowsHeight).toBeGreaterThanOrEqual(140);
    expect(info.autonomyVisible).toBe(true);
    expect(info.footerGap).toBeLessThanOrEqual(2);
    expect(info.alpha).toBeGreaterThanOrEqual(0.9);
  });

  test("Strays mascot avatars render as inline SVG in picker and preview without image assets", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedApp(page, { onlyLead: true });
    await openNewTeammateViaBus(page);
    const dialog = page.getByRole("dialog").filter({ has: page.getByLabel("Teammate name") });
    await expect(dialog).toBeVisible();

    const shapeGroup = dialog.getByRole("group", { name: "Mascot shape" });
    await expect(shapeGroup.locator(".tm-picker__shape")).toHaveCount(10);
    await expect(dialog.locator(".tm-mate img")).toHaveCount(0);
    await expect(dialog.locator("svg.tm-mate__svg")).toHaveCount(await dialog.locator(".tm-mate").count());
    await expect(dialog.locator("svg.tm-mate__svg .tm-mate__eyes")).toHaveCount(await dialog.locator(".tm-mate").count());

    const previewMate = dialog.locator(".tm-mascot-preview .tm-mate");
    const baseStop = previewMate.locator("radialGradient.tm-mate__grad stop").nth(2);
    await expect(previewMate).toHaveAttribute("data-shape", "circle");
    await shapeGroup.getByRole("button", { name: "Heart shape", exact: true }).click();
    await expect(previewMate).toHaveAttribute("data-shape", "heart");
    await expect(previewMate).toHaveAttribute("data-sculpt", "heart");
    await expect(shapeGroup.getByRole("button", { name: "Heart shape", exact: true })).toHaveAttribute("aria-pressed", "true");

    const blueMid = await baseStop.evaluate((el) => getComputedStyle(el).stopColor);
    await dialog.getByRole("group", { name: "Mascot color" }).getByRole("button", { name: "Purple color", exact: true }).click();
    await expect.poll(() => baseStop.evaluate((el) => getComputedStyle(el).stopColor)).not.toBe(blueMid);

    const ids = await dialog.locator("svg.tm-mate__svg").evaluateAll((svgs) => {
      const out: string[] = [];
      for (const svg of svgs) {
        for (const el of Array.from(svg.querySelectorAll("[id]"))) out.push(el.id);
      }
      return out;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });
});

test.describe("Crew daily workflow", () => {
  test("filters pinned teammates, navigates through search and saves a task draft",async ({page})=>{
    await seedApp(page);
    const rail=page.locator(".crew-rail");
    await rail.getByLabel("Filter and sort teammates").click();
    await page.getByRole("button",{name:"Working",exact:true}).click();
    await expect(rail.locator("[data-teammate-row]")).toHaveCount(0);
    await rail.getByText("Clear filters").click();
    await rail.getByLabel("Search Crew").click();
    const search=page.getByRole("combobox",{name:"Search Crew"});
    await search.fill("Frontend");
    await search.press("Enter");
    await expect(page.locator('[data-teammates-page="tm-frontend"]')).toBeVisible();
    await rail.getByText("Mission Control").click();
    await page.locator("[data-crew-hq] .crew-head").getByRole("button",{name:"New task"}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("Title",{exact:true}).fill("Check settings");
    await dialog.getByText("Save draft").click();
    await expect(page.locator(".crew-card").filter({hasText:"Check settings"})).toBeVisible();
    await rail.getByText("Tasks",{exact:true}).click();
    await page.locator(".crew-tasks").getByText("List",{exact:true}).click();
    await expect(page.locator(".crew-row").filter({hasText:"Check settings"})).toBeVisible();
  });

  test("keeps the header and narrow HQ clear of other controls",async ({page})=>{
    await seedApp(page);
    const header=await page.locator(".tm-thread-pane__top").first().boundingBox();
    const tabs=await page.locator(".crew-chat-tabs").boundingBox();
    const name=await page.locator(".tm-name-pill").first().boundingBox();
    const transcript=await page.locator(".tm-thread-body").first().boundingBox();
    expect(tabs!.y).toBeGreaterThanOrEqual(header!.y);
    expect(tabs!.y+tabs!.height).toBeLessThanOrEqual(header!.y+header!.height);
    expect(tabs!.x).toBeGreaterThanOrEqual(name!.x+name!.width);
    expect(transcript!.y).toBeGreaterThanOrEqual(header!.y+header!.height-1);
    await page.locator(".crew-rail").getByText("Mission Control").click();
    await page.setViewportSize({width:1024,height:700});
    const hq=page.locator("[data-crew-hq]");
    await expect(hq).toBeVisible();
    await expect.poll(async()=>hq.evaluate(el=>{
      const panel=document.querySelector("#workspace-panel")?.getBoundingClientRect();
      const rect=el.getBoundingClientRect();
      return !panel || panel.left>=rect.right-1 || panel.top>=rect.bottom-1;
    })).toBe(true);
    await expect(hq.getByText("Spend today",{exact:true})).toBeVisible();
    await page.locator(".crew-rail").getByText("#crew War Room").click();
    await expect(page.getByText("To Lead",{exact:true})).toBeVisible();
    await page.getByText("Run a standup",{exact:true}).click();
    await expect(page.getByText("To Lead, Frontend",{exact:true})).toBeVisible();
  });
});

test("Crew launch reviews settings and opens first task after creation",async({page})=>{
  await seedApp(page,{onlyLead:true,intro:true});
  const dialog=page.getByRole("dialog");
  await dialog.getByText("Continue",{exact:true}).click();
  await dialog.getByText("Continue",{exact:true}).click();
  await expect(dialog.getByLabel("Starting assigned work")).toHaveValue("ask");
  await dialog.getByText("Launch starter crew").click();
  await expect(dialog.getByLabel("First task description")).toBeVisible();
  const inputs=await page.evaluate(()=>(window as unknown as VerifyWindowState).__tmCreateInputs);
  expect(inputs.length).toBeGreaterThan(0);
  expect(inputs.every(item=>item.autonomy==="ask"&&item.chatHarness==="claude")).toBe(true);
});
test("Crew tasks dispatch, pause, resume and show real history",async({page})=>{
  await seedApp(page);
  await page.locator(".crew-rail").getByText("Tasks",{exact:true}).click();
  const view=page.locator(".crew-tasks");
  await view.getByRole("button",{name:"New task"}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByLabel("Title",{exact:true}).fill("Audit routes");
  await dialog.getByLabel("Acceptance criteria").fill("Verify redirects");
  await dialog.getByText("Start task").click();
  await expect(view.getByText("Audit routes",{exact:true})).toBeVisible();
  const trigger=view.getByRole("button",{name:"Audit routes actions"});
  await trigger.focus();
  await page.keyboard.press("Enter");
  const entries=page.getByRole("menuitem");
  await expect(entries.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(entries.nth(1)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(entries.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  const actions=view.getByRole("button",{name:"Audit routes actions"});
  await actions.click();
  await page.getByRole("menuitem",{name:"Pause"}).click();
  await view.getByRole("button",{name:"Resume"}).click();
  await expect(view.getByRole("button",{name:"Resume"})).toHaveCount(0);
  await actions.click();
  await expect(page.getByRole("menuitem",{name:"Pause"})).toBeVisible();
  await page.keyboard.press("Escape");
  await view.getByText("Timeline",{exact:true}).click();
  await expect(view.getByText("Created",{exact:true})).toBeVisible();
});
test("Crew project memory can be pinned, edited and forgotten",async({page})=>{
  await seedApp(page);
  await page.locator(".crew-chat-tabs").getByText("Memory").click();
  const panel=page.locator(".tm-info-panel");
  await panel.getByText("Project",{exact:true}).click();
  await panel.getByLabel("Add memory fact").fill("Use TypeScript");
  await panel.getByLabel("Save memory fact").click();
  await panel.locator("summary").filter({hasText:"Manual"}).click();
  await panel.getByText("Pin",{exact:true}).click();
  await expect(panel.getByText("Unpin",{exact:true})).toBeVisible();
  await panel.getByText("Edit",{exact:true}).click();
  await panel.getByLabel("Add memory fact").fill("Use strict TypeScript");
  await panel.getByLabel("Save memory fact").click();
  await expect(panel.getByText("Use strict TypeScript",{exact:true})).toBeVisible();
  await panel.getByLabel("Delete memory").click();
  await expect(panel.getByText("Use strict TypeScript",{exact:true})).toHaveCount(0);
});

test("Crew draft remains visible after saving from a filtered timeline and reopening", async ({ page }) => {
  await seedApp(page);
  await page.locator(".crew-rail").getByText("Tasks", { exact: true }).click();
  const view = page.locator(".crew-tasks");
  await view.getByText("Timeline", { exact: true }).click();
  await view.getByLabel("Find a task").fill("unrelated");
  await view.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title", { exact: true }).fill("Verify sidebar layout");
  await dialog.getByText("Save draft").click();
  const draft = view.getByText("Verify sidebar layout", { exact: true });
  await expect(draft).toBeVisible({ timeout: 3000 });
  await page.reload();
  await page.locator(".crew-rail").getByText("Tasks", { exact: true }).click();
  await expect(draft).toBeVisible();
  await view.getByLabel("Find a task").fill("unrelated");
  await expect(view.getByText("No matching tasks.")).toBeVisible();
  await view.getByRole("button", { name: "Clear filters" }).click();
  await expect(draft).toBeVisible();
  await view.getByText("Timeline", { exact: true }).click();
  await expect(view.getByText("Drag a draft to assign")).toHaveCount(0);
});

test("Dynamic Island settings persist sources, visibility and privacy across Crew and General", async ({page}) => {
  await seedApp(page);
  await page.locator('button[aria-haspopup="menu"][aria-label^="Settings"]:visible').first().click();
  await page.getByRole("menu", { name: "Settings and shortcuts" }).getByRole("menuitem", { name: /All settings/ }).click();
  const nav = page.locator(".settings-nav");
  await nav.getByText("General", {exact:true}).click();
  const toggle = page.getByRole("switch",{name:"Dynamic Island",exact:true});
  await toggle.click();
  const source = page.getByRole("radiogroup",{name:"Activity sources"});
  await expect(source.getByRole("radio",{name:"Chat & Crew"})).toHaveAttribute("aria-checked","true");
  await source.getByRole("radio",{name:"Chat",exact:true}).click();
  await page.getByRole("radio",{name:"Needs input",exact:true}).click();
  await page.getByRole("switch",{name:"Activity details"}).click();
  await nav.getByText("Crew", {exact:true}).click();
  await expect(toggle).toHaveAttribute("aria-checked","true");
  await nav.getByText("General", {exact:true}).click();
  await expect(source.getByRole("radio",{name:"Chat",exact:true})).toHaveAttribute("aria-checked","true");
  await expect(page.getByRole("switch",{name:"Activity details"})).toHaveAttribute("aria-checked","false");
  await expect(page.getByRole("radio",{name:"Needs input",exact:true})).toHaveAttribute("aria-checked","true");
});
