import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  announce: vi.fn(),
  check: vi.fn(),
  downloadAndInstall: vi.fn(),
  status: vi.fn(),
  listen: vi.fn(),
  getVersion: vi.fn(),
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
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: { version: string }) => {
    if (command === "app_update_install") return mocks.downloadAndInstall(args);
    if (command === "app_update_restart") return mocks.relaunch();
    return mocks.status();
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: mocks.announce }));
vi.mock("./updateNotice", () => ({ rememberInstalledUpdate: mocks.remember }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  mocks.getVersion.mockResolvedValue("0.1.22");
  mocks.relaunch.mockResolvedValue(undefined);
  mocks.listen.mockResolvedValue(() => {});
  mocks.status.mockResolvedValue(null);
});

async function updaterWithPendingUpdate() {
  const update = {
    version: "0.1.23",
  };
  mocks.check.mockResolvedValue(update);
  const updater = await import("./updater");
  await updater.probeForUpdate();
  return updater;
}

describe("installPendingUpdate", () => {
  it("records a successful installation before relaunching", async () => {
    mocks.downloadAndInstall.mockResolvedValue(true);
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
    mocks.downloadAndInstall.mockResolvedValue(true);
    mocks.relaunch.mockRejectedValue(new Error("restart failed"));
    const updater = await updaterWithPendingUpdate();
    await updater.installPendingUpdate();
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_install_completed");
    expect(mocks.track).toHaveBeenCalledWith("updates", "update_relaunch_failed");
    expect(mocks.track).not.toHaveBeenCalledWith("updates", "update_install_failed");
  });

  it("publishes shared progress and joins simultaneous installs", async () => {
    mocks.downloadAndInstall.mockImplementation(async () => {
      const emit = mocks.listen.mock.calls.at(-1)?.[1];
      const base = { currentVersion: "0.1.22", version: "0.1.23" };
      emit({ payload: { ...base, revision: 1, phase: "downloading", downloadedBytes: 400 } });
      emit({ payload: { ...base, revision: 2, phase: "installing" } });
      return true;
    });
    const updater = await updaterWithPendingUpdate();
    const snapshots: ReturnType<typeof updater.getUpdaterSnapshot>[] = [];
    const unsubscribe = updater.subscribeToUpdater(() => snapshots.push(updater.getUpdaterSnapshot()));
    const first = updater.installPendingUpdate();
    expect(updater.installPendingUpdate()).toBe(first);
    await first;
    unsubscribe();

    expect(mocks.downloadAndInstall).toHaveBeenCalledOnce();
    expect(snapshots).toContainEqual(expect.objectContaining({
      phase: "downloading",
      downloadedBytes: 400,
      progress: undefined,
    }));
    expect(snapshots).toContainEqual(expect.objectContaining({ phase: "installing" }));
    expect(snapshots.at(-1)?.phase).toBe("restarting");
  });

  it("joins a native install started from another window without restarting it", async () => {
    mocks.downloadAndInstall.mockResolvedValue(false);
    const updater = await updaterWithPendingUpdate();
    mocks.status.mockResolvedValue({
      currentVersion: "0.1.22",
      version: "0.1.23",
      phase: "downloading",
      revision: 2,
      progress: 52,
    });

    expect(await updater.installPendingUpdate()).toMatchObject({ phase: "downloading", progress: 52 });
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it("does not record when no update is pending", async () => {
    const updater = await import("./updater");

    expect((await updater.installPendingUpdate()).phase).toBe("idle");
    expect(mocks.remember).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });
});
