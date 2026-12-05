// FILE: ThreadPullRequestsMenu.tsx
// Purpose: The list behind a thread's pull-request count: open one, or hide a
//          link the thread only mentioned in passing.
// Layer: Sessions UI
// Exports: ThreadPullRequestsMenu

import { openUrl } from "@tauri-apps/plugin-opener";
import { Popover, type PopoverAnchor } from "../../../shared/ui/Popover";
import {
  dismissThreadPullRequest,
  type PullRequestBadge,
} from "../model/pullRequestLedger";

type Props = {
  sessionId: string;
  badge: PullRequestBadge;
  anchor: PopoverAnchor;
  onDismiss: () => void;
};

const ITEM =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-content hover:bg-content/10";

/** A thread's pull requests, newest mention first. */
export function ThreadPullRequestsMenu({ sessionId, badge, anchor, onDismiss }: Props) {
  const items = [...badge.items].reverse();
  return (
    <Popover
      anchor={anchor}
      side="bottom"
      align="start"
      width={260}
      bare
      onDismiss={onDismiss}
    >
      <div
        role="menu"
        aria-label="Pull requests in this thread"
        data-thread-pull-requests
        className="flex max-h-[280px] flex-col gap-0.5 overflow-y-auto rounded-xl border border-stroke/70 bg-surface p-1.5 shadow-lg"
      >
        {items.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[12px] text-content-muted">
            This thread no longer shows a pull request.
          </p>
        ) : null}
        {items.map((link) => (
          <div key={link.key} className="group flex items-center gap-1">
            <button
              type="button"
              role="menuitem"
              className={ITEM}
              title={link.url}
              onClick={() => {
                void openUrl(link.url).catch(() => undefined);
                onDismiss();
              }}
            >
              <span className="shrink-0 tabular-nums text-accent">#{link.number}</span>
              <span className="min-w-0 flex-1 truncate text-content/70">
                {link.repository}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Hide pull request #${link.number}`}
              title="Hide this pull request from the thread"
              className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted opacity-0 transition-opacity hover:bg-content/10 hover:text-content group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() => dismissThreadPullRequest(sessionId, link.key)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </Popover>
  );
}
