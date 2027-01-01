import { expect, test, type Page } from "@playwright/test";

const input = (page: Page) =>
  page.locator("[data-session-composer] textarea:visible").first();
async function setDesign(page: Page, design: Record<string, unknown> | null) {
  await page.evaluate((settings) => {
    const key = "vibegrid.composerDesign.v1";
    if (settings) localStorage.setItem(key, JSON.stringify({ ...settings, v: 2 }));
    else localStorage.removeItem(key);
    window.dispatchEvent(new Event("vibegrid:composer-design"));
  }, design);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(
    () => typeof (window as any).setReplayBlocks === "function",
  );
  await page.evaluate(() =>
    (window as any).setReplayBlocks(
      [{ id: "task", role: "user", text: "Test" }],
      false,
    ),
  );
  await expect(input(page)).toBeVisible();
});

test("honors saved preferences without a customization button", async ({ page }) => {
  const field = input(page);
  await expect(page.locator('button[aria-label="Customize composer"]')).toHaveCount(0);
  await field.fill("Keep my draft");
  await setDesign(page, {
    toolbar: "Top", face: "Mono", size: 22, placeholder: "Write here",
    action: "Square", attach: "Hidden",
  });
  await expect(field).toHaveCSS("font-size", "22px");
  await expect(page.locator(".composer-highlight").first()).toHaveCSS(
    "font-size",
    "22px",
  );
  await expect(field).toHaveAttribute("placeholder", "Write here");
  await expect(field).toHaveValue("Keep my draft");
  await expect(page.locator(".composer-send").first()).toHaveCSS(
    "border-radius",
    "8px",
  );
  await page.reload();
  await expect(input(page)).toBeVisible();
  await expect(page.locator("[data-cd-toolbar=Top]").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Attach files" })).toHaveCount(
    0,
  );
  await setDesign(page, null);
  await expect(
    page.getByRole("button", { name: "Attach files" }).first(),
  ).toBeVisible();
  await expect(page.locator("[data-cd-toolbar=Top]")).toHaveCount(0);
});

test("edits a selection inline and sends the formatted message on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 430, height: 640 });
  await page.evaluate(
    () =>
      (document.getElementById("root")!.style.cssText =
        "width:100vw;height:100vh"),
  );
  const field = input(page);
  await field.fill("Review these changes");
  await setDesign(page, { formatting: true, width: 65, action: "Label" });
  await field.evaluate((el) =>
    (el as HTMLTextAreaElement).setSelectionRange(7, 12),
  );
  const bold = page.getByRole("button", { name: "Bold", exact: true });
  await bold.click();
  await expect(field).toHaveValue("Review **these** changes");
  await expect(page.locator(".composer-md-bold")).toHaveText("these");
  await bold.click();
  await expect(field).toHaveValue("Review these changes");
  await page.getByRole("button", { name: "Italic", exact: true }).click();
  await expect(field).toHaveValue("Review *these* changes");
  const send = page.getByRole("button", { name: "Send", exact: true }).first();
  await expect(send).toBeInViewport();
  await send.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).lastReplaySubmit?.text))
    .toBe("Review *these* changes");
});

test("keeps the overlay aligned across long drafts, access changes and multiline formatting", async ({
  page,
}) => {
  const field = input(page);
  await field.fill("one\ntwo");
  await setDesign(page, { formatting: true, accessLabel: false, height: 360, face: "Mono" });
  await expect(page.locator("[data-access-picker-trigger]")).toBeVisible();
  await field.selectText();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(field).toHaveValue("- one\n- two");
  await field.fill("long **draft**\n".repeat(50));
  await expect(field).toHaveCSS("height", "360px");
  await field.evaluate((el) => (el.scrollTop = 120));
  await expect
    .poll(() =>
      page.locator(".composer-highlight").evaluate((el) => el.scrollTop),
    )
    .toBe(120);
  await setDesign(page, null);
  await expect(field).toHaveCSS("height", "160px");
  await expect(field).toHaveValue("long **draft**\n".repeat(50));
});

test("switches frost and mascot together and follows the Appearance accent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/tests/browser/workspace-performance.html?parity");
  await expect(page.locator("[data-workspace-surface]")).toBeVisible({ timeout: 20_000 });
  const shell = page.locator("[data-session-composer]:visible").first();
  const winter = page.getByRole("switch", { name: "Frost and 3D mascot" });
  const crown = shell.locator("[data-composer-winter-crown]");
  const mascot = shell.locator("[data-companion-pet]");
  const loop = shell.locator(".composer-accent-loop");
  await expect(crown).toHaveCount(1);
  await expect(mascot).toHaveCount(1);
  await appearance();
  await winter.click();
  await page.keyboard.press("Escape");
  await expect(crown).toHaveCount(0);
  await expect(mascot).toHaveCount(0);
  await expect(loop).toBeVisible();
  await page.reload();
  await expect(loop).toBeVisible();
  await expect(loop.locator("g")).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
  const phase = () =>
    loop
      .locator("rect")
      .first()
      .evaluate((el) => getComputedStyle(el).strokeDashoffset);
  const initial = await phase();
  await expect.poll(phase).not.toBe(initial);
  async function appearance() {
    await page
      .getByRole("button", { name: /^Settings/ })
      .first()
      .click();
    await page.getByRole("menuitem", { name: /All settings/ }).click();
    await page.locator(".settings-nav").getByText("Appearance").click();
  }
  await appearance();
  await expect(winter).not.toBeChecked();
  await page.getByRole("button", { name: "Blue", exact: true }).first().click();
  await page.keyboard.press("Escape");
  await expect(loop).toHaveCSS("stroke", "rgb(77, 163, 245)");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(loop.locator("g")).toHaveCSS("animation-name", "none");
  await expect(loop.locator("rect").first()).toHaveCSS(
    "stroke-dasharray",
    "none",
  );
  await appearance();
  await winter.click();
  await page.keyboard.press("Escape");
  await expect(loop).toHaveCount(0);
  await expect(crown).toHaveCount(1);
});
