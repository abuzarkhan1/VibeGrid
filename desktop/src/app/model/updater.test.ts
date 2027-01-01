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

  it("retries a deferred or failed restart without downloading the package again", async () => {
    const updater = await updaterWithPendingUpdate();
    mocks.downloadAndInstall.mockResolvedValue(true);
    await updater.installPendingUpdate();
    const emit = mocks.listen.mock.calls.at(-1)?.[1];
    const base = { currentVersion: "0.1.22", version: "0.1.23", phase: "ready" };
    emit({ payload: { ...base, revision: 1 } });
    expect(updater.getUpdaterSnapshot()).toMatchObject({ phase: "available", restartRequired: true });
    await updater.installPendingUpdate();
    emit({ payload: { ...base, revision: 2, error: "Workspace save failed" } });
    expect(updater.getUpdaterSnapshot()).toMatchObject({
      phase: "error", restartRequired: true, error: "Workspace save failed",
    });
    await updater.installPendingUpdate();
    expect(mocks.downloadAndInstall).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledTimes(3);
  });

  it("keeps the release notes while the same update moves through its phases", async () => {
    mocks.check.mockResolvedValue({ version: "0.1.23", body: "Faster startup" });
    mocks.downloadAndInstall.mockRejectedValue(new Error("disk full"));
    const updater = await import("./updater");
    await updater.probeForUpdate();
    await updater.installPendingUpdate();
    expect(updater.getUpdaterSnapshot()).toMatchObject({
      phase: "error",
      notes: "Faster startup",
    });
    mocks.check.mockResolvedValue({ version: "0.1.24" });
    await updater.probeForUpdate();
    expect(updater.getUpdaterSnapshot().notes).toBeUndefined();
  });

  it("remembers a postponed version until the update is started", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
    });
    try {
      const updater = await updaterWithPendingUpdate();
      updater.snoozeUpdate();
      expect([...stored.values()]).toEqual(["0.1.23"]);
      expect(
        updater.updateSnoozeKey({ ...updater.getUpdaterSnapshot(), restartRequired: true }),
      ).not.toBe("0.1.23");
      mocks.downloadAndInstall.mockResolvedValue(true);
      await updater.installPendingUpdate();
      expect(stored.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not record when no update is pending", async () => {
    const updater = await import("./updater");

    expect((await updater.installPendingUpdate()).phase).toBe("idle");
    expect(mocks.remember).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it("re-checks periodically when the app stays open across a release", async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const intervals: Array<() => void> = [];
    vi.stubGlobal("window", {
      setInterval: (fn: () => void) => {
        intervals.push(fn);
        return 1;
      },
      addEventListener: (event: string, fn: () => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      },
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => {},
    });
    mocks.check
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ version: "0.1.24" });

    try {
      const updater = await import("./updater");
      updater.initializeUpdater();
      await vi.waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(1));
      expect(updater.getUpdaterSnapshot().phase).toBe("current");

      vi.advanceTimersByTime(updater.FOCUS_CHECK_COOLDOWN_MS + 1000);
      for (const fn of listeners.get("focus") ?? []) fn();
      await vi.waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2));
      expect(updater.getUpdaterSnapshot().phase).toBe("current");

      vi.advanceTimersByTime(updater.BACKGROUND_CHECK_INTERVAL_MS);
      for (const fn of intervals) fn();
      await vi.waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(3));
      expect(updater.getUpdaterSnapshot()).toMatchObject({
        phase: "available",
        availableVersion: "0.1.24",
      });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
