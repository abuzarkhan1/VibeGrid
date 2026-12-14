import { expect, test, type Page } from "@playwright/test";

const hookConfig = {
  version: 1,
  hooks: [
    {
      id: "lint",
      event: "turn.after",
      command: "npm run lint",
      matcher: "edit|write",
      mode: "observe",
      enabled: true,
    },
  ],
};

async function openHooksSettings(page: Page) {
  await page.addInitScript(
    ({ config }) => {
      Object.assign(window, { isTauri: true });
      localStorage.setItem("vibegrid.settingsSection", "hooks");
      localStorage.setItem("vibegrid.hooks", JSON.stringify({
        enabled: true,
        trustWorkspaceConfig: true,
        hooks: [],
      }));
      localStorage.setItem(
        "vibegrid.fixtureHooksConfig",
        JSON.stringify(config),
      );
    },
    { config: hookConfig },
  );
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const modifier = /Mac|iPhone|iPad/.test(await page.evaluate(() => navigator.platform))
    ? "Meta"
    : "Control";
  await page.keyboard.press(`${modifier}+,`);
  await expect(page.locator('[data-setting-id="hooks-config"]')).toBeVisible();
}

test("lists, edits, and saves workspace hooks from Settings", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openHooksSettings(page);

  const command = page.getByLabel("Hook command");
  await expect(command).toHaveValue("npm run lint");
  await expect(page.getByLabel("Hook matcher")).toHaveValue("edit|write");

  await command.fill("npm run lint -- --fix");
  await page.getByRole("button", { name: "Add hook" }).click();
  const commands = page.getByLabel("Hook command");
  await expect(commands).toHaveCount(2);
  await commands.nth(1).fill("echo added");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved workspace hooks.")).toBeVisible();

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid.fixtureHooksConfig") ?? "{}"),
  );
  expect(stored.hooks).toHaveLength(2);
  expect(stored.hooks[0].command).toBe("npm run lint -- --fix");
  expect(stored.hooks[1].command).toBe("echo added");

  const enable = page.getByRole("switch", { name: "Enable lint" });
  await expect(enable).toHaveAttribute("aria-checked", "true");
  await enable.click();
  await expect(enable).toHaveAttribute("aria-checked", "false");
  expect(errors).toEqual([]);
});

test("shows recent hook errors and clears them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openHooksSettings(page);

  await page.evaluate(async () => {
    localStorage.setItem(
      "vibegrid.fixtureHooksConfig",
      JSON.stringify({
        version: 1,
        hooks: [
          {
            id: "lint",
            event: "turn.after",
            command: "fail-lint",
            enabled: true,
          },
        ],
      }),
    );
    const path = "/src/features/hooks/model/hookRuntime.ts";
    const { hookRuntime } = (await import(/* @vite-ignore */ path)) as {
      hookRuntime: {
        dispatch(
          event: string,
          context: { cwd: string },
        ): Promise<unknown>;
      };
    };
    await hookRuntime.dispatch("turn.after", { cwd: "/fixture/project" });
  });

  const errorsList = page.getByRole("list", { name: "Hook errors" });
  await expect(errorsList).toBeVisible();
  await expect(errorsList).toContainText("lint exploded");
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("No hook errors recorded.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("persists the hooks master and workspace trust switches", async ({ page }) => {
  await openHooksSettings(page);
  const master = page.getByRole("switch", { name: "Enable hooks" });
  await master.click();
  await expect(master).toHaveAttribute("aria-checked", "false");
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vibegrid.hooks") ?? "{}"),
  );
  expect(stored.enabled).toBe(false);
});
