import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 760, height: 860 } });

async function boot(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/library.html");
  await expect(page.getByText("Local library")).toBeVisible();
  await expect(page.getByRole("button", { name: "notes.md", exact: true })).toBeVisible();
}

const row = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function hoverRow(page: Page, name: string) {
  await row(page, name).hover();
}

function restores(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __libraryRestores: { relative: string; sha: string }[] })
        .__libraryRestores,
  );
}

function pushes(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __libraryPushes: { url: string; at: string }[] }).__libraryPushes,
  );
}

function searches(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as {
        __librarySearches: { cwd: string; query: string; searchId: string }[];
      }).__librarySearches,
  );
}

function cancellations(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as {
        __libraryCancellations: { cwd: string; searchId: string }[];
      }).__libraryCancellations,
  );
}

async function setRemote(page: Page, url: string) {
  await page.getByRole("button", { name: "Remote…" }).click();
  await page.getByLabel("Library remote URL").fill(url);
  await page.getByRole("button", { name: "Save", exact: true }).click();
}

test("lists the seeded library with the Artifacts folder expanded", async ({ page }) => {
  await boot(page);
  await expect(row(page, "Artifacts")).toBeVisible();
  await expect(row(page, "script.ts")).toBeVisible();
  // Artifacts is seeded-expanded, so its child renders without a click.
  await expect(row(page, "diagram.png")).toBeVisible();
  await expect(page.getByRole("button", { name: "Collapse Artifacts" })).toBeVisible();
  await expect(page.getByText("/fixture/data/library/project-0000000000000000")).toBeVisible();
});

test("creates a folder and a file", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("New folder name").fill("Drafts");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(row(page, "Drafts")).toBeVisible();

  await page.getByRole("button", { name: "New file" }).click();
  await page.getByLabel("New file name").fill("todo.md");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(row(page, "todo.md")).toBeVisible();
});

test("renames a file", async ({ page }) => {
  await boot(page);
  await hoverRow(page, "notes.md");
  await page.getByRole("button", { name: "Rename notes.md" }).click();
  await page.locator('input[aria-label="Rename notes.md"]').fill("renamed.md");
  await page.locator('input[aria-label="Rename notes.md"]').press("Enter");
  await expect(row(page, "renamed.md")).toBeVisible();
  await expect(row(page, "notes.md")).toHaveCount(0);
});

test("deletes a file after a two-click confirm", async ({ page }) => {
  await boot(page);
  await hoverRow(page, "script.ts");
  await page.getByRole("button", { name: "Delete script.ts" }).click();
  // The first click only arms the confirm; the row is still present.
  await expect(row(page, "script.ts")).toBeVisible();
  await page.getByRole("button", { name: "Confirm delete script.ts" }).click();
  await expect(row(page, "script.ts")).toHaveCount(0);
});

test("search narrows the tree to matching files", async ({ page }) => {
  await boot(page);
  await page.getByLabel("Search library").fill("notes");
  await expect(row(page, "notes.md")).toBeVisible();
  await expect(row(page, "script.ts")).toHaveCount(0);
  await expect(row(page, "diagram.png")).toHaveCount(0);
  await expect(row(page, "Artifacts")).toHaveCount(0);
  await expect.poll(() => searches(page)).toEqual([
    expect.objectContaining({
      cwd: "/fixture/project",
      query: "notes",
      searchId: expect.stringMatching(/^library-search-/),
    }),
  ]);
});

test("cancels the previous host search when the query changes", async ({ page }) => {
  await boot(page);
  await page.getByLabel("Search library").fill("notes");
  await expect(row(page, "notes.md")).toBeVisible();
  const first = (await searches(page))[0];
  expect(first).toBeDefined();

  await page.getByLabel("Search library").fill("script");
  await expect(row(page, "script.ts")).toBeVisible();
  await expect(row(page, "notes.md")).toHaveCount(0);
  await expect.poll(() => cancellations(page)).toContainEqual({
    cwd: "/fixture/project",
    searchId: first.searchId,
  });
});

test("the images type filter keeps only image files", async ({ page }) => {
  await boot(page);
  await page.getByLabel("Filter by type").selectOption("images");
  await expect(row(page, "diagram.png")).toBeVisible();
  await expect(row(page, "notes.md")).toHaveCount(0);
  await expect(row(page, "script.ts")).toHaveCount(0);
});

test("opens per-file history and restores a version", async ({ page }) => {
  await boot(page);
  await hoverRow(page, "notes.md");
  await page.getByRole("button", { name: "History of notes.md" }).click();
  await expect(page.getByText("Update notes.md")).toBeVisible();
  await expect(page.getByText("Initialize library")).toBeVisible();
  await page.getByRole("button", { name: "Restore this version" }).first().click();
  await expect
    .poll(() => restores(page))
    .toContainEqual({ relative: "notes.md", sha: "a".repeat(40) });
  await page.getByRole("button", { name: "Close history" }).click();
  await expect(page.getByText("Update notes.md")).toHaveCount(0);
});

test("toggles between list and grid view", async ({ page }) => {
  await boot(page);
  await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Grid view" }).click();
  await expect(page.getByRole("button", { name: "Grid view" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // In grid view the whole card is one button (name + size), so match the name
  // text rather than the card's composite accessible name.
  await expect(page.getByText("notes.md", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("configures a remote, redacts its credentials and pushes on demand", async ({ page }) => {
  await boot(page);
  await expect(page.getByRole("button", { name: "Push Now" })).toBeDisabled();
  await setRemote(page, "https://user:tok@github.com/me/library.git");
  await expect(page.getByText("Remote configured")).toBeVisible();
  await expect(page.getByText("https://user:***@github.com/me/library.git")).toBeVisible();
  await expect(page.getByText("user:tok@")).toHaveCount(0);
  await page.getByRole("button", { name: "Push Now" }).click();
  await expect.poll(() => pushes(page)).toHaveLength(1);
  await expect.poll(async () => (await pushes(page))[0]?.url).toBe(
    "https://user:tok@github.com/me/library.git",
  );
});

test("a failed push surfaces the error and blocks the retry window", async ({ page }) => {
  await boot(page);
  await setRemote(page, "git@github.com:me/library.git");
  await page.evaluate(() =>
    (window as unknown as { __libraryPushFails: (fails: boolean) => void }).__libraryPushFails(
      true,
    ),
  );
  await page.getByRole("button", { name: "Push Now" }).click();
  await expect(page.getByText("Push failed")).toBeVisible();
  await expect(page.getByText("remote rejected the push").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Push Now" })).toBeDisabled();
});

test("mutations auto-push once a remote is configured", async ({ page }) => {
  await boot(page);
  await setRemote(page, "git@github.com:me/library.git");
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("New folder name").fill("Drafts");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(row(page, "Drafts")).toBeVisible();
  await expect.poll(() => pushes(page)).toHaveLength(1);
});