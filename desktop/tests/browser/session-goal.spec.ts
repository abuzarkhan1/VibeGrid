import { expect, test } from "@playwright/test";

test("goal bar pauses, resumes, clears and takes a new objective", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/browser/session-goal.html");

  const objective = page.getByText(
    "Port the persistent goal loop and prove it with tests",
  );
  await expect(objective).toBeVisible();
  await expect(page.getByText("12m")).toBeVisible();
  await page.screenshot({ path: `${process.env.HOME}/t14-goal-bar.png` });

  await page.getByRole("button", { name: "Pause goal" }).click();
  await expect(page.getByText("paused")).toBeVisible();
  const resume = page.getByRole("button", { name: "Resume goal" });
  await expect(resume).toBeVisible();
  await page.screenshot({ path: `${process.env.HOME}/t14-goal-paused.png` });

  await resume.click();
  await expect(page.getByRole("button", { name: "Pause goal" })).toBeVisible();
  await expect(page.getByText("paused")).toHaveCount(0);

  await page.getByRole("button", { name: "Clear goal" }).click();
  await expect(objective).toHaveCount(0);
  await page.getByRole("button", { name: "Set goal" }).click();

  const editor = page.getByRole("textbox", { name: "Session goal" });
  await expect(editor).toBeVisible();
  await editor.fill("Ship the new objective");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(page.getByText("Ship the new objective")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause goal" })).toBeVisible();
});
