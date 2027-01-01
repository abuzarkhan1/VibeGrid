import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1350, height: 850 } });
const workspace = "/tests/browser/workspace-performance.html?parity";
const root = (page: Page) => page.locator("html");
const signature = (page: Page) =>
  page.getByRole("button", { name: "VibeGrid Signature", exact: true });
async function settings(page: Page) {
  await page
    .getByRole("button", { name: /^Settings/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await page.locator(".settings-nav").getByText("Appearance").click();
  await expect(signature(page)).toBeVisible();
}
async function mode(page: Page, name: string) {
  await page
    .getByRole("radiogroup", { name: "Theme", exact: true })
    .getByRole("radio", { name, exact: true })
    .click();
}
async function init(page: Page) {
  await page.goto(workspace);
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    (await import(path)).initAppearance();
  });
}

test("Signature is opt-in, persists across reload and exits cleanly to Glass and solid modes", async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await init(page);
  await expect(root(page)).toHaveClass(/theme-glass/);
  await settings(page);
  await signature(page).click();
  await expect(root(page)).toHaveAttribute("data-design", "signature");
  await expect(root(page)).toHaveClass(/theme-light/);
  await mode(page, "Light");
  await expect(root(page)).toHaveClass(/theme-light/);
  await expect(root(page)).toHaveCSS("--color-rail", "#f3f8fd");
  await page.screenshot({ path: info.outputPath("settings.png") });
  await init(page);
  await expect(root(page)).toHaveAttribute("data-design", "signature");
  await expect(root(page)).toHaveCSS("--color-background-base", "#ffffff");
  await page.screenshot({ path: info.outputPath("light.png") });
  await settings(page);
  await mode(page, "Dark");
  await expect(root(page)).toHaveCSS("--color-rail", "#141415");
  await mode(page, "Glass");
  await expect(root(page)).not.toHaveAttribute("data-design");
  await mode(page, "Dark");
  await expect(root(page)).not.toHaveAttribute("data-custom-theme");
  expect(
    await page.evaluate(() => localStorage.getItem("vibegrid.activeThemeVars")),
  ).toBeNull();
});

test("Signature preserves a draft and restores the exact previous workspace palette", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await init(page);
  const composer = page
    .locator("[data-session-composer] textarea:visible")
    .first();
  await composer.fill("Keep my review draft");
  const colors = () =>
    root(page).evaluate((el) => {
      const css = getComputedStyle(el);
      return [
        "--color-rail",
        "--color-content",
        "--color-accent",
        "--font-sans",
      ].map((key) => css.getPropertyValue(key));
    });
  await expect(root(page)).toHaveAttribute("data-glass-tone");
  let before = await colors();
  let settled = 0;
  await expect
    .poll(async () => {
      const next = await colors();
      settled = next.join() === before.join() ? settled + 1 : 0;
      before = next;
      return settled;
    }, { intervals: [150] })
    .toBeGreaterThan(4);
  await page.evaluate(async () => {
    const path = "/src/features/themes/library.ts";
    (await import(path)).activate("signature");
  });
  await expect(composer).toHaveValue("Keep my review draft");
  expect(await colors()).not.toEqual(before);
  await page.screenshot({ path: info.outputPath("draft.png") });
  await page.evaluate(async () => {
    const path = "/src/features/themes/library.ts";
    (await import(path)).undoTheme();
  });
  await expect(composer).toHaveValue("Keep my review draft");
  expect(await colors()).toEqual(before);
});

