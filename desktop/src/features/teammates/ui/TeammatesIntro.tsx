import { useEffect, useMemo, useState } from "react";
import "../styles/teammates.css";
import { AnnouncementSheet } from "../../../app/announcements/AnnouncementSheet";
import { Mascot } from "../kit/Mascot";
import { useReducedMotion } from "../kit/useReducedMotion";
import {
  ONBOARDING_GOALS,
  recommendStarterCrew,
  type OnboardingGoalId,
  type StarterCrewRecommendation,
} from "../model/onboardingPresets";
import type { TeammateProfile } from "../model/types";

export type IntroSlot = {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly delayMs: number;
  readonly center: boolean;
};

export function introRingPositions(radius = 80): readonly IntroSlot[] {
  const slots: IntroSlot[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (-90 + i * 60) * (Math.PI / 180);
    slots.push({
      key: `outer-${i}`,
      x: Math.round(Math.cos(angle) * radius * 100) / 100,
      y: Math.round(Math.sin(angle) * radius * 100) / 100,
      delayMs: i * 130,
      center: false,
    });
  }
  slots.push({ key: "lead", x: 0, y: 0, delayMs: 0, center: true });
  return slots;
}

const RING_COLORS = ["#2fb36b", "#8b5cf6", "#e5484d", "#d9a400", "#1a80fa", "#ff6b0d"] as const;
const RING_SHAPES = ["clover", "square", "hexagon", "star", "drop", "heart"] as const;

export function TeammatesIntro({
  main,
  specialists,
  detectedFolders = [],
  onClose,
  onCreate,
}: {
  readonly main?: TeammateProfile;
  readonly specialists: readonly TeammateProfile[];
  readonly detectedFolders?: readonly string[];
  readonly onClose: () => void;
  readonly onCreate: (payload?: {
    readonly recommendation: StarterCrewRecommendation;
    readonly preferredProvider: "codex" | "claude" | "local";
  }) => void;
}) {
  const reduced = useReducedMotion();
  const [happy, setHappy] = useState(reduced);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [goals, setGoals] = useState<OnboardingGoalId[]>(["ship-features", "review-prs"]);
  const [preferredProvider, setPreferredProvider] = useState<"codex" | "claude" | "local">("claude");

  useEffect(() => {
    if (reduced) {
      setHappy(true);
      return;
    }
    const timer = setTimeout(() => setHappy(true), 1800);
    return () => clearTimeout(timer);
  }, [reduced]);

  const slots = useMemo(() => introRingPositions(80), []);
  const ringProfiles = specialists.slice(0, 6);
  const recommendation = useMemo(
    () => recommendStarterCrew({ detectedFolders, goals }),
    [detectedFolders, goals],
  );

  const toggleGoal = (id: OnboardingGoalId) => {
    setGoals((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
    );
  };

  const stepTitle =
    step === 1
      ? "Meet Crew · Step 1 of 3"
      : step === 2
        ? "Choose your engine · Step 2 of 3"
        : "Your starter Crew · Step 3 of 3";

  const stepDescription =
    step === 1
      ? "Persistent teammates with their own roles, memory and workspaces. Pick what you want Crew to help with first."
      : step === 2
        ? "Pick your default model runtime. You can override models and backup failovers per teammate anytime."
        : "Lead coordinates these specialists in parallel worktrees while risky commands always ask for your approval.";

  return (
    <div className="tm" data-crew-onboarding-step={step}>
      <AnnouncementSheet
        presentation="feature"
        title={stepTitle}
        description={stepDescription}
        hero={
          <div className="tm-intro-ring" aria-hidden>
            {slots.map((slot, index) => {
              const profile = slot.center
                ? undefined
                : ringProfiles[(index % Math.max(1, ringProfiles.length)) || 0];
              const shape = slot.center
                ? "vibegrid"
                : profile?.mascot.shape ?? RING_SHAPES[index % 6]!;
              const color = slot.center
                ? main?.mascot.color ?? "#2b2a30"
                : profile?.mascot.color ?? RING_COLORS[index % 6]!;
              return (
                <div
                  key={slot.key}
                  style={{
                    position: "absolute",
                    left: "calc(50% + " + slot.x + "px)",
                    top: "calc(50% + " + slot.y + "px)",
                    marginLeft: -31,
                    marginTop: -31,
                  }}
                >
                  <div
                    className="tm-intro-ring__mascot"
                    style={{
                      position: "relative",
                      left: 0,
                      top: 0,
                      margin: 0,
                      animationDelay: `${slot.delayMs}ms`,
                    }}
                  >
                    <Mascot
                      shape={slot.center && main ? main.mascot.shape : shape}
                      color={color}
                      main={slot.center || undefined}
                      kind={slot.center ? "main" : "specialist"}
                      size={slot.center ? 64 : 54}
                      mood={slot.center ? (happy ? "happy" : "idle") : "idle"}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        }
        details={
          <div className="mt-1 flex flex-col gap-2.5 text-[12.5px] text-content-muted">
            {step === 1 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Starter goals">
                {ONBOARDING_GOALS.map((g) => {
                  const active = goals.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleGoal(g.id)}
                      className={`rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
                        active
                          ? "border-[var(--tm-accent-text)] bg-[var(--tm-accent-soft)] text-content"
                          : "border-[var(--tm-border)] bg-content/[0.03] text-content-muted hover:text-content"
                      }`}
                    >
                      {g.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {step === 2 ? (
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "claude", label: "Claude", sub: "Anthropic CLI" },
                    { id: "codex", label: "Codex", sub: "OpenAI CLI" },
                    { id: "local", label: "Local", sub: "Ollama / LM Studio" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={preferredProvider === opt.id}
                    onClick={() => setPreferredProvider(opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                      preferredProvider === opt.id
                        ? "border-[var(--tm-accent-text)] bg-[var(--tm-accent-soft)] text-content"
                        : "border-[var(--tm-border)] bg-content/[0.03] text-content-muted"
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-content">{opt.label}</div>
                    <div className="text-[10.5px] text-content-muted">{opt.sub}</div>
                  </button>
                ))}
              </div>
            ) : null}

            {step === 3 ? (
              <div className="rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
                <div className="text-[11.5px] font-semibold text-content">
                  Recommended squad ({preferredProvider})
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {recommendation.teammates.map((name) => (
                    <span key={name} className="tm-chip">
                      {name}
                    </span>
                  ))}
                </div>
                <p className="m-0 mt-2 text-[11.5px] text-content-muted">
                  Suggested watch: {recommendation.watchSuggestion}
                </p>
              </div>
            ) : null}

            <div className="flex items-center justify-between text-[11px] text-content-muted">
              <span>Step {step} of 3</span>
              {step > 1 ? (
                <button
                  type="button"
                  className="underline hover:text-content"
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                >
                  Back
                </button>
              ) : null}
            </div>
          </div>
        }
        dismissLabel="Skip setup"
        confirmLabel={step < 3 ? "Continue" : "Launch starter crew"}
        onDismiss={onClose}
        onConfirm={() => {
          if (step < 3) {
            setStep((s) => (s === 1 ? 2 : 3));
            return;
          }
          onClose();
          onCreate({ recommendation, preferredProvider });
        }}
      />
    </div>
  );
}
