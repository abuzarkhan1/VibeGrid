import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const SHOTS = `${process.env.HOME}/usage-verify-screens`;
mkdirSync(SHOTS, { recursive: true });

const OVERVIEW = "/tests/browser/usage-analytics.html";

async function open(page: Page, query = "", viewport = { width: 1000, height: 1100 }) {
  await page.setViewportSize(viewport);
  await page.goto(`${OVERVIEW}${query}`);
  await expect(
    page.getByRole("region", { name: "Usage & Analytics" }),
  ).toBeVisible();
}

async function openAnalytics(page: Page) {
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(page.locator("[data-heatmap-grid]")).toBeVisible();
}

async function selectProvider(page: Page, label: string) {
  await page.getByRole("button", { name: /^Provider: / }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

test("overview shows measured stats, activity and model share", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page);

  await expect(page.locator("[data-usage-stat]")).toHaveCount(5);
  await expect(page.locator('[data-usage-stat="Total tokens"]')).toContainText("1.6M");
  await expect(page.locator('[data-usage-stat="Peak day"]')).toContainText("114K");
  await expect(page.locator('[data-usage-stat="Total turns"]')).toContainText("283");
  await expect(page.locator('[data-usage-stat="Active days"]')).toContainText("30");
  await expect(page.locator('[data-usage-stat="Cache hit"]')).toContainText("81.1%");

  await expect(page.getByRole("meter")).toHaveCount(6);
  await expect(
    page.getByRole("region", { name: "Model usage" }).getByText("58%", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 more model in Models & Cost")).toBeVisible();

  const share = page.getByRole("img", {
    name: /Claude Code 66% · Codex 28% · OpenCode 5% · Devin 1% · Other 1%/,
  });
  await expect(share).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Monthly budget" }),
  ).toContainText(/of \$35\.00/);

  await page.screenshot({ path: `${SHOTS}/overview-dark.png`, fullPage: false });

  await openAnalytics(page);
  const grid = page.locator("[data-heatmap-grid]");
  await expect(grid.getByRole("button")).toHaveCount(365);
  const monthLabels = page.locator("[data-heatmap-month]");
  expect(await monthLabels.count()).toBeGreaterThanOrEqual(12);
  await expect(monthLabels.first()).toHaveText(/^[A-Z][a-z]{2}$/);
  expect(errors).toEqual([]);
});

test("light theme and hover tooltips", async ({ page }) => {
  await open(page);
  await page.evaluate(() => document.documentElement.classList.add("theme-light"));
  await expect(page.locator("html")).toHaveClass(/theme-light/);
  await openAnalytics(page);
  const peak = page.locator(
    '[data-heatmap-grid] [role="button"][title*="114,016 total"]',
  );
  await expect(peak).toHaveCount(1);
  await peak.hover();
  await page.screenshot({ path: `${SHOTS}/overview-light.png`, fullPage: false });
});

test("provider filter scopes stats, models and share", async ({ page }) => {
  await open(page);
  await selectProvider(page, "Codex");
  await expect(page.locator('[data-usage-stat="Total tokens"]')).toContainText("458K");
  await expect(page.locator('[data-usage-stat="Total turns"]')).toContainText("100");
  await expect(page.getByRole("meter")).toHaveCount(2);
  await expect(
    page.getByRole("meter", { name: "Codex · gpt-5.4", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Provider share" })).toHaveCount(0);
  await openAnalytics(page);

  await selectProvider(page, "All providers");
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.locator('[data-usage-stat="Total tokens"]')).toContainText("1.6M");
});

test("day cells open a custom range and the hour grid switches", async ({ page }) => {
  await open(page);
  await openAnalytics(page);
  await page
    .locator('[data-heatmap-grid] [role="button"][title*="114,016 total"]')
    .click();
  await expect(page.getByRole("button", { name: "Custom date range picker" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Analytics" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");

  await page.getByRole("radio", { name: "Hour", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "Total tokens by weekday and hour" }),
  ).toBeVisible();
  await expect(page.locator("[data-heatmap-months]")).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/hour-dark.png`, fullPage: false });
  await page.getByRole("radio", { name: "Day", exact: true }).click();
  await expect(page.locator("[data-heatmap-grid]")).toBeVisible();
});

test("models, quota and data tabs render their real sections", async ({ page }) => {
  await open(page);

  await page.getByRole("tab", { name: "Models & Cost" }).click();
  await expect(page.getByRole("heading", { name: "Top models" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Per model" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Top projects" })).toBeVisible();
  await expect(page.getByText("claude-sonnet-4-5").first()).toBeVisible();
  await expect(page.getByText("vibegrid").first()).toBeVisible();

  await page.getByRole("tab", { name: "Quota" }).click();
  await expect(
    page.getByRole("heading", { name: "Quota & credits" }),
  ).toBeVisible();

  const work = page.getByRole("article", { name: "Claude Code · Work" });
  await expect(work).toBeVisible();
  await expect(work.getByRole("progressbar", { name: "5h remaining" }))
    .toHaveAttribute("aria-valuenow", "62");
  await expect(work.getByRole("progressbar", { name: "Weekly remaining" }))
    .toHaveAttribute("aria-valuenow", "36");
  await expect(work).toContainText("10% in reserve");
  await expect(work).toContainText("Lasts until reset");
  await expect(work).toContainText("21% in deficit");
  await expect(work).toContainText("Runs out in 1d 16h");

  const cardStyle = await work.evaluate((element) => {
    const style = getComputedStyle(element);
    return { radius: style.borderRadius, borderWidth: style.borderTopWidth };
  });
  expect(cardStyle.radius).toBe("14px");
  expect(cardStyle.borderWidth).toBe("1px");
  const cardBody = work.locator(":scope > div");
  expect(await cardBody.evaluate((el) => getComputedStyle(el).padding)).toBe("16px");
  const cardName = work.getByText("Claude Code", { exact: true });
  expect(await cardName.evaluate((el) => getComputedStyle(el).fontSize)).toBe("14px");
  expect(await cardName.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
  expect(
    await work.getByRole("progressbar", { name: "5h remaining" })
      .evaluate((el) => getComputedStyle(el).height),
  ).toBe("8px");

  const codex = page.getByRole("article", { name: "Codex · Personal" });
  await expect(codex.getByRole("progressbar", { name: "5h remaining" }))
    .toHaveAttribute("aria-valuenow", "12");
  await expect(codex).toContainText(/% in deficit/);
  await expect(codex).toContainText(/Runs out in \d+m/);
  await expect(codex).toContainText("Banked resets");
  await expect(codex).toContainText("2 available");
  await expect(codex).toContainText("Reset 1");
  await expect(codex.getByRole("button", { name: "Use reset" })).toBeVisible();
  await expect(codex.getByRole("progressbar", { name: "Weekly remaining" }))
    .toHaveAttribute("aria-valuenow", "70");

  const claudePersonal = page.getByRole("article", { name: "Claude Code · Personal" });
  await expect(claudePersonal).toContainText("Claude not signed in");
  await expect(claudePersonal.getByRole("progressbar")).toHaveCount(0);

  const devin = page.getByRole("article", { name: "Devin · Default account" });
  await expect(devin).toContainText("Devin not signed in");
  await expect(devin.getByRole("progressbar")).toHaveCount(0);

  const opencode = page.getByRole("article", { name: "OpenCode · OpenCode Go" });
  await expect(opencode.getByRole("progressbar", { name: "5h remaining" }))
    .toHaveAttribute("aria-valuenow", "78");
  await expect(opencode).toContainText(/% in reserve/);
  await expect(opencode).toContainText("Lasts until reset");

  const piAnthropic = page.getByRole("article", { name: "Pi · Anthropic upstream" });
  await expect(piAnthropic.getByRole("progressbar", { name: "5h remaining" }))
    .toHaveAttribute("aria-valuenow", "45");
  await expect(piAnthropic.getByRole("progressbar", { name: "Weekly remaining" }))
    .toHaveAttribute("aria-valuenow", "70");
  await expect(piAnthropic).toContainText(/% in reserve/);
  const ompAnthropic = page.getByRole("article", { name: "omp · Anthropic upstream" });
  await expect(ompAnthropic).toContainText("Not signed in to omp");
  await expect(ompAnthropic.getByRole("progressbar")).toHaveCount(0);
  const piCodex = page.getByRole("article", { name: "Pi · OpenAI Codex upstream" });
  await expect(piCodex).toContainText("Pi usage request failed");

  const hermes = page.getByRole("article", { name: "Hermes Agent · Hermes Pro" });
  await expect(hermes).toContainText("Pro · monthly");
  await expect(hermes.getByRole("progressbar", { name: "Monthly remaining" }))
    .toHaveAttribute("aria-valuenow", "54");

  const fx = page.getByRole("article", { name: "fx · Vercel AI Gateway" });
  await expect(fx).toContainText("$128.40");
  await expect(fx).toContainText("$71.60 used");

  await expect(page.getByText("Not connected · Team Admin API")).toBeVisible();
  await expect(
    page.getByText(/per-model quota appears only when a provider reports it itself/),
  ).toBeVisible();

  const trend = page.getByRole("heading", { name: "Quota trend" });
  await expect(trend).toBeVisible();
  await expect(page.locator("svg path.stroke-usage-accent").first()).toBeVisible();

  await page.screenshot({ path: `${SHOTS}/quota-dark.png`, fullPage: false });

  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Local usage data" })).toBeVisible();
  await expect(page.getByText("Up to date")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export usage as JSON (every section)" })).toBeVisible();
  await expect(page.getByText("How these numbers work")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/data-dark.png`, fullPage: false });
});

test("empty log shows the honest empty state", async ({ page }) => {
  await open(page, "?mode=empty");
  await expect(page.getByRole("region", { name: "No usage yet" })).toBeVisible();
  await expect(page.locator("[data-usage-stat]")).toHaveCount(0);
  await expect(page.getByText("No usage yet").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/empty-dark.png`, fullPage: false });
});

test("failed usage query shows an alert and keeps Data usable", async ({ page }) => {
  await open(page, "?mode=error");
  await expect(page.getByRole("alert")).toContainText(
    "Could not load usage: usage database is locked",
  );
  await expect(page.locator("[data-usage-stat]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Local usage data" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/error-dark.png`, fullPage: false });
});

test("narrow layout keeps cards and filters inside the viewport", async ({ page }) => {
  await open(page, "", { width: 560, height: 900 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole("region", { name: "Usage summary" })).toBeVisible();
  await openAnalytics(page);
  await page.screenshot({ path: `${SHOTS}/overview-narrow.png`, fullPage: false });

  await page.getByRole("tab", { name: "Quota" }).click();
  await expect(page.getByRole("article", { name: "Claude Code · Work" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/quota-narrow.png`, fullPage: false });
});

test("profile shows activity, edits the name and fits a narrow window", async ({ page }) => {
  await page.goto("/tests/browser/usage-analytics.html?surface=profile");
  const profile = page.locator("[data-profile-page]");
  await expect(profile.getByRole("heading", { level: 1, name: "Ada Lovelace" })).toBeVisible();
  await expect(profile.locator('[data-profile-stat="Turns"]')).toContainText("283");
  await profile.locator("[data-day]").last().hover();
  await expect(profile.locator("[data-activity-readout]")).toContainText(/\d+ turns? · .* tokens/);

  await profile.getByRole("button", { name: "Edit name" }).click();
  await page.keyboard.type("Grace Hopper");
  await page.keyboard.press("Enter");
  await expect(profile.getByRole("heading", { level: 1, name: "Grace Hopper" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Profile, Grace Hopper" })).toContainText("GH");

  await page.setViewportSize({ width: 680, height: 800 });
  const scroller = page.locator("[data-settings-scroll]");
  expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const year = page.locator("[data-activity-scroll]");
  const newest = profile.locator("[data-day]").last();
  const edge = await year.evaluate((el) => el.getBoundingClientRect().right);
  expect(await newest.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(edge + 1);

  await page.setViewportSize({ width: 1300, height: 900 });
  expect(await year.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect((await newest.boundingBox())!.width).toBeLessThanOrEqual(16);

  const dial = profile.getByRole("img", { name: /^Tokens by hour of day/ });
  await expect(profile.locator("[data-peak-readout]")).toContainText("Busiest hour");
  await dial.press("Home");
  await expect(profile.locator("[data-peak-readout]")).toContainText("0%");
});
