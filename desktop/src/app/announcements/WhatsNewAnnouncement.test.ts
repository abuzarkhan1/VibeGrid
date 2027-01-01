// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WhatsNewAnnouncement } from "./WhatsNewAnnouncement";

const TOPICS = [
  "## [0.1.25] - 2026-09-01",
  "### Board\n- Plan work.\n- Second detail.",
  "### Crew\n- Hire help.",
  "### Fixes\n- Fixed it.",
].join("\n\n");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

function render(props: Partial<ComponentProps<typeof WhatsNewAnnouncement>>) {
  act(() =>
    root.render(
      createElement(WhatsNewAnnouncement, {
        version: "0.1.25",
        changelog: "## [0.1.25]\n\nTest release notes.",
        ...props,
      }),
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(label),
  );
  if (!match) throw new Error(`missing button: ${label}`);
  return match;
}

describe("WhatsNewAnnouncement", () => {
  it("presents unseen release notes once", () => {
    render({});

    expect(
      document.querySelector('[role="dialog"][aria-modal="true"]'),
    ).not.toBeNull();
    expect(document.body.textContent).toContain("VibeGrid 0.1.25 release notes");

    act(() => button("Done").click());

    expect(document.body.textContent).not.toContain(
      "VibeGrid 0.1.25 release notes",
    );
    const seen = JSON.parse(localStorage.getItem("vibegrid:announcements:v1")!);
    expect(seen.seen).toContain("whats-new:0.1.25");
  });

  it("stays closed once the version has been seen", () => {
    localStorage.setItem(
      "vibegrid:announcements:v1",
      JSON.stringify({ seen: ["whats-new:0.1.25"] }),
    );

    render({});

    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens the full notes in place and counts them as seen", () => {
    render({ changelog: TOPICS });
    expect(document.querySelectorAll(".release-highlights dt")).toHaveLength(3);

    act(() => button("Read full notes").click());

    expect(localStorage.getItem("vibegrid:announcements:v1")).toContain(
      "whats-new:0.1.25",
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Second detail.");
    expect(dialog.querySelectorAll(".release-topics button")).toHaveLength(3);
    expect(document.activeElement?.className).toBe("release-content");

    act(() => button("Done").click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows short notes whole, without a summary or topic list", () => {
    render({});

    expect(document.body.textContent).toContain("Test release notes.");
    expect(document.querySelector(".release-highlights")).toBeNull();
    expect(document.querySelector(".release-topics")).toBeNull();
  });

  it("renders nothing when the version has no release notes", () => {
    render({ version: "999.0.0" });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("renders nothing before the app version is known", () => {
    render({ version: null });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
