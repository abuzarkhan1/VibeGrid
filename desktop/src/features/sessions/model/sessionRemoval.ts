import { stopStreaming } from "../../../integrations/harness/core/apply";
import { forgetHarnessSession } from "../../../integrations/harness/core/registry";
import {
  buildDeterministicHandoff,
  completeHandoff,
  isPreparingHandoff,
  sessionChildHarnesses,
} from "./handoff";
import { flushSessionCheckpoint } from "./checkpoint";
import {
  isFilesystemTab,
  type WorkspaceTab,
} from "../../workspace/model/layout";
import { orchestrator } from "../../orchestration/model/orchestration";
import {
  newSession,
  type HarnessId,
  type RuntimeMode,
  type Session,
} from "./session";
import {
  deleteSession,
  setSessionArchived,
  shouldPersistSession,
  upsertSession,
  type SessionSummary,
} from "../data/sessionStore";
import {
  removeSessionFromWorkspace,
  type SessionWorkspaceRemoval,
} from "./sessionWorkspaceLifecycle";
import type { WorkspaceTabCloseScope } from "../../workspace/model/workspaceTabGroups";

type Workspace = {
  tabs: WorkspaceTab[];
  sessions: Session[];
  activeTabId: string;
  dirtyFiles: ReadonlySet<string>;
};

type ReplacementSeed = {
  harness?: HarnessId;
  cwd: string;
  model?: string;
  runtimeMode?: RuntimeMode;
  modelSettings?: Record<string, string>;
};

type WorkspaceChange =
  | { type: "stopped"; session: Session }
  | { type: "orchestrationReleased"; leadId: string }
  | {
      type: "removed";
      mode: SessionRemovalMode;
      removal: SessionWorkspaceRemoval;
      session?: Session;
      savedSummary?: SessionSummary;
    };

type SessionRemovalMode = "archive" | "delete";

type SessionRemovalOptions = {
  mode: SessionRemovalMode;
  preserveOpenFiles?: boolean;
  scope?: WorkspaceTabCloseScope;
  replacement: ReplacementSeed;
  workspace: {
    snapshot(): Workspace;
    apply(change: WorkspaceChange): void;
  };
  confirm(tabs: WorkspaceTab[], mode: SessionRemovalMode): Promise<boolean>;
  stop(sessionId: string): Promise<unknown>;
};

export function createSessionRemover(options: SessionRemovalOptions): {
  remove(sessionId: string): Promise<boolean>;
} {
  const scope = options.scope ?? "project";
  const createReplacement = (latest: Session | undefined): Session => {
    const seed = latest ?? options.replacement;
    return newSession(
      seed.harness ?? "cursor",
      seed.cwd,
      seed.model,
      seed.runtimeMode,
      seed.modelSettings,
    );
  };

  return {
    remove: (sessionId) =>
      removeSession(sessionId, scope, createReplacement, options),
  };
}

async function removeSession(
  sessionId: string,
  scope: WorkspaceTabCloseScope,
  createReplacement: (seed: Session | undefined) => Session,
  options: SessionRemovalOptions,
): Promise<boolean> {
  const initial = options.workspace.snapshot();
  const canCloseTab = (tab: WorkspaceTab) =>
    !options.preserveOpenFiles ||
    (tab.editorPanes.length === 0 && tab.terminalPanes.length === 0);
  const plan = removeSessionFromWorkspace({
    ...initial,
    sessionId,
    scope,
    createReplacement,
    canCloseTab,
  });
  if (!(await options.confirm(plan.closedTabs, options.mode))) return false;

  if (options.mode === "delete") {
    const run = orchestrator.forSession(sessionId);
    if (run && (run.status === "active" || run.status === "paused")) {
      await orchestrator.stopRun(run.leadId);
    }
  }
  await options.stop(sessionId);
  const latest = options.workspace
    .snapshot()
    .sessions.find((session) => session.id === sessionId);
  let stopped = latest;
  if (latest) {
    stopped = latest.busy ? stopStreaming(latest) : latest;
    if (isPreparingHandoff(stopped)) {
      stopped = completeHandoff(stopped, buildDeterministicHandoff(stopped));
    }
    if (stopped.queuedMessages?.length) {
      stopped = { ...stopped, queueStatus: "paused" };
    }
    options.workspace.apply({ type: "stopped", session: stopped });
  }
  const harnesses: HarnessId[] = stopped
    ? sessionChildHarnesses(stopped)
    : [options.replacement.harness ?? "cursor"];
  if (options.mode === "delete") {
    await Promise.all(
      harnesses.map((harness) => forgetHarnessSession(harness, sessionId)),
    );
  }

  if (stopped) await flushSessionCheckpoint(sessionId);
  let savedSummary: SessionSummary | undefined;
  if (options.mode === "delete") {
    const imagePaths =
      stopped?.blocks.flatMap((block) =>
        block.role === "image" && block.image ? [block.image.path] : [],
      ) ?? [];
    await orchestrator.deleteSession(sessionId, () =>
      deleteSession(sessionId, imagePaths),
    );
    options.workspace.apply({
      type: "orchestrationReleased",
      leadId: sessionId,
    });
  } else {
    if (stopped && shouldPersistSession(stopped)) {
      const saved = await upsertSession(stopped);
      if (!saved) throw new Error("The conversation could not be saved.");
      savedSummary = saved;
    }
    await setSessionArchived(sessionId, true);
  }

  commitSessionRemoval({
    options,
    sessionId,
    scope,
    createReplacement,
    canCloseTab,
    confirmed: new Map(plan.closedTabs.map((tab) => [tab.id, tab])),
    initialDirtyFiles: initial.dirtyFiles,
    harnesses,
    savedSummary,
  });
  return true;
}

function commitSessionRemoval(input: {
  options: SessionRemovalOptions;
  sessionId: string;
  scope: WorkspaceTabCloseScope;
  createReplacement: (seed: Session | undefined) => Session;
  canCloseTab: (tab: WorkspaceTab) => boolean;
  confirmed: Map<string, WorkspaceTab>;
  initialDirtyFiles: ReadonlySet<string>;
  harnesses: Iterable<HarnessId>;
  savedSummary: SessionSummary | undefined;
}): void {
  const {
    options,
    sessionId,
    scope,
    createReplacement,
    canCloseTab,
    confirmed,
    initialDirtyFiles,
    harnesses,
    savedSummary,
  } = input;
  const current = options.workspace.snapshot();
  const removedSession = current.sessions.find(
    (session) => session.id === sessionId,
  );
  const removal = removeSessionFromWorkspace({
    ...current,
    sessionId,
    scope,
    createReplacement,
    canCloseTab: (tab) => {
      if (!canCloseTab(tab)) return false;
      const before = confirmed.get(tab.id);
      if (
        !before ||
        before.editorPanes !== tab.editorPanes ||
        before.terminalPanes !== tab.terminalPanes
      )
        return false;
      return !tab.editorPanes.some((pane) =>
        pane.files.some(
          (file) =>
            isFilesystemTab(file) &&
            current.dirtyFiles.has(file.id) &&
            !initialDirtyFiles.has(file.id),
        ),
      );
    },
  });
  if (options.mode === "archive") {
    for (const harness of harnesses) {
      void forgetHarnessSession(harness, sessionId).catch(() => undefined);
    }
  }
  options.workspace.apply({
    type: "removed",
    mode: options.mode,
    removal,
    session: removedSession,
    savedSummary,
  });
}