test("Signature home uses one horizon, independent of saved wallpaper and motion preferences", async ({
  page,
}, info) => {
  await page.goto("/tests/browser/session-pane.html");
  await page.locator(".chat-landing-title").first().waitFor();
  for (const mode of ["light", "dark"]) {
    await page.evaluate(async (mode) => {
      const path = "/src/features/themes/library.ts";
      const appearancePath = "/src/features/settings/model/appearance.ts";
      const appearance = await import(appearancePath);
      appearance.saveThemePreference(mode);
      appearance.applyThemePreference(mode);
      const library = await import(path);
      library.activate("signature");
    }, mode);
    await expect(page.locator("[data-ink-field]")).toHaveCount(1);
    await expect(page.locator("[data-theme-wallpaper]")).toHaveCount(0);
    await expect(page.locator("[data-home-visible]").first()).toHaveCSS(
      "background-image",
      /gradient/,
    );
    await expect(page.locator(".vg-site-connections svg")).toHaveCount(2);
    await expect(page.locator(".vg-site-connections img")).toHaveCount(6);
    await expect(page.locator(".vg-connection-pulse")).toHaveCount(4);
    await expect
      .poll(() =>
        page
          .locator(".vg-connection-pulse")
          .evaluateAll((pulses) =>
            Math.max(...pulses.map((pulse) => Number(getComputedStyle(pulse).opacity))),
          ),
      )
      .toBeGreaterThan(0.5);
    await expect(page.locator(".chat-landing-title").first()).toHaveCSS(
      "font-weight",
      "670",
    );
    await expect(
      page.locator("[data-winter-frost], .composer-accent-loop"),
    ).toHaveCount(0);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      );
    });
    await page.screenshot({ path: info.outputPath("home-" + mode + ".png") });
  }
});

test("mirrors changes between windows without overwriting saved accent, wallpaper or scale", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  await init(page);
  const saved = {
    "vibegrid.accentColor": "#a347c2",
    "vibegrid.darkBackgroundPath": "builtin:sample",
    "vibegrid.workspaceStyle": JSON.stringify({
      density: "roomy",
      motion: "reduced",
    }),
  };
  await page.evaluate((values) => {
    for (const [key, value] of Object.entries(values))
      localStorage.setItem(key, value);
  }, saved);
  const other = await context.newPage();
  await init(other);
  await settings(page);
  await signature(page).click();
  await expect(root(other)).toHaveAttribute("data-design", "signature");
  await mode(page, "Light");
  await expect(root(other)).toHaveCSS("--color-rail", "#f3f8fd");
  await expect(root(other)).toHaveAttribute("data-motion", "reduced");
  await page
    .locator("[data-theme-library]")
    .getByRole("button", { name: "Classic" })
    .click();
  await expect(root(other)).not.toHaveAttribute("data-design");
  await expect(root(other)).toHaveCSS(
    "--user-accent-color",
    saved["vibegrid.accentColor"],
  );
  expect(
    await other.evaluate(
      (keys) =>
        Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])),
      Object.keys(saved),
    ),
  ).toEqual(saved);
  await other.close();
});

test("Signature settings keep decorative effects optional and Glass independent", async ({
  page,
}) => {
  await init(page);
  await settings(page);
  await signature(page).click();
  const opaque = page.getByRole("switch", {
    name: "Reduce transparency",
    exact: true,
  });
  await expect(
    page.getByRole("switch", { name: "Send and recording sounds" }),
  ).toHaveAttribute("aria-checked", "false");
  await opaque.click();
  await expect(root(page)).toHaveAttribute("data-signature-opaque", "");
  await expect
    .poll(() =>
      root(page).evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--vg-filter").trim(),
      ),
    )
    .toBe("none");
  await mode(page, "Glass");
  await expect(opaque).toHaveCount(0);
  await expect(root(page)).not.toHaveAttribute("data-design", "signature");
  await signature(page).click();
  await expect(opaque).toHaveAttribute("aria-checked", "true");
});

