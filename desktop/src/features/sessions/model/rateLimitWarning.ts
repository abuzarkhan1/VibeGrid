import type { RateLimitWarning } from "./session";

/** "91% used", or a plain warning when the provider gave no share. */
export function rateLimitWarningText(warning: RateLimitWarning): string {
  return warning.utilization == null
    ? "Approaching usage limit"
    : `${Math.round(warning.utilization)}% used`;
}

/**
 * Identity of one approaching-limit episode. A new session, reset window, or
 * rounded percent is a new episode and re-opens a dismissed bar.
 */
export function rateLimitWarningKey(
  sessionId: string | undefined,
  warning: RateLimitWarning | undefined,
): string | null {
  if (!warning) return null;
  return [
    sessionId ?? "",
    warning.resetsAt ?? "",
    warning.utilization == null ? "" : Math.round(warning.utilization),
  ].join("\u001f");
}
