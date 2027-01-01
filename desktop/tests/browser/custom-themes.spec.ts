import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const url = "/tests/browser/workspace-performance.html?parity";
const inline = (p: Page) => p.locator("[data-inline-theme]");
const studio = (p: Page) => p.locator("[data-theme-studio]");
const button = (p: Page, name: string) =>
  studio(p).getByRole("button", { name, exact: true });
async function open(p: Page, prompt: string) {
  await p.goto(url);
  const composer = p
    .locator("[data-session-composer] textarea:visible")
    .first();
  await composer.fill(prompt);
  await composer.press("Enter");
  await expect(studio(p)).toHaveCount(0);
  return composer;
}
async function appearance(p: Page) {
  await p
    .getByRole("button", { name: /^Settings/ })
    .first()
    .click();
  await p.getByRole("menuitem", { name: /All settings/ }).click();
  await p.locator(".settings-nav").getByText("Appearance").click();
  await expect(p.locator("[data-theme-library]")).toBeVisible();
}
test("creates, auto-saves, applies, restores and exchanges a theme", async ({
  page,
}, info) => {
  const composer = await open(page, "/theme Ocean rain");
  await expect(composer).toHaveValue("");
  const action = (name: string) =>
    inline(page).getByRole("button", { name, exact: true });
  await expect(inline(page)).toContainText("Theme applied");
  await expect(page.locator("html")).toHaveAttribute("data-custom-theme", /.+/);
  await expect(
    page
      .locator(
        "[data-session-drop]:not([data-theme-studio]) [data-theme-wallpaper=chat]",
      )
      .first(),
  ).toBeVisible();
  await action("Undo").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
  await action("Apply").click();
  const download = page.waitForEvent("download");
  await action("Share").click();
  const path = info.outputPath("theme.json");
  await (await download).saveAs(path);
  const data = JSON.parse(await readFile(path, "utf8"));
  expect(data).not.toHaveProperty("prompt");
  expect(JSON.stringify(data)).not.toContain("Ocean rain");
  expect(data.wallpapers.home.effect).toBe("rain");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    data.id,
  );
  await appearance(page);
  const apply = page.getByRole("button", { name: "Apply Rainfall" });
  await expect(apply).toHaveAttribute("aria-pressed", "true");
  await page
    .locator("[data-app-settings]")
    .getByText("Light", { exact: true })
    .first()
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.style.getPropertyValue("--syntax-string"),
      ),
    )
    .toBe(data.variants.light.syntax.string);
  await page
    .locator("[data-app-settings]")
    .getByText("Glass", { exact: true })
    .first()
    .click();
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
  await apply.click();
  await expect(page.locator("html")).toHaveClass(/theme-light/);
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    data.id,
  );
  await page.getByRole("button", { name: "Manage Rainfall" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Confirm delete" }).click();
  await expect(apply).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
  const input = page.getByLabel("Import theme");
  await input.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...data, script: "invalid" })),
  });
  await expect(page.getByText(/Invalid theme/)).toBeVisible();
  await input.setInputFiles(path);
  await button(page, "Add & apply").click();
  await expect(studio(page)).toContainText("Theme applied");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-custom-theme",
    data.id,
  );
  await page.keyboard.press("Escape");
  await expect(apply).toHaveAttribute("aria-pressed", "true");
});
test("bare command stays in composer and accepts a pasted screenshot", async ({
  page,
}) => {
  const composer = await open(page, "/theme");
  await expect(composer).toHaveValue("/theme ");
  await expect(composer).toBeFocused();
  await composer.evaluate(async (el) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fd1144";
    ctx.fillRect(0, 0, 300, 150);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b!)),
    );
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "reference.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await composer.press("Enter");
  await expect(inline(page)).toContainText("Mood board");
  await expect(composer).toHaveValue("");
  await expect(studio(page)).toHaveCount(0);
  await inline(page).getByRole("button", { name: "Edit" }).click();
  await expect(studio(page).locator("input[type=color]").nth(1)).toHaveValue(
    "#fd1144",
  );
});

