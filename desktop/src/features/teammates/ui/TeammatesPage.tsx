import { useEffect, useMemo, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import type { Attachment, HarnessId, Session } from "../../sessions/model/session";
import type { ApprovalDecision } from "../../../integrations/harness/core/types";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { SessionPaneProps } from "../../sessions/ui/SessionPane";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { selectMainTeammate, useTeammatesState } from "../model/teammatesStore";
import { createTeammate, markTeammateRead } from "../model/teammatesActions";
import { TEAMMATE_TEMPLATES } from "../model/templates";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import {
  TEAMMATE_SPLIT_EVENT,
  loadTeammateIntroSeen,
  openCrewDeepLink,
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
import { TeammateThreadTabs } from "./TeammateThreadTabs";
import {
  archiveTeammateSideThread,
  createTeammateSideThread,
  listTeammateSideThreads,
  renameTeammateSideThread,
  setTeammateSideThreadModel,
  type TeammateSideThread,
} from "../model/teammateThreads";
import {
  listCrewChannels,
  type CrewChannelRecord,
} from "../model/crewChannels";
import { matchCrewShortcut } from "../model/crewShortcuts";
import { hydrateCustomThemePalette, loadCrewAppearance } from "../model/crewAppearance";
import { CrewStartupShell, saveCrewLayoutSnapshot } from "./CrewStartupShell";
import { SpeakingBar } from "./SpeakingBar";
import { BrowserPipPreview } from "./BrowserPipPreview";
import { BrowserSecretCard } from "./BrowserSecretCard";
import { invoke, isTauri } from "@tauri-apps/api/core";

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
  const isChannelRoute = Boolean(activeTeammateId?.startsWith("channel:"));
  const activeChannelId = isChannelRoute
    ? activeTeammateId!.slice("channel:".length)
    : activeTeammateId === CREW_WARROOM_ID
      ? "crew"
      : null;
  const isWarRoomView = activeChannelId !== null;
  const profile: TeammateProfile | undefined =
    isHqView || isWarRoomView
      ? undefined
      : state.profiles.find((p) => p.id === activeTeammateId) ?? main;

  const [infoOpen, setInfoOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(() => !loadTeammateIntroSeen());
  const [jumpRequest, setJumpRequest] = useState<{ blockId: string; nonce: number } | null>(null);
  const [mergeCard, setMergeCard] = useState<TeammateCard | null>(null);
  const [playbooksOpen, setPlaybooksOpen] = useState(false);
  const [channels, setChannels] = useState<CrewChannelRecord[]>([]);
  const [sideThreads, setSideThreads] = useState<TeammateSideThread[]>([]);
  const [activeSideThreadId, setActiveSideThreadId] = useState<string | null>(null);
  const [appearance, setAppearance] = useState(() => loadCrewAppearance());
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 760 : false,
  );
  const [pipDismissed, setPipDismissed] = useState(false);
  const [browserTakenOver, setBrowserTakenOver] = useState(false);
  const [splitTargetId, setSplitTargetId] = useState<string | null>(null);

  useEffect(() => {
    const onSplit = (event: Event) => {
      const tid = (event as CustomEvent<{ teammateId: string | null }>).detail?.teammateId ?? null;
      setSplitTargetId(tid);
    };
    const onHash = () => {
      if (typeof window === "undefined") return;
      const hash = window.location.hash;
      if (hash.startsWith("#crew=")) {
        const raw = `vibegrid://crew/${hash.slice("#crew=".length)}`;
        const parsed = openCrewDeepLink(raw);
        if (parsed && parsed.messageId) {
          setJumpRequest({ blockId: parsed.messageId, nonce: Date.now() });
        }
        try {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        } catch {
        }
      }
    };
    onHash();
    const onAppearance = () => setAppearance(loadCrewAppearance());
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === "vibegrid:crew-appearance") {
        setAppearance(loadCrewAppearance());
        void hydrateCustomThemePalette().catch(() => {});
      }
    };
    void hydrateCustomThemePalette().catch(() => {});
    window.addEventListener(TEAMMATE_SPLIT_EVENT, onSplit);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("vibegrid:crew-appearance-changed", onAppearance);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TEAMMATE_SPLIT_EVENT, onSplit);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("vibegrid:crew-appearance-changed", onAppearance);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setNarrow(window.innerWidth < 760);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    saveCrewLayoutSnapshot({
      railWidth: 260,
      ...(activeTeammateId ? { activeId: activeTeammateId } : {}),
    });
  }, [infoOpen, activeTeammateId]);

  useEffect(() => {
    const refreshChannels = () => {
      void listCrewChannels().then(setChannels);
    };
    refreshChannels();
    window.addEventListener("vibegrid:crew-channels-changed", refreshChannels);
    return () => window.removeEventListener("vibegrid:crew-channels-changed", refreshChannels);
  }, []);

  useEffect(() => {
    setInfoOpen(false);
    setActiveSideThreadId(null);
    setPipDismissed(false);
    setBrowserTakenOver(false);
    if (splitTargetId === profile?.id) {
      setSplitTargetId(null);
    }
    if (!profile) {
      setSideThreads([]);
      return;
    }
    let cancelled = false;
    void listTeammateSideThreads(profile.id).then((rows) => {
      if (!cancelled) setSideThreads(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = matchCrewShortcut(event);
      if (!action) return;
      event.preventDefault();
      if (action === "crew.openHq") openTeammateUi(CREW_HQ_ID);
      else if (action === "crew.openWarRoom") openTeammateUi(CREW_WARROOM_ID);
      else if (action === "crew.openPlaybooks") setPlaybooksOpen(true);
      else if (action === "crew.toggleInfo") setInfoOpen((v) => !v);
      else if (action === "crew.nextTeammate" || action === "crew.prevTeammate") {
        if (state.profiles.length === 0) return;
        const idx = state.profiles.findIndex((p) => p.id === profile?.id);
        const step = action === "crew.nextTeammate" ? 1 : -1;
        const next = state.profiles[(idx + step + state.profiles.length) % state.profiles.length];
        if (next) openTeammateUi(next.id);
      } else if (action === "crew.nextAttention") {
        const waiting = state.profiles.find((p) => p.status === "waiting" && p.id !== profile?.id);
        if (waiting) openTeammateUi(waiting.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.profiles, profile?.id]);

  const activeSideThread = useMemo(
    () => (activeSideThreadId ? sideThreads.find((t) => t.threadId === activeSideThreadId) : undefined),
    [activeSideThreadId, sideThreads],
  );
  const effectiveSessionId = activeSideThread?.sessionId ?? profile?.sessionId;

  useEffect(() => {
    if (!profile || !effectiveSessionId) return;
    saveOpenTeammateId(profile.id);
    void markTeammateRead(profile.id).catch(() => {});
    const hasSession = sessions.some((s) => s.id === effectiveSessionId);
    if (!hasSession) {
      void getTeammateTurnBridge()
        ?.ensureSession({ ...profile, sessionId: effectiveSessionId })
        .catch(() => {});
    }
  }, [profile?.id, sessions, effectiveSessionId]);

  const session = useMemo(
    () => (effectiveSessionId ? sessions.find((s) => s.id === effectiveSessionId) : undefined),
    [effectiveSessionId, sessions],
  );

  const splitProfile = useMemo(
    () =>
      splitTargetId && splitTargetId !== profile?.id
        ? state.profiles.find((p) => p.id === splitTargetId)
        : undefined,
    [splitTargetId, profile?.id, state.profiles],
  );

  useEffect(() => {
    if (!splitProfile) return;
    const hasSplitSession = sessions.some((s) => s.id === splitProfile.sessionId);
    if (!hasSplitSession) {
      void getTeammateTurnBridge()?.ensureSession(splitProfile).catch(() => {});
    }
  }, [splitProfile, sessions]);

  const activeTask = useMemo(
    () => (activeTaskId ? state.tasks.find((t) => t.taskId === activeTaskId) : undefined),
    [activeTaskId, state.tasks],
  );

  useEffect(() => {
    if (
      activeTask &&
      profile &&
      activeTask.teammateId !== profile.id &&
      activeTask.teammateId !== splitTargetId
    ) {
      onTaskChange(null);
    }
  }, [activeTask, profile, splitTargetId, onTaskChange]);

  const running = useMemo(() => {
    if (!session) return false;
    return session.busy || session.blocks.some((b) => b.tool?.status === "running");
  }, [session]);

  const activeBrowserBlock = useMemo(() => {
    const blocks = session?.blocks ?? [];
    return [...blocks]
      .reverse()
      .find(
        (b) =>
          b.tool &&
          b.tool.status === "running" &&
          /browser|navigate|page|playwright/i.test(`${b.tool.kind ?? ""} ${b.tool.title ?? ""}`),
      );
  }, [session?.blocks]);

  const needsBrowserLogin = useMemo(() => {
    const blocks = session?.blocks ?? [];
    const last = [...blocks].reverse().find((b) => b.role === "assistant" && b.text.trim());
    return Boolean(
      last && /sign in privately|2fa|two-factor|login required|authenticate in browser/i.test(last.text),
    );
  }, [session?.blocks]);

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
    const activeChannel = channels.find((c) => c.channelId === activeChannelId);
    return (
      <div className="tm tm-shell" data-teammates-page={activeTeammateId ?? CREW_WARROOM_ID}>
        <CrewWarRoom
          key={activeChannelId ?? "crew"}
          channel={activeChannel}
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

  if (!state.loaded && !profile) {
    return <CrewStartupShell />;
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
    <div
      className="tm tm-shell relative"
      data-teammates-page={profile.id}
      data-crew-narrow={narrow ? "true" : undefined}
      data-bubble-style={appearance.bubbleStyle}
      data-backdrop={appearance.backdrop}
    >
      {appearance.backdropImageUrl ? (
        <div
          aria-hidden
          data-crew-custom-backdrop="true"
          className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-15"
          style={{ backgroundImage: `url("${appearance.backdropImageUrl.replace(/"/g, "%22")}")` }}
        />
      ) : null}
      <SpeakingBar />
      {activeBrowserBlock && !pipDismissed ? (
        <BrowserPipPreview
          teammateName={profile.name}
          url={activeBrowserBlock.tool?.detail || activeBrowserBlock.tool?.title || "Active browser tab"}
          onExpand={() => {
            if (!session) return;
            const rawDetail = activeBrowserBlock.tool?.detail ?? "";
            const urlMatch = rawDetail.match(/https?:\/\/\S+/i);
            if (isTauri() && urlMatch) {
              void invoke("browser_open_pane", {
                paneId: `crew-pip-${session.id}`,
                sessionId: session.id,
                url: urlMatch[0],
                rect: { x: 80, y: 80, width: 960, height: 680 },
              }).catch(() => onOpenInWorkspace(session.id));
            } else {
              onOpenInWorkspace(session.id);
            }
          }}
          onClose={() => setPipDismissed(true)}
        />
      ) : null}
      {needsBrowserLogin && session ? (
        <div className="fixed bottom-16 right-4 z-40 max-w-md">
          <BrowserSecretCard
            teammateName={profile.name}
            siteLabel="Isolated Browser Profile"
            takenOver={browserTakenOver}
            onTakeOver={() => {
              setBrowserTakenOver(true);
              if (isTauri()) {
                void invoke("browser_take_over", { sessionId: session.id }).catch(() => {});
              }
            }}
            onResumeTeammate={() => {
              setBrowserTakenOver(false);
              if (isTauri()) {
                void invoke("browser_hand_back", { sessionId: session.id }).catch(() => {});
              }
            }}
          />
        </div>
      ) : null}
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
        <div className="flex min-w-0 flex-1 flex-col">
          <TeammateThreadTabs
            threads={sideThreads}
            activeThreadId={activeSideThreadId}
            onSelectMain={() => setActiveSideThreadId(null)}
            onSelectThread={(tid) => setActiveSideThreadId(tid)}
            onCreateThread={() => {
              void createTeammateSideThread(profile.id, `Thread ${sideThreads.length + 1}`).then(
                (created) => {
                  setSideThreads((prev) => [...prev, created]);
                  setActiveSideThreadId(created.threadId);
                },
              );
            }}
            onRenameThread={(tid, title) => {
              setSideThreads((prev) =>
                prev.map((t) => (t.threadId === tid ? { ...t, title } : t)),
              );
              void renameTeammateSideThread(profile.id, tid, title);
            }}
            onArchiveThread={(tid) => {
              setSideThreads((prev) =>
                prev.map((t) => (t.threadId === tid ? { ...t, archivedAt: Date.now() } : t)),
              );
              if (activeSideThreadId === tid) setActiveSideThreadId(null);
              void archiveTeammateSideThread(profile.id, tid, true);
            }}
            onRestoreThread={(tid) => {
              setSideThreads((prev) =>
                prev.map((t) => (t.threadId === tid ? { ...t, archivedAt: null } : t)),
              );
              setActiveSideThreadId(tid);
              void archiveTeammateSideThread(profile.id, tid, false);
            }}
            onSetThreadModel={(tid, modelOverrideJson) => {
              setSideThreads((prev) =>
                prev.map((t) => (t.threadId === tid ? { ...t, modelOverrideJson } : t)),
              );
              void setTeammateSideThreadModel(profile.id, tid, modelOverrideJson);
              if (modelOverrideJson && session) {
                try {
                  const parsed = JSON.parse(modelOverrideJson) as { model?: string };
                  if (parsed.model) onModelChange(session.id, session.harness, parsed.model);
                } catch {
                }
              }
            }}
          />
          <ThreadPane
            key={`${profile.id}:${activeSideThreadId ?? "main"}`}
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
            onStartFreshChat={() => {
              void createTeammateSideThread(
                profile.id,
                `Fresh ${sideThreads.length + 1}`,
              ).then((created) => {
                setSideThreads((prev) => [...prev, created]);
                setActiveSideThreadId(created.threadId);
              });
            }}
            onOpenPlaybooks={() => setPlaybooksOpen(true)}
            jumpRequest={jumpRequest}
          />
        </div>
      ) : (
        <div className="grid flex-1 place-items-center text-[13px] text-content-muted">
          Opening {profile.name}…
        </div>
      )}

      {splitProfile ? (() => {
        const splitSession = sessions.find((s) => s.id === splitProfile.sessionId);
        return (
          <div
            className="flex min-w-[320px] flex-1 flex-col border-l border-[var(--tm-border)]"
            data-crew-split-pane={splitProfile.id}
          >
            <div className="flex items-center justify-between border-b border-[var(--tm-border)] px-3 py-1.5 text-[11.5px] text-content-muted">
              <span>Split view · {splitProfile.name}</span>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost"
                onClick={() => setSplitTargetId(null)}
              >
                Close split
              </button>
            </div>
            {splitSession ? (
              <ThreadPane
                key={splitProfile.id}
                profile={splitProfile}
                session={splitSession}
                sessions={sessions}
                running={Boolean(splitSession.busy)}
                visible
                composerFocused={false}
                infoOpen={false}
                onToggleInfo={() => {}}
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
              />
            ) : (
              <div className="grid flex-1 place-items-center text-[12px] text-content-muted">
                Opening {splitProfile.name}…
              </div>
            )}
          </div>
        );
      })() : null}

      {activeTask ? (
        <TaskPane
          task={activeTask}
          profile={state.profiles.find((p) => p.id === activeTask.teammateId) ?? profile}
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
          detectedFolders={sessions.map((s) => s.cwd).filter(Boolean)}
          onClose={() => {
            saveTeammateIntroSeen();
            setIntroOpen(false);
          }}
          onCreate={(payload) => {
            saveTeammateIntroSeen();
            setIntroOpen(false);
            const names = payload?.recommendation.teammates.filter((n) => n !== "Lead") ?? [];
            const existing = new Set(state.profiles.map((p) => p.name.toLowerCase()));
            const toCreate = names.filter((n) => !existing.has(n.toLowerCase()));
            if (toCreate.length === 0) {
              openNewTeammateDialog();
              return;
            }
            const harness =
              payload?.preferredProvider === "claude"
                ? "claude"
                : payload?.preferredProvider === "codex"
                  ? "codex"
                  : undefined;
            void Promise.all(
              toCreate.map((name) => {
                const tpl = TEAMMATE_TEMPLATES.find(
                  (t) => t.name.toLowerCase() === name.toLowerCase(),
                );
                return createTeammate({
                  requestId: crypto.randomUUID(),
                  name,
                  role: tpl?.role ?? `${name} specialist`,
                  mascot: tpl?.mascot ?? { shape: "clover", color: "#2fb36b" },
                  instructions: tpl?.instructions ?? `You are the ${name} teammate.`,
                  scope: { projects: "all", paths: [] },
                  ...(harness ? { chatHarness: harness } : {}),
                  autonomy: "auto",
                  pinned: true,
                }).catch(() => undefined);
              }),
            );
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
