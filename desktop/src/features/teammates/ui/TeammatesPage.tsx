import { useEffect, useMemo, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import type { Attachment, HarnessId, Session } from "../../sessions/model/session";
import type { ApprovalDecision } from "../../../integrations/harness/core/types";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { SessionPaneProps } from "../../sessions/ui/SessionPane";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { selectMainTeammate, useTeammatesState } from "../model/teammatesStore";
import { markTeammateRead } from "../model/teammatesActions";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import {
  loadTeammateIntroSeen,
  openNewTeammateDialog,
  openTeammateUi,
  saveOpenTeammateId,
  saveTeammateIntroSeen,
} from "../model/teammateUiBus";
import { CREW_HQ_ID, CREW_WARROOM_ID, CrewHqView } from "./CrewHqView";
import { CrewWarRoom } from "./CrewWarRoom";
import { PlaybookRunnerModal } from "./PlaybookRunnerModal";
import { ThreadPane } from "./ThreadPane";
import { TaskPane } from "./TaskPane";
import { TeammateInfoPanel } from "./TeammateInfoPanel";
import { TeammatesIntro } from "./TeammatesIntro";
import { ProofCard } from "./ProofCard";

export function TeammatesPage({
  activeTeammateId,
  activeTaskId,
  onTaskChange,
  sessions,
  sessionPaneProps,
  onOpenInWorkspace,
  onStop,
  onQuestionReply,
  onModelChange,
  onModelSettingsChange,
  onSubmit,
  onDeleteQueuedMessage,
  onEditQueuedMessage,
  onResumeQueue,
  onOpenFile,
  onOpenArtifact,
}: {
  readonly activeTeammateId: string | null;
  readonly activeTaskId?: string | null | undefined;
  readonly onTaskChange: (taskId: string | null) => void;
  readonly sessions: readonly Session[];
  readonly sessionPaneProps: Omit<SessionPaneProps, "session" | "visible" | "focused" | "inSplit">;
  readonly onOpenInWorkspace: (sessionId: string) => void;
  readonly onStop: (sessionId: string) => void;
  readonly onApproval: (sessionId: string, requestId: number, decision: ApprovalDecision) => void;
  readonly onQuestionReply: (sessionId: string, requestId: number, reply: UserQuestionReply) => void;
  readonly onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  readonly onModelSettingsChange: (sessionId: string, settings: Record<string, string>) => void;
  readonly onSubmit: (sessionId: string, text: string, attachments: Attachment[]) => boolean | void | Promise<boolean | void>;
  readonly onDeleteQueuedMessage: (sessionId: string, messageId: string) => void;
  readonly onEditQueuedMessage: (sessionId: string, messageId: string, text: string) => void;
  readonly onResumeQueue: (sessionId: string) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onOpenArtifact?: ((sessionId: string, artifactId: string) => void) | undefined;
}) {
  const state = useTeammatesState();
  const main = selectMainTeammate(state.profiles);
  const isHqView = activeTeammateId === CREW_HQ_ID;
  const isWarRoomView = activeTeammateId === CREW_WARROOM_ID;
  const profile: TeammateProfile | undefined =
    isHqView || isWarRoomView
      ? undefined
      : state.profiles.find((p) => p.id === activeTeammateId) ?? main;

  const [infoOpen, setInfoOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(() => !loadTeammateIntroSeen());
  const [jumpRequest, setJumpRequest] = useState<{ blockId: string; nonce: number } | null>(null);
  const [mergeCard, setMergeCard] = useState<TeammateCard | null>(null);
  const [playbooksOpen, setPlaybooksOpen] = useState(false);

  useEffect(() => {
    setInfoOpen(false);
  }, [profile?.id]);

  useEffect(() => {
    if (!profile) return;
    saveOpenTeammateId(profile.id);
    void markTeammateRead(profile.id).catch(() => {});
    const hasSession = sessions.some((s) => s.id === profile.sessionId);
    if (!hasSession) {
      void getTeammateTurnBridge()?.ensureSession(profile).catch(() => {});
    }
  }, [profile?.id, sessions, profile?.sessionId]);

  const session = useMemo(
    () => (profile ? sessions.find((s) => s.id === profile.sessionId) : undefined),
    [profile?.sessionId, sessions],
  );

  const activeTask = useMemo(
    () => (activeTaskId ? state.tasks.find((t) => t.taskId === activeTaskId) : undefined),
    [activeTaskId, state.tasks],
  );

  useEffect(() => {
    if (activeTask && profile && activeTask.teammateId !== profile.id) {
      onTaskChange(null);
    }
  }, [activeTask, profile, onTaskChange]);

  const running = useMemo(() => {
    if (!session) return false;
    return session.busy || session.blocks.some((b) => b.tool?.status === "running");
  }, [session]);

  const mergeTask = mergeCard
    ? state.tasks.find(
        (t) =>
          t.taskId === (mergeCard.payload.taskId as string | undefined) ||
          (t.progress?.pr && t.progress.pr.number === (mergeCard.payload.prNumber as number)),
      )
    : undefined;

  if (isHqView) {
    return (
      <div className="tm tm-shell" data-teammates-page={CREW_HQ_ID}>
        <CrewHqView
          sessions={sessions}
          onOpenTeammate={(id) => openTeammateUi(id)}
          onOpenTask={(teammateId, taskId) => openTeammateUi(teammateId, taskId)}
          onOpenWarRoom={() => openTeammateUi(CREW_WARROOM_ID)}
          onOpenPlaybooks={() => setPlaybooksOpen(true)}
        />
        {playbooksOpen ? (
          <PlaybookRunnerModal
            defaultCwd={sessions[0]?.cwd}
            onClose={() => setPlaybooksOpen(false)}
          />
        ) : null}
      </div>
    );
  }

  if (isWarRoomView) {
    return (
      <div className="tm tm-shell" data-teammates-page={CREW_WARROOM_ID}>
        <CrewWarRoom
          sessions={sessions}
          onOpenTeammate={(id) => openTeammateUi(id)}
          onOpenPlaybooks={() => setPlaybooksOpen(true)}
        />
        {playbooksOpen ? (
          <PlaybookRunnerModal
            defaultCwd={sessions[0]?.cwd}
            onClose={() => setPlaybooksOpen(false)}
          />
        ) : null}
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="tm tm-shell items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <p className="text-[13px] text-content-muted">Preparing your crew…</p>
          <button type="button" className="tm-btn tm-btn--primary" onClick={() => openNewTeammateDialog()}>
            New teammate
          </button>
        </div>
      </div>
    );
  }

  const workerSession = activeTask?.workerSessionId
    ? sessions.find((s) => s.id === activeTask.workerSessionId)
    : undefined;

  return (
    <div className="tm tm-shell" data-teammates-page={profile.id}>
      {infoOpen || activeTask ? (
        <>
          <button
            type="button"
            className={`tm-shell__scrim ${activeTask ? "tm-shell__scrim--task" : "tm-shell__scrim--info"}`}
            aria-label="Close side panel"
            onClick={() => {
              if (activeTask) onTaskChange(null);
              setInfoOpen(false);
            }}
          />
        </>
      ) : null}

      {session ? (
        <ThreadPane
          key={profile.id}
          profile={profile}
          session={session}
          sessions={sessions}
          running={running}
          visible
          composerFocused
          infoOpen={infoOpen}
          onToggleInfo={() => setInfoOpen((open) => !open)}
          onOpenTask={(taskId) => onTaskChange(taskId)}
          onOpenInWorkspace={onOpenInWorkspace}
          onStop={onStop}
          onQuestionReply={onQuestionReply}
          onModelChange={onModelChange}
          onModelSettingsChange={onModelSettingsChange}
          onSubmit={onSubmit}
          onDeleteQueuedMessage={onDeleteQueuedMessage}
          onEditQueuedMessage={onEditQueuedMessage}
          onResumeQueue={onResumeQueue}
          onOpenFile={onOpenFile}
          {...(onOpenArtifact ? { onOpenArtifact } : {})}
          onOpenMergeProof={(card) => setMergeCard(card)}
          onCompactContext={sessionPaneProps.onCompactContext}
          onOpenPlaybooks={() => setPlaybooksOpen(true)}
          jumpRequest={jumpRequest}
        />
      ) : (
        <div className="grid flex-1 place-items-center text-[13px] text-content-muted">
          Opening {profile.name}…
        </div>
      )}

      {activeTask ? (
        <TaskPane
          task={activeTask}
          profile={profile}
          session={workerSession}
          sessionPaneProps={sessionPaneProps}
          onClose={() => onTaskChange(null)}
          onOpenInWorkspace={onOpenInWorkspace}
        />
      ) : null}

      {infoOpen ? (
        <TeammateInfoPanel
          profile={profile}
          session={session ?? ({ id: profile.sessionId, blocks: [] } as unknown as Session)}
          onClose={() => setInfoOpen(false)}
          onOpenTask={(taskId) => {
            onTaskChange(taskId);
          }}
          onJumpToMessage={(blockId) => {
            setInfoOpen(false);
            setJumpRequest({ blockId, nonce: Date.now() });
          }}
          {...(onOpenArtifact ? { onOpenArtifact } : {})}
        />
      ) : null}

      {introOpen ? (
        <TeammatesIntro
          main={main}
          specialists={state.profiles.filter((p) => p.kind !== "main")}
          onClose={() => {
            saveTeammateIntroSeen();
            setIntroOpen(false);
          }}
          onCreate={() => {
            saveTeammateIntroSeen();
            setIntroOpen(false);
            openNewTeammateDialog();
          }}
        />
      ) : null}

      {mergeCard && mergeTask ? (
        <Modal
          title={`Merge PR #${mergeTask.progress?.pr?.number ?? ""}`}
          onClose={() => setMergeCard(null)}
          size="md"
        >
          <div className="tm px-5 pb-5 pt-1 [&_.tm-proof]:my-0">
            <ProofCard task={mergeTask} profile={profile} />
          </div>
        </Modal>
      ) : null}

      {playbooksOpen ? (
        <PlaybookRunnerModal
          defaultCwd={session?.cwd ?? sessions[0]?.cwd}
          onClose={() => setPlaybooksOpen(false)}
        />
      ) : null}

    </div>
  );
}
