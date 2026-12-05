import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1300, height: 900 } });

const candidate = {
  pid: 501,
  command: "node",
  args: "/opt/homebrew/bin/vite --port 5173",
  lineageCommand: "",
  cwd: "/fixture/project",
  ports: [5173],
  addresses: ["http://localhost:5173"],
};

async function boot(page: import("@playwright/test").Page) {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.locator("[data-workspace-surface]").waitFor();
  await page.evaluate((localServerCandidate) => {
    const fixture = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (
          command: string,
          args?: Record<string, unknown>,
        ) => Promise<unknown>;
      };
      __localServerStops: { pid: number; port: number }[];
    };
    const base = fixture.__TAURI_INTERNALS__.invoke;
    fixture.__localServerStops = [];
    fixture.__TAURI_INTERNALS__.invoke = (command, args) => {
      if (command === "local_servers_list")
        return Promise.resolve([localServerCandidate]);
      if (command === "local_servers_stop") {
        fixture.__localServerStops.push({
          pid: Number(args?.pid),
          port: Number(args?.port),
        });
        return Promise.resolve({ terminated: false, alive: false });
      }
      return base(command, args);
    };
  }, candidate);
  await page.getByRole("button", { name: "Toggle Environment Panel" }).click();
  const panel = page.locator("[data-environment-panel]");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: /^Local Servers\b/ }).click();
  await expect(panel.getByText("Vite :5173", { exact: false })).toBeVisible();
  return panel;
}

test("already-stopped servers leave the active list without a false Stopped row", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const panel = await boot(page);
  await panel.getByRole("button", { name: "Stop server on port 5173" }).click();

  await expect(panel.getByText("Vite :5173", { exact: false })).toHaveCount(0);
  await expect(panel.getByLabel("Stopped servers")).toHaveCount(0);
  await expect(panel.getByRole("alert")).toHaveText(
    "The server was already stopped.",
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __localServerStops: { pid: number; port: number }[];
            }
          ).__localServerStops,
      ),
    )
    .toEqual([{ pid: 501, port: 5173 }]);
});

test("Windows can stop a discovered local server", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      get: () => "Win32",
    });
  });
  const panel = await boot(page);

  await panel.getByRole("button", { name: "Stop server on port 5173" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __localServerStops: { pid: number; port: number }[];
            }
          ).__localServerStops,
      ),
    )
    .toEqual([{ pid: 501, port: 5173 }]);
});
