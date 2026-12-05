import { Folder, RotateCcw } from "../../../shared/ui/icons";
import { copyText } from "../../../platform/tauri/clipboard";
import { displayPath } from "../../../shared/lib/paths";
import {
  openPathWithDefaultApp,
  REMOTE_PATH_PREFIX,
  revealPath,
} from "../../../platform/tauri/fs";

/** The fallback card a preview shows when its media cannot be displayed. */
export function FileCard({
  path,
  cwd,
  title,
  detail,
  icon,
  onRetry,
  offerOpen = false,
}: {
  path: string;
  cwd: string;
  title: string;
  detail: string;
  icon: React.ReactNode;
  onRetry?: () => void;
  offerOpen?: boolean;
}) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="max-w-md text-center">
        {icon}
        <p className="text-[13px] text-content">{title}</p>
        <p className="mt-1 text-[12px] leading-5 text-content-muted">{detail}</p>
        <p className="mt-1 truncate font-mono text-[11px] text-content-muted">
          {displayPath(path, cwd)}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          {onRetry ? (
            <CardButton onClick={onRetry}>
              <RotateCcw className="size-3" strokeWidth={1.75} />
              Retry
            </CardButton>
          ) : null}
          {offerOpen && !path.startsWith(REMOTE_PATH_PREFIX) ? (
            <CardButton
              onClick={() => void openPathWithDefaultApp(path).catch(() => {})}
            >
              Open externally
            </CardButton>
          ) : null}
          <CardButton onClick={() => void revealPath(path).catch(() => {})}>
            <Folder className="size-3" strokeWidth={1.75} />
            Reveal
          </CardButton>
          <CardButton onClick={() => void copyText(path).catch(() => {})}>
            Copy path
          </CardButton>
        </div>
      </div>
    </div>
  );
}

function CardButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-7 items-center gap-1.5 rounded-md bg-content/10 px-2.5 text-[12px] text-content hover:bg-content/15"
    >
      {children}
    </button>
  );
}
