export const SCREENSHOT_RECENT_WINDOW_MS = 60_000;

export type InteractionKind = "composer" | "send" | "screenshot";

type Interaction = { atMs: number; kind: InteractionKind };

const interactions = new Map<string, Interaction>();
let lastScreenshot: { sessionId: string; atMs: number } | null = null;

export function touchSessionInteraction(
  sessionId: string,
  kind: InteractionKind,
  nowMs: number = Date.now(),
): void {
  const existing = interactions.get(sessionId);
  if (existing?.kind === "send" && kind === "composer") return;
  interactions.set(sessionId, { atMs: nowMs, kind });
  if (kind === "screenshot") {
    lastScreenshot = { sessionId, atMs: nowMs };
  }
}

export function forgetSessionInteraction(sessionId: string): void {
  interactions.delete(sessionId);
  if (lastScreenshot?.sessionId === sessionId) lastScreenshot = null;
}

export function peekSessionInteraction(
  sessionId: string,
): Interaction | null {
  return interactions.get(sessionId) ?? null;
}

export type ScreenshotTarget =
  | { target: "session"; sessionId: string; reason: InteractionKind }
  | { target: "fresh" };

export function resolveScreenshotTarget(
  nowMs: number,
  recentWindowMs: number = SCREENSHOT_RECENT_WINDOW_MS,
): ScreenshotTarget {
  const cutoff = nowMs - recentWindowMs;
  const lastSnap =
    lastScreenshot && lastScreenshot.atMs >= cutoff ? lastScreenshot : null;

  let best: (Interaction & { sessionId: string }) | null = null;
  for (const [sessionId, interaction] of interactions) {
    if (interaction.atMs < cutoff) continue;
    if (!best || interaction.atMs > best.atMs) {
      best = { ...interaction, sessionId };
    }
  }

  if (best) {
    return { target: "session", sessionId: best.sessionId, reason: best.kind };
  }
  if (lastSnap) {
    return {
      target: "session",
      sessionId: lastSnap.sessionId,
      reason: "screenshot",
    };
  }
  return { target: "fresh" };
}

export function resetScreenshotRouting(): void {
  interactions.clear();
  lastScreenshot = null;
}
