import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

async function openFixture(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("vibegrid.coldResumeEnabled", "1");
  });
  await page.goto("/tests/browser/workspace-performance.html?cold");
  await page.locator("[data-workspace-surface]").waitFor();
}

for (const fails of [true, false]) {
  test(`cold compaction ${fails ? "failure preserves the draft" : "success sends once"}`, async ({
    page,
  }) => {
    await openFixture(page);
    await page.evaluate(async (fails) => {
      const path = "/src/integrations/harness/core/registry.ts";
      const { getHarness, registerHarness } = await import(
        /* @vite-ignore */ path
      );
      const state = { compactCalls: 0, sends: 0 };
      Object.assign(window, { reviewCompaction: state });
      registerHarness({
        ...getHarness("claude"),
        compactContext: async () => {
          state.compactCalls++;
          if (fails) throw new Error("Fixture compaction refused");
        },
        sendTurn: async () => {
          state.sends++;
        },
      });
    }, fails);
    const composer = page.getByRole("textbox", { name: "Message the agent" });
    await composer.fill("Preserve this browser draft");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "Resume with a cold cache?",
    });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Compact first, then send" })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                reviewCompaction: { compactCalls: number };
              }
            ).reviewCompaction.compactCalls,
        ),
      )
      .toBe(1);
    if (fails) {
      await expect(
        page.getByText("Fixture compaction refused", { exact: true }),
      ).toBeVisible();
      await expect(composer).toHaveValue("Preserve this browser draft");
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { reviewCompaction: { sends: number } })
              .reviewCompaction.sends,
        ),
      ).toBe(0);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(composer).toHaveValue("Preserve this browser draft");
    } else {
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { reviewCompaction: { sends: number } })
                .reviewCompaction.sends,
          ),
        )
        .toBe(1);
      await expect(composer).toHaveValue("");
    }
  });
}

test("feedback failure keeps the report for retry and success requires host acknowledgement", async ({
  page,
}) => {
  await openFixture(page);
  await page.evaluate(() => {
    const fixture = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (
          command: string,
          args?: Record<string, unknown>,
        ) => Promise<unknown>;
      };
    };
    const base = fixture.__TAURI_INTERNALS__.invoke;
    let attempts = 0;
    fixture.__TAURI_INTERNALS__.invoke = (command, args) => {
      if (command === "feedback_submit") {
        if (++attempts === 1)
          return Promise.reject("Feedback delivery was not acknowledged.");
        return Promise.resolve(null);
      }
      return base(command, args);
    };
  });
  await page.getByRole("button", { name: /^Settings/ }).click();
  await page.getByRole("menuitem", { name: /^All settings/ }).click();
  await page
    .getByRole("button", { name: "Share feedback", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Share feedback" });
  const details = dialog.getByRole("textbox", { name: "Feedback details" });
  const submit = dialog.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  await details.fill("Fixture report only; no network submission.");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("not acknowledged");
  await expect(details).toHaveValue(
    "Fixture report only; no network submission.",
  );
  await expect(dialog.getByText("Feedback sent", { exact: true })).toHaveCount(
    0,
  );
  await submit.click();
  await expect(dialog.getByRole("status")).toHaveText("Feedback sent");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
