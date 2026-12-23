import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { updateFailureMessage } from "../model/updateProgress";
import type { UpdaterPhase, UpdaterSnapshot } from "../model/updater";
import {
  SidebarUpdate,
  SidebarUpdateFooter,
  UpdateProgressPopup,
  isSidebarUpdateActionable,
  updateProgressLabel,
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
      "installing",
      "restarting",
      "error",
    ];
    const actionable = phases.filter((phase) =>
      isSidebarUpdateActionable({ phase, currentVersion: "0.1.37" }),
    );
    expect(actionable).toEqual(["available"]);
  });

  it("keeps the retry action after a failed install", () => {
    expect(
      isSidebarUpdateActionable({
        phase: "error",
        currentVersion: "0.1.37",
        availableVersion: "0.1.38",
      }),
    ).toBe(true);
  });
});

describe("UpdateProgressPopup", () => {
  it("floats a pill with the download percentage beside the progress ring", () => {
    const markup = renderToStaticMarkup(
      createElement(UpdateProgressPopup, {
        snapshot: {
          phase: "downloading",
          currentVersion: "0.1.37",
          availableVersion: "0.1.38",
          progress: 41,
        },
      }),
    );

    expect(markup).toContain("Downloading 41%");
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="41"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Downloading update 40%");
    expect(markup).toContain("rounded-full");
  });

  it("stays hidden outside an active update", () => {
    expect(
      renderToStaticMarkup(
        createElement(UpdateProgressPopup, {
          snapshot: {
            phase: "available",
            currentVersion: "0.1.37",
            availableVersion: "0.1.38",
          },
        }),
      ),
    ).toBe("");
  });

  it("shows real bytes when the server has no total and confirms completion before install", () => {
    const base = { phase: "downloading", currentVersion: "0.17.2" } as const;
    expect(updateProgressLabel(base)).toBe("Starting download…");
    expect(updateProgressLabel({ ...base, progress: 0, downloadedBytes: 16384, totalBytes: 31927293 }))
      .toBe("Downloading · 16 KB / 31.9 MB");
    expect(updateProgressLabel({ ...base, downloadedBytes: 1500000 })).toBe("Downloading · 1.5 MB");
    expect(updateProgressLabel({ ...base, phase: "installing", totalBytes: 20000000 })).toBe(
      "Downloaded 20.0 MB · Installing…",
    );
  });

  it("explains a dropped connection without exposing the transport error", () => {
    const failed = {
      phase: "error", currentVersion: "0.17.8", error: "error decoding response body",
    } as const;
    expect(updateFailureMessage(failed).title).toBe("Couldn’t check for updates");
    const message = updateFailureMessage({ ...failed, availableVersion: "0.17.9" });
    expect(message.title).toBe("Download interrupted");
    expect(message.description).toContain("0.17.9");
    expect(message.description).toContain("try again");
  });

  it("names the install and restart phases", () => {
    expect(
      updateProgressLabel({ phase: "installing", currentVersion: "0.1.37" }),
    ).toBe("Installing update…");
    expect(
      updateProgressLabel({ phase: "restarting", currentVersion: "0.1.37" }),
    ).toBe("Restarting VibeGrid…");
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

  it("leaves download progress to the floating rail popup", () => {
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

    expect(markup).toBe("");
  });
});

describe("SidebarUpdateFooter", () => {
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
