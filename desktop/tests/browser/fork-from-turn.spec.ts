import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

type FixtureBlock = {
  id: string;
  role: string;
  text: string;
  handoff?: {
    from: string;
    to: string;
    status: string;
    pending?: boolean;
  };
};
type FixtureSession = {
  id: string;
  title: string;
  harness: string;
  providerSessionId?: string;
  blocks: FixtureBlock[];
};

declare global {
  interface Window {
    forkFixtureInput: () =>
      | {
          harness: string;
          sessionId: string;
          providerTurnId?: string;
          turnText: string;
        }
      | undefined;
    forkFixtureSessions: () => FixtureSession[];
  }
}

async function boot(page: Page) {
  await page.goto("/tests/browser/fork-from-turn.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await page.locator('[data-session-drop="fork-source"]').waitFor();
}

const sessions = (page: Page) =>
  page.evaluate(() => window.forkFixtureSessions());

test("forks a new thread carrying the prefix up to the chosen turn", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  const source = page.locator('[data-session-drop="fork-source"]');
  const turn = source.locator(".user-message-row", { hasText: "Add tests" });
  await turn.hover();
  await turn.getByRole("button", { name: "Fork from here" }).click();

  await expect
    .poll(async () =>
      (await sessions(page)).find(
        (session) => session.providerSessionId === "pi_forked_fixture",
      ),
    )
    .toBeTruthy();

  const all = await sessions(page);
  const forked = all.find(
    (session) => session.providerSessionId === "pi_forked_fixture",
  )!;
  // The prefix runs up to and including the chosen user turn, never past it.
  expect(forked.blocks.map((block) => block.id)).toEqual(["u1", "a1", "u2"]);
  expect(forked.title).toBe("Fork source");
  expect(forked.harness).toBe("pi");

  // The original conversation is untouched by the fork.
  const original = all.find((session) => session.id === "fork-source")!;
  expect(original.blocks.map((block) => block.id)).toEqual([
    "u1",
    "a1",
    "u2",
    "a2",
    "u3",
    "a3",
  ]);
  expect(original.providerSessionId).toBe("pi_original");

  // The handler matched the chosen turn's text, not the latest turn.
  expect(await page.evaluate(() => window.forkFixtureInput()?.turnText)).toBe(
    "Add tests",
  );

  // The new thread opens beside the original and shows only the prefix.
  const forkedPane = page.locator(`[data-session-drop="${forked.id}"]`);
  await expect(forkedPane).toBeVisible();
  await expect(forkedPane).toContainText("Add tests");
  await expect(forkedPane).not.toContainText("Ship it");
});

test("seeds a Claude fork with a ready handoff", async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);

  await page.locator("[data-title-tab]", { hasText: "Claude source" }).click();
  const source = page.locator('[data-session-drop="fork-claude"]');
  await expect(source).toBeVisible();
  const turn = source.locator(".user-message-row", { hasText: "Add tests" });
  await turn.hover();
  await turn.getByRole("button", { name: "Fork from here" }).click();

  await expect
    .poll(async () =>
      (await sessions(page)).find(
        (session) =>
          session.id !== "fork-claude" && session.harness === "claude",
      ),
    )
    .toBeTruthy();

  const all = await sessions(page);
  const forked = all.find(
    (session) => session.id !== "fork-claude" && session.harness === "claude",
  )!;
  expect(forked.title).toBe("Claude source");
  expect(forked.providerSessionId).toBeUndefined();
  expect(forked.blocks).toHaveLength(4);
  expect(forked.blocks.slice(0, 3).map((block) => block.id)).toEqual([
    "c-u1",
    "c-a1",
    "c-u2",
  ]);
  const handoff = forked.blocks[forked.blocks.length - 1]!;
  expect(handoff.role).toBe("handoff");
  expect(handoff.handoff).toEqual({
    from: "claude",
    to: "claude",
    status: "ready",
    pending: true,
  });
  expect(handoff.text).toContain("Add tests");
  expect(handoff.text).not.toContain("Ship it");
  expect(await page.evaluate(() => window.forkFixtureInput())).toBeUndefined();

  const original = all.find((session) => session.id === "fork-claude")!;
  expect(original.blocks.map((block) => block.id)).toEqual([
    "c-u1",
    "c-a1",
    "c-u2",
    "c-a2",
    "c-u3",
    "c-a3",
  ]);
  expect(original.providerSessionId).toBe("claude_original");

  const forkedPane = page.locator(`[data-session-drop="${forked.id}"]`);
  await expect(source).toBeVisible();
  await expect(forkedPane).toBeVisible();
  await expect(forkedPane).toContainText("Add tests");
  await expect(forkedPane).not.toContainText("Ship it");
});

test("forks a native Codex thread at the selected provider turn", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  await page.locator("[data-title-tab]", { hasText: "Codex source" }).click();
  const source = page.locator('[data-session-drop="fork-codex"]');
  await expect(source).toBeVisible();
  const turn = source.locator(".user-message-row", { hasText: "Add tests" });
  await turn.hover();
  const forkButton = turn.getByRole("button", { name: "Fork from here" });
  await expect(forkButton).toBeEnabled();
  await forkButton.click();

  await expect
    .poll(async () =>
      (await sessions(page)).find(
        (session) => session.providerSessionId === "codex_forked_fixture",
      ),
    )
    .toBeTruthy();

  const all = await sessions(page);
  const forked = all.find(
    (session) => session.providerSessionId === "codex_forked_fixture",
  )!;
  expect(forked.title).toBe("Codex source");
  expect(forked.harness).toBe("codex");
  expect(forked.blocks.map((block) => block.id)).toEqual([
    "x-u1",
    "x-a1",
    "x-u2",
  ]);
  expect(forked.blocks.some((block) => block.role === "handoff")).toBe(false);
  expect(await page.evaluate(() => window.forkFixtureInput())).toEqual({
    harness: "codex",
    sessionId: "fork-codex",
    providerTurnId: "turn-u2",
    turnText: "Add tests",
  });

  const original = all.find((session) => session.id === "fork-codex")!;
  expect(original.blocks.map((block) => block.id)).toEqual([
    "x-u1",
    "x-a1",
    "x-u2",
    "x-a2",
    "x-u3",
    "x-a3",
  ]);
  expect(original.providerSessionId).toBe("codex_original");

  const forkedPane = page.locator(`[data-session-drop="${forked.id}"]`);
  await expect(source).toBeVisible();
  await expect(forkedPane).toBeVisible();
  await expect(forkedPane).toContainText("Add tests");
  await expect(forkedPane).not.toContainText("Ship it");
});
