export const ONBOARDING_STEP_IDS = [
  "welcome",
  "providers",
  "project",
  "theme",
  "tour",
  "done",
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];

export const ONBOARDING_STORAGE_KEY = "vibegrid:onboarding:v1";

export type OnboardingGateInput = {
  hydrated: boolean;
  projectCount: number;
  completed: boolean;
};

/** `pending` means the gate cannot decide yet; the overlay stays unmounted so a
 * slow-hydrating install never flashes onboarding at a returning user. */
export function resolveOnboardingGate({
  hydrated,
  projectCount,
  completed,
}: OnboardingGateInput): "pending" | "show" | "hidden" {
  if (!hydrated) return "pending";
  if (completed || projectCount > 0) return "hidden";
  return "show";
}

export function loadOnboardingCompleted(): boolean {
  try {
    const raw = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (raw == null) return false;
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { completed?: unknown }).completed === true
    );
  } catch {
    return false;
  }
}

export function completeOnboarding() {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ completed: true }));
  } catch {
    // private mode / quota
  }
}

export function nextOnboardingStep(step: OnboardingStepId): OnboardingStepId {
  const index = ONBOARDING_STEP_IDS.indexOf(step);
  return ONBOARDING_STEP_IDS[Math.min(index + 1, ONBOARDING_STEP_IDS.length - 1)];
}

export function previousOnboardingStep(step: OnboardingStepId): OnboardingStepId {
  const index = ONBOARDING_STEP_IDS.indexOf(step);
  return ONBOARDING_STEP_IDS[Math.max(index - 1, 0)];
}
