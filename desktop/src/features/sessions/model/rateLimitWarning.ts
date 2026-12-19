import type { RateLimitWarning } from "./session";

export function rateLimitWarningText(warning: RateLimitWarning): string {
  return warning.utilization == null
    ? "Approaching usage limit"
    : `${Math.round(warning.utilization)}% used`;
}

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
