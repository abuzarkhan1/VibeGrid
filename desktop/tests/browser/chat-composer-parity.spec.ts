import { expect, test, type Page } from "@playwright/test";

async function openLanding(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.clear();
    Math.random = () => 0.5;
  });
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(() => "setReplayBlocks" in window);
  await page.evaluate(() => {
    document.getElementById("root")!.style.width = "1000px";
    (
      window as unknown as {
        setReplayBlocks(blocks: unknown[], busy: boolean): void;
      }
    ).setReplayBlocks([], false);
  });
  await expect(
    page.getByRole("heading", { name: "What should we work on?" }),
  ).toBeVisible();
  return page.locator('[data-session-drop="replay"]');
}

function replay(page: Page, blocks: unknown[], busy = false) {
  return page.evaluate(({ blocks, busy }) => {
    (
      window as unknown as {
        setReplayBlocks(blocks: unknown[], busy: boolean): void;
      }
    ).setReplayBlocks(blocks, busy);
  }, { blocks, busy });
}

test("keeps the work label steady and limits animation to active work", async ({
  page,
}) => {
  const pane = await openLanding(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const prompt = { id: "user", role: "user", text: "Go", startedAt: Date.now() - 5000 };
  await replay(page, [prompt], true);
  const row = pane.locator(".chat-activity-line");
  const orb = row.locator("[data-orb]");
  const clock = row.locator("[data-work-elapsed]");
  await expect(row).toContainText(/Opus.*Working/);
  await expect(row.locator(".shimmer-text")).toHaveCount(0);
  await expect(orb).toHaveAttribute("data-orb", "working");
  await expect(orb).toHaveAttribute("data-paused", "false");
  await expect(orb.locator("canvas")).toBeVisible();
  const time = await clock.textContent();
  await expect(clock).not.toHaveText(time!);
  await expect(pane.getByRole("status").filter({ hasText: /^Working$/ })).toHaveCount(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(orb).toHaveAttribute("data-paused", "true");

  await replay(page, [prompt, {
    id: "approval",
    role: "tool",
    text: "Run a command",
    approval: { requestId: 42 },
    tool: { kind: "shell", status: "pending" },
  }], true);
  await expect(row).toHaveText("Waiting for approval");
  await expect(orb).toHaveAttribute("data-orb", "listening");
  await expect(orb).toHaveAttribute("data-paused", "true");
  await expect(clock).toHaveCount(0);

  await replay(page, [
    { ...prompt, durationMs: 24_000 },
    { id: "answer", role: "assistant", text: "Done." },
  ]);
  await expect(row).toContainText("Worked for 24s");
  await expect(orb).toHaveCount(0);
});

test("centers the Glass welcome group and keeps the composer inside the pane", async ({
  page,
}) => {
  const pane = await openLanding(page);
  await page.evaluate(() => document.documentElement.classList.add("theme-glass"));
  const box = page.locator("[data-composer-box]");
  const heading = page.getByRole("heading", {
    name: "What should we work on?",
  });
  const paneBox = (await pane.boundingBox())!;
  const boxBox = (await box.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;

  const workspaceBox = (await page.locator("[data-composer-workspace]").boundingBox())!;
  const bottomGap = paneBox.y + paneBox.height - (workspaceBox.y + workspaceBox.height);
  expect(bottomGap).toBeGreaterThan(0);
  const groupCenter = (headingBox.y + workspaceBox.y + workspaceBox.height) / 2;
  expect(Math.abs(groupCenter - (paneBox.y + paneBox.height / 2))).toBeLessThan(32);
  expect(headingBox.y + headingBox.height).toBeLessThan(boxBox.y);
});

test("docks the dark landing composer and clears the artwork after sending", async ({ page }) => {
  const pane = await openLanding(page);
  const box = page.locator("[data-composer-box]");
  await expect(pane).toHaveAttribute("data-home-visible", "true");
  const before = (await box.boundingBox())!;
  const bounds = (await pane.boundingBox())!;
  expect(before.y).toBeGreaterThan(bounds.y + bounds.height * 0.4);
  expect(before.y).toBeLessThan(bounds.y + bounds.height * 0.7);
  await replay(page, [{ id: "sent", role: "user", text: "Start working" }]);
  await expect(pane).not.toHaveAttribute("data-home-visible", "true");
  const after = (await box.boundingBox())!;
  expect(after.y).toBeGreaterThan(before.y + 60);
  expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
});

test("centers the welcome question within the chat pane", async ({ page }) => {
  const pane = await openLanding(page);
  const title = (await page.getByTestId("empty-landing-heading").boundingBox())!;
  const bounds = (await pane.boundingBox())!;
  expect(Math.abs(title.x + title.width / 2 - bounds.x - bounds.width / 2)).toBeLessThanOrEqual(2);
});

test("omits suggestions and composer customization on the home screen", async ({ page }) => {
  await openLanding(page);
  await expect(page.locator('button[aria-label="Suggestions"], button[aria-label="Customize composer"]')).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message the agent" })).toBeVisible();
});

test("paints the workspace on the charcoal canvas", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/tests/browser/workspace-performance.html");
  const surface = page.locator("[data-workspace-surface]").first();
  await expect(surface).toBeVisible({ timeout: 15_000 });
  const rgb = await surface.evaluate((el) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  });
  expect(rgb).toEqual([20, 22, 26, 255]);
});

test("keeps the landing heading and composer free of mascots", async ({ page }) => {
  await openLanding(page);
  await expect(page.locator(".landing-welcome img, .landing-pane [data-companion-pet]")).toHaveCount(0);
  await expect(page.getByTestId("empty-landing-heading")).toBeVisible();
});

test("opens the project picker from the landing heading project name", async ({
  page,
}) => {
  await openLanding(page);
  const trigger = page.getByTestId("empty-landing-heading-project-trigger");
  await expect(trigger).toHaveText("repo");
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  expect(await trigger.locator("xpath=ancestor::h1").count()).toBe(0);

  const draft = page.getByRole("textbox", {name: "Message the agent"});
  await draft.fill("Keep this draft");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Project picker" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(draft).toHaveValue("Keep this draft");
});

test("keeps a projectless chat ID out of the welcome screen and lets the user choose a project", async ({
  page,
}) => {
  await page.goto("/tests/browser/session-pane.html?projectless");
  await page.waitForFunction(() => "setReplayBlocks" in window);
  await replay(page, []);
  const heading = page.getByTestId("empty-landing-heading");
  await expect(heading).toHaveText("What would you like to build?");
  await expect(heading).not.toHaveAttribute("title", /.+/);
  await page.getByRole("button", { name: "Choose a project" }).click();
  const picker = page.getByRole("dialog", { name: "Project picker" });
  await expect(picker).toBeVisible();
  await expect(picker).not.toContainText("replay");
  await picker.getByText("repo", { exact: true }).click();
  await expect(page.getByTestId("empty-landing-heading-project-trigger")).toHaveText("repo");
});

test("chooses a composer mode from the model picker and shows it on the trigger", async ({
  page,
}) => {
  const pane = await openLanding(page);
  const trigger = pane.locator("[data-model-picker-trigger]");
  const composer = pane.locator("textarea");
  await composer.fill("/plan Review the release");
  await expect(trigger).toHaveAccessibleName(/Mode: Plan/);
  await trigger.click();
  const picker = page.getByRole("menu", { name: "Model and settings" });
  const modeRow = picker.getByRole("menuitem", { name: /^Mode / });
  await expect(picker.getByRole("menuitem").nth(0)).toHaveText("ModePlan");
  await expect(picker.getByRole("menuitem").nth(1)).toContainText("Model");
  await page.keyboard.press("Home");
  await expect(modeRow).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const modes = page.getByRole("menu", { name: "Modes", exact: true });
  await expect(modes).toBeFocused();
  await expect(
    modes.getByRole("menuitemradio", { name: "Plan" }),
  ).toBeChecked();
  await page.keyboard.press("ArrowDown");
  const operator = modes.getByRole("menuitemradio", { name: "Operator" });
  await expect(modes).toHaveAttribute(
    "aria-activedescendant",
    (await operator.getAttribute("id"))!,
  );
  await expect(operator).toHaveAccessibleDescription(
    /VibeGrid sessions, folders, and notes/,
  );
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAccessibleName(/Mode: Operator/);
  await expect(composer).toHaveValue("Review the release");

  await trigger.click();
  await modeRow.click();
  await modes.getByRole("menuitemradio", { name: "Standard" }).click();
  await expect(trigger.locator("[data-active-composer-mode]")).toHaveCount(0);
  await expect(pane.getByRole("button", { name: "Attach files", exact: true })).toBeVisible();
});

test("uses a frosted rounded composer surface", async ({
  page,
}) => {
  await openLanding(page);
  const style = await page.locator("[data-composer-box]").evaluate((el) => {
    const computed = getComputedStyle(el);
    return {
      background: computed.backgroundColor,
      radius: computed.borderTopLeftRadius,
      backdrop: computed.getPropertyValue("backdrop-filter").trim(),
      webkitBackdrop: computed
        .getPropertyValue("-webkit-backdrop-filter")
        .trim(),
    };
  });

  expect(parseFloat(style.radius)).toBeCloseTo(21.6);
  expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(style.backdrop + style.webkitBackdrop).toContain("blur(");
  await expect(page.locator("[data-composer-workspace]")).toBeVisible();
  const box = (await page.locator("[data-composer-box]").boundingBox())!;
  const workspace = (await page.locator("[data-composer-workspace]").boundingBox())!;
  expect(workspace.y).toBeGreaterThanOrEqual(box.y + box.height - 1);

});

test("keeps composer controls available within the compact prompt surface", async ({ page }) => {
  const pane = await openLanding(page);
  const box = pane.locator("[data-composer-box]");
  const dimensions = (await box.boundingBox())!;
  expect(dimensions.height).toBeGreaterThanOrEqual(88);
  expect(dimensions.height).toBeLessThanOrEqual(112);
  await expect(box.getByRole("button", { name: "Attach files" })).toBeVisible();
  await expect(box.locator("[data-access-picker-trigger]")).toBeVisible();
  await expect(box.locator("[data-model-picker-trigger]")).toBeVisible();
  const input = box.locator("textarea");
  await input.fill("First line");
  await input.press("Shift+Enter");
  await input.pressSequentially("Second line");
  await expect(input).toHaveValue("First line\nSecond line");
  await expect(box.getByRole("button", { name: "Send" })).toBeEnabled();
});

test("keeps the landing column at the 46rem reference default", async ({
  page,
}) => {
  const pane = await openLanding(page);
  const paneBox = (await pane.boundingBox())!;
  const columnBox = (await page.locator("[data-chat-column]").boundingBox())!;

  expect(Math.abs(columnBox.width - 736)).toBeLessThanOrEqual(2);
  expect(
    Math.abs(
      columnBox.x + columnBox.width / 2 - (paneBox.x + paneBox.width / 2),
    ),
  ).toBeLessThanOrEqual(2);
});

test("docks the first message into the same column", async ({ page }) => {
  await openLanding(page);
  await replay(page, [{ id: "sent", role: "user", text: "Start working" }]);
  await expect(page.locator('[data-session-drop="replay"]')).toHaveAttribute(
    "data-session-empty",
    "false",
  );
  const columnBox = (await page
    .locator("[data-session-composer]")
    .boundingBox())!;
  expect(Math.abs(columnBox.width - 736)).toBeLessThanOrEqual(2);
});

test("docks the Glass composer in the same column after the first message", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pane = await openLanding(page);
  await page.evaluate(() => document.documentElement.classList.add("theme-glass"));
  const box = page.locator("[data-composer-box]");
  const before = (await box.boundingBox())!;
  await replay(page, [{ id: "sent", role: "user", text: "Start working" }]);
  await expect(pane).toHaveAttribute("data-session-empty", "false");
  const after = (await box.boundingBox())!;

  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
  expect(after.y).toBeGreaterThan(before.y + 60);
  const bounds = (await pane.boundingBox())!;
  const workspace = (await page.locator("[data-composer-workspace]").boundingBox())!;
  const gap = bounds.y + bounds.height - workspace.y - workspace.height;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(40);
  expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
});

