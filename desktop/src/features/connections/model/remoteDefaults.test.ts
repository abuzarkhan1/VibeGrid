// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("./connections", () => ({ remoteRequest: (...args: unknown[]) => request(...args) }));

const { applyRemoteDefaults, remoteDefaults } = await import("./remoteDefaults");

beforeEach(() => request.mockReset());

describe("remoteDefaults", () => {
  it("reads the provider and model that computer applies", async () => {
    request.mockResolvedValue({
      settings: { defaultProvider: "claude", defaultModel: "claude:opus" },
    });
    expect(await remoteDefaults("m1")).toEqual({
      provider: "claude",
      model: "claude:opus",
    });
  });

  it("ignores a provider this desktop cannot speak to", async () => {
    request.mockResolvedValue({
      settings: { defaultProvider: "mystery", defaultModel: "mystery:1" },
    });
    expect(await remoteDefaults("m1")).toEqual({ model: "mystery:1" });
  });

  it("answers with nothing when the host cannot say", async () => {
    request.mockImplementationOnce(async () => {
      throw new Error("unknown method");
    });
    let value: unknown;
    try {
      value = await remoteDefaults("old-host");
    } catch (error) {
      value = { escaped: String(error) };
    }
    expect(value).toEqual({});
  });
});

describe("applyRemoteDefaults", () => {
  it("fills a chat that has no model of its own", () => {
    expect(
      applyRemoteDefaults(
        { harness: "codex", model: "" },
        { provider: "claude", model: "claude:opus" },
      ),
    ).toEqual({ harness: "claude", model: "claude:opus" });
  });

  it("never overwrites a choice the person already made", () => {
    const current = { harness: "codex", model: "codex:gpt-5" } as const;
    expect(
      applyRemoteDefaults(current, { provider: "claude", model: "claude:opus" }),
    ).toBe(current);
  });

  it("takes that computer's default over a model the new chat inherited", () => {
    // A new chat inherits the last chat's model. That is not a choice about
    // this chat, so the computer's own default wins — otherwise the setting
    // would never reach the composer, since a model is always present.
    expect(
      applyRemoteDefaults(
        { harness: "codex", model: "codex:gpt-5" },
        { provider: "claude", model: "claude:opus" },
        { replaceInherited: true },
      ),
    ).toEqual({ harness: "claude", model: "claude:opus" });
  });

  it("leaves the chat alone when that computer has no default", () => {
    const current = { harness: "codex", model: "" } as const;
    expect(applyRemoteDefaults(current, {})).toBe(current);
  });
});

it("takes the provider from the model's own name when none was stored", () => {
  expect(
    applyRemoteDefaults({ harness: "codex", model: "" }, { model: "claude:opus" }),
  ).toEqual({ harness: "claude", model: "claude:opus" });
});
