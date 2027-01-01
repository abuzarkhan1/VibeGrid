import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const notes = "### New\n\n- **Board view** keeps every chat on one screen";
const megabytes = (downloaded: number, total?: number) => ({
  downloadedBytes: downloaded * 1_000_000,
  ...(total
    ? {
        totalBytes: total * 1_000_000,
        progress: Math.floor((downloaded / total) * 100),
      }
    : {}),
});

async function open(page: Page, query = "") {
  await page.goto(`/tests/browser/update-surfaces.html${query}`);
  await page.locator("[data-update-announcer]").waitFor({ state: "attached" });
}

async function offer(page: Page, version = "0.21.0", body: string | null = notes) {
  await page.evaluate(
    ([version, body]) => window.updates.offer(version!, body ?? undefined),
    [version, body],
  );
}

const emit = (page: Page, phase: string, detail: Record<string, unknown> = {}) =>
  page.evaluate(([phase, detail]) => window.updates.emit(phase, detail), [
    phase,
    detail,
  ] as const);

async function start(page: Page) {
  await card(page).getByRole("button", { name: "Update", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.updates.calls.includes("app_update_install")))
    .toBe(true);
  await emit(page, "downloading");
}

const card = (page: Page) => page.locator(".update-card");
const glyph = (page: Page) => card(page).locator(".update-glyph");
const dialog = (page: Page) => page.getByRole("dialog");

