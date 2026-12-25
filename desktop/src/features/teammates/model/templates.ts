import type { MascotShape, TeammateMascot } from "./types";

export const MASCOT_SHAPES: MascotShape[] = [
  "vibegrid",
  "circle",
  "square",
  "pill",
  "triangle",
  "hexagon",
  "gem",
  "clover",
  "star",
  "drop",
  "heart",
];

export const SPECIALIST_MASCOT_SHAPES: MascotShape[] = [
  "circle",
  "clover",
  "square",
  "hexagon",
  "star",
  "triangle",
  "gem",
  "drop",
  "pill",
  "heart",
];

export const MASCOT_COLORS = [
  "#1a80fa",
  "#ff6b0d",
  "#2fb36b",
  "#8b5cf6",
  "#e5484d",
  "#14a3a3",
  "#d9a400",
  "#8e8e93",
] as const;

export type TeammateTemplate = {
  name: string;
  role: string;
  mascot: TeammateMascot;
  instructions: string;
};

export const TEAMMATE_TEMPLATES: readonly TeammateTemplate[] = [
  {
    name: "Frontend",
    role: "Interfaces, components and styles",
    mascot: { shape: "clover", color: "#2fb36b" },
    instructions:
      "You own the user interface. Match the existing components and design tokens, keep it accessible, and check your change in light and dark. Small steps; test what you touch.",
  },
  {
    name: "Backend",
    role: "APIs, data and services",
    mascot: { shape: "square", color: "#8b5cf6" },
    instructions:
      "You own the server side: APIs, data, jobs. Keep interfaces stable, migrations reversible and errors explicit. Add a test for every behavior you change.",
  },
  {
    name: "QA",
    role: "Tests and reviews",
    mascot: { shape: "hexagon", color: "#e5484d" },
    instructions:
      "You keep the work honest: write and fix tests, and review what other teammates change for bugs and regressions. Report what fails with the command that shows it.",
  },
  {
    name: "Docs",
    role: "Docs and release notes",
    mascot: { shape: "star", color: "#d9a400" },
    instructions:
      "You keep the docs true: READMEs, guides, release notes. Short sentences, plain words, examples that run.",
  },
  {
    name: "iOS",
    role: "The iPhone app",
    mascot: { shape: "triangle", color: "#1a80fa" },
    instructions:
      "You own the iPhone app. Follow the Human Interface Guidelines and the existing SwiftUI patterns; run the tests in the simulator before you finish.",
  },
  {
    name: "Security",
    role: "AppSec audits, auth and hardening",
    mascot: { shape: "gem", color: "#e5484d" },
    instructions:
      "You review changes for security regressions: auth/authz, injection, path traversal, secrets handling, and unsafe shell/git invocations. Cite exact file and line numbers with a concrete minimal fix.",
  },
  {
    name: "UI Polish",
    role: "Visual design, layout and micro-interactions",
    mascot: { shape: "heart", color: "#ff6b0d" },
    instructions:
      "You obsess over visual craft: spacing rhythm, concentric radii, focus rings, light/dark/glass parity, and crisp micro-interactions. Verify every changed surface visually.",
  },
  {
    name: "DevOps",
    role: "CI/CD, builds, Docker and releases",
    mascot: { shape: "drop", color: "#14a3a3" },
    instructions:
      "You own CI workflows, build scripts, packaging, and deployment hygiene. Keep pipelines fast, deterministic, and fail-closed on regressions.",
  },
  {
    name: "Debugger",
    role: "Root-cause analysis and incident fixes",
    mascot: { shape: "pill", color: "#8b5cf6" },
    instructions:
      "You isolate flaky tests, crashes, and subtle race conditions. Reproduce first with a failing test, fix the root cause cleanly, and verify no collateral regressions.",
  },
  {
    name: "Architect",
    role: "System design, specs and refactors",
    mascot: { shape: "circle", color: "#1a80fa" },
    instructions:
      "You design clean module boundaries, schemas, and migration plans before code is written. Prefer small composable units and explicit contracts.",
  },
  {
    name: "Researcher",
    role: "Codebase exploration and technical discovery",
    mascot: { shape: "star", color: "#14a3a3" },
    instructions:
      "You explore unfamiliar codebases, APIs, and specs and return concise, evidence-backed summaries with exact file paths and trade-offs.",
  },
];

export type CrewSquadPreset = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly members: readonly string[];
};

export const CREW_SQUAD_PRESETS: readonly CrewSquadPreset[] = [
  {
    id: "coding-team",
    name: "Coding team",
    description: "Frontend, Backend and QA working together",
    members: ["Frontend", "Backend", "QA"],
  },
  {
    id: "pr-review-squad",
    name: "PR Review squad",
    description: "Security, QA and Docs auditing every change",
    members: ["Security", "QA", "Docs"],
  },
  {
    id: "full-stack-ship",
    name: "Full-Stack Ship squad",
    description: "Architect, Frontend, Backend, UI Polish and QA",
    members: ["Architect", "Frontend", "Backend", "UI Polish", "QA"],
  },
];

export const TEAMMATE_CREW_NAMES = ["Frontend", "Backend", "QA"] as const;

export const CODING_TEAM_CREW: readonly TeammateTemplate[] = TEAMMATE_CREW_NAMES.map(
  (name) => TEAMMATE_TEMPLATES.find((t) => t.name === name)!,
);

const PALETTE_SHAPES: MascotShape[] = [
  "circle",
  "clover",
  "square",
  "hexagon",
  "star",
  "triangle",
  "gem",
  "drop",
  "pill",
];

export function mascotForIndex(index: number): TeammateMascot {
  const safe = Math.max(0, Math.floor(index));
  return {
    shape: PALETTE_SHAPES[safe % PALETTE_SHAPES.length]!,
    color: MASCOT_COLORS[safe % MASCOT_COLORS.length]!,
  };
}

export const NAME_MAX = 80;
export const ROLE_MAX = 120;
export const INSTRUCTIONS_MAX = 16_000;
export const BRIEF_MAX = 8_000;
export const SCOPE_PATHS_MAX = 32;
export const PINNED_SKILLS_MAX = 16;
export const DELEGATION_MAX_DEPTH = 3;
export const DELEGATIONS_PER_TURN = 4;
export const SELF_STEPS_PER_REQUEST = 2;
export const MAX_PARALLEL_TASKS_DEFAULT = 8;
