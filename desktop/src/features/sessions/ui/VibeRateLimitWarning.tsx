import { useState } from "react";
import type { Session } from "../model/session";
import { useShowRateLimitWarnings } from "../../settings/model/displayPrefs";
import { rateLimitWarningKey } from "../model/rateLimitWarning";
import { RateLimitWarningNotice } from "./RateLimitWarningNotice";

/**
 * The approaching-limit tip for a Vibe pane, which renders MonoComposer rather
 * than the Composer that owns this notice elsewhere. Mirrors the Composer's
 * rules: a reached limit wins, the setting can hide it, and a dismissal lasts
 * until the warning's episode key changes.
 */
export function MonoRateLimitWarning({ session }: { session: Session }) {
  const show = useShowRateLimitWarnings();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = rateLimitWarningKey(session.id, session.rateLimitWarning);
  if (
    session.usageLimit ||
    !session.rateLimitWarning ||
    !show ||
    key === dismissed
  ) {
    return null;
  }
  return (
    <RateLimitWarningNotice
      warning={session.rateLimitWarning}
      onDismiss={() => setDismissed(key)}
    />
  );
}