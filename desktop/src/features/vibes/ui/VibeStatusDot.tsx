import type { VibeStatus } from "../model/vibe";

/** The Mono's state circle: its color while working, accent when it needs you. */
export function VibeStatusDot({
  status,
  color,
  className,
  dotClassName = "size-2",
}: {
  status: VibeStatus;
  color: string;
  className?: string;
  dotClassName?: string;
}) {
  return (
    <span
      aria-hidden
      data-mono-status-dot
      className={`grid place-items-center ${className ?? "size-4 shrink-0"}`}
    >
      <span
        className={`rounded-full ${dotClassName} ${
          status === "working"
            ? "motion-safe:animate-pulse"
            : status === "needs-you"
              ? "bg-state-waiting"
              : "bg-content/30"
        }`}
        style={status === "working" ? { backgroundColor: color } : undefined}
      />
    </span>
  );
}