test("secondary windows follow system mode and restore their own defaults", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/tests/browser/visual-primitives.html");
  await page.evaluate(async () => {
    const path = "/src/features/themes/signature/secondary.ts";
    document.documentElement.style.setProperty("--color-accent", "lime");
    localStorage.setItem("vibegrid.colorScheme", "system");
    localStorage.setItem("vibegrid.activeTheme", "signature");
    localStorage.setItem("vibegrid.activeThemeVars", "untouched");
    (await import(path)).followSignature();
  });
  await expect(root(page)).toHaveClass(/theme-light/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root(page)).not.toHaveClass(/theme-light/);
  await expect(root(page)).toHaveAttribute("data-design", "signature");
  await page.evaluate(() => {
    localStorage.setItem("vibegrid.colorScheme", "glass");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "vibegrid.colorScheme" }),
    );
  });
  await expect(root(page)).not.toHaveAttribute("data-design", "signature");
  expect(
    await page.evaluate(() => [
      document.documentElement.style.getPropertyValue("--color-accent"),
      localStorage.getItem("vibegrid.activeThemeVars"),
    ]),
  ).toEqual(["lime", "untouched"]);
});

test("Signature respects reduced motion, contrast and window resizing", async ({
  page,
}) => {
  await page.goto("/tests/browser/session-pane.html");
  await page.locator(".chat-landing-title").first().waitFor();
  await page.evaluate(async () => {
    const path = "/src/features/themes/library.ts";
    (await import(path)).activate("signature");
  });
  await expect(page.locator(".vg-site-connections svg")).toHaveCount(2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("[data-ink-field]")).toHaveCount(0);
  await expect(page.locator(".vg-connection-pulse").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await page.locator("#root").evaluate((el) => {
    el.style.width = "100vw";
    el.style.height = "100vh";
  });
  for (const width of [360, 610, 800, 1440, 2560]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator("[data-composer-box]").first()).toBeInViewport({
      ratio: 0.99,
    });
    await expect(page.locator(".vg-site-connections img:visible")).toHaveCount(
      width < 380 ? 0 : width <= 720 ? 2 : 6,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator("[data-ink-field]")).toHaveCount(1);
  await page.emulateMedia({ forcedColors: "active" });
  if (
    await page.evaluate(() => matchMedia("(forced-colors: active)").matches)
  ) {
    await expect(page.locator("[data-ink-field]")).toHaveCount(0);
  }
});

test("Signature selection follows keyboard input and respects reduced motion", async ({
  page,
}) => {
  await init(page);
  await settings(page);
  await signature(page).click();
  const group = page.getByRole("radiogroup", { name: "Diff colors" });
  const selected = group.getByRole("radio", { checked: true });
  await selected.focus();
  await page.keyboard.press("End");
  await expect(selected).toHaveText("High contrast");
  await expect(selected).toBeFocused();
  await expect(selected).toHaveCSS("outline-style", "solid");
  await expect
    .poll(() =>
      group.evaluate((el) => {
        const pill = getComputedStyle(el, "::before");
        const options = el.querySelectorAll('[role="radio"]');
        const delta =
          options[2].getBoundingClientRect().x -
          options[0].getBoundingClientRect().x;
        return Math.abs(new DOMMatrix(pill.transform).m41 - delta);
      }),
    )
    .toBeLessThan(1.5);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(selected).toHaveText("Colorblind");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      group.evaluate((el) => getComputedStyle(el, "::before").content),
    )
    .toBe("none");
  await expect(selected).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("a first run starts in Signature and a saved look is left alone", async ({ browser }) => {
  const read = async (saved: Record<string, string>) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route("**/src/main.tsx*", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.addInitScript((entries) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, saved);
    await page.goto("/");
    const found = await page.evaluate(() => [
      localStorage.getItem("vibegrid.activeTheme"),
      localStorage.getItem("vibegrid.colorScheme"),
    ]);
    await context.close();
    return found;
  };
  expect(await read({})).toEqual(["signature", "system"]);
  expect(await read({ "vibegrid.colorScheme": "glass" })).toEqual([null, "glass"]);
  expect(await read({ "vibegrid.accentColor": "#ff0000" })).toEqual([null, null]);
});
