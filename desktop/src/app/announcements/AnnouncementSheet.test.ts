// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnouncementSheet } from "./AnnouncementSheet";
import { WhatsNewAnnouncement } from "./WhatsNewAnnouncement";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

function sheet(props: Record<string, unknown> = {}) {
  return createElement(AnnouncementSheet, {
    hero: createElement("span", null, "hero"),
    title: "Something new",
    description: "A short pitch.",
    onDismiss: () => {},
    ...props,
  } as never);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("AnnouncementSheet", () => {
  it("opens a one-time notice with the quiet band", async () => {
    await render(sheet());
    expect(document.body.textContent).toContain("Something new");
    const band = document.body.querySelector('[data-hero-band="announcement"]')!;
    // The quiet presentation is the 64px strip, not the launch illustration.
    expect(band.getAttribute("data-hero-tall")).toBeNull();
    expect(
      document.body.querySelector('[data-announcement-presentation="sheet"]'),
    ).not.toBeNull();
  });

  it("opens a launch with the full-bleed band and its own close", async () => {
    await render(
      sheet({
        presentation: "feature",
        confirmLabel: "See what's new",
        onConfirm: () => {},
      }),
    );
    const band = document.body.querySelector('[data-hero-band="announcement"]')!;
    expect(band.getAttribute("data-hero-tall")).toBe("true");
    // The launch band carries a close button because the panel's own is hidden.
    expect(
      document.body.querySelector<HTMLButtonElement>('[aria-label="Close"]'),
    ).not.toBeNull();
    expect(document.body.textContent).toContain("See what's new");
  });

  it("keeps both actions when a notice offers a follow-on", async () => {
    const onConfirm = vi.fn();
    await render(sheet({ confirmLabel: "Read full notes", onConfirm }));
    const buttons = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>("button"),
    );
    const confirm = buttons.find((button) =>
      button.textContent?.includes("Read full notes"),
    )!;
    await act(async () => confirm.click());
    expect(onConfirm).toHaveBeenCalled();
  });
});

describe("WhatsNewAnnouncement", () => {
  const TWO_RELEASES = [
    "## [0.16.0] - 2026-10-19",
    "",
    "- A capability landed.",
    "",
    "## [0.16.1] - 2026-10-20",
    "",
    "- A fix landed.",
    "",
  ].join("\n");

  function presentation(): string | null {
    return (
      document.body
        .querySelector("[data-announcement-presentation]")
        ?.getAttribute("data-announcement-presentation") ?? null
    );
  }

  it("gives a feature release the launch presentation", async () => {
    await render(
      createElement(WhatsNewAnnouncement, {
        version: "0.16.0",
        changelog: TWO_RELEASES,
      }),
    );
    expect(presentation()).toBe("feature");
    expect(
      document.body
        .querySelector('[data-hero-band="announcement"]')
        ?.getAttribute("data-hero-tall"),
    ).toBe("true");
  });

  it("gives a patch release the quiet sheet", async () => {
    // The bundled changelog carries only x.y.0 releases, so the patch path needs
    // a changelog that has one — otherwise this test proves nothing.
    await render(
      createElement(WhatsNewAnnouncement, {
        version: "0.16.1",
        changelog: TWO_RELEASES,
      }),
    );
    expect(presentation()).toBe("sheet");
    expect(
      document.body
        .querySelector('[data-hero-band="announcement"]')
        ?.getAttribute("data-hero-tall"),
    ).toBeNull();
  });

  it("announces nothing when the version has no notes", async () => {
    await render(createElement(WhatsNewAnnouncement, { version: "9.9.9" }));
    expect(presentation()).toBeNull();
  });
});
