// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { diagnosticsStateSnapshot } from "./diagnosticsState";

beforeEach(() => localStorage.clear());

describe("diagnosticsStateSnapshot", () => {
  it("returns the allowlisted settings and their raw values", () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    localStorage.setItem("vibegrid.accentColor", "#3b82f6");
    localStorage.setItem("vibegrid.autosave", "true");

    expect(diagnosticsStateSnapshot()).toEqual({
      "vibegrid.accentColor": "#3b82f6",
      "vibegrid.autosave": "true",
      "vibegrid.colorScheme": "dark",
    });
  });

  it("never carries keys outside the allowlist", () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    localStorage.setItem("vibegrid.apiKey", "sk-live-should-not-leak");
    localStorage.setItem("vibegrid.feedbackEndpoint", "https://example.com/hook");
    localStorage.setItem("harmless", "value");

    const snapshot = diagnosticsStateSnapshot();

    expect(Object.keys(snapshot)).toEqual(["vibegrid.colorScheme"]);
    expect(JSON.stringify(snapshot)).not.toContain("sk-live");
    expect(JSON.stringify(snapshot)).not.toContain("example.com");
  });

  it("omits unset settings instead of inventing defaults", () => {
    expect(diagnosticsStateSnapshot()).toEqual({});
    localStorage.setItem("vibegrid.diffViewer", "");
    expect(diagnosticsStateSnapshot()).toEqual({ "vibegrid.diffViewer": "" });
  });
});
