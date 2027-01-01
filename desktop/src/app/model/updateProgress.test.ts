import { describe, expect, it, vi } from "vitest";
import {
  downloadFraction,
  downloadTransferLabel,
  updateAnnouncement,
  updateFailureMessage,
  updateNeedsRecheck,
  updateProgressLabel,
  updateView,
} from "./updateProgress";
import type { UpdaterPhase, UpdaterSnapshot } from "./updater";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(), getBundleType: vi.fn(), BundleType: {} }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

const at = (phase: UpdaterPhase, detail: Partial<UpdaterSnapshot> = {}): UpdaterSnapshot => ({
  phase,
  currentVersion: "0.20.0",
  availableVersion: "0.21.0",
  ...detail,
});

describe("updateView", () => {
  it("only appears when there is something to act on or follow", () => {
    for (const phase of ["idle", "checking", "current", "error"] as const)
      expect(updateView({ phase, currentVersion: "0.20.0" })).toBeNull();
  });

  it.each([
    ["available", at("available"), "available"],
    ["downloading", at("downloading"), "downloading"],
    ["installing", at("installing"), "installing"],
    ["restarting", at("restarting"), "restarting"],
    ["a deferred restart", at("available", { restartRequired: true }), "ready"],
    ["a failed install", at("error", { error: "disk full" }), "failed"],
  ])("maps %s", (_name, snapshot, kind) => {
    expect(updateView(snapshot)).toMatchObject({ kind, version: "0.21.0", quiet: false });
  });

  it("folds a postponed update but reopens when it becomes ready to restart", () => {
    expect(updateView(at("available"), "0.21.0")).toMatchObject({
      quiet: true,
      title: "Update to 0.21.0",
    });
    expect(updateView(at("available"), "0.20.9")?.quiet).toBe(false);
    expect(updateView(at("available", { restartRequired: true }), "0.21.0")?.quiet).toBe(false);
    expect(updateView(at("downloading"), "0.21.0")?.quiet).toBe(false);
  });

  it("lets a waiting update take the place of the post-update note", () => {
    expect(updateView({ phase: "current", currentVersion: "0.20.0" }, undefined, "0.20.0")).toMatchObject({
      kind: "installed",
      title: "Updated to 0.20.0",
    });
    expect(updateView(at("available"), undefined, "0.20.0")?.kind).toBe("available");
  });
});

describe("download progress", () => {
  it("prefers exact bytes and never invents a fraction", () => {
    expect(downloadFraction(at("downloading", { downloadedBytes: 5, totalBytes: 8, progress: 62 }))).toBe(0.625);
    expect(downloadFraction(at("downloading", { progress: 42 }))).toBe(0.42);
    expect(downloadFraction(at("downloading", { downloadedBytes: 900 }))).toBeUndefined();
    expect(updateView(at("downloading", { downloadedBytes: 1500000 }))?.percent).toBeUndefined();
  });

  it("describes the bytes received with and without a total", () => {
    const label = (detail: Partial<UpdaterSnapshot>) => downloadTransferLabel(at("downloading", detail));
    expect(label({})).toBe("Starting download…");
    expect(label({ downloadedBytes: 16384, totalBytes: 31927293 })).toBe("16 KB of 31.9 MB");
    expect(label({ downloadedBytes: 8400000, totalBytes: 20000000 })).toBe("8.4 of 20.0 MB");
    expect(label({ downloadedBytes: 108400000, totalBytes: 220000000 })).toBe("108 of 220 MB");
    expect(label({ downloadedBytes: 1500000 })).toBe("1.5 MB downloaded");
    expect(updateProgressLabel(at("installing"))).toBe("Installing update…");
    expect(updateProgressLabel(at("restarting"))).toBe("Restarting VibeGrid…");
  });

  it("announces quarters instead of every tick", () => {
    const spoken = new Set(
      Array.from({ length: 100 }, (_, progress) => updateAnnouncement(at("downloading", { progress }))),
    );
    expect([...spoken]).toEqual([
      "Downloading VibeGrid 0.21.0.",
      "Downloading VibeGrid 0.21.0, 25%.",
      "Downloading VibeGrid 0.21.0, 50%.",
      "Downloading VibeGrid 0.21.0, 75%.",
    ]);
  });
});

describe("updateFailureMessage", () => {
  it("explains a dropped connection without exposing the transport error", () => {
    const error = "error decoding response body";
    expect(updateFailureMessage({ phase: "error", currentVersion: "0.20.0", error }).title).toBe(
      "Couldn’t check for updates",
    );
    const message = updateFailureMessage(at("error", { error }));
    expect(message.title).toBe("Download interrupted");
    expect(message.description).toContain("0.21.0");
    expect(message.description).toContain("try again");
  });

  it("sends a replaced version back to a fresh check", () => {
    const snapshot = at("error", {
      error: "The offered version has changed. Check for updates again.",
    });
    expect(updateNeedsRecheck(snapshot)).toBe(true);
    expect(updateFailureMessage(snapshot).title).toBe("A newer version is out");
  });

  it("separates a failed restart from a failed install", () => {
    expect(
      updateFailureMessage(at("error", { restartRequired: true, error: "Workspace save failed" })),
    ).toMatchObject({ title: "Couldn’t restart", description: "Workspace save failed" });
    expect(updateFailureMessage(at("error", { error: "disk full" }))).toMatchObject({
      title: "Couldn’t install the update",
      description: "disk full",
    });
  });
});
