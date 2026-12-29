import { describe, expect, it, vi } from "vitest";
import { starterInputs, launchStarters, localChoices } from "./starterCrew";
import type { TeammateProfile } from "./types";

describe("starter crew", () => {
  const local = {
    id: "opencode:ollama/demo",
    harness: "opencode",
    name: "Demo",
    nativeId: "ollama/demo",
    provider: { id: "ollama", name: "Ollama" },
  } as const;
  const selection = {
    names: ["Lead", "QA", "Frontend"],
    project: "/repo",
    autonomy: "ask",
    engine: { harness: local.harness, model: local.id },
  } as const;
  it("pairs only catalog entries with a matching reachable server", () => {
    const server = { id: "ollama", reachable: true, models: ["demo"] };
    expect(
      localChoices(
        [local, { ...local, provider: { id: "openai", name: "OpenAI" } }],
        [server],
      ),
    ).toEqual([local]);
    expect(localChoices([local], [{ ...server, reachable: false }])).toEqual(
      [],
    );
    expect(localChoices([local], [{ ...server, models: ["other"] }])).toEqual(
      [],
    );
  });
  it("preserves review choices and skips existing specialists", () => {
    expect(starterInputs(selection, ["qa"])).toMatchObject([
      {
        name: "Frontend",
        scope: { projects: ["/repo"] },
        autonomy: "ask",
        chatHarness: "opencode",
        chatModel: local.id,
        taskHarness: "opencode",
        taskModel: local.id,
      },
    ]);
  });
  it("retains the failed request ID for idempotent retry", async () => {
    const inputs = starterInputs(selection, []);
    const create = vi
      .fn()
      .mockResolvedValueOnce({ id: "qa" } as TeammateProfile)
      .mockRejectedValueOnce(new Error("offline"));
    const results = await launchStarters(inputs, create);
    expect(results.filter((r) => r.error)).toEqual([
      { input: inputs[1], error: "offline" },
    ]);
    const retry = results.filter((r) => r.error).map((r) => r.input);
    create.mockResolvedValueOnce({ id: "front" });
    expect(await launchStarters(retry, create)).toEqual([{ input: inputs[1] }]);
    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls[2]?.[0].requestId).toBe(inputs[1]?.requestId);
  });
});
