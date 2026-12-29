import { test, expect } from "@playwright/test";
test.use({ trace: "off" });

for (const dense of [false, true])
  test(
    "measures 300-screen pan and zoom · " + (dense ? "dense" : "simple"),
    async ({ page }) => {
      test.skip(
        process.env.VIBEGRID_CANVAS_BENCH !== "1",
        "Run with VIBEGRID_CANVAS_BENCH=1 in isolation",
      );
      await page.goto("/tests/browser/canvas-editor-keys.html");
      await page.locator("[data-canvas-world]").waitFor({ state: "attached" });
      await page.evaluate((dense) => {
        const work = structuredClone((window as any).__canvasWork);
        const first = work.pages[0].frames[0];
        if (dense) {
          const card = first.layers.nodes.find(
            (n: { id: string }) => n.id === "card",
          );
          for (let i = 0; i < 32; i++) {
            card.children.push("cell" + i);
            first.layers.nodes.push(
              {
                type: "element",
                tag: "span",
                id: "cell" + i,
                attributes: { style: "font-size:10px;color:#fcfcfc" },
                children: ["value" + i],
              },
              { type: "text", id: "value" + i, text: "" + i + " " },
            );
          }
        }
        work.pages[0].frames = Array.from({ length: 300 }, (_, i) => ({
          ...first,
          id: "frame-" + i,
          title: "Screen " + i,
          x: 40 + (i % 20) * 340,
          y: 40 + Math.floor(i / 20) * 260,
        }));
        sessionStorage.setItem("canvas-test-reopen", JSON.stringify(work));
      }, dense);
      await page.reload();
      expect(
        await page.evaluate(
          () => (window as any).__canvasWork.pages[0].frames.length,
        ),
      ).toBe(300);
      await expect(
        page.locator('[data-canvas-frame-view="frame-0"] [data-vc-frame]'),
      ).toHaveCount(1);
      const report = await page.evaluate(async () => {
        const viewport = document.querySelector<HTMLElement>(
          "[data-canvas-viewport]",
        )!;
        const world = viewport.querySelector<HTMLElement>(
          "[data-canvas-world]",
        )!;
        const tick = () => new Promise<number>((r) => requestAnimationFrame(r));
        let last = await tick(),
          rendered = 0;
        const samples: number[] = [];
        for (let i = 0; i < 210; i++) {
          const prev = world.style.transform;
          const zoom = i >= 150;
          viewport.dispatchEvent(
            new WheelEvent("wheel", {
              ctrlKey: zoom,
              deltaX: zoom ? 0 : 7,
              deltaY: zoom ? (i < 180 ? 5 : -5) : 2,
              clientX: 500,
              clientY: 330,
              cancelable: true,
            }),
          );
          const now = await tick();
          if (i >= 30) {
            samples.push(now - last);
            if (prev !== world.style.transform) rendered++;
          }
          last = now;
        }
        const sorted = samples.slice().sort((a, b) => a - b);
        return {
          fps:
            Math.round(
              (10000 * rendered) / samples.reduce((a, b) => a + b, 0),
            ) / 10,
          p95: sorted[Math.floor(0.95 * sorted.length)],
          rendered,
          mounted: Array.from(
            world.querySelectorAll("[data-canvas-frame-shadow]"),
          ).filter((n) => n.shadowRoot?.querySelector("[data-vc-frame]"))
            .length,
        };
      });
      console.log("Canvas benchmark", report);
      expect(report.mounted).toBeGreaterThan(0);
      expect(report.mounted).toBeLessThan(100);
      expect(report.rendered).toBeGreaterThan(170);
      expect(report.fps).toBeGreaterThanOrEqual(59);
    },
  );
