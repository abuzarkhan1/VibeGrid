import { test, expect, type Page } from "@playwright/test";

const studio = (page: Page) => page.locator("[data-canvas-studio]");
const btn = (page: Page, name: string) =>
  studio(page).getByRole("button", { name, exact: true });
const open = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Canvas tools", exact: true }).click();
  await btn(page, name).click();
};
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/canvas-editor-keys.html");
  await expect(
    page.locator('[data-canvas-frame-view="frame-1"]'),
  ).toBeVisible();
});
test("connects two screens and plays a real click with back navigation", async ({
  page,
}) => {
  await open(page, "Prototype");
  await studio(page).getByLabel("Destination").selectOption("frame-2");
  await btn(page, "Connect").click();
  await expect(page.locator("[data-canvas-wires] path")).toHaveCount(1);
  await btn(page, "Play prototype").click();
  await page
    .locator('[data-canvas-scene="frame-1"] [data-vc-layer="card"]')
    .click();
  await expect(page.locator('[data-canvas-scene="frame-2"]')).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator('[data-canvas-scene="frame-1"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-canvas-scene]")).toHaveCount(0);
});
test("creates a responsive screen with a persistent source and undo", async ({
  page,
}) => {
  await open(page, "Layout");
  await btn(page, "Rotate").click();
  await btn(page, "Create linked size").click();
  await expect(page.locator("[data-canvas-frame-view]")).toHaveCount(3);
  await open(page, "Components");
  await expect(studio(page)).toContainText("Linked to Landing");
  await page.keyboard.press("Escape");
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-canvas-frame-view]")).toHaveCount(2);
});
test("compares a local checkpoint and restores it after resizing", async ({
  page,
}) => {
  await open(page, "History");
  await studio(page).getByLabel("Version name").fill("Baseline");
  await btn(page, "Save version").click();
  await expect(studio(page).locator("[data-canvas-frame-preview]")).toHaveCount(
    2,
  );
  await btn(page, "Layout").click();
  await btn(page, "Apply size").click();
  const frame = page.locator('[data-canvas-frame-view="frame-1"]');
  await expect(frame).toHaveCSS("width", "390px");
  await open(page, "History");
  await btn(page, "Restore screen").click();
  await expect(frame).toHaveCSS("width", "240px");
});
test("opens search with keyboard and reviews code, QA and minimap", async ({
  page,
}) => {
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+k");
  await btn(page, "Minimap").click();
  await btn(page, "Code").click();
  await expect(studio(page).locator("pre")).toContainText(
    "export default function",
  );
  await btn(page, "Review").click();
  await btn(page, "Check screen").click();
  await expect(studio(page)).toContainText(/\d+ issues/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Locate Second" }).click();
  await expect(
    page.locator('[data-canvas-frame-view="frame-2"]'),
  ).toHaveAttribute("data-canvas-frame-selected", "");
});

test("shows an incomplete provider draft and clears it on commit", async ({
  page,
}) => {
  await page.evaluate(async () => {
    const path = "/src/features/canvas/model/canvasStream.ts";
    const { publishDraft } = await import(path);
    const win = window as any;
    const original = win.__TAURI_INTERNALS__.invoke;
    win.__TAURI_INTERNALS__.invoke = (name: string, input: any) =>
      name === "canvas_preview_markup"
        ? Promise.resolve({
            layers: win.__canvasWork.pages[0].frames[0].layers,
          })
        : original(name, input);
    publishDraft({
      name: "mcp__vibegrid_canvas__canvas_put_view",
      id: "draft1",
      partialJson:
        '{"workId":"work-fixture","pageId":"page-1","title":"Checkout","html":"<main>Buy',
    });
  });
  const live = page.locator("[data-canvas-live-draft]");
  await expect(live).toContainText("Checkout");
  await expect(live.locator('[data-canvas-frame-preview="draft"]')).toHaveCount(
    1,
  );
  await page.evaluate(async () => {
    const stream = "/src/features/canvas/model/canvasStream.ts";
    const { publishDraft } = await import(stream);
    publishDraft({
      name: "canvas_put_view",
      id: "draft2",
      partialJson: '{"workId":"other","pageId":"page-1","title":"Other"',
    });
  });
  await expect(live).toContainText("Checkout");
  await page.evaluate(async () => {
    const path = "/src/features/canvas/model/canvasEvents.ts";
    const { dispatchCanvasActivity } = await import(path);
    dispatchCanvasActivity({
      workId: "work-fixture",
      pageId: "page-1",
      threadId: "thread",
      kind: "write",
      frameIds: ["frame-1"],
    });
  });
  await expect(live).toHaveCount(0);
});
test("saves a master instance and previews a dark variant", async ({
  page,
}) => {
  await open(page, "Components");
  await btn(page, "Master component").click();
  await btn(page, "Create instance").click();
  await expect(page.locator("[data-canvas-frame-view]")).toHaveCount(3);
  await open(page, "Styles");
  await btn(page, "Dark").click();
  await btn(page, "Create variant").click();
  await expect(page.locator("[data-canvas-frame-view]")).toHaveCount(4);
});
test("restores redo when reopening the same page revision", async ({
  page,
}) => {
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Shift+g");
  await open(page, "Layout");
  await btn(page, "Apply size").click();
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toHaveCSS(
    "width",
    "390px",
  );
  await expect(page.locator("[data-canvas-undo]")).toBeEnabled();
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toHaveCSS(
    "width",
    "240px",
  );
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/canvas/model/canvasStudioStore.ts";
        const { loadHistory } = await import(path);
        return (await loadHistory("work-fixture/page-1"))?.history.future
          .length;
      }),
    )
    .toBe(1);
  await page.evaluate(() =>
    sessionStorage.setItem(
      "canvas-test-reopen",
      JSON.stringify((window as any).__canvasWork),
    ),
  );
  await page.reload();
  await expect(page.locator("[data-canvas-redo]")).toBeEnabled();
  await page.locator("[data-canvas-redo]").click();
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toHaveCSS(
    "width",
    "390px",
  );
});

