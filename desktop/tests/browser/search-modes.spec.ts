import { expect, test, type Page } from "@playwright/test";

const CWD = "/fixture/modes";

test.use({ viewport: { width: 460, height: 900 } });

type SearchCall = {
  mode?: string;
  offset?: number;
  limit?: number;
  searchId: string;
};

type OpenedFile = {
  path: string;
  navigation?: { line: number; column?: number };
  options?: { exact?: boolean; pin?: boolean };
};

async function boot(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/search-modes.html");
  await expect(page.getByLabel("Search", { exact: true })).toBeVisible();
}

function input(page: Page) {
  return page.getByLabel("Search", { exact: true });
}

function calls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { searchModesCalls: SearchCall[] })
        .searchModesCalls,
  );
}

function opened(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { searchModesOpened: OpenedFile[] })
        .searchModesOpened,
  );
}

test("switches result modes, renders file and count rows, and opens files", async ({
  page,
}) => {
  await boot(page);
  const modeGroup = page.getByRole("group", { name: "File result mode" });
  await expect(modeGroup).toBeVisible();
  const content = modeGroup.getByRole("button", { name: "Content", exact: true });
  const files = modeGroup.getByRole("button", {
    name: "Matching files",
    exact: true,
  });
  const counts = modeGroup.getByRole("button", {
    name: "Match counts",
    exact: true,
  });
  await expect(content).toHaveAttribute("aria-pressed", "true");
  await expect(files).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Back to files" })).toBeVisible();

  await input(page).fill("needle");
  await expect(page.getByText("3 results in 2 files")).toBeVisible();
  await expect(page.getByText("needle one")).toBeVisible();
  await expect(page.locator("section")).toHaveCount(1);

  await files.click();
  await expect(files).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("2 files", { exact: true })).toBeVisible();
  const fileCalls = await calls(page);
  expect(fileCalls.at(-1)?.mode).toBe("files_with_matches");

  const fileA = page.getByRole("button", { name: /src\/a\.ts/ });
  await expect(fileA).toBeVisible();
  await fileA.click();
  await expect
    .poll(async () => (await opened(page)).length)
    .toBeGreaterThan(0);
  const afterFileClick = await opened(page);
  expect(afterFileClick.at(-1)).toEqual({
    path: `${CWD}/src/a.ts`,
    navigation: undefined,
    options: { exact: true, pin: false },
  });

  const fileB = page.getByRole("button", { name: /src\/b\.ts/ });
  await fileB.dblclick();
  await expect
    .poll(async () => (await opened(page)).at(-1)?.options?.pin)
    .toBe(true);
  expect((await opened(page)).at(-1)?.path).toBe(`${CWD}/src/b.ts`);

  await counts.click();
  await expect(counts).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("6 matches in 2 files")).toBeVisible();
  const countCalls = await calls(page);
  expect(countCalls.at(-1)?.mode).toBe("count");
  const countRow = page.getByRole("button", { name: /src\/a\.ts/ });
  await expect(countRow).toContainText("4");
  await countRow.click();
  await expect
    .poll(async () => (await opened(page)).at(-1)?.path)
    .toBe(`${CWD}/src/a.ts`);
  expect((await opened(page)).at(-1)?.navigation).toBeUndefined();
  expect((await opened(page)).at(-1)?.options).toEqual({
    exact: true,
    pin: false,
  });
});

test("loads more content results, shows truncation, and handles keyboard open and Escape", async ({
  page,
}) => {
  await boot(page);
  await input(page).fill("needle");
  await expect(page.getByText("needle one")).toBeVisible();

  const loadMore = page.getByRole("button", { name: "Load more results" });
  await expect(loadMore).toBeVisible();
  await loadMore.click();
  await expect(page.getByText("needle in b")).toBeVisible();
  await expect(loadMore).toHaveCount(0);
  await expect(page.getByText("3 results in 2 files")).toBeVisible();

  const pagedCalls = await calls(page);
  const pageCall = pagedCalls.at(-1)!;
  expect(pageCall).toMatchObject({ mode: "content", offset: 2 });
  expect(pageCall.searchId).not.toBe(pagedCalls[0]!.searchId);

  await input(page).fill("limited");
  await expect(page.getByText("2 results in 1 file (limited)")).toBeVisible();

  await input(page).press("Enter");
  await expect
    .poll(async () => (await opened(page)).at(-1)?.navigation)
    .toEqual({ line: 1, column: 1 });
  expect((await opened(page)).at(-1)?.path).toBe(`${CWD}/src/a.ts`);

  await input(page).press("Escape");
  await expect(page.getByText("Search closed")).toBeVisible();
});