test("keeps context usage next to the model picker and opens the provider reading", async ({ page }) => {
  const pane = await openLanding(page);
  const toolbar = pane.locator(".composer-toolbar");
  const trigger = toolbar.getByRole("button", { name: "Context usage", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Context usage" });
  await expect(dialog).toContainText("The provider hasn’t reported context usage yet.");

  await page.evaluate(() => {
    const replay = window as unknown as {
      setReplayContext: (usage: { used: number; window: number }) => void;
    };
    replay.setReplayContext({ used: 136_200, window: 300_000 });
  });
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "45.4");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  const layout = await toolbar.evaluate((element) => {
    const label = element.querySelector<HTMLElement>("[data-model-picker-label]")!;
    label.textContent = "SubQ Savant 1.4 Free with a long custom name";
    const picker = label.closest("button")!.getBoundingClientRect();
    const meter = element.querySelector('[aria-label="Context usage"]')!.getBoundingClientRect();
    return {
      labelWidth: label.clientWidth,
      fullWidth: label.scrollWidth,
      aligned: meter.y === picker.y && meter.height === picker.height,
    };
  });
  expect(layout.labelWidth).toBeLessThan(layout.fullWidth);
  expect(layout.aligned).toBe(true);

  await page.evaluate(() => {
    document.getElementById("root")!.style.width = "366px";
  });
  await expect.poll(() =>
    pane.locator(".composer-toolbar").evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBe(0);
});

test("one orb follows thinking, research and writing without moving the final answer", async ({ page }) => {
  const pane = await openLanding(page);
  const prompt = { id: "question", role: "user", text: "Review the settings.", startedAt: Date.now() - 5000 };
  const thought = { id: "reason", role: "reasoning", text: "Inspect the settings styles.", streaming: true };
  const read = { id: "read", role: "tool", text: "Read styles.css", tool: { kind: "read", status: "running" } };
  const reply = { id: "summary", role: "assistant", text: "The settings are readable.", streaming: true };
  const orb = pane.locator("[data-orb]");
  await replay(page, [prompt, thought], true);
  await expect(orb).toHaveAttribute("data-orb", "solving");
  await expect(pane.getByText("Thinking…", {exact:true})).toHaveCount(0);
  await replay(page, [prompt, thought, read], true);
  await expect(orb).toHaveAttribute("data-orb", "searching");
  const completed = { ...read, tool: { ...read.tool, status: "completed" } };
  await replay(page, [prompt, thought, completed, reply], true);
  await expect(orb).toHaveAttribute("data-orb", "composing");
  const answer = pane.getByText(reply.text, { exact: true });
  await expect(answer).toBeVisible();
  const before = await answer.boundingBox();
  await replay(page, [{...prompt, durationMs: 5000}, thought, completed, {...reply, streaming:false}]);
  await expect(orb).toHaveCount(0);
  await expect(answer).toBeVisible();
  expect(Math.abs((await answer.boundingBox())!.y - before!.y)).toBeLessThan(2);
});

test("keeps one header line in place while thinking streams and steps fold away", async ({ page }) => {
  const pane = await openLanding(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const prompt = { id: "ask", role: "user", text: "Fix the list.", startedAt: Date.now() - 5000 };
  const thought = {
    id: "reason",
    role: "reasoning",
    text: Array.from({ length: 12 }, (_, line) => `Thought ${line} about how the list keeps its rows.`).join("\n\n"),
  };
  const read = { id: "read", role: "tool", text: "Read list.tsx", tool: { kind: "read", status: "completed" } };
  const reply = { id: "reply", role: "assistant", text: "The list is fixed.", streaming: true };
  const row = pane.locator(".chat-activity-line");
  const peek = pane.locator("[data-thinking-peek]");
  await replay(page, [prompt], true);
  await expect(pane.locator("[data-prompt-rise]")).toHaveCount(0);
  const start = (await row.boundingBox())!;

  await replay(page, [prompt, { ...thought, streaming: true }], true);
  await expect(peek.getByText("Thought 11", { exact: false })).toBeInViewport();
  expect((await peek.boundingBox())!.height).toBeLessThan(120);
  expect((await row.boundingBox())!).toMatchObject({ y: start.y, height: start.height });

  await replay(page, [prompt, thought, read], true);
  await expect(peek).toHaveCount(0);
  await expect(pane.getByRole("button", { name: /^Show thinking/ })).toBeVisible();

  await replay(page, [prompt, thought, read, reply], true);
  await expect(pane.locator('[data-fold-state="closing"]')).toHaveCount(1);
  await expect(pane.locator('[data-fold-state="closing"]')).toHaveCount(0);
  await expect(pane.locator(".execution-row")).toHaveCount(0);
  expect((await row.boundingBox())!).toMatchObject({ y: start.y, height: start.height });
});

test("keeps the waiting line above the step that needs approval", async ({ page }) => {
  const pane = await openLanding(page);
  await replay(page, [
    { id: "ask", role: "user", text: "Run the tests.", startedAt: Date.now() - 5000 },
    { id: "read", role: "tool", text: "Read list.tsx", tool: { kind: "read", status: "completed" } },
    { id: "run", role: "tool", text: "npm test", tool: { kind: "execute", status: "pending" }, approval: { requestId: 4 } },
  ], true);
  const line = (await pane.getByText("Waiting for approval", { exact: true }).last().boundingBox())!;
  const allow = (await pane.getByRole("button", { name: "Allow", exact: true }).first().boundingBox())!;
  expect(line.y).toBeLessThan(allow.y);
});

test("styles markdown in the composer without changing text metrics", async ({
  page,
}) => {
  await openLanding(page);
  const field = page.getByRole("textbox", { name: "Message the agent" });
  const draft = [
    "# Ship it",
    "",
    "Please **review** and `test` the [docs](https://vibegrid.dev/docs)",
    "> quoted @file",
    "- [x] done",
  ].join("\n");
  await field.fill(draft);
  await expect(page.locator(".composer-md-heading")).toHaveText("Ship it");
  await expect(page.locator(".composer-md-bold")).toHaveText("review");
  await expect(page.locator(".composer-md-code")).toHaveText("test");
  await expect(page.locator(".composer-md-link-label")).toHaveText("docs");
  await expect(page.locator(".composer-md-link-url")).toHaveText(
    "https://vibegrid.dev/docs",
  );
  await expect(page.locator(".composer-md-quote")).toHaveText("quoted @file");
  await expect(page.locator(".composer-md-list-marker")).toHaveCount(2);
  expect(
    await page.locator(".composer-highlight").evaluate((el) => el.textContent),
  ).toBe(draft);

  const metrics = await page.evaluate(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>(
      "textarea.composer-field",
    )!;
    const spans = [
      ...document.querySelectorAll<HTMLElement>(
        ".composer-highlight [class*='composer-md-']",
      ),
    ];
    const pick = (style: CSSStyleDeclaration) => ({
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      wordSpacing: style.wordSpacing,
    });
    return {
      base: pick(getComputedStyle(textarea)),
      spans: spans.map((span) => pick(getComputedStyle(span))),
    };
  });
  expect(metrics.spans.length).toBeGreaterThan(8);
  for (const span of metrics.spans) expect(span).toEqual(metrics.base);
});

test("mentions a linked screen by name in the composer",async({page})=>{
  await openLanding(page);
  await page.evaluate(()=>{
    const api=(window as any).__TAURI_INTERNALS__;
    const original=api.invoke;
    api.invoke=async(name:string,args:any)=>{
      if(name==="canvas_list")return {works:[{id:"shop"}]};
      if(name==="canvas_get")return {work:{pages:[{id:"page",title:"Store",frames:[{id:"frame",title:"Checkout summary"}]}]}};
      return original(name,args);
    };
  });
  const field=page.getByRole("textbox",{name:"Message the agent"});
  await field.fill("@canvas:check");
  const row=page.locator("[data-mention-picker]").getByRole("option",{name:/Checkout summary/});
  await expect(row).toBeVisible({timeout:5000});
  await field.press("Enter");
  await expect(field).toHaveValue('@canvas:"Checkout summary" ');
});

test("composer fades clipped text and keeps its menu on the box edges", async ({ page }) => {
  const pane = await openLanding(page);
  const box = pane.locator("[data-composer-box]");
  const field = box.locator(".cd-field");
  const input = box.locator("textarea");
  await input.fill("One line");
  await expect(field).not.toHaveAttribute("data-more-above");
  await expect(field).not.toHaveAttribute("data-more-below");
  await input.fill(Array.from({ length: 14 }, (_, i) => `Line ${i}`).join("\n"));
  await input.evaluate((el) => { el.scrollTop = 0; });
  await expect(field).toHaveAttribute("data-more-below", "");
  await expect(field).not.toHaveAttribute("data-more-above");
  await input.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(field).toHaveAttribute("data-more-above", "");
  await expect(field).not.toHaveAttribute("data-more-below");

  await input.fill("");
  await input.pressSequentially("/");
  const menu = pane.locator("[data-skill-picker]");
  await expect(menu).toBeVisible();
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const menuBox = (await menu.boundingBox())!;
  const boxBox = (await box.boundingBox())!;
  expect(Math.abs(menuBox.x - boxBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(menuBox.width - boxBox.width)).toBeLessThanOrEqual(1);
  expect(menuBox.y + menuBox.height).toBeLessThan(boxBox.y);
});

test("queued message actions appear on hover and on keyboard focus", async ({ page }) => {
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(() => "setReplayBlocks" in window);
  await page.evaluate(() =>
    (window as any).setReplayBlocks([{ id: "u", role: "user", text: "Current task" }], true, [
      { id: "a", text: "First", attachments: [] },
      { id: "b", text: "Second", attachments: [] },
    ]),
  );
  const row = page.locator("[data-queue-message]").first();
  const edit = row.getByRole("button", { name: "Edit queued message" });
  await page.mouse.move(2, 2);
  await expect(edit).toHaveCSS("opacity", "0");
  await expect(row.getByRole("button", { name: "Steer", exact: true })).toHaveCSS("opacity", "1");
  await row.hover();
  await expect(edit).toHaveCSS("opacity", "1");
  await page.mouse.move(2, 2);
  await expect(edit).toHaveCSS("opacity", "0");
  await edit.focus();
  await expect(edit).toHaveCSS("opacity", "1");
});
