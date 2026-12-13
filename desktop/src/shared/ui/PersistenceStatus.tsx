import { LAYER } from "../lib/layers";

export function PersistenceStatus({
  inline = false,
  status,
  pending,
  onRetry,
}: {
  inline?: boolean;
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
      className={`${inline ? "min-w-0 truncate" : "fixed left-1/2 top-12 -translate-x-1/2 rounded-lg border px-3 shadow-float"} ${failed ? "" : "pointer-events-none"} flex min-h-7 items-center gap-2 text-ui-sm ${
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
