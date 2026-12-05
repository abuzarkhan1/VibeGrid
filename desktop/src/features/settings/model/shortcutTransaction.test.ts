import { expect, it, vi } from "vitest";
import { withShortcutTransaction } from "./shortcutTransaction";

it("serializes reads and writes and continues after a failed transaction", async () => {
  const state: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = withShortcutTransaction(async () => {
    state.push("first-start");
    await gate;
    state.push("first-end");
    throw new Error("native failure");
  });
  const second = withShortcutTransaction(() => {
    state.push("second");
  });
  await Promise.resolve();
  expect(state).toEqual(["first-start"]);
  release();
  await expect(first).rejects.toThrow("native failure");
  await second;
  expect(state).toEqual(["first-start", "first-end", "second"]);
});

it("uses a shared browser lock when available", async () => {
  const request = vi.fn(
    async (_name: string, callback: () => Promise<string> | string) =>
      callback(),
  );
  vi.stubGlobal("navigator", { locks: { request } });
  try {
    await expect(withShortcutTransaction(() => "saved")).resolves.toBe("saved");
    expect(request).toHaveBeenCalledWith(
      "vibegrid:shortcut-updates",
      expect.any(Function),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
