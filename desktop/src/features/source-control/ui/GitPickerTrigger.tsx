import { useContext } from "react";
import { NativePopupHost } from "../../../shared/ui/NativePopupHost";
import type { ComponentPropsWithoutRef } from "react";
import { ChevronDown, FolderTree, GitBranch } from "../../../shared/ui/icons";

type Props = Omit<
  ComponentPropsWithoutRef<"button">,
  "children" | "className"
> & {
  label: string;
  loading?: boolean;
  worktree?: boolean;
  dimWhenDisabled?: boolean;
  /** Composer chip (default) or a full-width Environment panel row. */
  variant?: "composer" | "panel";
};

/** Keep working-copy and branch modes visually identical in the composer. */
export function GitPickerTrigger({
  label,
  loading = false,
  worktree = false,
  dimWhenDisabled = true,
  variant = "composer",
  ...props
}: Props) {
  const host = useContext(NativePopupHost);
  if (host) return null;
  const Icon = worktree ? FolderTree : GitBranch;
  const panel = variant === "panel";
  return (
    <button
      type="button"
      {...props}
      className={
        panel
          ? `flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-ui font-normal text-content outline-none hover:bg-content/8 focus-visible:bg-content/8 aria-expanded:bg-content/8 disabled:pointer-events-none ${
              dimWhenDisabled ? "disabled:opacity-50" : ""
            }`
          : `-ml-1.5 flex h-6 min-w-0 max-w-64 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-content-muted hover:bg-content/8 hover:text-content aria-expanded:bg-content/8 aria-expanded:text-content disabled:hover:bg-transparent disabled:hover:text-content/55 active:scale-[0.97] ${
              dimWhenDisabled ? "disabled:opacity-40" : ""
            }`
      }
    >
      {panel ? (
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon className="size-4" />
        </span>
      ) : (
        <Icon className="size-3.5 shrink-0" />
      )}
      <span
        className={`relative min-w-0 flex-1 truncate ${
          panel ? "text-ui" : ""
        }`}
      >
        {loading ? (
          <>
            {/* Reserve the same line box while the current branch loads. */}
            <span className="invisible">main</span>
            <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-current opacity-50" />
          </>
        ) : (
          label
        )}
      </span>
      {worktree && !panel ? (
        <span className="shrink-0 rounded bg-content/8 px-1 text-[10px] text-content-muted">
          Worktree
        </span>
      ) : null}
      {panel ? (
        <ChevronDown
          aria-hidden
          className="size-3 shrink-0 opacity-60"
          strokeWidth={1.75}
        />
      ) : null}
    </button>
  );
}
