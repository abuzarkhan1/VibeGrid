import { expect, test, type Page } from "@playwright/test";

const input = (page: Page) =>
  page.locator("[data-session-composer] textarea:visible").first();
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Customize composer" });
const button = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });
const open = (page: Page) =>
  page.getByRole("button", { name: "Customize composer" }).first().click();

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

test("previews, cancels, saves and resets without replacing a draft", async ({
  page,
}) => {
  const field = input(page);
  await field.fill("Keep my draft");
  await open(page);
  await button(page, "Top").click();
  await button(page, "Text").click();
  await button(page, "Mono").click();
  await panel(page).getByLabel("Placeholder").fill("Write here");
  await panel(page).getByRole("slider", { name: "Font size" }).press("End");
  await expect(field).toHaveCSS("font-size", "22px");
  await expect(page.locator(".composer-highlight").first()).toHaveCSS(
    "font-size",
    "22px",
  );
  await expect(field).toHaveAttribute("placeholder", "Write here");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(field).not.toHaveCSS("font-size", "22px");
  await expect(field).toHaveValue("Keep my draft");
  await open(page);
  await button(page, "Layout").click();
  await button(page, "Top").click();
  await button(page, "Style").click();
  await button(page, "Square").click();
  await button(page, "Tools").click();
  await panel(page)
    .getByRole("group", { name: "Attach files" })
    .getByText("Hidden")
    .click();
  await button(page, "Apply").click();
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
  await open(page);
  await button(page, "Reset").click();
  await button(page, "Apply").click();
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
  await open(page);
  await button(page, "Tools").click();
  await panel(page).getByRole("switch", { name: "Formatting bar" }).click();
  await button(page, "Layout").click();
  await panel(page).getByRole("slider", { name: "Width" }).press("Home");
  await button(page, "Style").click();
  await button(page, "Label").click();
  await button(page, "Apply").click();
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
  await open(page);
  await button(page, "Tools").click();
  await panel(page).getByRole("switch", { name: "Formatting bar" }).click();
  await panel(page).getByRole("switch", { name: "Access label" }).click();
  await button(page, "Layout").click();
  await panel(page).getByRole("slider", { name: "Max height" }).press("End");
  await button(page, "Text").click();
  await button(page, "Mono").click();
  await button(page, "Apply").click();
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
  await open(page);
  await button(page, "Reset").click();
  await button(page, "Apply").click();
  await expect(field).toHaveCSS("height", "160px");
  await expect(field).toHaveValue("long **draft**\n".repeat(50));
});

test("switches frost and mascot together and follows the Appearance accent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/tests/browser/workspace-performance.html?parity");
  const shell = page.locator("[data-session-composer]:visible").first();
  const winter = page.getByRole("switch", { name: "Frost and 3D mascot" });
  const crown = shell.locator("[data-composer-winter-crown]");
  const mascot = shell.locator("[data-companion-pet]");
  const loop = shell.locator(".composer-accent-loop");
  await expect(crown).toHaveCount(1);
  await expect(mascot).toHaveCount(1);
  await open(page);
  await button(page, "Style").click();
  await winter.click();
  await expect(crown).toHaveCount(0);
  await expect(mascot).toHaveCount(0);
  await expect(loop).toBeVisible();
  await button(page, "Cancel").click();
  await expect(mascot).toHaveCount(1);
  await expect(loop).toHaveCount(0);
  await open(page);
  await button(page, "Style").click();
  await winter.click();
  await button(page, "Apply").click();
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
