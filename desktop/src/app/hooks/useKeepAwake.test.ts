// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeepAwakeMode } from "../../features/settings/model/keepAwake";

const mocks = vi.hoisted(() => ({ setKeepAwake: vi.fn() }));

vi.mock("../../platform/tauri/keepAwake", () => ({
  setKeepAwake: mocks.setKeepAwake,
}));

import { useKeepAwake } from "./useKeepAwake";

function Harness({ mode, busy }: { mode: KeepAwakeMode; busy: boolean }) {
  useKeepAwake(mode, busy);
  return null;
}

let root: Root | undefined;
let container: HTMLDivElement;

async function render(mode: KeepAwakeMode, busy: boolean) {
  await act(async () =>
    root!.render(createElement(Harness, { mode, busy })),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.setKeepAwake.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

describe("useKeepAwake", () => {
  it("holds the machine only while the chosen mode says work is running", async () => {
    await render("off", false);
    expect(mocks.setKeepAwake.mock.calls).toEqual([[false]]);

    await render("agent", true);
    await render("agent", false);
    await render("agent", true);
    await render("always", false);
    await render("off", false);

    expect(mocks.setKeepAwake.mock.calls).toEqual([
      [false],
      [true],
      [false],
      [true],
      [false],
    ]);
  });

  it("does not call the host again when the hold state is unchanged", async () => {
    await render("always", false);
    await render("always", true);
    await render("always", false);

    expect(mocks.setKeepAwake.mock.calls).toEqual([[true]]);
  });

  it("releases the hold when the hook unmounts while holding", async () => {
    await render("always", false);
    expect(mocks.setKeepAwake.mock.calls).toEqual([[true]]);

    act(() => root!.unmount());
    root = undefined;

    expect(mocks.setKeepAwake).toHaveBeenLastCalledWith(false);
    expect(mocks.setKeepAwake).toHaveBeenCalledTimes(2);
  });

  it("does not ask for a release it never held", async () => {
    await render("off", false);
    expect(mocks.setKeepAwake.mock.calls).toEqual([[false]]);

    act(() => root!.unmount());
    root = undefined;

    expect(mocks.setKeepAwake.mock.calls).toEqual([[false]]);
  });
});
