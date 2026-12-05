import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  announce: vi.fn(),
  check: vi.fn(),
  downloadAndInstall: vi.fn(),
  getVersion: vi.fn(),
  message: vi.fn(),
  recordDiagnostic: vi.fn(),
  relaunch: vi.fn(),
  remember: vi.fn(),
  track: vi.fn(),
}));

vi.mock("../../features/telemetry/telemetry", () => ({ trackFeatureAction: mocks.track }));

vi.mock("../../platform/tauri/diagnostics", () => ({
  recordDiagnostic: mocks.recordDiagnostic,
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: mocks.getVersion,
  getBundleType: vi.fn().mockResolvedValue("appimage"),
  BundleType: { Nsis: "nsis", Msi: "msi", Deb: "deb", Rpm: "rpm", AppImage: "appimage", App: "app" },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: vi.fn(),
  message: mocks.message,
}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: mocks.announce }));
vi.mock("./updateNotice", () => ({ rememberInstalledUpdate: mocks.remember }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  mocks.getVersion.mockResolvedValue("0.1.22");
  mocks.relaunch.mockResolvedValue(undefined);
  mocks.message.mockResolvedValue(undefined);
});

async function updaterWithPendingUpdate() {
  const update = {
    version: "0.1.23",
    downloadAndInstall: mocks.downloadAndInstall,
  };
  mocks.check.mockResolvedValue(update);
  const updater = await import("./updater");
  await updater.probeForUpdate();
  return updater;
}

describe("installPendingUpdate", () => {
  it("records a successful installation before relaunching", async () => {
    mocks.downloadAndInstall.mockResolvedValue(undefined);
    const updater = await updaterWithPendingUpdate();

    await updater.installPendingUpdate();

    expect(mocks.track).toHaveBeenCalledWith("updates", "update_check_started");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_available");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_install_started");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_install_completed");
    expect(mocks.remember).toHaveBeenCalledWith("0.1.23");
    expect(mocks.relaunch).toHaveBeenCalledOnce();
    expect(mocks.remember.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.relaunch.mock.invocationCallOrder[0]!,
    );
  });

  it("does not record or relaunch after installation fails", async () => {
    mocks.downloadAndInstall.mockRejectedValue(new Error("install failed"));
    const updater = await updaterWithPendingUpdate();

    const result = await updater.installPendingUpdate();

    expect(result.phase).toBe("error");
    expect(mocks.remember).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(mocks.recordDiagnostic).toHaveBeenCalledWith(
      "updater-install",
      "install failed",
    );
  });

  it("records a failed update check for the diagnostics bundle", async () => {
    mocks.check.mockRejectedValue(new Error("network down"));
    const updater = await import("./updater");

    const result = await updater.runUpdateFlow(false);

    expect(result.phase).toBe("error");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_check_failed");
    expect(mocks.recordDiagnostic).toHaveBeenCalledWith(
      "updater-check",
      "network down",
    );
  });

  it("distinguishes an installed update from a relaunch failure", async () => {
    mocks.downloadAndInstall.mockResolvedValue(undefined);
    mocks.relaunch.mockRejectedValue(new Error("restart failed"));
    const updater = await updaterWithPendingUpdate();
    await updater.installPendingUpdate();
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_install_completed");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_relaunch_failed");
    expect(mocks.track).not.toHaveBeenCalledWith("updates", "update_install_failed");
  });

  it("does not record when no update is pending", async () => {
    const updater = await import("./updater");

    expect((await updater.installPendingUpdate()).phase).toBe("idle");
    expect(mocks.remember).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });
});
