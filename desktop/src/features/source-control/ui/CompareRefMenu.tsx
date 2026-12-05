import { useEffect, useState } from "react";
import { Check, GitBranch } from "../../../shared/ui/icons";
import {
  gitBranches,
  gitHistory,
  type GitBranchInfo,
  type GitHistoryCommit,
} from "../../../platform/tauri/fs";
import { normalizeCompareRef } from "../model/compareRefs";

type Props = {
  cwd: string;
  current: string | null;
  onApply: (reference: string | null) => void;
};

const HISTORY_LIMIT = 8;

const itemClass =
  "flex h-7 w-full items-center gap-2 rounded-lg px-2 text-[12px] text-content hover:bg-content/10";

function GroupLabel({ children }: { children: string }) {
  return (
    <p className="px-2 pt-2 pb-1 text-[10px] uppercase tracking-wide text-content-muted">
      {children}
    </p>
  );
}

/** Picks the tree the Changes review compares the working tree against. */
export function CompareRefMenu({ cwd, current, onApply }: Props) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [commits, setCommits] = useState<GitHistoryCommit[]>([]);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    let disposed = false;
    void gitBranches(cwd)
      .then((result) => {
        if (!disposed) setBranches(result.branches);
      })
      .catch(() => {});
    void gitHistory(cwd, HISTORY_LIMIT)
      .then((result) => {
        if (!disposed) setCommits(result.commits);
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [cwd]);

  const submit = () => {
    const ref = normalizeCompareRef(typed);
    if (!ref) return;
    onApply(ref);
  };

  return (
    <div className="flex w-64 flex-col">
      <div className="p-1.5">
        <input
          value={typed}
          aria-label="Compare with"
          placeholder="Branch, tag or commit"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            submit();
          }}
          className="h-7 w-full rounded-md border border-stroke bg-surface px-2 text-[12px] text-content placeholder:text-content-muted focus:outline-none focus:ring-1 focus:ring-content/20"
        />
      </div>
      <div
        role="menu"
        aria-label="Compare with"
        className="max-h-72 overflow-y-auto p-1"
      >
        <button
          type="button"
          role="menuitemradio"
          aria-checked={current == null}
          data-compare-reset
          onClick={() => onApply(null)}
          className={itemClass}
        >
          <span className="flex-1 text-left">Working tree</span>
          {current == null ? (
            <Check className="size-3.5 shrink-0" strokeWidth={2} />
          ) : null}
        </button>
        {branches.length ? <GroupLabel>Branches</GroupLabel> : null}
        {branches.map((branch) => (
          <button
            key={branch.name}
            type="button"
            role="menuitemradio"
            aria-checked={current === branch.name}
            data-compare-ref={branch.name}
            onClick={() => onApply(branch.name)}
            className={itemClass}
          >
            <GitBranch className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate text-left">
              {branch.name}
            </span>
            {current === branch.name ? (
              <Check className="size-3.5 shrink-0" strokeWidth={2} />
            ) : null}
          </button>
        ))}
        {commits.length ? <GroupLabel>Recent commits</GroupLabel> : null}
        {commits.map((commit) => (
          <button
            key={commit.sha}
            type="button"
            role="menuitemradio"
            aria-checked={current === commit.sha}
            data-compare-ref={commit.sha}
            onClick={() => onApply(commit.sha)}
            className={itemClass}
          >
            <span className="shrink-0 tabular-nums text-content-muted">
              {commit.shortSha}
            </span>
            <span className="min-w-0 flex-1 truncate text-left">
              {commit.subject}
            </span>
            {current === commit.sha ? (
              <Check className="size-3.5 shrink-0" strokeWidth={2} />
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}
