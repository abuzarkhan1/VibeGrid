import { expect, test, type Page } from "@playwright/test";
import type { IslandRow } from "../../src/features/teammates/island/islandActivity";

const chat: IslandRow = {
  id: "s:chat",
  sessionId: "chat",
  owner: "session-2",
  title: "Update dashboard",
  project: "Web",
  harness: "codex",
  mode: "working",
  summary: "Reading app.ts",
  startedAt: Date.now() - 35000,
};
const crew: IslandRow = {
  id: "t:build",
  taskId: "build",
  teammateId: "qa",
  owner: "main",
  sessionId: "worker",
  title: "QA · Check layout",
  project: "Desktop",
  mode: "approval",
  mascot: { shape: "circle", color: "#42a0fb" },
  requestId: 7,
  quick: true,
  blockId: "block",
  summary: "npm test",
};
const question: IslandRow = {
  ...chat,
  id: "s:other",
  sessionId: "other",
  title: "Settings",
  mode: "question",
  requestId: 4,
  summary: "Which theme?",
  freeText: true,
  questionId: "theme",
};

type Mock = Window & {
  result: (value: { token: string; ok: boolean }) => void;
  update: (rows: IslandRow[]) => void;
  actions: unknown[];
};
async function openIsland(page: Page, rows: IslandRow[], notch = 0) {
  await page.setViewportSize({ width: 296, height: 48 });
  await page.addInitScript(
    ({ data, notch }) => {
      const mock = window as Mock;
      mock.actions = [];
      Object.assign(window, {
        isTauri: true,
        __TAURI_INTERNALS__: {
          transformCallback: (fn: unknown) => fn,
          invoke: async (
            cmd: string,
            args: {
              event: string;
              handler: (event: unknown) => void;
              action: unknown;
            },
          ) => {
            if (cmd === "plugin:event|listen") {
              if (args.event === "island-result")
                mock.result = (payload) => args.handler({ payload });
              if (args.event === "crew_dynamic_island_state")
                mock.update = (payload) => args.handler({ payload });
              return 1;
            }
            if (cmd === "dynamic_island_notch") return notch;
            if (cmd === "dynamic_island_get_state") return data;
            if (cmd === "dynamic_island_action") mock.actions.push(args.action);
          },
        },
      });
    },
    { data: rows, notch },
  );
  await page.goto("/dynamic-island.html");
  await expect(page.locator(".vi")).toBeVisible();
}
test("Island keeps a pending approval stable across work updates and routes to its owner", async ({
  page,
}, info) => {
  await openIsland(page, [chat, crew]);
  const panel = page.locator(".vi");
  await expect(panel).toContainText("Needs approval");
  await expect
    .poll(() =>
      panel.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.getBoundingClientRect().bottom <= 48,
      ),
    )
    .toBe(true);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath("compact.png") });
  await panel.hover();
  await expect(page.getByText("Approve once")).toBeVisible();
  await page.setViewportSize({ width: 400, height: 420 });
  await page.locator(".vi-head").click();
  await page.locator(".vi-row").first().hover();
  await page.evaluate(
    (data) => (window as Mock).update(data),
    [question, crew, chat],
  );
  await expect(page.locator(".vi-row").first()).toContainText("QA");
  await expect(page.locator(".vi-section")).toHaveText([
    "Needs you",
    "In progress",
  ]);
  await page
    .locator(".vi-row")
    .evaluateAll((nodes) =>
      Promise.all(
        nodes.flatMap((el) => el.getAnimations().map((a) => a.finished)),
      ),
    );
  await page.screenshot({ path: info.outputPath("expanded.png") });
  await page.getByText("Approve once").click();
  await expect
    .poll(() => page.evaluate(() => (window as Mock).actions))
    .toEqual([{ kind: "approve", decision: "allow", row: crew }]);
  await page.evaluate(
    (data) => (window as Mock).update(data),
    [chat, question],
  );
  await page.getByRole("textbox").fill("Dark");
  await page.mouse.move(0, 419);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Update dashboard").click();
  await expect
    .poll(() => page.evaluate(() => (window as Mock).actions.slice(1)))
    .toEqual([
      { kind: "answer", text: "Dark", row: question },
      { kind: "open", row: chat },
    ]);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-island-expanded", "false");
  await page.evaluate(() => (window as Mock).update([]));
  await expect(panel).toHaveCount(0);
});
test("Island respects reduced motion, caps many sessions and keeps review-only prompts safe", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openIsland(page, [
    { ...crew, quick: false },
    ...Array.from({ length: 8 }, (_, i) => ({
      ...chat,
      id: "s:" + i,
      title: "Long session title ".repeat(8),
    })),
  ]);
  await expect(page.getByText("+6")).toBeVisible();
  await page.getByRole("button", { name: "Show activity" }).press("Enter");
  await page.setViewportSize({ width: 400, height: 420 });
  await expect(page.getByText("Review in Crew")).toBeVisible();
  await expect(page.getByText("Approve once")).toHaveCount(0);
  expect(
    await page
      .locator(".vi")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0);
  expect(
    await page
      .locator("ul")
      .evaluate(
        (el) =>
          el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth,
      ),
  ).toBe(true);
});

test("notch keeps camera clear and supports docked reply, rejected send, stop and pop out", async ({
  page,
}, info) => {
  const row: IslandRow = {
    ...chat,
    preview: true,
    turn: "u",
    chat: {
      busy: true,
      queued: 0,
      lines: [
        {
          id: "u",
          role: "user",
          text: "Check the layout on smaller displays.",
        },
        {
          id: "t",
          role: "tool",
          text: "Read app.ts",
          detail: "src/app.ts",
          status: "completed",
        },
        {
          id: "a",
          role: "assistant",
          text: "The dashboard now fits the narrow layout. Running tests.",
        },
      ],
    },
  };
  await openIsland(page, [row], 38);
  await page.setViewportSize({ width: 324, height: 38 });
  const island = page.locator(".vi");
  await expect(island).toHaveAttribute("data-notch", "true");
  await expect
    .poll(() =>
      island.evaluate((el) => {
        const left = el.querySelector(".vi-icon")!.getBoundingClientRect();
        const right = el.querySelector(".vi-status")!.getBoundingClientRect();
        return left.right <= 58 && right.left >= 266 && el.clientHeight === 38;
      }),
    )
    .toBe(true);
  await page.getByRole("button", { name: "Show activity" }).press("Enter");
  await page.setViewportSize({ width: 460, height: 550 });
  await page.getByText("Update dashboard").click();
  await page.getByText("Read app.ts").click();
  await expect(page.getByText("src/app.ts")).toBeVisible();
  await page.screenshot({ path: info.outputPath("docked.png") });
  await page.getByText("Pop out").click();
  await expect(island).toHaveAttribute("data-detached", "true");
  await page.getByText("Dock", { exact: true }).click();
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill("Run the targeted tests");
  await composer.press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window as Mock).actions))
    .toMatchObject([
      {
        kind: "send",
        text: "Run the targeted tests",
        row: { sessionId: "chat" },
      },
    ]);
  await page.evaluate(() => {
    const w = window as Mock;
    w.result({ token: (w.actions[0] as { token: string }).token, ok: false });
  });
  await expect(composer).toHaveValue("Run the targeted tests");
  await expect(page.getByRole("alert")).toBeVisible();
  await composer.fill("");
  await page.getByRole("button", { name: "Stop generation" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as Mock).actions.at(-1)))
    .toMatchObject({ kind: "stop", row: { sessionId: "chat" } });
  await page.keyboard.press("Escape");
  await expect(page.getByText("In progress")).toBeVisible();
});
