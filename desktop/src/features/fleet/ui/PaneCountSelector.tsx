import { MAX_FLEET_PANES } from "../model/fleetTypes";

/** Shared 1-16 pane-count picker for the Agents launch page. */
export const PANE_COUNT_MIN = 1;

export function PaneCountSelector({
  count,
  onCountChange,
  disabled = false,
}: {
  count: number;
  onCountChange: (count: number) => void;
  disabled?: boolean;
}) {
  const counts = Array.from(
    { length: MAX_FLEET_PANES - PANE_COUNT_MIN + 1 },
    (_, index) => PANE_COUNT_MIN + index,
  );
  return (
    <div
      role="radiogroup"
      aria-label="Number of panes"
      className="grid w-full max-w-[420px] grid-cols-8 gap-1"
    >
      {counts.map((value) => {
        const selected = value === count;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onCountChange(value)}
            className={`flex h-8 items-center justify-center rounded-md border text-[13px] font-medium transition-colors ${
              selected
                ? "border-transparent bg-content text-background-base"
                : "border-stroke text-content/60 hover:bg-content/10 hover:text-content"
            } ${disabled ? "pointer-events-none opacity-50" : ""}`}
          >
            {value}
          </button>
        );
      })}
    </div>
  );
}
