import type { CSSProperties, ReactNode } from "react";

/**
 * The house segmented control: a radiogroup of mutually exclusive pills.
 * One tab stop per group. Arrow keys wrap, and Home/End reach either edge.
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
  preview,
  fitContent = false,
  className = "",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  optionIdPrefix?: string;
  preview?: (value: T) => ReactNode;
  fitContent?: boolean;
  className?: string;
}) {
  const selected = options.findIndex((option) => option.value === value);
  const style: CSSProperties = fitContent
    ? { gridTemplateColumns: `repeat(${options.length}, max-content)` }
    : {
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`segmented inline-grid max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-md bg-surface p-[3px] text-ui-sm ${className}`}
      style={style}
    >
      {options.map((option, index) => (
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
          tabIndex={index === Math.max(selected, 0) ? 0 : -1}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const count = options.length;
            let next: number;
            switch (event.key) {
              case "ArrowDown":
              case "ArrowRight":
                next = (index + 1) % count;
                break;
              case "ArrowUp":
              case "ArrowLeft":
                next = (index + count - 1) % count;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = count - 1;
                break;
              default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            const radios = event.currentTarget.parentElement
              ?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
            radios?.[next]?.focus();
            if (next !== selected) onChange(options[next].value);
          }}
          onClick={() => onChange(option.value)}
          className={`min-w-0 whitespace-nowrap rounded-sm px-2.5 py-1 font-medium focus-visible:outline-2 focus-visible:outline-ring ${
            value === option.value
              ? "bg-content/[.045] text-content shadow-raised"
              : "text-content-muted hover:text-content"
          }`}
        >
          {preview?.(option.value)}
          {option.label}
        </button>
      ))}
    </div>
  );
}
