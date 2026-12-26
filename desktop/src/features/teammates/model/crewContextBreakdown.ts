import type { Block } from "../../sessions/model/session";
import type { PinnedSkill } from "./types";

export type CrewContextCategory = {
  readonly key: "systemPrompt" | "memoryFiles" | "skills" | "toolResults" | "messages";
  readonly label: string;
  readonly tokens: number;
  readonly colorVar: string;
};

export type CrewContextBreakdown = {
  readonly categories: readonly CrewContextCategory[];
  readonly totalEstimated: number;
};

function roughTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function estimateCrewContextCategories(input: {
  readonly instructions: string;
  readonly memory: string;
  readonly pinnedSkills: readonly PinnedSkill[];
  readonly blocks: readonly Block[];
  readonly reportedTokens?: number | undefined;
}): CrewContextBreakdown {
  const systemBase = 420 + roughTokens(input.instructions);
  const memoryTokens = roughTokens(input.memory);
  const skillsTokens = input.pinnedSkills.reduce(
    (sum, s) => sum + 45 + roughTokens(s.name) + roughTokens(s.path ?? ""),
    0,
  );
  let toolTokens = 0;
  let messageTokens = 0;
  for (const b of input.blocks) {
    if (b.tool) {
      toolTokens +=
        roughTokens(b.tool.title ?? "") +
        roughTokens(b.tool.detail ?? "") +
        roughTokens(b.text ?? "");
    } else {
      messageTokens += roughTokens(b.text ?? "");
    }
  }

  const rawSum = systemBase + memoryTokens + skillsTokens + toolTokens + messageTokens;
  const scale =
    input.reportedTokens && input.reportedTokens > 0 && rawSum > 0
      ? input.reportedTokens / rawSum
      : 1;

  const categories: CrewContextCategory[] = [
    {
      key: "systemPrompt",
      label: "System & instructions",
      tokens: Math.round(systemBase * scale),
      colorVar: "var(--tm-accent)",
    },
    {
      key: "memoryFiles",
      label: "MEMORY.md",
      tokens: Math.round(memoryTokens * scale),
      colorVar: "#a855f7",
    },
    {
      key: "skills",
      label: "Pinned skills",
      tokens: Math.round(skillsTokens * scale),
      colorVar: "#14b8a6",
    },
    {
      key: "toolResults",
      label: "Tool outputs",
      tokens: Math.round(toolTokens * scale),
      colorVar: "#f59e0b",
    },
    {
      key: "messages",
      label: "Conversation",
      tokens: Math.round(messageTokens * scale),
      colorVar: "#3b82f6",
    },
  ];

  const totalEstimated = categories.reduce((sum, c) => sum + c.tokens, 0);
  return { categories, totalEstimated };
}