test("runs and exports a connected standalone web app", async ({
  page,
}, testInfo) => {
  await open(page, "Prototype");
  await studio(page).getByLabel("Destination").selectOption("frame-2");
  await btn(page, "Connect").click();
  await btn(page, "Code").click();
  await btn(page, "Run web app").click();
  const view = page.frameLocator('iframe[title="Running web app"]');
  await view.getByText("Fixture title").click({ timeout: 5000 });
  await expect(view.getByRole("region", { name: "Second" })).toBeVisible();
  await view.getByRole("button", { name: /Back/ }).click();
  await expect(view.getByText("Fixture title")).toBeVisible();
  const download = page.waitForEvent("download", { timeout: 5000 });
  await btn(page, "Download HTML").click();
  const file = await download;
  const offline = await page.context().newPage();
  const path = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(path);
  await offline.goto((await import("node:url")).pathToFileURL(path).href);
  await offline.getByText("Fixture title").click({ timeout: 5000 });
  await expect(offline.getByRole("region", { name: "Second" })).toBeVisible();
  await offline.close();
});

test("validates form routes and excludes disconnected frames from the offline file", async ({
  page,
}) => {
  const html = await page.evaluate(async () => {
    const path = "/src/features/canvas/export/canvasApp.ts";
    const { buildCanvasApp } = await import(path);
    const frame = (id: string) => ({
      id,
      title: id,
      width: 240,
      height: 180,
      x: 0,
      y: 0,
      revision: 1,
      layers: {
        roots: ["field", "go"],
        nodes: [
          {
            type: "element",
            id: "field",
            tag: "input",
            attributes: { required: "", type: "email" },
          },
          { type: "element", tag: "button", id: "go", children: ["label"] },
          { type: "text", id: "label", text: "Go" },
        ],
      },
    });
    const links = ["Valid", "Invalid"].map((condition) => ({
      from: "Home",
      to: condition,
      layer: "go",
      trigger: "Click",
      motion: "Instant",
      condition,
    }));
    return buildCanvasApp(
      "work",
      ["Home", "Valid", "Invalid", "Private"].map(frame),
      links,
      "Home",
    );
  });
  expect(html).not.toContain("Private");
  await page.setContent(html);
  await page.getByText("Go", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Invalid" })).toBeVisible();
  await page.getByRole("button", { name: /Back/ }).click();
  await page.getByRole("textbox").fill("designer@example.com");
  await page.getByText("Go", { exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Valid", exact: true }),
  ).toBeVisible();
});

test("imports reviewed feedback as a comment only on confirmation", async ({
  page,
}) => {
  await open(page, "Code");
  await studio(page)
    .getByLabel("Load feedback")
    .setInputFiles({
      name: "feedback.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          notes: [{ id: "frame-1", revision: 1, text: "Change the title" }],
        }),
      ),
    });
  await expect(studio(page)).toContainText("Change the title");
  const comments = () =>
    page.evaluate(() => (window as any).__canvasWork.pages[0].comments);
  expect(await comments()).toHaveLength(0);
  await btn(page, "Add comment").click();
  await expect.poll(comments).toHaveLength(1);
  expect((await comments())[0].messages[0].text).toContain("Change the title");
});

