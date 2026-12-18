import { expect, test, type Page } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, any>;
}

async function openLibrary(page: Page) {
  await page.goto("/tests/browser/canvas-library.html");
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();
}

async function calls(page: Page): Promise<MockCall[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
}

async function callsOf(page: Page, cmd: string) {
  return (await calls(page)).filter((call) => call.cmd === cmd);
}

async function openWorkMenu(page: Page, id: string) {
  await page.locator(`[data-canvas-work-menu="${id}"]`).click();
  await expect(page.locator("[data-canvas-library-menu]")).toBeVisible();
}

test("deletes archived canvases and folders only after confirmation", async ({
  page,
}) => {
  await openLibrary(page);
  await expect(page.locator('[data-canvas-work-card="work-archived"]')).toHaveCount(0);

  await page.locator('[data-canvas-library-section="archive"]').click();
  await expect(page.locator('[data-canvas-work-card="work-archived"]')).toBeVisible();

  // Cancel keeps the archived canvas and makes no backend call.
  await openWorkMenu(page, "work-archived");
  await page.locator('[data-canvas-menu-item="delete"]').click();
  await expect(page.locator("[data-canvas-delete-dialog]")).toBeVisible();
  await expect(page.locator("[data-canvas-delete-dialog]")).toContainText(
    "Archived canvas",
  );
  await page.locator("[data-canvas-delete-cancel]").click();
  await expect(page.locator("[data-canvas-delete-dialog]")).toHaveCount(0);
  await expect(page.locator('[data-canvas-work-card="work-archived"]')).toBeVisible();
  expect(await callsOf(page, "canvas_delete")).toHaveLength(0);

  // Confirming deletes the work and refreshes the archived list.
  await openWorkMenu(page, "work-archived");
  await page.locator('[data-canvas-menu-item="delete"]').click();
  await page.locator("[data-canvas-delete-confirm]").click();
  await expect(page.locator("[data-canvas-delete-dialog]")).toHaveCount(0);
  await expect(page.locator('[data-canvas-work-card="work-archived"]')).toHaveCount(0);
  const deleteCalls = await callsOf(page, "canvas_delete");
  expect(deleteCalls).toHaveLength(1);
  expect(deleteCalls[0].args.id).toBe("work-archived");

  // Archived folders expose the same confirmed delete action.
  await page.locator('[data-canvas-folder-menu="folder-archived"]').click();
  await page.locator('[data-canvas-menu-item="delete"]').click();
  await page.locator("[data-canvas-delete-confirm]").click();
  await expect(page.locator("[data-canvas-delete-dialog]")).toHaveCount(0);
  await expect(page.locator('[data-canvas-folder="folder-archived"]')).toHaveCount(0);
  const folderDeletes = await callsOf(page, "canvas_delete");
  expect(folderDeletes).toHaveLength(2);
  expect(folderDeletes[1].args.id).toBe("folder-archived");
});

test("imports HTML into a new frame and reports dropped items", async ({
  page,
}) => {
  await openLibrary(page);
  await page.locator('button[aria-label="Import HTML or JSX"]').click();
  await expect(page.locator("[data-canvas-import-dialog]")).toBeVisible();

  // Empty HTML is rejected locally.
  await page.locator("[data-canvas-import-submit]").click();
  await expect(page.locator("[data-canvas-import-error]")).toHaveText(
    "Paste some HTML to import",
  );
  expect(await callsOf(page, "canvas_put_frame")).toHaveLength(0);

  await page.locator('[data-canvas-import-field="title"]').fill("Imported hero");
  await page
    .locator('[data-canvas-import-field="html"]')
    .fill('<div class="hero">Hello</div><script>alert(1)</script>');
  await page
    .locator('[data-canvas-import-field="css"]')
    .fill(".hero { color: red; }");
  await page.locator("[data-canvas-import-submit]").click();

  await expect(page.locator("[data-canvas-import-dialog]")).toHaveCount(0);
  const creates = await callsOf(page, "canvas_create");
  expect(creates).toHaveLength(1);
  expect(creates[0].args.input.title).toBe("Imported hero");
  const puts = await callsOf(page, "canvas_put_frame");
  expect(puts).toHaveLength(1);
  expect(puts[0].args.input).toMatchObject({
    title: "Imported hero",
    html: '<div class="hero">Hello</div><script>alert(1)</script>',
    css: ".hero { color: red; }",
  });
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "1 dropped item",
  );
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "script dropped",
  );
  await expect(page.locator("[data-canvas-work-view]")).toBeVisible();
  await expect(page.locator("[data-canvas-editor]")).toBeVisible();
  await expect(page.locator('[data-canvas-frame-view="frame-imported"]')).toBeVisible();

  // The new work appears in the library.
  await page.locator("[data-canvas-back-to-library]").click();
  await expect(page.locator("[data-canvas-work-card]")).toHaveCount(2);
  await expect(page.locator("[data-canvas-work-card]")).toContainText([
    "Active canvas",
    "Imported hero",
  ]);

  // Importing with an active work selected adds the frame to that work.
  await page
    .locator('[data-canvas-work-card="work-active"] button[aria-label^="Open "]')
    .click();
  await expect(page.locator("[data-canvas-work-view]")).toBeVisible();
  await page.locator('button[aria-label="Import HTML or JSX"]').click();
  await page.locator('[data-canvas-import-field="title"]').fill("Second hero");
  await page
    .locator('[data-canvas-import-field="html"]')
    .fill("<section>Second</section>");
  await page.locator("[data-canvas-import-submit]").click();
  await expect(page.locator("[data-canvas-import-dialog]")).toHaveCount(0);
  expect(await callsOf(page, "canvas_create")).toHaveLength(1);
  const allPuts = await callsOf(page, "canvas_put_frame");
  expect(allPuts).toHaveLength(2);
  expect(allPuts[1].args.input.workId).toBe("work-active");
  expect(allPuts[1].args.input.css).toBeUndefined();
});

