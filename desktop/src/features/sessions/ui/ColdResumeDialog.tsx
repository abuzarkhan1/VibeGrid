import { Modal } from "../../../shared/ui/Modal";
import { formatTokens } from "../model/contextUsage";

export type ColdResumeChoice = "resume" | "compact" | "cancel";

function idleLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function ColdResumeDialog({
  idleMs,
  contextTokens,
  onClose,
}: {
  idleMs: number;
  contextTokens: number;
  onClose: (choice: ColdResumeChoice) => void;
}) {
  return (
    <Modal
      title="Resume with a cold cache?"
      size="sm"
      onClose={() => onClose("cancel")}
    >
      <div className="flex flex-col gap-4 p-4 text-[12px]">
        <p className="text-content/70">
          This chat has been idle for {idleLabel(idleMs)}. Sending now resends{" "}
          {formatTokens(contextTokens)} tokens of context, and the provider's
          prompt cache has expired.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onClose("cancel")}
            className="rounded-md px-3 py-1.5 text-content/60 hover:bg-content/8 hover:text-content active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onClose("resume")}
            className="rounded-md px-3 py-1.5 hover:bg-content/8 active:scale-[0.97]"
          >
            Resume with full context
          </button>
          <button
            type="button"
            onClick={() => onClose("compact")}
            className="primary-action rounded-md border border-transparent px-3 py-1.5 active:scale-[0.97]"
          >
            Compact first, then send
          </button>
        </div>
      </div>
    </Modal>
  );
}
