/**
 * Shown when a capture reports `permission_denied`. Deliberately no prompt
 * loop: the system prompt only appears once per app, so the reliable action is
 * opening the exact System Settings pane and retrying after the grant.
 */
export function AppSnapPermissionDialog({
  onOpenSettings,
  onRetry,
  onClose,
}: {
  onOpenSettings: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Screen Recording permission"
        className="w-full max-w-sm rounded-xl border border-stroke bg-background-base p-4 shadow-2xl"
      >
        <h2 className="text-[13px] font-semibold text-content">
          Screen Recording permission
        </h2>
        <p className="mt-1.5 text-[12px] leading-relaxed text-content-muted">
          VibeGrid needs Screen Recording permission to capture an app window.
          Allow it in System Settings, then retry.
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2.5 py-1 text-[12px] text-content/60 hover:bg-content/10 hover:text-content"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-md border border-content/10 px-2.5 py-1 text-[12px] text-content/80 hover:bg-content/10 hover:text-content"
          >
            Open Settings
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-accent-foreground"
          >
            Retry
          </button>
        </div>
      </div>
    </div>
  );
}
