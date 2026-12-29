import { selectTheme } from "../../features/settings/model/selectTheme";
import { useEffect, useState } from "react";
import { Modal } from "../../shared/ui/Modal";
import {
  applyThemeTint,
  loadThemePreference,
  saveThemeHue,
  saveThemeSaturation,
} from "../../features/settings/model/appearance";
import {
  probeProviderAuthStatus,
  supportsAuthStatus,
  type ProviderAuthState,
} from "../../features/providers/model/providerAuthStatus";
import type { HarnessId } from "../../features/sessions/model/session";
import {
  nextOnboardingStep,
  previousOnboardingStep,
  ONBOARDING_STEP_IDS,
  type OnboardingStepId,
} from "./model/onboarding";

type Props = {
  suspended?: boolean;
  onProviders?: () => void;
  projectCount: number;
  onAddProject: () => void;
  onStartTour: () => void;
  onClose: () => void;
};

const STEP_COPY: Record<OnboardingStepId, { title: string; body: string }> = {
  welcome: {
    title: "Welcome to VibeGrid",
    body: "Run agents side by side. Review their changes and test your work in the built-in browser.",
  },
  providers: {
    title: "Connect a provider",
    body: "VibeGrid drives the provider CLIs already on your machine. Sign in once and every project can use them.",
  },
  project: {
    title: "Open a project",
    body: "Pick any folder. Each project keeps its own chats, changes and terminals, and you can add more from the rail at any time.",
  },
  theme: {
    title: "Make it yours",
    body: "Choose a theme and an optional accent. You can change both in Appearance.",
  },
  tour: {
    title: "A quick tour",
    body: "Four spots explain the project rail, the composer, the changes view and the built-in browser.",
  },
  done: {
    title: "You're all set",
    body: "Open a project and start a session. Settings holds appearance, providers, keybindings and everything else.",
  },
};

const STATUS_PROVIDERS: { id: HarnessId; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
];

const STATUS_LABEL: Record<ProviderAuthState, string> = {
  authenticated: "Signed in",
  unauthenticated: "Signed out",
  unknown: "Check in Settings",
};

const THEME_SEEDS: { id: string; label: string; hue: number; saturation: number }[] = [
  { id: "slate", label: "Slate", hue: 240, saturation: 0 },
  { id: "violet", label: "Violet", hue: 265, saturation: 60 },
  { id: "teal", label: "Teal", hue: 190, saturation: 55 },
  { id: "amber", label: "Amber", hue: 35, saturation: 65 },
  { id: "rose", label: "Rose", hue: 345, saturation: 55 },
];

function primaryLabel(step: OnboardingStepId): string {
  if (step === "done") return "Finish";
  return "Continue";
}

