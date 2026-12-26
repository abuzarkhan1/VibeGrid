export type OnboardingGoalId =
  | "ship-features"
  | "fix-bugs"
  | "review-prs"
  | "automate-watches"
  | "docs-release";

export type OnboardingGoalOption = {
  readonly id: OnboardingGoalId;
  readonly label: string;
  readonly detail: string;
};

export const ONBOARDING_GOALS: readonly OnboardingGoalOption[] = [
  { id: "ship-features", label: "Ship features faster", detail: "Frontend + Backend parallel builds" },
  { id: "fix-bugs", label: "Triage & fix bugs", detail: "QA repro + root-cause Debugger" },
  { id: "review-prs", label: "Review PRs automatically", detail: "Security & QA audits before merge" },
  { id: "automate-watches", label: "Watch repos & CI", detail: "Quiet background checks + alerts" },
  { id: "docs-release", label: "Keep docs & releases fresh", detail: "Changelogs, specs and API docs" },
];

export type StarterCrewRecommendation = {
  readonly teammates: readonly string[];
  readonly playbooks: readonly string[];
  readonly watchSuggestion: string;
};

export function recommendStarterCrew({
  detectedFolders,
  goals,
}: {
  readonly detectedFolders: readonly string[];
  readonly goals: readonly OnboardingGoalId[];
}): StarterCrewRecommendation {
  const mates = new Set<string>(["Lead"]);
  const playbooks = new Set<string>();
  const lower = detectedFolders.map((f) => f.toLowerCase()).join(" ");

  if (goals.includes("ship-features") || lower.includes("frontend") || lower.includes("web") || lower.includes("desktop")) {
    mates.add("Frontend");
    mates.add("Backend");
    playbooks.add("feature-ship");
  }
  if (goals.includes("fix-bugs") || goals.includes("review-prs")) {
    mates.add("QA");
    playbooks.add("bug-triage");
  }
  if (goals.includes("review-prs")) {
    mates.add("Security");
    playbooks.add("pr-review-squad");
  }
  if (goals.includes("docs-release")) {
    mates.add("Docs");
  }
  if (mates.size === 1) {
    mates.add("Frontend");
    mates.add("QA");
    playbooks.add("feature-ship");
  }

  return {
    teammates: [...mates],
    playbooks: [...playbooks],
    watchSuggestion: goals.includes("automate-watches")
      ? "Every 30m check failing CI checks or new PRs needing review"
      : "Morning standup summary in #crew at 09:30",
  };
}
