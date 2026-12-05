// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostSettingsEditor } from "./HostSettingsEditor";
import type { HostDescriptor, RemoteMachine } from "../model/protocol";

const settings = { values: {} as Record<string, string> };
const save = vi.fn(async (values: Record<string, string | null>) => {
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === "") delete settings.values[key];
    else settings.values[key] = value;
  }
});

vi.mock("../model/hostSettings", () => ({
  useHostSettings: () => ({
    settings: settings.values,
    error: null,
    loading: false,
    reload: () => {},
    save,
  }),
}));

const machine = {
  id: "m1",
  name: "Studio",
  endpoint: "http://studio",
  environmentId: "env-1",
} as RemoteMachine;

const capable = {
  protocolVersion: 1,
  environmentId: "env-1",
  name: "Studio",
  providers: ["codex", "claude"],
  capabilities: ["sessions", "settings.hostOwned", "settings.hostDefaults"],
} as HostDescriptor;

let container: HTMLDivElement;
let root: Root;

async function render(props: Record<string, unknown> = {}) {
  await act(async () =>
    root.render(
      createElement(HostSettingsEditor, { machine, host: capable, ...props }),
    ),
  );
}

function field(key: string): HTMLInputElement | HTMLSelectElement {
  return container.querySelector(`[data-setting-id="host-m1-${key}"]`)!;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  settings.values = {};
  save.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("HostSettingsEditor", () => {
  it("edits the three values the host applies, with typed controls", async () => {
    settings.values = { defaultProvider: "codex", defaultModel: "codex:gpt-5" };
    await render();
    // The provider is a picker over what the host can run, not free text.
    expect(field("defaultProvider").tagName).toBe("SELECT");
    expect(field("defaultProvider")).toHaveProperty("value", "codex");
    expect(field("defaultModel")).toHaveProperty("value", "codex:gpt-5");
    // Announcement is a checkbox, because "true or false" typed by hand is a bug factory.
    expect(field("notifyOnFinish")).toHaveProperty("type", "checkbox");
    expect(field("notifyOnFinish")).toHaveProperty("checked", false);
  });

  it("offers only the providers that computer advertises", async () => {
    await render();
    const options = [...(field("defaultProvider") as HTMLSelectElement).options].map(
      (option) => option.value,
    );
    expect(options).toEqual(["", "codex", "claude"]);
  });

  it("saves only what changed, and clears a field by emptying it", async () => {
    settings.values = { defaultProvider: "codex", defaultModel: "codex:gpt-5" };
    await render();
    await act(async () => {
      const model = field("defaultModel") as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(model, "");
      model.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button")!.click();
    });
    await act(async () => {});
    expect(save).toHaveBeenCalledWith({ defaultModel: "" });
    expect(settings.values.defaultProvider).toBe("codex");
    expect(settings.values.defaultModel).toBeUndefined();
  });

  it("says why the defaults are unavailable on an older host", async () => {
    await render({
      host: { ...capable, capabilities: ["sessions", "settings.hostOwned"] },
    });
    const issue = container.querySelector('[data-host-settings-issue="m1"]');
    expect(issue?.textContent).toContain("does not support that computer's own defaults yet");
    // Announcement still works on that host, so it stays live.
    expect(field("notifyOnFinish")).toHaveProperty("disabled", false);
  });

  it("disables the announcement on a host that cannot store settings", async () => {
    await render({ host: { ...capable, capabilities: ["sessions"] } });
    expect(field("notifyOnFinish")).toHaveProperty("disabled", true);
  });

  it("says nothing usable when the machine is not connected", async () => {
    await render({ host: undefined });
    expect(container.querySelector('[data-host-settings-issue="m1"]')?.textContent).toContain(
      "is not connected",
    );
  });
});
