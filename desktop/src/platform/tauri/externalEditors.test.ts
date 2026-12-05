// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const editors = [
  { id: "vscode", name: "VS Code" },
  { id: "zed", name: "Zed" },
];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

async function boot() {
  const core = await import("@tauri-apps/api/core");
  const store = await import("./externalEditors");
  return { invoke: vi.mocked(core.invoke), store };
}

it("loads the catalogue once for concurrent callers", async () => {
  const { invoke, store } = await boot();
  invoke.mockResolvedValue(editors);
  const [first, second] = await Promise.all([
    store.loadExternalEditors(),
    store.loadExternalEditors(),
  ]);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("list_external_editors", undefined);
  expect(first).toEqual(editors);
  expect(second).toBe(first);
});

it("reuses the catalogue after the first load", async () => {
  const { invoke, store } = await boot();
  invoke.mockResolvedValue(editors);
  await store.loadExternalEditors();
  expect(await store.loadExternalEditors()).toEqual(editors);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("reports no editors when discovery fails", async () => {
  const { invoke, store } = await boot();
  invoke.mockRejectedValue(new Error("ipc down"));
  expect(await store.loadExternalEditors()).toEqual([]);
  expect(store.getExternalEditors()).toEqual([]);
});

it("notifies subscribers when the catalogue arrives", async () => {
  const { invoke, store } = await boot();
  let settle!: (value: typeof editors) => void;
  invoke.mockReturnValue(new Promise((resolve) => (settle = resolve)));
  const listener = vi.fn();
  const unsubscribe = store.subscribeExternalEditors(listener);

  expect(store.getExternalEditors()).toBeNull();
  const loading = store.loadExternalEditors();
  expect(store.getExternalEditors()).toBeNull();

  settle(editors);
  await loading;
  expect(store.getExternalEditors()).toEqual(editors);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  settle(editors);
  await loading;
  expect(listener).toHaveBeenCalledTimes(1);
});
