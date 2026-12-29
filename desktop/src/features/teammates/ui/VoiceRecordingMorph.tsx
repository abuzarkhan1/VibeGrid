import "../styles/teammates.css";

export type VoiceRecordingPhase = "idle" | "recording" | "transcribing";

export function VoiceRecordingMorph({
  phase,
  level = 0.4,
  elapsedSec = 0,
  onStart,
  onStop,
}: {
  readonly phase: VoiceRecordingPhase;
  readonly level?: number;
  readonly elapsedSec?: number;
  readonly onStart: () => void;
  readonly onStop: () => void;
}) {
  if (phase === "idle") {
    return (
      <button
        type="button"
        className="tm-btn tm-btn--sm tm-btn--ghost"
        title="Hold or click to dictate"
        aria-label="Start voice dictation"
        data-voice-morph="idle"
        onClick={onStart}
      >
        Mic
      </button>
    );
  }
  const bars = [0.45, 0.9, 0.65, 1, 0.55];
  return (
    <button
      type="button"
      onClick={onStop}
      data-voice-morph={phase}
      className="tm inline-flex items-center gap-2 rounded-full border border-[var(--tm-accent-text)] bg-[var(--tm-accent-soft)] px-3 py-1 text-[11.5px] font-medium text-content"
      aria-label={
        phase === "recording" ? "Stop recording" : "Transcribing audio"
      }
    >
      <span className="flex items-end gap-0.5" aria-hidden>
        {bars.map((mult, idx) => (
          <span
            key={idx}
            className="w-0.5 rounded-full bg-[var(--tm-accent-text)] transition-all"
            style={{
              height: `${Math.max(4, Math.round((phase === "recording" ? level : 0.35) * mult * 14))}px`,
            }}
          />
        ))}
      </span>
      <span className="tabular-nums">
        {phase === "recording"
          ? `Listening ${elapsedSec}s · Stop`
          : "Transcribing…"}
      </span>
    </button>
  );
}
