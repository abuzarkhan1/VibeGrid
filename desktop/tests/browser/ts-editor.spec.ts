import { expect, test, type Page } from "@playwright/test";

type Location = { path: string; line: number; column: number };
type AppliedFile = { path: string; edits: { from: number; to: number; text: string }[] };

type TsFixture = {
  __tsEditor: {
    state: { doc: { length: number; toString(): string } };
    dispatch(spec: { selection: { anchor: number } }): void;
  };
  __tsEvents: { navigate: Location[]; applied: AppliedFile[][] };
};
declare global {
  interface Window extends TsFixture {}
}

const shortcut = process.platform === "darwin" ? "Meta" : "Control";

async function open(page: Page) {
  await page.goto("/tests/browser/ts-editor.html");
  await page.locator(".cm-content").click();
}

async function setCursor(page: Page, pos: number) {
  await page.evaluate((anchor) => {
    window.__tsEditor.dispatch({ selection: { anchor } });
  }, pos);
}

async function setCursorAtEnd(page: Page) {
  await page.evaluate(() => {
    const end = window.__tsEditor.state.doc.length;
    window.__tsEditor.dispatch({ selection: { anchor: end } });
  });
}

async function docText(page: Page) {
  return page.evaluate(() => window.__tsEditor.state.doc.toString());
}

async function events(page: Page) {
  return page.evaluate(() => window.__tsEvents);
}

test("offers signature help after a call trigger and closes it on Escape", async ({
  page,
}) => {
  await open(page);
  await setCursorAtEnd(page);
  await page.keyboard.type("greet(");

  const help = page.locator(".cm-ts-signature");
  await expect(help).toBeVisible();
  await expect(page.locator(".cm-ts-signature-active")).toHaveText(
    "count: number",
  );
  await expect(page.locator(".cm-ts-signature-doc")).toHaveText("Says hello.");

  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
});

test("renders the service's inlay hint as a widget", async ({ page }) => {
  await open(page);
  const hint = page.locator(".cm-ts-inlay");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveClass(/cm-ts-inlay-type/);
  await expect(hint).toHaveText(": number");
});

test("jumps to the definition with F12", async ({ page }) => {
  await open(page);
  await setCursor(page, 7);
  await page.keyboard.press("F12");

  await expect.poll(async () => (await events(page)).navigate.length).toBe(1);
  expect((await events(page)).navigate).toEqual([
    { path: "/repo/src/other.ts", from: 3, to: 9, line: 4, column: 5 },
  ]);
});

test("lists every reference from Shift+F12 and navigates from the menu", async ({
  page,
}) => {
  await open(page);
  await setCursor(page, 7);
  await page.keyboard.press("Shift+F12");

  const menu = page.locator(".cm-ts-menu");
  await expect(menu).toBeVisible();
  const rows = menu.locator(".cm-ts-menu-item");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveText("/repo/src/a.ts:1:7");
  await expect(rows.nth(1)).toHaveText("/repo/src/other.ts:4:5");

  await rows.nth(0).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await events(page)).navigate.length).toBe(1);
  expect((await events(page)).navigate).toEqual([
    { path: "/repo/src/a.ts", from: 6, to: 11, line: 1, column: 7 },
  ]);
});

test("applies the selected quick fix and closes the menu", async ({ page }) => {
  await open(page);
  await setCursor(page, 7);
  await page.keyboard.press(`${shortcut}+.`);

  const menu = page.locator(".cm-ts-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("button", { name: "Rename to 'total'" }).click();

  await expect(menu).toHaveCount(0);
  await expect.poll(async () => docText(page)).toContain("const total = 1;");
  expect((await events(page)).applied).toEqual([
    [
      {
        path: "smoke.ts",
        edits: [{ from: 6, to: 11, text: "total" }],
      },
    ],
  ]);
});

test("renames through F2 in one undoable edit", async ({ page }) => {
  await open(page);
  await setCursor(page, 7);
  await page.keyboard.press("F2");

  const input = page.getByRole("textbox", { name: "New name" });
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("value");

  await input.fill("amount");
  await input.press("Enter");

  await expect(page.locator(".cm-ts-rename")).toHaveCount(0);
  await expect.poll(async () => docText(page)).toContain("const amount = 1;");
  expect((await events(page)).applied).toEqual([
    [
      {
        path: "smoke.ts",
        edits: [{ from: 6, to: 11, text: "amount" }],
      },
    ],
  ]);
});

test("organizes imports from the keyboard", async ({ page }) => {
  await open(page);
  await setCursor(page, 7);
  await page.keyboard.press("Shift+Alt+o");

  await expect.poll(async () => docText(page)).toContain("// organized\n");
  expect((await events(page)).applied).toEqual([
    [
      {
        path: "smoke.ts",
        edits: [{ from: 0, to: 0, text: "// organized\n" }],
      },
    ],
  ]);
});