test("edits source and linked size as a single undoable change", async ({
  page,
}) => {
  await open(page, "Layout");
  await btn(page, "Create linked size").click();
  await open(page, "Components");
  await studio(page)
    .getByLabel(/Auto-sync/)
    .check();
  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    sessionStorage.setItem(
      "canvas-test-reopen",
      JSON.stringify((window as any).__canvasWork),
    ),
  );
  await page.addInitScript(async () => {
    for (const k of Object.keys(localStorage))
      if (k.endsWith(".work-fixture.page-1")) localStorage.removeItem(k);
  });
  await page.reload();
  await page.locator('[data-canvas-frame-view="frame-1"]').waitFor();
  const title = page.locator(
    '[data-canvas-frame-view="frame-1"] [data-vc-layer="title"]',
  );
  const box = await title.boundingBox();
  if (!box) throw Error("No title");
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page
    .locator("[data-canvas-text-editor]")
    .fill("Synced", { timeout: 3500 });
  await page.keyboard.press("Control+Enter");
  const labels = page.locator(
    '[data-canvas-frame-view] [data-vc-layer="title"]',
  );
  await expect(labels).toHaveText(["Synced", "Synced"]);
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Control+z");
  await expect(labels).toHaveText(["Fixture title", "Fixture title"]);
});
test("reviews native proposals and sends a single decision per edit", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const win = window as any;
    win.isTauri = true;
    let internal: any;
    const events = new Map();
    win.decisions = [];
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      get: () => internal,
      set: (value) => {
        const invoke = value.invoke;
        internal = {
          ...value,
          transformCallback: (f: any) => f,
          invoke: async (name: string, args: any) => {
            if (name === "plugin:event|listen") {
              events.set(args.event, args.handler);
              return events.size;
            }
            if (name === "canvas_preview_edits") {
              const frame = structuredClone(args.frame);
              frame.layers.nodes.find((n: any) => n.id === "title-text").text =
                args.operations[0].text;
              return frame;
            }
            if (name === "canvas_decide") {
              win.decisions.push(args);
              return;
            }
            return invoke(name, args);
          },
        };
        win.propose = (id: string) =>
          events.get("vibegrid:canvas-review")({
            payload: {
              id,
              workId: "work-fixture",
              pageId: "page-1",
              operations:
                id === "partial"
                  ? [
                      {
                        op: "set_text",
                        layerId: "title-text",
                        text: "Keep me",
                      },
                      { op: "delete", layerId: "card" },
                    ]
                  : [],
              before: win.__canvasWork.pages[0].frames[0],
              after: win.__canvasWork.pages[0].frames[1],
            },
          });
      },
    });
  });
  await page.reload();
  await page
    .locator('[data-canvas-frame-view="frame-1"] [data-vc-layer="card"]')
    .waitFor();
  for (const [id, accept] of [
    ["first", false],
    ["second", true],
  ] as const) {
    await page.evaluate((id) => (window as any).propose(id), id);
    await expect(page.getByText("Proposed", { exact: true })).toBeVisible();
    await page
      .getByRole("button", {
        name: accept ? "Accept edit" : "Reject",
        exact: true,
      })
      .click();
    await expect(page.getByText("Proposed", { exact: true })).toHaveCount(0);
  }
  await page.evaluate(() => (window as any).propose("partial"));
  await page.getByRole("checkbox", { name: /delete/ }).uncheck();
  await expect(page.getByText("Keep me", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Accept selected" }).click();
  expect(await page.evaluate(() => (window as any).decisions)).toEqual([
    { id: "first", accept: false },
    { id: "second", accept: true },
    { id: "partial", accept: true, selected: [0] },
  ]);
});

