import "../styles/teammates.css";
import { X } from "../../../shared/ui/icons";

export function BrowserPipPreview({
  teammateName,
  url,
  screenshotSrc,
  onExpand,
  onClose,
}: {
  readonly teammateName: string;
  readonly url: string;
  readonly screenshotSrc?: string | undefined;
  readonly onExpand: () => void;
  readonly onClose: () => void;
}) {
  return (
    <aside
      className="tm fixed bottom-4 right-4 z-40 w-64 overflow-hidden rounded-xl border border-[var(--tm-border)] bg-surface shadow-xl"
      aria-label={`${teammateName} live browser preview`}
      data-browser-pip
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--tm-border)] px-2.5 py-1.5 text-[11px]">
        <span className="truncate font-semibold text-content">
          {teammateName} · Live Browser
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-[10.5px] text-content-muted hover:bg-content/10 hover:text-content"
            onClick={onExpand}
          >
            Focus
          </button>
          <button
            type="button"
            className="tm-icon-btn size-5"
            aria-label="Close browser preview"
            onClick={onClose}
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
      <div className="h-32 bg-content/[0.04]">
        {screenshotSrc ? (
          <img
            src={screenshotSrc}
            alt={url}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="grid h-full place-items-center px-3 text-center text-[11px] text-content-muted">
            Browsing {url}
          </div>
        )}
      </div>
    </aside>
  );
}
