import { test, expect } from "@playwright/test";

test("Teach captures trusted controls without field values or passwords", async ({
  page,
}) => {
  await page.setContent(
    '<input type="password"><input type="text"><button>Save</button>',
  );
  await page.addScriptTag({ path: "src-tauri/src/browser/teach.js" });
  await page.locator("input").first().click();
  await page.keyboard.type("private");
  await page.locator("input").last().click();
  await page.keyboard.type("note");
  await page.getByRole("button").click();
  const rows = await page.evaluate(() => Reflect.get(window, "__crewDrain")());
  expect(rows).toContainEqual({
    action: "type",
    target: "input:nth-of-type(2)",
  });
  expect(rows).toContainEqual({
    action: "click",
    target: "button:nth-of-type(1)",
  });
  expect(JSON.stringify(rows)).not.toMatch(
    /private|note|input:nth-of-type\(1\)/,
  );
  expect(
    await page.evaluate(() => Reflect.get(window, "__crewDrain")()),
  ).toEqual([]);
});
test("sandbox renders a static backdrop with the live canvas and no scripts", async ({
  page,
}) => {
  await page.goto("/tests/browser/transcript.html");
  const result = await page.evaluate(async () => {
    const modulePath = "/src/features/teammates/ui/CrewVisualFrame.tsx";
    const { buildSandboxedVisualDocument } = await import(modulePath);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = buildSandboxedVisualDocument(
      '<div>Report</div><canvas></canvas><script>document.querySelector("canvas").getContext("2d").fillRect(0,0,8,8)</script>',
    );
    const ready = new Promise<void>(
      (resolve) => (frame.onload = () => resolve()),
    );
    document.body.appendChild(frame);
    await ready;
    const response = new Promise<string>((resolve) =>
      window.addEventListener("message", (event) => {
        if (
          event.source === frame.contentWindow &&
          event.data?.type === "crew-visual:snapshot"
        )
          resolve(event.data.image);
      }),
    );
    frame.contentWindow!.postMessage("crew-visual:snapshot", "*");
    const src = await response;
    const image = new Image();
    image.src = src;
    await image.decode();
    return decodeURIComponent(src);
  });
  expect(result).toContain("Report");
  expect(result).toContain("data:image/png");
  expect(result).not.toContain("<script");
});
