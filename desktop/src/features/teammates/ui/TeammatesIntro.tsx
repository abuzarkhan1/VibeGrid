import { useEffect, useMemo, useState, useRef } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { starterInputs, type StarterResult } from "../model/starterCrew";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { openTeammateUi } from "../model/teammateUiBus";
import { useStarterEngines } from "./useStarterEngines";
import "../styles/crewSetup.css";
import { Mascot } from "../kit/Mascot";
import { useReducedMotion } from "../kit/useReducedMotion";
import {
  ONBOARDING_GOALS,
  recommendStarterCrew,
  type OnboardingGoalId,
} from "../model/onboardingPresets";
import type {
  CreateTeammateInput,
  TeammateProfile,
  TeammateAutonomy,
} from "../model/types";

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

const RING_COLORS = [
  "#2fb36b",
  "#8b5cf6",
  "#e5484d",
  "#d9a400",
  "#1a80fa",
  "#ff6b0d",
] as const;
const RING_SHAPES = [
  "clover",
  "square",
  "hexagon",
  "star",
  "drop",
  "heart",
] as const;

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
  readonly onCreate: (
    inputs: readonly CreateTeammateInput[],
  ) => Promise<StarterResult[]>;
}) {
  const reduced = useReducedMotion();
  const [happy, setHappy] = useState(reduced);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [goals, setGoals] = useState<OnboardingGoalId[]>([
    "ship-features",
    "review-prs",
  ]);
  const [preferredProvider, setPreferredProvider] = useState<
    "codex" | "claude" | "local"
  >("claude");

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

  const projects = [...new Set(detectedFolders.filter(Boolean))];
  const [project, setProject] = useState(projects[0] ?? "");
  const [autonomy, setAutonomy] = useState<TeammateAutonomy>("ask");
  const [model, setModel] = useState("");
  const [results, setResults] = useState<StarterResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState("");
  const [recipient, setRecipient] = useState("");
  const [error, setError] = useState("");
  const title = [
    "Meet Crew",
    "Choose an engine",
    "Review your crew",
    "Your crew is ready",
  ][step - 1]!;
  const engines = useStarterEngines(step === 2 || step === 3, project);
  const local = model
    ? engines.choices.find((item) => item.id === model)
    : engines.choices[0];
  const status =
    preferredProvider === "local"
      ? undefined
      : engines.statuses[preferredProvider];
  const blocked =
    preferredProvider === "local"
      ? !local
      : status === "CLI missing" || status === "Sign in required";
  const failed = results.filter((item) => item.error);
  const roster = [...(main ? [main] : []), ...specialists].filter(
    (item) =>
      recommendation.teammates.includes(item.name) && item.status !== "paused",
  );
  const target = roster.find((item) => item.id === recipient);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const advance = async () => {
    if (busy) return;
    setError("");
    if (step === 1) return setStep(2);
    if (step === 2 && !blocked) return setStep(3);
    if (step === 3 && blocked && !failed.length) return;
    setBusy(true);
    try {
      if (step === 4) {
        const bridge = getTeammateTurnBridge();
        if (!target || !bridge)
          throw new Error(
            "Choose an available teammate or open Crew to try again.",
          );
        const session = await bridge.ensureSession(target);
        const accepted = await bridge.submit(session.id, task.trim());
        if (accepted === false)
          throw new Error(
            "The request was declined. Your draft is still here.",
          );
        onClose();
        openTeammateUi(target.id);
        return;
      }
      const engine =
        preferredProvider === "local"
          ? local && { harness: local.harness, model: local.id }
          : { harness: preferredProvider };
      if (!engine && !failed.length)
        throw new Error("Choose a connected local model.");
      const inputs = failed.length
        ? failed.map((row) => row.input)
        : starterInputs(
            {
              names: recommendation.teammates,
              project,
              autonomy,
              engine: engine!,
            },
            specialists.map((item) => item.name),
          );
      const created = await onCreate(inputs);
      const next = [...results.filter((row) => !row.error), ...created];
      setResults(next);
      if (!next.some((item) => item.error)) {
        setRecipient(preferredProvider === "local" ? "" : (main?.id ?? ""));
        setStep(4);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-crew-onboarding-step={step}>
      <Modal
        title={title}
        size="md"
        fitViewport
        minimalHeader
        className="tm tm-setup"
        onClose={() => {
          if (!busy) onClose();
        }}
      >
        {step === 1 && (
          <div className="tm-intro-ring" aria-hidden>
            {slots.map((slot, index) => {
              const profile = slot.center
                ? undefined
                : ringProfiles[index % Math.max(1, ringProfiles.length) || 0];
              const shape = slot.center
                ? "vibegrid"
                : (profile?.mascot.shape ?? RING_SHAPES[index % 6]!);
              const color = slot.center
                ? (main?.mascot.color ?? "#2b2a30")
                : (profile?.mascot.color ?? RING_COLORS[index % 6]!);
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
        )}
        <div className="tm-setup__body">
          {step < 4 && (
            <div className="text-[12px] text-content-muted">
              Step {step} of 3
            </div>
          )}
          <h3
            ref={heading}
            tabIndex={-1}
            className="m-0 text-[19px] font-semibold outline-none"
          >
            {title}
          </h3>
          {step === 1 && (
            <p>
              Choose what you want to work on. Crew will suggest teammates for
              those goals.
            </p>
          )}
          <div key={step} className="tm-setup__step">
            {step === 1 ? (
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Starter goals"
              >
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
              <>
                <p>
                  New teammates will use this engine. Existing teammates keep
                  their settings.
                </p>
                <div className="tm-setup__engines">
                  {(
                    [
                      { id: "claude", label: "Claude", sub: "Anthropic CLI" },
                      { id: "codex", label: "Codex", sub: "OpenAI CLI" },
                      {
                        id: "local",
                        label: "Local",
                        sub: "Ollama / LM Studio",
                      },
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
                      <div className="text-[12px] font-semibold text-content">
                        {opt.label}
                      </div>
                      <div className="text-[12px] text-content-muted">
                        {opt.sub}
                      </div>
                      <div className="mt-1 text-[12px]">
                        {opt.id === "local"
                          ? engines.choices.length + " available"
                          : engines.statuses[opt.id]}
                      </div>
                    </button>
                  ))}
                </div>
                {preferredProvider === "local" &&
                  (engines.choices.length ? (
                    <label>
                      Configured local model
                      <select
                        value={local?.id ?? ""}
                        onChange={(e) => setModel(e.target.value)}
                      >
                        {!local && <option value="">Select a model</option>}
                        {engines.choices.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} · {item.harness}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p role="status">
                      {engines.detected
                        ? "Local server detected. Configure the same Ollama or LM Studio model in an installed agent such as OpenCode, then refresh its catalog."
                        : "Start Ollama or LM Studio with a model configured in your agent, then rescan."}
                    </p>
                  ))}
                {status === "CLI missing" || status === "Sign in required" ? (
                  <p>
                    Open Settings → Providers to install or sign in, then
                    rescan.
                  </p>
                ) : null}
                <button
                  type="button"
                  className="tm-btn self-start"
                  onClick={engines.rescan}
                >
                  Rescan
                </button>
              </>
            ) : null}
            {step === 3 && !results.length && (
              <>
                <p>
                  Lead coordinates your team. Only new specialists get the
                  settings below.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {recommendation.teammates.map((name) => (
                    <span key={name} className="tm-chip">
                      {name}
                      {name === "Lead" ||
                      specialists.some(
                        (p) => p.name.toLowerCase() === name.toLowerCase(),
                      )
                        ? " · existing"
                        : ""}
                    </span>
                  ))}
                </div>
                <p>
                  Engine ·{" "}
                  {preferredProvider === "local"
                    ? local?.name
                    : preferredProvider}{" "}
                  {status ? " · " + status : ""}
                </p>
                <label>
                  Project access
                  <select
                    value={project}
                    onChange={(e) => setProject(e.target.value)}
                  >
                    {projects.map((path) => (
                      <option key={path} value={path}>
                        {path}
                      </option>
                    ))}
                    <option value="">All projects</option>
                  </select>
                </label>
                <label>
                  Starting assigned work
                  <select
                    value={autonomy}
                    onChange={(e) =>
                      setAutonomy(e.target.value as TeammateAutonomy)
                    }
                  >
                    <option value="ask">Ask first</option>
                    <option value="auto">Auto-start</option>
                  </select>
                </label>
                <p>Suggested watch · {recommendation.watchSuggestion}</p>
                {blocked && (
                  <p role="alert">Go back to choose an available engine.</p>
                )}
              </>
            )}
            {!!results.length && (
              <div aria-live="polite">
                {results.map(({ input, error }) => (
                  <div key={input.requestId} className="py-1">
                    {input.name} · {error ? "Failed — " + error : "Created"}
                  </div>
                ))}
              </div>
            )}
            {step === 4 && (
              <>
                <label>
                  First task
                  <select
                    value={target?.id ?? ""}
                    onChange={(e) => setRecipient(e.target.value)}
                  >
                    <option value="">Choose a teammate</option>
                    {roster.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.chatModelSelection.harness}{" "}
                        {item.chatModelSelection.model}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "Review this repository",
                    "Find bugs",
                    "Plan a feature",
                    "Investigate performance",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="tm-btn tm-btn--sm"
                      onClick={() => setTask(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
                <textarea
                  className="tm-textarea"
                  aria-label="First task description"
                  rows={3}
                  placeholder="Describe your task…"
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                />
              </>
            )}
            {error && (
              <div role="alert" className="tm-banner">
                {error}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="tm-btn tm-btn--ghost"
              disabled={busy}
              onClick={onClose}
            >
              {step === 4 || failed.length ? "Open Crew" : "Skip setup"}
            </button>
            <div className="flex-1" />
            {step > 1 && step < 4 && !failed.length && (
              <button
                type="button"
                className="tm-btn"
                disabled={busy}
                onClick={() => setStep(step === 3 ? 2 : 1)}
              >
                Back
              </button>
            )}
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              disabled={
                busy ||
                (step === 4
                  ? !target || !task.trim()
                  : step > 1 && !failed.length && blocked)
              }
              onClick={() => void advance()}
            >
              {busy
                ? step === 4
                  ? "Sending…"
                  : "Creating…"
                : step < 3
                  ? "Continue"
                  : step === 4
                    ? "Send task"
                    : failed.length
                      ? "Retry failed"
                      : "Launch starter crew"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
