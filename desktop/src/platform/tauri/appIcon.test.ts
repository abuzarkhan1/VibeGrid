import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { applyAppIcon } from "./appIcon";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: vi.fn(),
}));

afterEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  vi.mocked(isTauri).mockReset();
});

describe("applyAppIcon", () => {
  it("asks the host to install the chosen artwork", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    await applyAppIcon("frost");
    expect(invoke).toHaveBeenCalledWith("app_icon_set", { icon: "frost" });
  });

  it("does nothing outside the desktop shell", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    await applyAppIcon("mono");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps boot alive when the host cannot change the icon", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockRejectedValueOnce(new Error("no dock"));
    await expect(applyAppIcon("mono")).resolves.toBeUndefined();
  });
});