test("runs the linked phone layout at narrow widths and inherits source navigation", async ({
  page,
}) => {
  const html = await page.evaluate(async () => {
    const path = "/src/features/canvas/export/canvasApp.ts";
    const { buildCanvasApp } = await import(path);
    const [home, next] = (window as any).__canvasWork.pages[0].frames;
    const phone = { ...home, id: "phone", title: "Phone", width: 390 };
    return buildCanvasApp(
      "work",
      [{ ...home, width: 1200 }, next, phone],
      [
        {
          from: home.id,
          to: next.id,
          layer: "card",
          trigger: "Click",
          motion: "Fade",
        },
      ],
      home.id,
      false,
      { phone: { source: home.id, kind: "device", overrides: [] } },
    );
  });
  await page.setContent(html);
  await expect(page.getByRole("region", { name: "Landing" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByRole("region", { name: "Phone" })).toBeVisible();
  await page.getByText("Fixture title").click();
  await expect(page.getByRole("region", { name: "Second" })).toBeVisible();
});

test("requests a sandboxed artifact for desktop playback", async ({ page }) => {
  await open(page, "Code");
  await page.evaluate(() => {
    const win = window as any;
    win.isTauri = true;
    const api = win.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    let body = "";
    api.invoke = async (name: string, args: any) => {
      if (name !== "canvas_run_app") return invoke(name, args);
      body = args.html;
      return "test-preview";
    };
    api.convertFileSrc = (id: string, protocol: string) =>
      id === "test-preview" && protocol === "vibegridartifact"
        ? "data:text/html;charset=utf-8," + encodeURIComponent(body)
        : "about:blank";
  });
  await btn(page, "Run web app").click();
  const frame = page.locator('iframe[title="Running web app"]');
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame.contentFrame().getByText("Fixture title")).toBeVisible({
    timeout: 5000,
  });
});

test("renders a partial layer edit before the agent closes the operation", async ({
  page,
}) => {
  await page.evaluate(async () => {
    const stream = "/src/features/canvas/model/canvasStream.ts";
    const { publishDraft } = await import(stream);
    const win = window as any;
    const original = win.__TAURI_INTERNALS__.invoke;
    win.__TAURI_INTERNALS__.invoke = async (name: string, input: any) => {
      if (name !== "canvas_preview_edits") return original(name, input);
      const copy = structuredClone(input.frame);
      copy.layers.nodes.find((n: any) => n.id === "title-text").text =
        input.operations[0].text;
      return copy;
    };
    publishDraft({
      id: "edit1",
      name: "canvas_edit_layers",
      partialJson:
        '{"workId":"work-fixture","pageId":"page-1","frameId":"frame-1","operations":[{"op":"set_text","layerId":"title-text","text":"In progress',
    });
  });
  const live = page.locator("[data-canvas-live-draft]");
  await expect(live).toContainText("Editing");
  await expect(live.getByText("In progress", { exact: true })).toBeVisible();
  await expect(
    page
      .locator('[data-canvas-frame-view="frame-1"]')
      .getByText("Fixture title"),
  ).toBeVisible();
});

test("scopes a natural language request to the selected text layer", async ({
  page,
}) => {
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          (window as any).__request = text;
        },
      },
    }),
  );
  await open(page, "AI design");
  await studio(page)
    .getByLabel("Layer", { exact: true })
    .selectOption("title-text");
  const edit = btn(page, "Edit selected layer");
  await expect(edit).toBeDisabled();
  await studio(page).getByLabel("Design request").fill("Shorten this headline");
  await edit.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__request), {
      timeout: 4000,
    })
    .toContain('"layerIds":["title-text"]');
  expect(await page.evaluate(() => (window as any).__request)).toContain(
    "Shorten this headline",
  );
});
