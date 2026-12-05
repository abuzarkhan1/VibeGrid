import { describe, expect, it } from "vitest";
import { inlineVisualPrompt } from "./inlineVisualPrompt";
import {
  INLINE_VISUAL_BLOCK_TYPES,
  INLINE_VISUAL_FENCE_LANGUAGE,
  parseInlineVisualSpec,
} from "./inlineVisualSpec";

function exampleFence(prompt: string): string {
  const match = prompt.match(
    /```vibegrid-visual\n([\s\S]*?)```/,
  );
  expect(match).not.toBeNull();
  return match![1]!;
}

describe("inline visual prompt", () => {
  it("carries a worked example the real parser accepts", () => {
    const parsed = parseInlineVisualSpec(exampleFence(inlineVisualPrompt()));

    expect(parsed.ok).toBe(true);
  });

  it("names the fence language the transcript renders", () => {
    expect(inlineVisualPrompt()).toContain(
      "```" + INLINE_VISUAL_FENCE_LANGUAGE,
    );
  });

  it("lists every block type the parser understands", () => {
    const prompt = inlineVisualPrompt();

    for (const type of INLINE_VISUAL_BLOCK_TYPES) {
      expect(prompt).toContain(type);
    }
  });

  it("asks for data, never markup", () => {
    expect(inlineVisualPrompt()).not.toMatch(/<script|<div\b/i);
  });
});
