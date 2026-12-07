import type { ComponentProps } from "react";
import { MonoActivityTrail } from "../../sessions/ui/AgentTranscript";

/** A selected turn's trail, in the order it happened. */
export function VibeActivityView(
  trail: ComponentProps<typeof MonoActivityTrail>,
) {
  return (
    <>
      {trail.live ? (
        <p role="status" className="chat-activity-line">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--mono-color)]" />
          Working
        </p>
      ) : null}
      <div className="px-2 pb-2">
        <MonoActivityTrail {...trail} />
      </div>
    </>
  );
}