async function theme(page: Page, name: string) {
  await page.evaluate(async (name) => {
    const appearancePath = "/src/features/settings/model/appearance.ts";
    const libraryPath = "/src/features/themes/library.ts";
    const appearance = await import(appearancePath);
    const library = await import(libraryPath);
    const mode = name.replace("signature-", "");
    appearance.saveThemePreference(mode);
    appearance.applyThemePreference(mode);
    if (name !== mode) library.activate("signature");
  }, name);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("one card carries an update from offer to restart", async ({ page }) => {
  await open(page);
  await expect(card(page)).toHaveCount(0);
  await offer(page);
  await expect(card(page)).toContainText("VibeGrid 0.21.0");
  const header = await card(page).locator(".update-card-header").elementHandle();

  await start(page);
  await expect(card(page)).toContainText("Starting download…");
  await expect(card(page).locator(".update-button")).toHaveCount(0);

  await emit(page, "downloading", megabytes(8.4, 20));
  await expect(card(page)).toContainText("8.4 of 20.0 MB");
  await expect(card(page).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
  await expect(glyph(page).locator(".update-glyph-arc")).toHaveCSS("stroke-dashoffset", "58px");

  await emit(page, "installing", megabytes(20, 20));
  await expect(card(page)).toContainText("Installing…");
  await expect(card(page).getByRole("progressbar")).toHaveCount(0);

  await emit(page, "ready");
  await page.evaluate(() => window.updates.finishInstall());
  await emit(page, "restarting");
  await expect(card(page)).toContainText("Restarting…");
  await expect(glyph(page)).toHaveAttribute("data-symbol", "check");
  await expect
    .poll(() => page.evaluate(() => window.updates.calls.includes("app_update_restart")))
    .toBe(true);

  await emit(page, "ready");
  await expect(card(page)).toContainText("Ready to restart");
  await expect(card(page).getByRole("button", { name: "Restart", exact: true })).toBeVisible();
  expect(await header!.evaluate((element) => element.isConnected)).toBe(true);
});

test("an unknown download size shows bytes without a percentage", async ({ page }) => {
  await open(page);
  await offer(page);
  await start(page);
  await emit(page, "downloading", megabytes(12.6));
  await expect(card(page)).toContainText("12.6 MB downloaded");
  await expect(card(page)).not.toContainText("%");
  await expect(card(page).getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  await expect(glyph(page).locator("[data-turning]")).toHaveCount(1);
});

test("a failed download explains itself and can be retried", async ({ page }) => {
  await open(page);
  await offer(page);
  await start(page);
  await page.evaluate(() => window.updates.failInstall("error decoding response body"));
  await expect(dialog(page)).toContainText("Download interrupted");
  await expect(dialog(page).getByRole("button", { name: "Releases" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(card(page)).toContainText("Download interrupted");
  await card(page).getByRole("button", { name: "Try again" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.updates.calls.filter((call) => call === "app_update_install").length,
      ),
    )
    .toBe(2);
});

test("a replaced version asks for a new check instead of a failing retry", async ({ page }) => {
  await open(page);
  await offer(page);
  await start(page);
  await page.evaluate(() =>
    window.updates.failInstall("The offered version has changed. Check for updates again."),
  );
  await expect(dialog(page)).toContainText("A newer version is out");
  await expect(dialog(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: "Check again" })).toHaveCount(1);
});

test("Later folds the card, survives a reload and keeps keyboard focus", async ({ page }) => {
  await open(page);
  await offer(page);
  await card(page).getByRole("button", { name: "Later" }).focus();
  await page.keyboard.press("Enter");
  const header = card(page).locator(".update-card-header");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(header).toBeFocused();
  await expect(header).toContainText("Update to 0.21.0");
  await expect(card(page).locator(".update-button")).toHaveCount(0);

  await page.reload();
  await page.locator("[data-update-announcer]").waitFor({ state: "attached" });
  await offer(page);
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await header.focus();
  await page.keyboard.press("Enter");
  await expect(card(page).getByRole("button", { name: "Update", exact: true })).toBeVisible();

  await offer(page, "0.22.0");
  await expect(header).not.toHaveAttribute("aria-expanded");
});

test("release notes open from the card, and the releases page stands in for missing notes", async ({
  page,
}) => {
  await open(page);
  await offer(page);
  await card(page).getByRole("button", { name: "What’s new" }).click();
  await expect(dialog(page).getByRole("region", { name: "What’s new" })).toContainText("Board view");
  await page.keyboard.press("Escape");
  await offer(page, "0.22.0", null);
  await card(page).getByRole("button", { name: "Details" }).click();
  await expect(dialog(page).getByRole("region")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: "Releases" })).toBeVisible();
});

test("progress is announced by quarter, never by tick", async ({ page }) => {
  await open(page);
  await offer(page);
  await start(page);
  for (let step = 1; step <= 20; step++) {
    await emit(page, "downloading", megabytes(step, 21));
    await expect(card(page)).toContainText(`${step}.0 of 21.0 MB`);
  }
  const downloads = await page.evaluate(() =>
    window.updates.announcements.filter((text) => text.startsWith("Downloading")),
  );
  expect(downloads).toEqual([
    "Downloading VibeGrid 0.21.0.",
    "Downloading VibeGrid 0.21.0, 25%.",
    "Downloading VibeGrid 0.21.0, 50%.",
    "Downloading VibeGrid 0.21.0, 75%.",
  ]);
});

test("the collapsed rail mirrors the update and opens its details", async ({ page }) => {
  await open(page);
  await offer(page);
  const button = page.locator(".update-rail-button");
  await expect(button).toHaveAccessibleName("VibeGrid 0.21.0, Update available");
  await button.click();
  await expect(dialog(page)).toContainText("VibeGrid 0.21.0 is available");
  await dialog(page).getByRole("button", { name: "Download and restart" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await emit(page, "downloading", megabytes(10, 20));
  await expect(button).toHaveAccessibleName("VibeGrid 0.21.0, Downloading");
  await expect(button.locator(".update-glyph-arc")).toHaveCSS("stroke-dashoffset", "50px");
});

test("the post-update note opens the notes and dismisses", async ({ page }) => {
  await open(page, "?installed=0.20.0");
  await expect(card(page)).toContainText("Updated to 0.20.0");
  await card(page).getByRole("button", { name: "Dismiss update notification" }).click();
  await expect(card(page)).toHaveCount(0);
  await open(page, "?installed=0.20.0");
  await card(page).locator(".update-card-header").click();
  expect(await page.evaluate(() => window.updates.calls)).toContain("whats-new:0.20.0");
  await expect(card(page)).toHaveCount(0);
});

test("Settings checks in place and follows the same update", async ({ page }) => {
  await open(page, "?settings");
  const row = page.locator("#setting-update");
  await expect(row).toContainText("You’re up to date.");
  await page.evaluate(() => window.updates.holdCheck());
  await row.getByRole("button", { name: "Check for updates" }).click();
  await expect(row).toContainText("Checking for updates…");
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.updates.failCheck("error sending request");
    window.updates.releaseCheck();
  });
  await expect(row).toContainText("Check your connection and try again.");
  await offer(page);
  await expect(row.getByRole("button", { name: "Update to 0.21.0" })).toBeVisible();
  await start(page);
  await emit(page, "downloading", megabytes(8.4, 20));
  await expect(row).toContainText("42% · 8.4 of 20.0 MB");
  await row.getByRole("button", { name: "View progress" }).click();
  await expect(dialog(page)).toContainText("Updating to VibeGrid 0.21.0");
});

test("a package-managed install points to its package manager", async ({ page }) => {
  await open(page, "?settings&bundle=deb");
  await expect(page.locator("#setting-update")).toContainText("sudo apt install");
  await expect(card(page)).toHaveCount(0);
});

test("a narrow sidebar, long version and large text stay inside the card", async ({ page }) => {
  await open(page, "?width=172");
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/typography.ts";
    (await import(path)).applyBaseFontSize(18);
  });
  await offer(page, "0.21.0-beta.12+build.4821");
  const fits = () =>
    card(page).evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return Array.from(element.querySelectorAll("button")).every((button) => {
        const rect = button.getBoundingClientRect();
        return (
          rect.left >= bounds.left - 1 &&
          rect.right <= bounds.right + 1 &&
          button.scrollWidth <= button.clientWidth + 1
        );
      });
    });
  await expect(card(page).getByRole("button", { name: "What’s new" })).toBeVisible();
  expect(await fits()).toBe(true);
  await start(page);
  await emit(page, "downloading", megabytes(108.4, 220));
  await expect(card(page)).toContainText("49%");
  expect(await fits()).toBe(true);
});

