import { expect, test, type Page } from "@playwright/test";

type Call = { command: string; args?: Record<string, unknown> };
type Fixture = Window & {
  setVisible: (visible: boolean) => void;
  callsFor: (command: string) => Call[];
  urls: string[];
  titles: string[];
  closedPanes: string[];
  emitPane: (payload: unknown) => void;
};

const callsFor = (page: Page, command: string) =>
  page.evaluate(
    (name) => (window as unknown as Fixture).callsFor(name),
    command,
  );

const lastVisible = async (page: Page) => {
  const calls = await callsFor(page, "browser_set_visible");
  return calls.at(-1)?.args?.visible;
};

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/browser-pane.html");
  await expect(page.locator("[data-browser-content]")).toHaveCount(1);
  await expect
    .poll(async () => (await callsFor(page, "browser_open_pane")).length)
    .toBe(1);
});

test("the native view is created once with the pane's frame", async ({
  page,
}) => {
  const opens = await callsFor(page, "browser_open_pane");
  const args = opens[0].args!;
  // The native view belongs to the tab: each tab keeps its own history.
  expect(args.paneId).toBe("tab-1");
  expect(args.sessionId).toBe("session-a");
  expect(args.url).toBe("https://example.com/");
  const rect = args.rect as { width: number; height: number };
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);

  await expect.poll(() => lastVisible(page)).toBe(true);
  await expect
    .poll(async () => (await callsFor(page, "browser_set_bounds")).length)
    .toBeGreaterThan(0);
});

test("a visibility change never recreates the view", async ({ page }) => {
  await page.getByTestId("visibility").click();
  await expect.poll(() => lastVisible(page)).toBe(false);

  await page.getByTestId("visibility").click();
  await expect.poll(() => lastVisible(page)).toBe(true);

  // A tab switch must keep the page's history and form state; only a new
  // pane id may open a new native view.
  expect(await callsFor(page, "browser_open_pane")).toHaveLength(1);
});

test("an address navigates and the pane follows the reported URL", async ({
  page,
}) => {
  const address = page.getByLabel("Address");
  await address.fill("example.org/docs");
  await address.press("Enter");

  await expect
    .poll(async () => (await callsFor(page, "browser_navigate")).length)
    .toBe(1);
  const navigate = (await callsFor(page, "browser_navigate"))[0];
  expect(navigate.args?.url).toBe("example.org/docs");
  await expect(address).toHaveValue("https://reported.example/");

  await page.evaluate(() =>
    (window as unknown as Fixture).emitPane({
      pane: "tab-1",
      url: "https://event.example/",
      title: "Event title",
    }),
  );
  await expect(address).toHaveValue("https://event.example/");
  await expect(page.locator("[data-browser-pane]")).toHaveAttribute(
    "title",
    "Event title",
  );
});

test("the access popover hides the view and takeover is reported", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Browser access" }).click();
  await expect.poll(() => lastVisible(page)).toBe(false);

  await page.getByRole("button", { name: "Take over control" }).click();
  await expect
    .poll(async () => (await callsFor(page, "browser_take_over")).length)
    .toBe(1);
  await expect(
    page.getByRole("button", { name: "Browser access" }),
  ).toHaveAttribute("title", "You have control");

  // The popover is gone, so the page is visible again.
  await expect.poll(() => lastVisible(page)).toBe(true);
});

test("a refused navigation surfaces as an alert", async ({ page }) => {
  const address = page.getByLabel("Address");
  await address.fill("boom");
  await address.press("Enter");

  await expect(page.getByRole("alert")).toContainText(
    "Only http and https URLs are allowed",
  );
});
