/**
 * OpenUsage-style quota pace: how far usage is from the elapsed share of a
 * rate-limit window, with a projected run-out when it is behind.
 */

export type UsagePaceStatus = "ahead" | "on-track" | "behind";

export type UsagePaceSummary = {
  status: UsagePaceStatus;
  expectedRemainingPercent: number;
  amountText: string | null;
  etaText: string | null;
};

export type UsagePaceInput = {
  nowMs?: number | undefined;
  remainingPercent: number;
  /** Unix ms timestamp when the window resets. */
  resetsAtMs?: number | null | undefined;
  windowDurationMins?: number | undefined;
};

/** A projection from the first minutes of a window says nothing useful. */
const MIN_PROJECTION_ELAPSED_FRACTION = 0.05;

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function compactDuration(deltaMs: number): string | null {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return null;
  const totalMinutes = Math.floor(deltaMs / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return "<1m";
}

function paceStatus(
  usedPercent: number,
  projectedUsedPercent: number,
): UsagePaceStatus {
  if (usedPercent >= 100) return "behind";
  if (usedPercent === 0 || projectedUsedPercent <= 80) return "ahead";
  if (projectedUsedPercent <= 100) return "on-track";
  return "behind";
}

function reserveOrDeficitText(deltaPercent: number): string | null {
  const rounded = Math.round(Math.abs(deltaPercent));
  if (rounded <= 0) return null;
  return deltaPercent > 0
    ? `${rounded}% in deficit`
    : `${rounded}% in reserve`;
}

export function deriveUsagePace(
  input: UsagePaceInput,
): UsagePaceSummary | null {
  if (input.resetsAtMs == null || input.windowDurationMins === undefined) {
    return null;
  }
  const resetMs = input.resetsAtMs;
  const durationMs = input.windowDurationMins * 60_000;
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(resetMs) || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }

  const periodStartMs = resetMs - durationMs;
  const elapsedMs = nowMs - periodStartMs;
  if (elapsedMs <= 0 || nowMs >= resetMs) return null;

  const usedPercent = clampPercent(100 - input.remainingPercent);
  const elapsedFraction = Math.max(
    elapsedMs / durationMs,
    MIN_PROJECTION_ELAPSED_FRACTION,
  );

  const expectedUsedPercent = clampPercent(elapsedFraction * 100);
  const expectedRemainingPercent = clampPercent(100 - expectedUsedPercent);
  const projectedUsedPercent = usedPercent === 0 ? 0 : usedPercent / elapsedFraction;
  const status = paceStatus(usedPercent, projectedUsedPercent);
  const amountText = reserveOrDeficitText(usedPercent - expectedUsedPercent);

  let etaText: string | null =
    status === "behind" ? null : "Lasts until reset";
  if (status === "behind") {
    const ratePercentPerMs = projectedUsedPercent / durationMs;
    const etaMs = ratePercentPerMs > 0 ? (100 - usedPercent) / ratePercentPerMs : 0;
    const remainingMs = resetMs - nowMs;
    const durationText =
      etaMs > 0 && etaMs < remainingMs ? compactDuration(etaMs) : null;
    etaText =
      usedPercent >= 100
        ? "Limit reached"
        : durationText
          ? `Runs out in ${durationText}`
          : null;
  }

  return { status, expectedRemainingPercent, amountText, etaText };
}
