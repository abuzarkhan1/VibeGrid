import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

test("keeps the workspace opaque when the color scheme changes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
  });
  await page.goto("/tests/browser/workspace-performance.html");
  const surface = page.locator("[data-workspace-surface]");
  await expect(surface).toBeVisible({ timeout: 15_000 });
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    const appearance = await import(path);
    appearance.initAppearance();
  });
  const root = page.locator("html");
  const background = () =>
    surface.evaluate((el) => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.fillStyle = getComputedStyle(el).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toEqual([20, 22, 26, 255]);

  const modifier = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
  );
  await page.keyboard.press(`${modifier}+,`);
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  const scheme = page.getByRole("radiogroup", { name: "Theme", exact: true });
  await expect(
    scheme.getByRole("radio", { name: "Dark", exact: true }),
  ).toBeChecked();

  await scheme.getByRole("radio", { name: "Light", exact: true }).click();
  await expect(root).toHaveClass(/theme-light/);
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toEqual([255, 255, 255, 255]);

  await scheme.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(root).not.toHaveClass(/theme-light/);
  await expect(root).not.toHaveClass(/has-native-glass/);
  await expect.poll(background).toEqual([20, 22, 26, 255]);
});

test("Default Glass chrome follows the selected wallpaper and restores its default", async ({
  page,
}) => {
  await page.goto("/tests/browser/workspace-performance.html?parity");
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate(async () => {
    const path = "/src/features/settings/model/appearance.ts";
    const appearance = await import(path);
    appearance.initAppearance();
  });
  const chrome = page.locator(".liquid-glass-wallpaper-img");
  await expect(chrome).toHaveCSS("background-image", /glacier\.jpg/);
  for (const id of ["kyoto", "midnight", null]) {
    await page.evaluate(async (id) => {
      const path = "/src/features/settings/model/appearance.ts";
      const appearance = await import(path);
      const selection = id && "builtin:" + id;
      appearance.saveChatBackgroundPath(selection);
      appearance.applyChatBackground(selection);
    }, id);
    await expect(chrome).toHaveCSS(
      "background-image",
      id ? new RegExp(id + "\\.jpg") : /glacier\.jpg/,
    );
    if (id) {
      const header = page.locator("header:has([data-title-tab-strip])").first();
      await expect(header).toHaveCSS("background-image", "none");
      await expect(chrome).toHaveCSS("filter", /blur/);
      await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(header).toHaveCSS("box-shadow", "none");
      const rail = page.locator('nav[data-tour="rail"]');
      await expect(rail).toHaveCSS("border-right-width", "1px");
      const body = rail.locator(".project-rail-surface");
      await expect(body.locator(".project-rail-header")).toBeVisible();
      await expect(body).toBeVisible();
      const dock = page.locator("#workspace-panel");
      const glass = (element: Element) => {
        const style = getComputedStyle(element);
        return { tint: style.backgroundColor, blur: style.backdropFilter };
      };
      expect((await rail.evaluate(glass)).blur).toContain("blur(");
      await expect(dock).toBeVisible();
      await expect(dock.locator("[data-workspace-launcher]")).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
      await expect(dock.locator(".dock-bar")).toHaveCSS(
        "height",
        await body.locator(".project-rail-header").evaluate(
          (element) => getComputedStyle(element).height,
        ),
      );
      await expect(async () => {
        expect(await rail.evaluate(glass)).toEqual(await dock.evaluate(glass));
      }).toPass({ timeout: 5000 });
      const browse = body.getByRole("group", { name: "Browse sessions" });
      await browse.getByRole("button", { name: "Recent" }).click();
      await expect(
        browse.getByRole("button", { name: "Recent" }),
      ).toHaveAttribute("aria-pressed", "true");
      await browse.getByRole("button", { name: "By project" }).click();
      await expect(rail).not.toHaveCSS(
        "border-right-color",
        "rgba(0, 0, 0, 0)",
      );
    }
  }
});

test("Light keeps the gradient and ASCII without the saved wallpaper", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid:onboarding:v1", '{"completed":true}');
    localStorage.setItem("vibegrid.chatBackgroundPath", "builtin:tide");
  });
  await page.goto("/tests/browser/workspace-performance.html?empty");
  await page.getByRole("button", { name: /^Settings/ }).first().click();
  await page.getByRole("menuitem", { name: /All settings/ }).click();
  await page.locator(".settings-nav").getByText("Appearance").click();
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await expect(page.getByRole("group", { name: "Wallpapers" })).toHaveCount(0);
  await expect(page.getByText("Wallpaper intensity")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const home = page.locator("[data-home-visible]").first();
  await expect(home).toBeVisible();
  await expect(home.locator('[data-ink-field="ascii"] canvas')).toBeVisible();
  const sky = await home.evaluate((el) => getComputedStyle(el, "::before").backgroundImage);
  expect(sky).toContain("radial-gradient");
  expect(sky).not.toContain("url(");
  await expect(page.locator(".sidebar-surface").first()).toHaveCSS("background-color", "rgb(246, 246, 246)");
  await expect(home.locator("[data-composer-box]")).toHaveCSS("background-color", "rgb(244, 244, 244)");
  expect(await page.evaluate(() => localStorage.getItem("vibegrid.chatBackgroundPath"))).toBe("builtin:tide");
});
