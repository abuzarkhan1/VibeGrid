import { expect, it, vi } from "vitest";

vi.mock("../../../platform/tauri/fs", () => ({
  gitStagedContext: async () => ({ branch: "b", summary: "a.txt", patch: "PATCH" }),
  gitRangeContext: async () => ({
    base: "main",
    head: "topic",
    commitSummary: "Add a",
    diffSummary: "a.txt",
    diffPatch: "PATCH",
  }),
}));

import {
  generateHarnessCommitMessage,
  generateHarnessPrContent,
  getHarness,
  registerHarness,
  type HarnessAdapter,
} from "./registry";
import { registerBuiltinHarnesses } from "./register";
import { TEXT_HARNESSES } from "./textHarness";

it("every text provider can produce commit text", () => {
  registerBuiltinHarnesses();
  for (const id of TEXT_HARNESSES) {
    const adapter = getHarness(id)!;
    expect(Boolean(adapter.generateCommitMessage || adapter.runTextPrompt), id).toBe(true);
  }
});

it("writes commit and PR text through runTextPrompt", async () => {
  const runTextPrompt = vi.fn(async ({ prompt }: { prompt: string }) =>
    prompt.includes("PATCH")
      ? JSON.stringify({ subject: "Add a", title: "Add a", body: "Why" })
      : "",
  );
  registerHarness({
    ...getHarness("devin")!,
    id: "devin",
    runTextPrompt,
  } as HarnessAdapter);
  expect(await generateHarnessCommitMessage("devin", "/repo")).toContain("Add a");
  expect(await generateHarnessPrContent("devin", "/repo")).toMatchObject({
    title: "Add a",
    base: "main",
    head: "topic",
  });
});