test("filters by the open project and links or unlinks works", async ({ page }) => {
  await openLibrary(page);
  const filter = page.locator("[data-canvas-project-filter]");
  await expect(filter).toBeVisible();
  const all = filter.getByRole("button", { name: "All" });
  const alpha = filter.getByRole("button", { name: "alpha" });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(alpha).toHaveAttribute("aria-pressed", "false");

  // Filtering sends projectId to the backend and shows the project empty state.
  await alpha.click();
  await expect(alpha).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await callsOf(page, "canvas_list")).at(-1)?.args.filter?.projectId)
    .toBe("/work/alpha");
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toHaveCount(0);
  await expect(page.locator("[data-canvas-library]")).toContainText(
    "No canvases linked to this project",
  );

  // New canvases created while filtered belong to the open project.
  await page.locator('button[aria-label="New canvas"]').click();
  await expect(page.locator("[data-canvas-resource-dialog]")).toBeVisible();
  await page.locator("[data-canvas-dialog-name]").fill("Alpha board");
  await page.locator("[data-canvas-dialog-save]").click();
  await expect
    .poll(async () => (await callsOf(page, "canvas_create")).at(-1)?.args.input?.projectId)
    .toBe("/work/alpha");
  const createdId = String(
    (await callsOf(page, "canvas_create")).at(-1)?.args.input?.id,
  );
  await expect(page.locator("[data-canvas-work-view]")).toBeVisible();
  await page.locator("[data-canvas-back-to-library]").click();
  await expect(page.locator(`[data-canvas-work-card="${createdId}"]`)).toBeVisible();
  await expect(
    page.locator(`[data-canvas-work-card="${createdId}"] [data-canvas-work-project="/work/alpha"]`),
  ).toHaveText("· alpha");

  // Linking from the unfiltered view attaches the work to the current project.
  await all.click();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();
  await openWorkMenu(page, "work-active");
  await page.locator('[data-canvas-menu-item="project"]').click();
  await page.locator('[data-canvas-menu-item="project-current"]').click();
  await expect
    .poll(async () => (await callsOf(page, "canvas_update")).at(-1)?.args.input)
    .toMatchObject({ id: "work-active", projectId: "/work/alpha" });
  await expect(
    page.locator('[data-canvas-work-card="work-active"] [data-canvas-work-project="/work/alpha"]'),
  ).toHaveText("· alpha");

  // The linked work now shows up under the project filter.
  await alpha.click();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();

  // Unlinking removes it from the filtered list without dropping the filter.
  await openWorkMenu(page, "work-active");
  await page.locator('[data-canvas-menu-item="project"]').click();
  await page.locator('[data-canvas-menu-item="project-standalone"]').click();
  await expect
    .poll(async () => (await callsOf(page, "canvas_update")).at(-1)?.args.input)
    .toEqual({ id: "work-active", projectId: null });
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toHaveCount(0);
  await expect(page.locator(`[data-canvas-work-card="${createdId}"]`)).toBeVisible();
  await expect(alpha).toHaveAttribute("aria-pressed", "true");
  expect(
    (await callsOf(page, "canvas_list")).at(-1)?.args.filter?.projectId,
  ).toBe("/work/alpha");
});

