import { expect, test } from "@playwright/test";

type Selection = { text: string; line: number; head: number };

async function selection(page: import("@playwright/test").Page) {
  return page.evaluate((): Selection => {
    const view = (
      window as unknown as {
        __smokeEditor: {
          state: {
            selection: { main: { from: number; to: number } };
            sliceDoc(from: number, to: number): string;
            doc: { lineAt(offset: number): { number: number } };
          };
        };
      }
    ).__smokeEditor;
    const { from, to } = view.state.selection.main;
    return {
      text: view.state.sliceDoc(from, to),
      line: view.state.doc.lineAt(from).number,
      head: view.state.selection.main.from,
    };
  });
}

test("editor palette runs commands, symbols, lines and problems", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/tests/browser/editor-palette.html");

  // Commands: the catalog's first row saves through the live editor.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.mouse.move(5, 780);
  const commands = page.getByRole("dialog", { name: "Command Palette" });
  await expect(commands).toBeVisible();
  await expect(
    commands.getByRole("option", { name: /Save File/ }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-saves]")).toHaveText("1");
  await expect(commands).toHaveCount(0);

  // Doc symbols: real TypeScript worker, real navigation tree.
  await page.getByRole("button", { name: "Open symbols" }).click();
  await page.mouse.move(5, 780);
  const symbols = page.getByRole("dialog", { name: "Go to Symbol" });
  await expect(symbols).toBeVisible();
  const widget = symbols.getByRole("option", { name: /Widget/ }).first();
  await expect(widget).toBeVisible({ timeout: 60_000 });
  await expect(widget).toContainText("class");
  await page.keyboard.press("Enter");
  await expect(symbols).toHaveCount(0);
  expect(await selection(page)).toMatchObject({ text: "Widget", line: 1 });

  // Go to line.
  await page.getByRole("button", { name: "Open line" }).click();
  await page.mouse.move(5, 780);
  const goto = page.getByRole("dialog", { name: "Go to Line" });
  await expect(goto).toBeVisible();
  await goto.getByRole("textbox").fill(":7");
  await expect(goto.getByRole("option", { name: /Go to line 7/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(goto).toHaveCount(0);
  expect(await selection(page)).toMatchObject({ line: 7 });

  // Problems: the diagnostic dispatched into lint state.
  await page.getByRole("button", { name: "Open problems" }).click();
  await page.mouse.move(5, 780);
  const problems = page.getByRole("dialog", { name: "Problems" });
  await expect(problems).toBeVisible();
  const row = problems.getByRole("option", {
    name: /Cannot assign string to number/,
  });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Error");
  await expect(row).toContainText("Ln 3");
  await page.keyboard.press("Enter");
  await expect(problems).toHaveCount(0);
  expect(await selection(page)).toMatchObject({ text: '"hi"', line: 3 });

  // Command mode switch keeps the palette open on the ":" prefix.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.mouse.move(5, 780);
  await expect(commands).toBeVisible();
  await commands.getByRole("option", { name: /Go to Line/ }).click();
  const switched = page.getByRole("dialog", { name: "Go to Line" });
  await expect(switched).toBeVisible();
  await expect(switched.getByRole("textbox")).toHaveValue(":");
  await page.keyboard.press("Escape");
  await expect(switched).toHaveCount(0);
});
