import { useCallback, useEffect, useRef, useState } from "react";
import "../styles/teammates.css";

export function CrewHoldButton({
  label,
  holdingLabel = "Hold to confirm…",
  holdMs = 750,
  disabled = false,
  onConfirm,
  className = "",
}: {
  readonly label: string;
  readonly holdingLabel?: string;
  readonly holdMs?: number;
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
  readonly className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);
  const confirmedRef = useRef(false);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (disabled || timerRef.current !== null) return;
    confirmedRef.current = false;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      confirmedRef.current = true;
      setHolding(false);
      onConfirm();
    }, holdMs);
  }, [disabled, holdMs, onConfirm]);

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);

  return (
    <button
      type="button"
      disabled={disabled}
      className={`tm-btn tm-btn--sm tm-hold-btn ${holding ? "tm-hold-btn--active" : ""} ${className}`.trim()}
      style={{ ["--tm-hold-ms" as string]: `${holdMs}ms` }}
      aria-label={holding ? holdingLabel : `${label} (press and hold)`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        start();
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onBlur={cancel}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") cancel();
      }}
    >
      <span className="tm-hold-btn__fill" aria-hidden="true" />
      <span className="tm-hold-btn__label">
        {holding ? holdingLabel : label}
      </span>
    </button>
  );
}
