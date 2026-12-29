import {
  TEAMMATE_TEMPLATES,
  mascotForIndex,
  NAME_MAX,
  ROLE_MAX,
  INSTRUCTIONS_MAX,
} from "./templates";
import type { PinnedSkill } from "./types";

const roles = [
  ["Product Manager", "Define goals, tradeoffs and acceptance criteria."],
  [
    "Release Manager",
    "Plan releases, check readiness and flag rollback risks.",
  ],
  ["Designer", "Design accessible interfaces and consistent interactions."],
  ["UX Researcher", "Evaluate workflows and propose usability tests."],
  [
    "Product Analyst",
    "Analyze usage trends and investigate product questions.",
  ],
  ["Code Reviewer", "Inspect changes for correctness and missing tests."],
  ["Support Assistant", "Triage reports and help users resolve issues."],
  ["Project Coordinator", "Plan milestones and track owners and blockers."],
  [
    "Technical Writer",
    "Turn implementation details into accurate instructions.",
  ],
] as const;
export const creationTemplates = [
  ...TEAMMATE_TEMPLATES,
  ...roles.map(([name, instructions], i) => ({
    name,
    role: name,
    instructions,
    mascot: mascotForIndex(i),
  })),
];
export function parseDraft(raw: string, skills: readonly PinnedSkill[]) {
  const obj = JSON.parse(
    raw.trim().replace(/^\x60{3}(json)?\s*|\x60{3}$/gi, ""),
  );
  if (
    !obj ||
    ![obj.name, obj.role, obj.instructions].every(
      (x) => typeof x === "string" && x.trim(),
    )
  )
    throw new Error(
      "Incomplete suggestion. Try again or enter details manually.",
    );
  return {
    name: String(obj.name).trim().slice(0, NAME_MAX),
    role: String(obj.role).trim().slice(0, ROLE_MAX),
    instructions: String(obj.instructions).trim().slice(0, INSTRUCTIONS_MAX),
    template: creationTemplates.find((t) => t.name === obj.template),
    skills: skills
      .filter((s) => Array.isArray(obj.skills) && obj.skills.includes(s.name))
      .slice(0, 16),
  };
}
