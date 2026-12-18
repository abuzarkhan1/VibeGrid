import { expect, test, type Page } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, any>;
}

async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    const store = { text: "" };
    (window as unknown as { __clip: typeof store }).__clip = store;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          store.text = text;
        },
        readText: async () => store.text,
      },
    });
  });
}

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-inspector.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector(
          '[data-canvas-frame-shadow="frame-1"]',
        ) as HTMLElement | null;
        return Boolean(host?.shadowRoot?.querySelector('[data-vc-layer="card"]'));
      }),
    )
    .toBe(true);
}

async function selectFrameRow(page: Page, frameId = "frame-1") {
  await page.locator(`[data-canvas-frame-row="${frameId}"]`).click();
  await expect(
    page.locator(`[data-canvas-frame-view="${frameId}"]`),
  ).toHaveAttribute("data-canvas-frame-selected", "");
}

async function openInspector(page: Page) {
  if ((await page.locator("[data-canvas-inspector]").count()) === 0) {
    await page.locator("[data-canvas-inspector-toggle]").click();
  }
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
}

async function calls(page: Page): Promise<MockCall[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
}

async function callsOf(page: Page, cmd: string) {
  return (await calls(page)).filter((call) => call.cmd === cmd);
}

test("edits design tokens, exports var() code and writes files to a workspace", async ({
  page,
}) => {
  await stubClipboard(page);
  await openEditor(page);
  await selectFrameRow(page);
  await openInspector(page);

  // Add a token and edit it through the inspector section.
  await page.locator('[data-inspector-button="variable-add"]').click();
  await expect(page.locator('[data-variable-row="0"]')).toBeVisible();
  const nameInput = page.locator('[data-variable-field="name"]');
  const valueInput = page.locator('[data-variable-field="value"]');
  await nameInput.fill("surface");
  await nameInput.press("Enter");
  await valueInput.fill("#102030");
  await valueInput.press("Enter");

  let tokenCalls = await callsOf(page, "canvas_set_variables");
  expect(tokenCalls.length).toBeGreaterThanOrEqual(1);
  const lastPayload = tokenCalls[tokenCalls.length - 1].args.input;
  expect(lastPayload.workId).toBe("work-fixture");
  expect(lastPayload.variables).toHaveLength(1);
  expect(lastPayload.variables[0]).toMatchObject({
    name: "surface",
    kind: "color",
    value: "#102030",
  });
  expect(typeof lastPayload.variables[0].id).toBe("string");
  expect(
    await page.evaluate(
      () => (window as unknown as { __canvasWork: any }).__canvasWork.variables,
    ),
  ).toEqual([
    expect.objectContaining({ name: "surface", value: "#102030" }),
  ]);

  // Invalid names stay local with an inline error and no extra write.
  const beforeInvalid = (await callsOf(page, "canvas_set_variables")).length;
  await nameInput.fill("Bad Name");
  await nameInput.press("Enter");
  await expect(page.locator('[data-variable-error="0"]')).toContainText(
    "lowercase letters",
  );
  expect((await callsOf(page, "canvas_set_variables")).length).toBe(
    beforeInvalid,
  );
  await nameInput.fill("surface");
  await nameInput.press("Enter");
  await expect(page.locator('[data-variable-error="0"]')).toHaveCount(0);

  // Copying React code carries the token block and var() references.
  await page.locator('[data-inspector-button="export-copy-react"]').click();
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Copied React code",
  );
  const clip = await page.evaluate(
    () => (window as unknown as { __clip: { text: string } }).__clip.text,
  );
  expect(clip).toContain("Design tokens (add to your global CSS):");
  expect(clip).toContain("--surface: #102030;");
  expect(clip).toContain('backgroundColor: "var(--surface)"');

  // Export files into a workspace folder from the export dialog.
  await page.locator("[data-canvas-export-open]").click();
  await expect(page.locator("[data-canvas-export-dialog]")).toBeVisible();
  const directory = page.locator('[data-export-workspace-field="directory"]');
  await directory.fill("/tmp/vg-export");
  await directory.press("Enter");
  await page.locator("[data-export-workspace-run]").click();
  await expect(page.locator("[data-export-workspace-result]")).toBeVisible();
  await expect(
    page.locator('[data-export-workspace-file="Landing.tsx"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-export-workspace-file="design-tokens.css"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-export-workspace-file="Landing.tsx"] [data-export-workspace-status]'),
  ).toHaveText("Created");
  await expect(page.locator("[data-export-workspace-tokens]")).toContainText(
    "--surface: #102030;",
  );
  // No chat session is linked in this fixture, so checkpoints are disabled.
  await expect(
    page.locator('[data-export-workspace-field="checkpoint"]'),
  ).toBeDisabled();

  const exportCalls = await callsOf(page, "canvas_export_to_workspace");
  expect(exportCalls).toHaveLength(1);
  expect(exportCalls[0].args.input).toMatchObject({
    workId: "work-fixture",
    pageId: "page-1",
    frameId: "frame-1",
    format: "react_inline",
    directory: "/tmp/vg-export",
    includeTokens: true,
  });

  // Show diff dispatches the editor jump event with the written path.
  await page.evaluate(() => {
    const win = window as unknown as { __diffEvents: unknown[] };
    win.__diffEvents = [];
    window.addEventListener("vibegrid:canvas-open-diff", (event) => {
      win.__diffEvents.push((event as CustomEvent).detail);
    });
  });
  await page.locator('[data-export-workspace-diff="Landing.tsx"]').click();
  expect(
    await page.evaluate(
      () => (window as unknown as { __diffEvents: unknown[] }).__diffEvents,
    ),
  ).toEqual([{ path: "/tmp/vg-export/Landing.tsx", cwd: "/tmp/vg-export" }]);

  // Re-exporting the same content reports unchanged files.
  await page.locator("[data-export-workspace-run]").click();
  await expect
    .poll(async () =>
      page
        .locator('[data-export-workspace-file="Landing.tsx"] [data-export-workspace-status]')
        .textContent(),
    )
    .toBe("Unchanged");

  // Relative and empty folders surface errors.
  await directory.fill("relative/path");
  await directory.press("Enter");
  await page.locator("[data-export-workspace-run]").click();
  await expect(page.locator("[data-export-workspace-error]")).toContainText(
    "absolute path",
  );
  await directory.fill("");
  await directory.press("Enter");
  await page.locator("[data-export-workspace-run]").click();
  await expect(page.locator("[data-export-workspace-error]")).toContainText(
    "Choose a folder",
  );

  // Closing the dialog and removing the token writes an empty variable list.
  await page.locator("[data-export-done]").click();
  await expect(page.locator("[data-canvas-export-dialog]")).toHaveCount(0);
  await page.locator('[data-variable-remove="0"]').click();
  await expect(page.locator("[data-variable-row]")).toHaveCount(0);
  tokenCalls = await callsOf(page, "canvas_set_variables");
  expect(tokenCalls[tokenCalls.length - 1].args.input.variables).toEqual([]);
  expect(
    await page.evaluate(
      () => (window as unknown as { __canvasWork: any }).__canvasWork.variables,
    ),
  ).toEqual([]);
});
