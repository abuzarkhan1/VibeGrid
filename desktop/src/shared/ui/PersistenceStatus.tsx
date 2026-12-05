import { LAYER } from "../lib/layers";

export function PersistenceStatus({
  status,
  pending,
  onRetry,
}: {
  status: "saved" | "saving" | "error";
  pending: number;
  onRetry: () => void;
}) {
  if (status === "saved") return null;
  const failed = status === "error";
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ zIndex: LAYER.toast }}
      className={`fixed right-4 bottom-4 flex min-h-8 items-center gap-3 rounded-lg border px-3 text-[12px] shadow-float ${
        failed
          ? "border-state-danger/30 bg-background-base text-danger-fg"
          : "border-border bg-background-base text-content-muted"
      }`}
    >
      <span>
        {failed ? "Changes not saved" : "Saving changes…"}
        {pending > 1 ? ` (${pending})` : ""}
      </span>
      {failed ? (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-6 rounded-md px-2 font-medium hover:bg-content/8"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