test("motion runs by default and stops for either reduced-motion setting", async ({ page }) => {
  await open(page);
  await offer(page);
  await start(page);
  const orbit = glyph(page).locator(".update-glyph-orbit");
  await expect(orbit).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(orbit).toHaveCSS("animation-name", "update-turn");
  await page.evaluate(() => {
    document.documentElement.dataset.motion = "reduced";
  });
  await expect(orbit).toHaveCSS("animation-name", "none");
  await expect(glyph(page).locator(".update-glyph-arc")).toHaveCSS("transition-duration", "0s");
});

test("the workspace shows the card in the open sidebar and the ring in the collapsed one", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    type Internals = {
      invoke: (command: string, args?: unknown) => Promise<unknown>;
    };
    let internals: Internals | undefined;
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      get: () => internals,
      set(next: Internals) {
        internals = {
          ...next,
          async invoke(command, args) {
            if (command === "plugin:app|bundle_type") return "app";
            if (command === "app_update_status") return null;
            if (command === "plugin:updater|check")
              return {
                rid: 1,
                currentVersion: "0.0.0",
                version: "0.21.0",
                rawJson: {},
              };
            return next.invoke(command, args);
          },
        };
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto("/tests/browser/workspace-performance.html");
  const button = page.locator(".update-rail-button");
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await expect(card(page)).toHaveCount(1);
  await expect(button).toHaveCount(0);
  await page.getByRole("button", { name: /^Toggle Projects/ }).first().click();
  await expect(button).toBeVisible();
  await expect(card(page)).toBeHidden();
  await button.click();
  await expect(dialog(page)).toContainText("VibeGrid 0.21.0 is available");
});

for (const name of ["light", "dark", "glass", "signature-light", "signature-dark"]) {
  test(`every state is accessible in ${name}`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Axe reference engine");
    await open(page);
    await theme(page, name);
    const audit = async (state: string) => {
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(violations.map((item) => [state, item.id, item.nodes.map((node) => node.target)])).toEqual([]);
    };
    await offer(page);
    await audit("available");
    await card(page).getByRole("button", { name: "What’s new" }).click();
    await audit("dialog");
    await dialog(page).getByText("Later", { exact: true }).click();
    await audit("later");
    await card(page).locator(".update-card-header").click();
    await start(page);
    await emit(page, "downloading", megabytes(8.4, 20));
    await audit("downloading");
    await emit(page, "ready");
    await audit("ready");
    await emit(page, "ready", { error: "Workspace save failed" });
    await audit("failed dialog");
    await page.keyboard.press("Escape");
    await audit("failed");
  });
}
