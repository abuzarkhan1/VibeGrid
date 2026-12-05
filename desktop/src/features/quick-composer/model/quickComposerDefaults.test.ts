// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  defaultModelId,
  loadLastModelChoice,
  resetHarnessModelOverlays,
  saveLastModelChoice,
  savePickerProviderVisible,
  setHarnessModels,
  setHarnessModelsForAccount,
} from "../../sessions/model/models";
import { initialQuickChoice, resolveQuickModel } from "./quickComposer";

beforeEach(() => {
  localStorage.clear();
  resetHarnessModelOverlays();
});
afterEach(() => resetHarnessModelOverlays());

it("uses the configured Codex default instead of the last quick-composer model", () => {
  localStorage.setItem("vibegrid.quickComposerHarness", "cursor");
  localStorage.setItem("vibegrid.quickComposerModel", "cursor:composer-2.5");
  saveLastModelChoice("codex", "codex:gpt-5.6-luna");
  expect(initialQuickChoice()).toEqual({
    harness: "codex",
    model: "codex:gpt-5.6-luna",
  });
});

it("rereads the Providers default when opening another quick session", () => {
  saveLastModelChoice("cursor", "cursor:composer-2.5");
  expect(initialQuickChoice().harness).toBe("cursor");
  saveLastModelChoice("codex", "codex:gpt-5.6-luna");
  expect(initialQuickChoice()).toEqual({
    harness: "codex",
    model: "codex:gpt-5.6-luna",
  });
});

it("preserves a live-only model until its provider catalog arrives", () => {
  saveLastModelChoice("codex", "codex:gpt-5.6-luna");
  const choice = initialQuickChoice();
  expect(resolveQuickModel(choice)).toBeNull();
  setHarnessModels("codex", [
    { id: "codex:other", name: "Another model", harness: "codex" },
    { id: "codex:gpt-5.6-luna", name: "GPT-5.6-Luna", harness: "codex" },
  ]);
  expect(resolveQuickModel(choice)?.id).toBe("codex:gpt-5.6-luna");
  expect(initialQuickChoice()).toEqual(choice);
});

it("uses an enabled provider while the configured default is hidden", () => {
  saveLastModelChoice("codex", "codex:gpt-5.6-luna");
  savePickerProviderVisible("codex", false);
  expect(initialQuickChoice()).toEqual({
    harness: "claude",
    model: defaultModelId("claude"),
  });
  // Falling back must not overwrite the user's configured default.
  expect(loadLastModelChoice()).toEqual({
    harness: "codex",
    model: "codex:gpt-5.6-luna",
  });
  savePickerProviderVisible("codex", true);
  expect(initialQuickChoice()).toEqual({
    harness: "codex",
    model: "codex:gpt-5.6-luna",
  });
});

it("resolves the quick-composer model against the selected account's catalog", () => {
  setHarnessModels("codex", [
    { id: "codex:gpt-5.6-luna", name: "GPT-5.6-Luna", harness: "codex" },
  ]);
  setHarnessModelsForAccount("codex", "account-work", [
    {
      id: "codex:gpt-5.6-ultrafast",
      name: "GPT-5.6-Ultrafast",
      harness: "codex",
    },
  ]);
  expect(
    resolveQuickModel(
      { harness: "codex", model: "codex:gpt-5.6-ultrafast" },
      "account-work",
    )?.id,
  ).toBe("codex:gpt-5.6-ultrafast");
});
