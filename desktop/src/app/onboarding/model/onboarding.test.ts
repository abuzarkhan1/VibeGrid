// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  ONBOARDING_STEP_IDS,
  ONBOARDING_STORAGE_KEY,
  completeOnboarding,
  loadOnboardingCompleted,
  nextOnboardingStep,
  previousOnboardingStep,
  resolveOnboardingGate,
} from "./onboarding";

beforeEach(() => localStorage.clear());

describe("onboarding gate", () => {
  it("waits for hydration, then shows on a fresh install", () => {
    expect(
      resolveOnboardingGate({ hydrated: false, projectCount: 0, completed: false }),
    ).toBe("pending");
    expect(
      resolveOnboardingGate({ hydrated: true, projectCount: 0, completed: false }),
    ).toBe("show");
  });

  it("hides once completed or when projects already exist", () => {
    expect(
      resolveOnboardingGate({ hydrated: true, projectCount: 0, completed: true }),
    ).toBe("hidden");
    expect(
      resolveOnboardingGate({ hydrated: true, projectCount: 2, completed: false }),
    ).toBe("hidden");
  });

  it("completion survives a reload and corrupt storage reads as not completed", () => {
    expect(loadOnboardingCompleted()).toBe(false);
    completeOnboarding();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe(
      JSON.stringify({ completed: true }),
    );
    expect(loadOnboardingCompleted()).toBe(true);
    localStorage.setItem(ONBOARDING_STORAGE_KEY, "{not json");
    expect(loadOnboardingCompleted()).toBe(false);
  });
});

describe("onboarding steps", () => {
  it("keeps navigation inside the step list", () => {
    expect(ONBOARDING_STEP_IDS[0]).toBe("welcome");
    expect(ONBOARDING_STEP_IDS.at(-1)).toBe("done");
    expect(previousOnboardingStep("welcome")).toBe("welcome");
    expect(nextOnboardingStep("done")).toBe("done");
    expect(nextOnboardingStep("welcome")).toBe("providers");
    expect(previousOnboardingStep("providers")).toBe("welcome");
  });
});
