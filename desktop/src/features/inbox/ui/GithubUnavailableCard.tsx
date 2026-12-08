import { useState } from "react";
import { Check, Copy } from "../../../shared/ui/icons";
import { copyText } from "../../../platform/tauri/clipboard";
import { playCue } from "../../settings/model/sounds";
import { githubFixFor } from "../model/githubUnavailable";
import { ACTION_OUTLINE } from "./InboxShared";

/** What to do when the list could not be read at all: name the fix, let it be
 * copied, and offer a re-check rather than leaving the reader to reload. */
export function GithubUnavailableCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const fix = githubFixFor(message);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2 px-3 py-3 text-[12px] leading-relaxed text-content-muted">
      <p role="alert">{fix ? fix.hint : message}</p>
      {fix?.command ? (
        <div className="flex items-center gap-2">
          <code className="rounded bg-content/8 px-2 py-1 font-mono text-[11px] text-content/80">
            {fix.command}
          </code>
          <button
            type="button"
            className="rounded p-1 text-content/40 hover:bg-content/8 hover:text-content/70"
            title={copied ? "Copied" : "Copy command"}
            aria-label={copied ? "Copied" : "Copy command"}
            onClick={() => {
              void copyText(fix.command!).then(
                () => {
                  playCue("copy");
                  setCopied(true);
                },
                () => {},
              );
            }}
          >
            {copied ? (
              <Check className="size-3" strokeWidth={1.75} />
            ) : (
              <Copy className="size-3" strokeWidth={1.75} />
            )}
          </button>
        </div>
      ) : null}
      {/* The command is copyable, not run: this desktop does not install software
          for the person without being asked. */}
      <button
        type="button"
        className={`self-start ${ACTION_OUTLINE}`}
        onClick={onRetry}
      >
        Check again
      </button>
    </div>
  );
}
