import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { setKeepAwake } from "./keepAwake";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: vi.fn(),
}));

afterEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  vi.mocked(isTauri).mockReset();
});

describe("setKeepAwake", () => {
  it("asks the host to hold and release the idle-sleep assertion", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    await setKeepAwake(true);
    expect(invoke).toHaveBeenLastCalledWith("keep_awake_set", { active: true });
    await setKeepAwake(false);
    expect(invoke).toHaveBeenLastCalledWith("keep_awake_set", { active: false });
  });

  it("does nothing in the browser, where no host can hold the machine", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    await setKeepAwake(true);
    expect(invoke).not.toHaveBeenCalled();
  });
});
