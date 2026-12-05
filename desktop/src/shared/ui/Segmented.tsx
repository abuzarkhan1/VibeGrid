import type { CSSProperties } from "react";

/**
 * The house segmented control: a radiogroup of mutually exclusive pills.
 * Extracted from the settings page so every surface renders the same
 * behavior — `bg-selection` for the selected fill (the token the theme file
 * prefers for selected surfaces), a visible accent focus ring per option,
 * and horizontal scrolling when the options outgrow a narrow row.
 *
 * `fitContent` sizes columns to their labels (`max-content`) instead of the
 * default equal columns (`repeat(n, minmax(0, 1fr))`). Settings keeps the
 * equal-column look; narrow toolbars (where the longest label would clip
 * mid-text) opt in and scroll as one unit instead.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  optionIdPrefix,
  fitContent = false,
  className = "",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  optionIdPrefix?: string;
  fitContent?: boolean;
  className?: string;
}) {
  const style: CSSProperties = fitContent
    ? { gridTemplateColumns: `repeat(${options.length}, max-content)` }
    : {
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`inline-grid max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-md bg-surface p-[3px] text-[12px] ${className}`}
      style={style}
    >
      {options.map((option) => (
        <button
          id={
            optionIdPrefix
              ? `${optionIdPrefix}-${option.value.toLowerCase()}`
              : undefined
          }
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-w-0 whitespace-nowrap rounded-sm px-2.5 py-1 font-medium focus-visible:outline-2 focus-visible:outline-ring ${
            value === option.value
              ? "bg-content/[.045] text-content shadow-raised"
              : "text-content-muted hover:text-content"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
