import { expect, test, type Page } from "@playwright/test";

type InvokeCall = { command: string; args?: Record<string, unknown> };

test.use({ viewport: { width: 1000, height: 1000 } });

async function boot(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/accounts.html");
  await expect(page.getByText("Grok Work")).toBeVisible();
}

function calls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { accountsCalls: InvokeCall[] }).accountsCalls,
  );
}

function ptyWrites(recorded: InvokeCall[]): string[] {
  return recorded
    .filter((call) => call.command === "pty_write")
    .map((call) => String(call.args?.data ?? ""));
}

test("lists new provider accounts and skips probes they cannot answer", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await boot(page);

  for (const group of [
    "claude",
    "codex",
    "devin",
    "grok",
    "opencode",
    "kimi",
    "minimax",
  ]) {
    await expect(
      page.locator(`[data-provider-account-group="${group}"]`),
    ).toBeVisible();
  }
  await expect(page.getByText("Grok Work")).toBeVisible();
  await expect(page.getByText("OpenCode Work")).toBeVisible();
  await expect(page.getByText("MiniMax Work")).toBeVisible();
  // Every profile-backed provider offers Add account; Devin keeps only its
  // default CLI login.
  await expect(page.getByRole("button", { name: "Add account" })).toHaveCount(
    6,
  );
  await expect(
    page
      .locator('[data-provider-account-group="devin"]')
      .getByRole("button", { name: "Add account" }),
  ).toHaveCount(0);

  // Providers without a usage reader show no status line or meter.
  const grok = page.locator('[data-provider-account-group="grok"]');
  await expect(grok.getByText("Isolated profile")).toBeVisible();
  await expect(grok.getByText("Not signed in")).toHaveCount(0);
  await expect(grok.getByText("Checking…")).toHaveCount(0);

  const recorded = await calls(page);
  const identityProviders = recorded
    .filter((call) => call.command === "provider_account_identity")
    .map((call) => call.args?.provider);
  expect(new Set(identityProviders)).toEqual(new Set(["claude", "codex"]));
  const authProviders = recorded
    .filter((call) => call.command === "provider_auth_status")
    .map((call) => call.args?.provider);
  expect(new Set(authProviders)).toEqual(new Set(["claude", "codex"]));
  expect(
    recorded.some((call) => /usage|rate_limits/i.test(call.command)),
  ).toBe(false);
  expect(errors).toEqual([]);
});

test("adds a Kimi account from the profile terminal with manual confirmation", async ({
  page,
}) => {
  await boot(page);
  const kimi = page.locator('[data-provider-account-group="kimi"]');
  await kimi.getByRole("button", { name: "Add account" }).click();
  await page.getByLabel("New Kimi Code account").fill("Studio");
  await kimi.getByRole("button", { name: "Sign in and add" }).click();

  const dialog = page.getByRole("dialog", { name: "Sign in to Kimi Code" });
  await expect(dialog).toBeVisible();
  // Kimi has no CLI login subcommand: the copy must tell the user to type
  // /login in its TUI and explain that confirmation is manual.
  await expect(dialog.getByText("/login", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText(/confirm once the terminal shows you are signed in/),
  ).toBeVisible();
  // Kimi signs in from its own TUI, so only the profile command is typed.
  await expect
    .poll(async () => ptyWrites(await calls(page)))
    .toContain("kimi-studio\r");
  const recorded = await calls(page);
  const spawn = recorded
    .filter((call) => call.command === "pty_spawn")
    .at(-1);
  expect(spawn?.args?.cwd).toBe("/home/fixture");
  expect(
    recorded.some(
      (call) =>
        call.command === "provider_auth_status" && call.args?.provider === "kimi",
    ),
  ).toBe(false);
  await expect(dialog.getByText(/timed out/i)).toHaveCount(0);

  const confirm = dialog.getByRole("button", {
    name: "I've finished signing in",
  });
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(dialog).toHaveCount(0);

  await expect(kimi.getByText("Studio", { exact: true })).toBeVisible();
  await expect(
    kimi.getByRole("button", { name: "Copy command kimi-studio" }),
  ).toBeVisible();
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid.providerAccounts.v1") ?? "{}"),
  );
  expect(
    stored.kimi?.some((account: { label: string }) => account.label === "Studio"),
  ).toBe(true);
});

test("types each new provider's verified profile login command", async ({
  page,
}) => {
  await boot(page);
  const cases = [
    ["grok", "Grok Build", "grok-studio login --oauth\r"],
    ["opencode", "OpenCode", "opencode-studio auth login\r"],
    ["minimax", "MiniMax Code", "mcode-studio login\r"],
  ] as const;
  for (const [provider, title, typed] of cases) {
    const group = page.locator(`[data-provider-account-group="${provider}"]`);
    await group.getByRole("button", { name: "Add account" }).click();
    await page.getByLabel(`New ${title} account`).fill("Studio");
    await group.getByRole("button", { name: "Sign in and add" }).click();
    const dialog = page.getByRole("dialog", { name: `Sign in to ${title}` });
    await expect(dialog).toBeVisible();
    await expect
      .poll(async () => ptyWrites(await calls(page)).includes(typed))
      .toBe(true);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  }
  // Cancelled sign-ins leave no saved account behind.
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid.providerAccounts.v1") ?? "{}"),
  );
  expect(
    stored.grok?.some((account: { label: string }) => account.label === "Studio"),
  ).toBe(false);
  expect(
    stored.opencode?.some(
      (account: { label: string }) => account.label === "Studio",
    ),
  ).toBe(false);
  expect(
    stored.minimax?.some(
      (account: { label: string }) => account.label === "Studio",
    ),
  ).toBe(false);
});
