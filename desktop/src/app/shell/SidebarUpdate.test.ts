import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { updateView } from "../model/updateProgress";
import type { UpdaterSnapshot } from "../model/updater";
import { SidebarUpdateFooter, UpdateCard, UpdateRailButton } from "./SidebarUpdate";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(), getBundleType: vi.fn(), BundleType: {} }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

function card(detail: Partial<UpdaterSnapshot>) {
  const snapshot: UpdaterSnapshot = {
    phase: "downloading",
    currentVersion: "0.20.0",
    availableVersion: "0.21.0",
    ...detail,
  };
  return renderToStaticMarkup(
    createElement(UpdateCard, {
      view: updateView(snapshot)!,
      snapshot,
      onOpen: vi.fn(),
    }),
  );
}

describe("UpdateCard", () => {
  it("reports measured progress to assistive technology", () => {
    const markup = card({ progress: 41, downloadedBytes: 8200000, totalBytes: 20000000 });
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="41"');
    expect(markup).toContain("41%");
    expect(markup).toContain("8.2 of 20.0 MB");
  });

  it("stays indeterminate when the download size is unknown", () => {
    const markup = card({ downloadedBytes: 8200000 });
    expect(markup).toContain('role="progressbar"');
    expect(markup).not.toContain("aria-valuenow");
    expect(markup).not.toContain("%<");
    expect(markup).toContain("data-turning");
    expect(markup).toContain("8.2 MB downloaded");
  });

  it("has no progress bar outside a download", () => {
    expect(card({ phase: "installing" })).not.toContain("progressbar");
  });
});

describe("post-update note", () => {
  const notice = {
    update: { version: "0.1.37" },
    onOpenWhatsNew: vi.fn(),
    onDismissUpdate: vi.fn(),
  };

  it("stays silent while there is nothing to offer", () => {
    expect(renderToStaticMarkup(createElement(SidebarUpdateFooter, {}))).toBe("");
    expect(renderToStaticMarkup(createElement(UpdateRailButton, {}))).toBe("");
  });

  it("names the version and both actions", () => {
    const markup = renderToStaticMarkup(createElement(SidebarUpdateFooter, notice));
    expect(markup).toContain("Updated to 0.1.37");
    expect(markup).toContain("What’s new");
    expect(markup).toContain('aria-label="Dismiss update notification"');
  });

  it("keeps the collapsed rail labelled", () => {
    expect(renderToStaticMarkup(createElement(UpdateRailButton, notice))).toContain(
      'aria-label="Updated to 0.1.37, What’s new"',
    );
  });
});