export function OnboardingDialog({
  suspended,
  onProviders,
  projectCount,
  onAddProject,
  onStartTour,
  onClose,
}: Props) {
  const [step, setStep] = useState<OnboardingStepId>("welcome");
  const [theme, setTheme] = useState(loadThemePreference);
  const [seed, setSeed] = useState<string | null>(null);
  const [auth, setAuth] = useState<Partial<Record<HarnessId, ProviderAuthState>>>({});

  useEffect(() => {
    if (suspended) return;
    let alive = true;
    void (async () => {
      const entries = await Promise.all(
        STATUS_PROVIDERS.filter((provider) =>
          supportsAuthStatus(provider.id),
        ).map(
          async (provider) =>
            [provider.id, await probeProviderAuthStatus(provider.id)] as const,
        ),
      );
      if (!alive) return;
      const next: Partial<Record<HarnessId, ProviderAuthState>> = {};
      for (const [id, state] of entries) {
        if (state) next[id] = state;
      }
      if (Object.keys(next).length > 0) setAuth(next);
    })();
    return () => {
      alive = false;
    };
  }, [suspended]);

  if (suspended) return null;

  const index = ONBOARDING_STEP_IDS.indexOf(step);
  const copy = STEP_COPY[step];

  const pickSeed = (next: (typeof THEME_SEEDS)[number]) => {
    const applied = applyThemeTint(next.hue, next.saturation);
    saveThemeHue(applied.hue);
    saveThemeSaturation(applied.saturation);
    setSeed(next.id);
  };

  const primary = () => {
    if (step === "done") {
      onClose();
      return;
    }
    setStep(nextOnboardingStep(step));
  };

  if (step === "welcome") {
    return (
      <Modal
        title={copy.title}
        size="lg"
        fitViewport
        minimalHeader
        hideClose
        onClose={onClose}
      >
        <div className="stitch-intro" data-onboarding-step={step}>
          <p>{copy.title}</p>
          <h3>What will you <em>build?</em></h3>
          <img src="/stitch.webp" alt="" draggable={false} />
          <p>{copy.body}</p>
          <div className="stitch-actions">
            <button type="button" onClick={primary}>Get started</button>
            <button type="button" onClick={onClose}>Skip setup</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      onClose={onClose}
      title="Getting started with VibeGrid"
      size="sm"
      minimalHeader
    >
      <div
        key={step}
        data-onboarding-step={step}
        className="flex flex-col px-5 py-5 text-left"
      >
        <p className="text-[11px] font-medium uppercase tracking-wide text-content-muted">
          Step {index + 1} of {ONBOARDING_STEP_IDS.length}
        </p>
        <h3 className="mt-1 text-[15px] font-semibold tracking-tight text-content">
          {copy.title}
        </h3>
        <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
          {copy.body}
        </p>

        {step === "providers" ? (
          <ul className="mt-3 flex flex-col gap-1.5">
            {STATUS_PROVIDERS.map((provider) => (
              <li
                key={provider.id}
                className="flex items-center justify-between rounded-md border border-stroke/60 px-2.5 py-1.5 text-[12px]"
              >
                <span className="text-content">{provider.label}</span>
                <span className="text-content/45">
                  {auth[provider.id] ? STATUS_LABEL[auth[provider.id]!] : "Sign in from Settings"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {step === "providers" && onProviders && (
          <button type="button" onClick={onProviders} className="mt-3 self-start rounded-lg bg-content/8 px-3 py-2 text-sm hover:bg-content/12">
            Manage providers →
          </button>
        )}
        {step === "project" ? (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onAddProject}
              className="h-8 rounded-md bg-content/8 px-3 text-[12px] font-medium text-content hover:bg-content/12"
            >
              Add project
            </button>
            <span className="text-[12px] text-content/45">
              {projectCount === 0
                ? "No projects yet."
                : `${projectCount} project${projectCount === 1 ? "" : "s"} ready.`}
            </span>
          </div>
        ) : null}

        {step === "theme" ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <div className="mb-2 grid w-full grid-cols-4 gap-2">
              {(["system", "light", "dark", "glass"] as const).map((mode) => (
                <button key={mode} type="button" aria-pressed={theme === mode}
                  className="rounded-lg border border-stroke p-1 text-xs capitalize hover:bg-content/5 aria-pressed:border-content"
                  onClick={() => { selectTheme(mode); setTheme(mode); }}>
                  <span aria-hidden className="theme-mini" data-preview={mode}><span /></span>
                  {mode}
                </button>
              ))}
            </div>
            {THEME_SEEDS.map((option) => (
              <button
                key={option.id}
                type="button"
                data-theme-seed={option.id}
                data-selected={seed === option.id || undefined}
                onClick={() => pickSeed(option)}
                className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] ${
                  seed === option.id
                    ? "border-content/30 bg-content/8 text-content"
                    : "border-stroke/60 text-content/70 hover:bg-content/5"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="size-2.5 rounded-full"
                  style={{
                    backgroundColor: `hsl(${option.hue} ${option.saturation}% 55%)`,
                  }}
                />
                {option.label}
              </button>
            ))}
          </div>
        ) : null}

        {step === "tour" ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={onStartTour}
              className="h-8 rounded-md bg-content/8 px-3 text-[12px] font-medium text-content hover:bg-content/12"
            >
              Show me around
            </button>
          </div>
        ) : null}

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md px-2 text-[12px] text-content-muted hover:bg-content/5 hover:text-content"
          >
            Skip
          </button>
          <div className="flex-1" />
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setStep(previousOnboardingStep(step))}
            className="h-8 rounded-md bg-content/8 px-3 text-[12px] font-medium text-content hover:bg-content/12 disabled:cursor-default disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={primary}
            className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground hover:brightness-110"
          >
            {primaryLabel(step)}
          </button>
        </div>
      </div>
    </Modal>
  );
}
