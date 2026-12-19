import { expect, test } from "@playwright/test";

test("file preview decodes, plays and seeks a video, then pauses on tab change", async ({
  page,
  browserName,
}) => {
  await page.goto("/tests/browser/video-preview.html");
  const decoderReady = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const probe = document.createElement("video");
        const finish = (ready: boolean) => {
          probe.removeAttribute("src");
          probe.load();
          resolve(ready);
        };
        const timer = window.setTimeout(() => finish(false), 3_000);
        probe.preload = "metadata";
        probe.onloadedmetadata = () => {
          window.clearTimeout(timer);
          finish(true);
        };
        probe.onerror = () => {
          window.clearTimeout(timer);
          finish(false);
        };
        fetch("/tests/browser/fixtures/preview.webm")
          .then((response) => response.blob())
          .then((blob) => {
            probe.src = URL.createObjectURL(blob);
          })
          .catch(() => finish(false));
      }),
  );
  test.skip(
    !decoderReady && browserName === "webkit",
    "This WebKit build has no working media decoder for the browser fixture",
  );
  expect(decoderReady).toBe(true);
  const video = page.locator('video[aria-label="Video preview: clip.webm"]');
  await expect(video).toBeVisible();
  await expect
    .poll(
      () =>
        video.evaluate((element: HTMLVideoElement) => ({
          metadataReady: element.readyState >= HTMLMediaElement.HAVE_METADATA,
          error: element.error
            ? { code: element.error.code, message: element.error.message }
            : null,
          networkState: element.networkState,
        })),
      // EXTERNAL(WebKit): Cold WebKit media pipeline initialization can exceed default test
      // timeouts on shared runners.
      {
        timeout: 15_000,
        message: "Video should load metadata without a media error",
      },
    )
    .toMatchObject({ metadataReady: true, error: null });
  await expect(page.locator("footer").first()).toContainText("160 × 90");
  await expect(page.locator("footer").first()).toContainText("0:03");

  await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true;
    await element.play();
  });
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.currentTime),
    )
    .toBeGreaterThan(0);
  await video.evaluate((element: HTMLVideoElement) => {
    element.currentTime = 1.5;
  });
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.currentTime),
    )
    .toBeGreaterThanOrEqual(1.5);

  await page.getByText("other.webm", { exact: true }).click();
  await expect(video).toBeHidden();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.paused))
    .toBe(true);
  await page.getByText("clip.webm", { exact: true }).click();
  await expect(video).toBeVisible();
  expect(
    await video.evaluate((element: HTMLVideoElement) => element.paused),
  ).toBe(true);

  const bounds = await video.boundingBox();
  expect(bounds!.width).toBeLessThanOrEqual(850);
  expect(bounds!.height).toBeLessThanOrEqual(600);

  await video.evaluate(async (element: HTMLVideoElement) => {
    await element.play();
  });
  await page.getByRole("button", { name: "Hide workspace" }).click();
  await expect(video).toBeHidden();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.paused))
    .toBe(true);
  await page.getByRole("button", { name: "Show workspace" }).click();
  await expect(video).toBeVisible();
  expect(
    await video.evaluate((element: HTMLVideoElement) => element.paused),
  ).toBe(true);
  await page.screenshot({ path: test.info().outputPath("video-preview.png") });
});