test("Settings studio supports mood board, pin, custom wallpaper and edit", async ({
  page,
}) => {
  await page.goto(url);
  await appearance(page);
  await page.getByRole("button", { name: "Create theme" }).click();
  await studio(page)
    .getByRole("button", { name: /^Generator:/ })
    .click();
  await page.getByRole("option", { name: "Local · offline" }).click();
  const images = await page.evaluate(() =>
    ["#ff1199", "#02cc88"].map((color) => {
      const canvas = document.createElement("canvas");
      canvas.width = 24;
      canvas.height = 24;
      const c = canvas.getContext("2d")!;
      c.fillStyle = color;
      c.fillRect(0, 0, 24, 24);
      return canvas.toDataURL().split(",")[1];
    }),
  );
  await page.getByLabel("Reference images").setInputFiles(
    images.map((data, i) => ({
      name: i + ".png",
      mimeType: "image/png",
      buffer: Buffer.from(data, "base64"),
    })),
  );
  await button(page, "#02cc88").click();
  await button(page, "Generate").click();
  await expect(studio(page).locator("input[type=color]").nth(1)).toHaveValue(
    "#02cc88",
  );
  await studio(page).getByLabel("Theme name").fill("Orchard");
  await studio(page)
    .getByRole("button", { name: /^Home wallpaper:/ })
    .click();
  await page.getByRole("option", { name: "Dots", exact: true }).click();
  await button(page, "chat").click();
  await studio(page)
    .getByRole("button", { name: /^Chat wallpaper:/ })
    .click();
  await page.getByRole("option", { name: "ASCII", exact: true }).click();
  await button(page, "Save & apply").click();
  await expect(studio(page)).toContainText("Theme applied");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Orchard", exact: true }).click();
  await button(page, "chat").click();
  await expect(button(page, "Chat wallpaper: ASCII")).toBeVisible();

  const wallpaper = studio(page).locator("canvas");
  await expect(wallpaper).toBeVisible();
  const capture = () =>
    wallpaper.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const view of ["home", "chat"]) {
    await button(page, view).click();
    const initial = await capture();
    await expect.poll(async () => (await capture()) !== initial).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(150);
  const still = await capture();
  await page.waitForTimeout(180);
  expect(await capture()).toEqual(still);
});

test("builds the theme that was described, then refines, switches and undoes it", async ({
  page,
}) => {
  const composer = await open(page, "/theme Dracula");
  const html = page.locator("html");
  const background = () =>
    page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--color-background-base"),
    );
  const surface = () =>
    page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--composer-glass-surface"),
    );
  await expect(inline(page)).toContainText("Dracula");
  await expect(html).not.toHaveClass(/theme-light/);
  expect(await background()).toBe("#282a36");
  expect(await surface()).toBe("#31333f");

  await inline(page).getByRole("button", { name: "Use light" }).click();
  await expect(html).toHaveClass(/theme-light/);
  await expect(
    inline(page).getByRole("button", { name: "Use light" }),
  ).toHaveAttribute("aria-pressed", "true");
  await inline(page).getByRole("button", { name: "Use dark" }).click();
  await expect.poll(background).toBe("#282a36");

  await composer.fill("an unfinished message");
  await expect(inline(page).getByRole("button", { name: "Refine" })).toBeDisabled();
  await expect(composer).toHaveValue("an unfinished message");
  await composer.fill("");
  await inline(page).getByRole("button", { name: "Refine" }).click();
  await expect(composer).toHaveValue("/theme ");
  await composer.fill("/theme make it darker");
  await composer.press("Enter");
  await expect.poll(background).not.toBe("#282a36");
  await expect(inline(page)).toContainText("Dracula");
  await inline(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(background).toBe("#282a36");
});

test("explains an unreadable local request and keeps the draft", async ({ page }) => {
  const composer = await open(page, "/theme asdfgh");
  await expect(inline(page).getByRole("alert")).toContainText("need a color");
  await expect(composer).toHaveValue("/theme asdfgh");
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
});
