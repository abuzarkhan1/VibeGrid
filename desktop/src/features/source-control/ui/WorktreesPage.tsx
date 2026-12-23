import { useMemo, useState } from "react";
import { Group } from "../../settings/ui/settingsPrimitives";
import { CreateWorktreeDialog } from "./CreateWorktreeDialog";
import { DeleteWorktreeDialog } from "./DeleteWorktreeDialog";
import { SearchableProjectPicker } from "../../projects/ui/SearchableProjectPicker";
import {
  FolderOpen,
  FolderTree,
  GitBranch,
  Loader,
  Plus,
  RefreshCw,
  Trash2,
} from "../../../shared/ui/icons";
import { revealPath } from "../../../platform/tauri/fs";
import { useProjectWorktrees } from "../hooks/useProjectWorktrees";
import { isEqualOrInside, pathKey, prettyCwd, projectName } from "../../../shared/lib/paths";
import { loadArchivedProjects, type RecentProject } from "../../projects/model/recents";
import type { Session } from "../../sessions/model/session";
import {
  checkWorktreeRemoval,
  worktreeSessionIds,
  type RemoveWorktree,
  type Worktree,
} from "../model/worktrees";

export function WorktreesPage({
  cwd,
  recents = [],
  liveSessions = [],
  onRemove,
  onCheckRemove = checkWorktreeRemoval,
  onDeleteSessions,
}: {
  cwd: string;
  recents?: RecentProject[];
  liveSessions?: Session[];
  onRemove: RemoveWorktree;
  onCheckRemove?: RemoveWorktree;
  onDeleteSessions?: (sessionIds: readonly string[]) => Promise<boolean>;
}) {
  const projects = useMemo(() => {
    const choices: RecentProject[] = [];
    const seen = new Set<string>();
    const add = (choice: RecentProject) => {
      if (!choice.path || choice.path === "~") return;
      const key = pathKey(choice.path);
      if (seen.has(key)) return;
      seen.add(key);
      choices.push(choice);
    };
    add({ path: cwd, openedAt: Number.MAX_SAFE_INTEGER });
    recents.forEach(add);
    loadArchivedProjects().forEach((item) =>
      add({ path: item.path, openedAt: item.archivedAt }),
    );
    return choices;
  }, [cwd, recents]);
  const [project, setProject] = useState(
    cwd === "~" ? (projects[0]?.path ?? "") : cwd,
  );
  const { data, error: loadError, refresh } = useProjectWorktrees(project);
  const worktrees = data?.worktrees.filter((tree) => !tree.isMain) ?? [];
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Worktree>();
  const [refreshingAfterFailure, setRefreshingAfterFailure] = useState(false);
  return (
    <>
      <Group
        id="project-worktrees"
        title="Project worktrees"
        description="Manage parallel Git worktrees for the selected project."
        action={
          <SearchableProjectPicker
            cwd={project || "~"}
            recents={projects}
            className="w-fit max-w-full shrink-0"
            buttonClassName="h-7.5 max-w-full gap-2 rounded-lg border border-stroke bg-content/[0.04] px-2.5 text-[12px] hover:bg-content/10 active:scale-[0.98]"
            onSelectProject={(path) => {
              setProject(path);
              setError(undefined);
              setDeleting(undefined);
            }}
          />
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stroke px-3 py-3">
          <p className="min-w-0 flex-[1_1_14rem] text-[12px] leading-relaxed text-content-muted">
            Deleting a worktree discards uncommitted changes. Sessions, branches,
            and commits are kept by default.
          </p>
          <button
            type="button"
            disabled={!data}
            onClick={() => setCreating(true)}
            className="flex h-7.5 shrink-0 items-center gap-1.5 rounded-lg border border-stroke px-2.5 text-[12px] font-medium text-content hover:bg-content/[.06] disabled:opacity-40 active:scale-[0.98]"
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            Create worktree
          </button>
          <button
            type="button"
            title={
              loadError
                ? `Refresh failed: ${loadError}. Click to retry.`
                : "Refresh worktrees"
            }
            aria-label="Refresh worktrees"
            disabled={!project}
            onClick={refresh}
            className={`flex h-7.5 shrink-0 items-center gap-1.5 rounded-lg border border-stroke bg-content/8 px-2.5 text-[12px] font-medium hover:bg-content/12 disabled:opacity-40 active:scale-[0.98] ${loadError ? "text-state-danger" : "text-content"}`}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>Refresh</span>
          </button>
        </div>
        {error && (
          <p
            role="alert"
            className="break-words border-b border-stroke px-3 py-3 text-[12px] text-state-danger"
          >
            {error}
          </p>
        )}
        {!project ? (
          <p className="px-3 py-3.5 text-[12px] text-content-muted">
            Add a project to manage its worktrees.
          </p>
        ) : !data && loadError ? (
          <p
            role="alert"
            className="break-words px-3 py-3.5 text-[12px] text-state-danger"
          >
            {loadError}
          </p>
        ) : !data ? (
          <p className="flex items-center gap-2 px-3 py-3.5 text-[12px] text-content-muted">
            <Loader className="size-4 animate-spin" />
            Loading worktrees…
          </p>
        ) : !worktrees.length ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <FolderTree className="size-5 text-content-muted" />
            <p className="text-[13px] font-medium text-content">
              No additional worktrees
            </p>
            <p className="text-[12px] text-content-muted">
              Work on another branch in a separate folder.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-stroke">
            {worktrees.map((tree) => {
              const count = worktreeSessionIds(tree, liveSessions).length;
              const blocked = tree.locked
                ? "Unlock this worktree in Git first"
                : !tree.branch
                  ? "Create a branch before deleting this detached worktree"
                  : undefined;
              return (
                <div
                  key={tree.path}
                  className="settings-row flex items-start gap-3 px-3 py-3.5 transition-colors"
                >
                  <FolderTree className="mt-0.5 size-4 shrink-0 text-content-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-content">
                        {projectName(tree.path)}
                      </span>
                      {pathKey(tree.path) === pathKey(project) && (
                        <span className="text-[10px] text-content-muted">
                          Selected project folder
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-all text-[11px] text-content-muted">
                      {prettyCwd(tree.path)}
                    </p>
                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-content-muted">
                      <GitBranch className="size-3 shrink-0" />
                      <span className="min-w-0 break-all">
                        {tree.branch
                          ? `Current branch: ${tree.branch}`
                          : `Detached at ${tree.head.slice(0, 7)}`}
                      </span>
                    </p>
                    <p className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-content-muted">
                      <span>
                        {count} session{count === 1 ? "" : "s"} in this worktree
                      </span>
                      <span className={tree.dirty ? "text-state-modified" : ""}>
                        {tree.missing
                          ? "Missing folder"
                          : tree.dirty == null
                            ? "Status unavailable"
                            : tree.dirty
                              ? "Uncommitted changes"
                              : "Clean"}
                      </span>
                      {!!tree.unpushed && (
                        <span>
                          {tree.unpushed} unpublished commit
                          {tree.unpushed === 1 ? "" : "s"}
                        </span>
                      )}
                      {tree.locked && <span>Locked</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={tree.missing}
                    aria-label={`Reveal ${tree.branch ?? "worktree"}`}
                    title="Reveal folder"
                    onClick={() =>
                      void revealPath(tree.path).catch((e) => setError(String(e)))
                    }
                    className="rounded-md p-1.5 text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-30"
                  >
                    <FolderOpen className="size-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!!blocked || refreshingAfterFailure || !!loadError}
                    aria-label={`Delete ${tree.branch ?? "worktree"}`}
                    title={blocked ?? "Delete worktree"}
                    onClick={() => {
                      setError(undefined);
                      setDeleting(tree);
                    }}
                    className="rounded-md p-1.5 text-content-muted hover:bg-state-danger/10 hover:text-state-danger disabled:opacity-25"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {data && (
          <p className="break-all border-t border-stroke px-3 py-3 text-[11px] text-content-muted">
            New worktrees are created in {prettyCwd(data.defaultRoot)}.
          </p>
        )}
      </Group>
      {creating && (
        <CreateWorktreeDialog
          cwd={project}
          baseCwd={project}
          defaultRoot={data?.defaultRoot}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
          onCancel={() => setCreating(false)}
        />
      )}
      {deleting && (
        <DeleteWorktreeDialog
          cwd={project}
          tree={deleting}
          sessionCount={worktreeSessionIds(deleting, liveSessions).length}
          onRemove={async (cwd, path, force, deleteSessions) => {
            await onCheckRemove(cwd, path, force);
            const sessionIds = worktreeSessionIds(deleting, liveSessions);
            let sessionsDeleted = false;
            try {
              if (sessionIds.length && deleteSessions) {
                if (!onDeleteSessions) {
                  throw new Error(
                    "Sessions still use this worktree and could not be deleted.",
                  );
                }
                if (!(await onDeleteSessions(sessionIds))) {
                  throw new Error(
                    "Some sessions could not be deleted, so the worktree was kept.",
                  );
                }
                sessionsDeleted = true;
              }
              await onRemove(cwd, path, force, !deleteSessions);
            } catch (error) {
              const failure = sessionsDeleted
                ? new Error(
                    `The sessions were deleted, but the worktree was kept. ${String(error)}`,
                  )
                : error;
              setDeleting(undefined);
              setError(String(failure));
              setRefreshingAfterFailure(true);
              await refresh();
              setRefreshingAfterFailure(false);
              throw failure;
            }
          }}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => {
            if (isEqualOrInside(project, deleting.path)) {
              const main = data?.worktrees.find((tree) => tree.isMain);
              if (main) setProject(main.path);
            }
            setDeleting(undefined);
            refresh();
          }}
        />
      )}
    </>
  );
}
