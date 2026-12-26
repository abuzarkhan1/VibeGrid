import { useEffect, useState } from "react";
import "../styles/teammates.css";
import {
  setSpeakingRate,
  stopSpeaking,
  subscribeSpeakingState,
  togglePauseSpeaking,
  type SpeakingState,
} from "../model/crewSpeech";

const RATES = [1, 1.25, 1.5, 2] as const;

export function SpeakingBar() {
  const [state, setState] = useState<SpeakingState>({
    speaking: false,
    paused: false,
    teammateId: null,
    label: "",
    rate: 1,
  });

  useEffect(() => subscribeSpeakingState(setState), []);

  if (!state.speaking) return null;

  return (
    <div
      className="tm fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--tm-border)] bg-surface/95 px-3.5 py-1.5 text-[12px] shadow-xl backdrop-blur-md"
      role="status"
      aria-label="Speech playback controls"
      data-crew-speaking-bar
    >
      <span className="size-2 animate-pulse rounded-full bg-[var(--tm-accent-text)]" />
      <span className="max-w-48 truncate font-medium text-content">{state.label}</span>
      <div className="flex items-center gap-0.5">
        {RATES.map((r) => (
          <button
            key={r}
            type="button"
            className={`rounded px-1.5 py-0.5 text-[10.5px] ${
              state.rate === r
                ? "bg-[var(--tm-accent-soft)] font-semibold text-content"
                : "text-content-muted hover:text-content"
            }`}
            onClick={() => setSpeakingRate(r)}
          >
            {r}x
          </button>
        ))}
      </div>
      <button
        type="button"
        className="tm-btn tm-btn--sm tm-btn--ghost"
        onClick={togglePauseSpeaking}
      >
        {state.paused ? "Resume" : "Pause"}
      </button>
      <button
        type="button"
        className="tm-btn tm-btn--sm tm-btn--ghost"
        onClick={stopSpeaking}
      >
        Stop
      </button>
    </div>
  );
}