test("imports JSX by converting it to inline-styled HTML", async ({ page }) => {
  await openLibrary(page);
  await page.locator('button[aria-label="Import HTML or JSX"]').click();
  await page.locator('[data-canvas-import-format="jsx"]').click();
  await expect(
    page.locator('[data-canvas-import-format="jsx"]'),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-canvas-import-dialog]")).toHaveAttribute(
    "aria-label",
    "Import HTML or JSX",
  );

  // Empty and malformed JSX are rejected locally without a backend call.
  await page.locator("[data-canvas-import-submit]").click();
  await expect(page.locator("[data-canvas-import-error]")).toHaveText(
    "Paste some JSX to import",
  );
  await page.locator('[data-canvas-import-field="jsx"]').fill("<div><span></div>");
  await page.locator("[data-canvas-import-submit]").click();
  await expect(page.locator("[data-canvas-import-error]")).toContainText(
    "Expected closing tag",
  );
  expect(await callsOf(page, "canvas_put_frame")).toHaveLength(0);

  await page.locator('[data-canvas-import-field="title"]').fill("JSX hero");
  await page
    .locator('[data-canvas-import-field="jsx"]')
    .fill(
      [
        "export default function Hero() {",
        "  return (",
        '    <section className="flex flex-col gap-4 p-[24px] bg-[#102030]">',
        '      <h1 style={{ fontSize: 32, fontWeight: 700, color: "#ffffff" }}>Hello JSX</h1>',
        '      <p className="hero-copy" onClick={() => track()}>{count}</p>',
        "    </section>",
        "  );",
        "}",
      ].join("\n"),
    );
  await page
    .locator('[data-canvas-import-field="css"]')
    .fill(".hero-copy { font-size: 14px; }");
  await page.locator("[data-canvas-import-submit]").click();

  await expect(page.locator("[data-canvas-import-dialog]")).toHaveCount(0);
  const puts = await callsOf(page, "canvas_put_frame");
  expect(puts).toHaveLength(1);
  expect(puts[0].args.input).toMatchObject({
    title: "JSX hero",
    html:
      '<section style="display: flex; flex-direction: column; gap: 1rem; padding: 24px; background-color: #102030">' +
      '<h1 style="font-size: 32px; font-weight: 700; color: #ffffff">Hello JSX</h1>' +
      '<p class="hero-copy"></p>' +
      "</section>",
    css: ".hero-copy { font-size: 14px; }",
  });
  // The fixture's sanitizer stub reports one dropped <script>; the converter
  // contributes the dropped handler and dynamic expression warnings.
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "3 dropped items",
  );
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "Event handlers were dropped (onClick)",
  );
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "1 dynamic expression was dropped",
  );
  await expect(page.locator("[data-canvas-import-notice]")).toContainText(
    "script dropped (not allowed)",
  );
  await page.locator("[data-canvas-back-to-library]").click();
  await expect(page.locator("[data-canvas-work-card]")).toContainText([
    "Active canvas",
    "JSX hero",
  ]);
});

test("archives with undo, toggles list view and moves works into folders", async ({
  page,
}) => {
  await openLibrary(page);

  // Archiving removes the work from Recent and offers an undo toast.
  await openWorkMenu(page, "work-active");
  await page.locator('[data-canvas-menu-item="archive"]').click();
  await expect(page.locator('[data-canvas-archive-undo]')).toBeVisible();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toHaveCount(0);
  await expect
    .poll(async () => (await callsOf(page, "canvas_update")).at(-1)?.args.input)
    .toMatchObject({ id: "work-active", archived: true });

  await page.locator("[data-canvas-archive-undo-action]").click();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();
  await expect
    .poll(async () => (await callsOf(page, "canvas_update")).at(-1)?.args.input)
    .toMatchObject({ id: "work-active", archived: false });

  // Grid/list toggle swaps the layout and remembers the choice.
  await page.locator('button[aria-label="List view"]').click();
  await expect(page.locator('ul[aria-label="Canvases"]')).toBeVisible();
  await expect(page.locator('button[aria-label="List view"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator('button[aria-label="Grid view"]').click();
  await expect(page.locator('button[aria-label="Grid view"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Files section creates folders and moves works into them.
  await page.locator('[data-canvas-library-section="files"]').click();
  await page.locator('button[aria-label="New folder"]').click();
  await expect(page.locator("[data-canvas-resource-dialog]")).toBeVisible();
  await page.locator("[data-canvas-dialog-name]").fill("Campaigns");
  await page.locator("[data-canvas-dialog-save]").click();
  const folderCall = (await callsOf(page, "canvas_create_folder")).at(-1);
  const folderId = String(folderCall?.args.input.id);
  await expect(page.locator(`[data-canvas-folder="${folderId}"]`)).toBeVisible();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();

  await openWorkMenu(page, "work-active");
  await page.locator('[data-canvas-menu-item="move"]').click();
  await page.locator(`[data-canvas-menu-item="move-${folderId}"]`).click();
  await expect
    .poll(async () => (await callsOf(page, "canvas_update")).at(-1)?.args.input)
    .toEqual({ id: "work-active", folderId });
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toHaveCount(0);

  // Opening the folder lists the moved work.
  await page.locator(`[data-canvas-folder="${folderId}"] button`).first().click();
  await expect(page.locator('[data-canvas-work-card="work-active"]')).toBeVisible();
  await expect(page.locator('nav[aria-label="Folder"]')).toContainText("Campaigns");
});
