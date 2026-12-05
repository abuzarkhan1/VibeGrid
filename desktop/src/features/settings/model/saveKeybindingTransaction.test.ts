// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { loadKeybindingOverrides, type KeybindingOverrides } from "./settings";
import { saveKeybindingTransaction } from "./saveKeybindingTransaction";

beforeEach(() => localStorage.clear());

it("keeps concurrent shortcut updates in both native menu and storage", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let native: KeybindingOverrides = {};
  const setNative = vi.fn(async (next: KeybindingOverrides) => {
    if (setNative.mock.calls.length === 1) await gate;
    native = next;
  });
  const a = saveKeybindingTransaction(
    "App: Search",
    { shortcut: "Control+Shift+KeyM" },
    setNative,
  );
  const b = saveKeybindingTransaction(
    "App: Settings",
    { shortcut: "Control+Shift+KeyY" },
    setNative,
  );
  await Promise.resolve();
  expect(setNative).toHaveBeenCalledTimes(1);
  release();
  await Promise.all([a, b]);
  expect(native).toEqual(loadKeybindingOverrides());
  expect(Object.keys(native)).toHaveLength(2);
});

it("does not persist a shortcut if the native menu update fails", async () => {
  await expect(
    saveKeybindingTransaction(
      "App: Search",
      { shortcut: "Control+Shift+KeyM" },
      async () => {
        throw new Error("native failed");
      },
    ),
  ).rejects.toThrow("native failed");
  expect(loadKeybindingOverrides()).toEqual({});
});
