// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { signatureFeedback } from "./feedback";
import { playCue } from "../../settings/model/sounds";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async () => undefined),
}));
vi.mock("../../settings/model/sounds", () => ({
  playCue: vi.fn(),
  loadSoundsEnabled: () => localStorage.getItem("mute") !== "yes",
  loadCueVolume: () => 0.55,
}));
it("only emits opted-in Signature feedback, deduplicates sends and respects mute", () => {
  const root = document.documentElement;
  root.classList.add("is-mac");
  root.dataset.design = "signature";
  signatureFeedback("messageSent");
  expect(playCue).not.toHaveBeenCalled();
  localStorage.setItem(
    "vibegrid.workspaceStyle",
    JSON.stringify({ signatureAudio: true, signatureHaptics: true }),
  );
  signatureFeedback("messageSent");
  signatureFeedback("messageSent");
  expect(playCue).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledTimes(1);
  localStorage.setItem("mute", "yes");
  signatureFeedback("recordStart");
  expect(playCue).toHaveBeenCalledTimes(1);
  delete root.dataset.design;
  signatureFeedback("recordStop");
  expect(invoke).toHaveBeenCalledTimes(2);
  root.classList.remove("is-mac");
  localStorage.clear();
});
