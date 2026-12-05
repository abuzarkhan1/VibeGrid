import { expect, test, type Page } from "@playwright/test";
import type { ComputerUseStatus } from "../../src/platform/tauri/computerUse";

const status: ComputerUseStatus = {
  platform: "macos",
  supported: true,
  permissionGranted: true,
  accessibilityPermissionGranted: false,
  killShortcutRegistered: true,
  authorization: {
    killed: false,
    generation: 1,
    grants: [],
    queuedActions: 0,
    auditEvents: 0,
  },
};

async function openSettings(
  page: Page,
  accessibilityPermissionGranted: boolean,
  overrides: Partial<ComputerUseStatus> = {},
) {
  await page.addInitScript(
    ({ nextStatus, section }) => {
      Object.assign(window, { isTauri: true });
      localStorage.setItem("vibegrid.settingsSection", section);
      localStorage.setItem(
        "vibegrid.fixtureComputerUseStatus",
        JSON.stringify(nextStatus),
      );
    },
    {
      nextStatus: { ...status, accessibilityPermissionGranted, ...overrides },
      section: "computer-use",
    },
  );
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  const modifier = /Mac|iPhone|iPad/.test(await page.evaluate(() => navigator.platform))
    ? "Meta"
    : "Control";
  await page.keyboard.press(`${modifier}+,`);
  await expect(page.locator('[data-setting-id="computer-use"]')).toBeVisible();
}

test("opens Accessibility settings from the running Computer Use row", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openSettings(page, false);

  const row = page.locator('[data-setting-id="computer-use"]');
  await expect(row.getByRole("status")).toHaveText("Accessibility required");
  await expect(
    row.getByRole("button", { name: "Allow screen recording" }),
  ).toHaveCount(0);
  await row.getByRole("button", { name: "Open Accessibility settings" }).click();

  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("vibegrid.fixturePermissionPanes") ?? "[]"),
      ),
    )
    .toEqual(["accessibility"]);
  expect(errors).toEqual([]);
});

test("shows Ready and the kill switch when both permissions are granted", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openSettings(page, true);

  const row = page.locator('[data-setting-id="computer-use"]');
  await expect(row.getByRole("status")).toHaveText("Ready");
  await expect(
    row.getByRole("button", { name: "Open Accessibility settings" }),
  ).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Kill switch" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("reports an unavailable global shortcut without disabling the local kill switch", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openSettings(page, true, { killShortcutRegistered: false });

  const row = page.locator('[data-setting-id="computer-use"]');
  await expect(row.getByRole("status")).toHaveText("Ready");
  await expect(row).toContainText("Global shortcut unavailable");
  await expect(row.getByRole("button", { name: "Kill switch" })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("revokes the selected grant and refreshes the live approvals", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const grant: ComputerUseStatus["authorization"]["grants"][number] = {
    id: "grant-1",
    caller: "main",
    sessionId: "session-a",
    target: { windowId: 42, pid: 200, bundleId: "com.example.notes" },
    actions: ["focus_window"],
    createdAtMs: 1,
    expiresAtMs: 30_001,
    actionBudget: 2,
    remainingActions: 1,
    generation: 1,
  };
  await openSettings(page, true, {
    authorization: { ...status.authorization, grants: [grant] },
  });

  const row = page.locator('[data-setting-id="computer-use"]');
  const revoke = row.getByRole("button", {
    name: "Revoke com.example.notes for session-a",
  });
  await expect(revoke).toBeVisible();
  await revoke.click();

  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("vibegrid.fixtureRevokedGrants") ?? "[]"),
      ),
    )
    .toEqual(["grant-1"]);
  await expect(revoke).toHaveCount(0);
  await expect(row.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});
