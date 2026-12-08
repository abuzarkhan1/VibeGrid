import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UpdaterPhase, UpdaterSnapshot } from "../model/updater";
import {
  SidebarUpdate,
  SidebarUpdateFooter,
  isSidebarUpdateActionable,
} from "./SidebarUpdate";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(), getBundleType: vi.fn(), BundleType: {} }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

describe("isSidebarUpdateActionable", () => {
  it("only claims sidebar space for an update the user can act on", () => {
    const phases: UpdaterPhase[] = [
      "idle",
      "checking",
      "current",
      "available",
      "downloading",
      "error",
    ];
    const actionable = phases.filter((phase) =>
      isSidebarUpdateActionable({ phase, currentVersion: "0.1.37" }),
    );
    expect(actionable).toEqual(["available", "downloading"]);
  });
});

describe("SidebarUpdate", () => {
  it("offers the install action for an available version", () => {
    const markup = renderToStaticMarkup(
      createElement(SidebarUpdate, {
        snapshot: {
          phase: "available",
          currentVersion: "0.1.37",
          availableVersion: "0.1.38",
        },
      }),
    );

    expect(markup).toContain("Update to 0.1.38");
    expect(markup).not.toContain('disabled=""');
  });

  it("reports download progress and blocks a second click", () => {
    const markup = renderToStaticMarkup(
      createElement(SidebarUpdate, {
        snapshot: {
          phase: "downloading",
          currentVersion: "0.1.37",
          availableVersion: "0.1.38",
          progress: 42,
        },
      }),
    );

    expect(markup).toContain("Downloading update");
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="42"');
    expect(markup).toContain("42%");
  });


});

describe("SidebarUpdateFooter", () => {
  // renderToStaticMarkup never runs effects, so the automatic probe stays in its
  // initial `idle` phase here — exactly the state that used to render a
  // permanent "Check for updates" row.
  it("stays silent while the automatic probe has nothing to offer", () => {
    expect(renderToStaticMarkup(createElement(SidebarUpdateFooter, {}))).toBe(
      "",
    );
  });

  it("still shows the post-install card without an update row", () => {
    const markup = renderToStaticMarkup(
      createElement(SidebarUpdateFooter, {
        update: { version: "0.1.37" },
        onOpenWhatsNew: vi.fn(),
        onDismissUpdate: vi.fn(),
      }),
    );

    expect(markup).toContain("Updated to 0.1.37");
    expect(markup).toContain("What&#x27;s new");
    expect(markup).not.toContain("Check for updates");
    expect(markup).not.toContain("Update to");
  });
});
