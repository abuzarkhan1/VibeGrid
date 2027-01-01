import {crewRailEntries} from "../model/crewRail";
import {useCrewText} from "../model/crewI18n";
import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import type { Attachment, HarnessId, Session } from "../../sessions/model/session";
import type { ApprovalDecision } from "../../../integrations/harness/core/types";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { SessionPaneProps } from "../../sessions/ui/SessionPane";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { selectMainTeammate, useTeammatesState } from "../model/teammatesStore";
import { createTeammate, markTeammateRead } from "../model/teammatesActions";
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
import { TASK_VIEW, PLAYBOOK_VIEW } from "../model/crewTasks";
import { CrewTasksView } from "./CrewTasksView";
import { CrewWarRoom } from "./CrewWarRoom";
import { PlaybookRunnerModal } from "./PlaybookRunnerModal";
import { ThreadPane } from "./ThreadPane";
import { TaskPane } from "./TaskPane";
import { TeammateInfoPanel } from "./TeammateInfoPanel";
import { launchStarters } from "../model/starterCrew";
import { TeammatesIntro } from "./TeammatesIntro";
import { ProofCard } from "./ProofCard";
import { TeammateThreadTabs } from "./TeammateThreadTabs";
import {
  archiveTeammateSideThread,
  createTeammateSideThread,
  listTeammateSideThreads,
  reorderTeammateSideThreads,
  renameTeammateSideThread,
  setTeammateSideThreadModel,
  type TeammateSideThread,
} from "../model/teammateThreads";
import {
  listCrewChannels,
  type CrewChannelRecord,
} from "../model/crewChannels";
import { findNextAttentionTeammate, matchCrewShortcut } from "../model/crewShortcuts";
import {
  applyCachedCustomThemePaletteSync,
  hydrateCustomThemePalette,
  loadCrewAppearance,
  subscribeCustomThemePaletteHotReload,
} from "../model/crewAppearance";
import { CrewBackdropLayer } from "./CrewBackdropLayer";
import { CrewStartupShell, loadCrewLayoutSnapshot, saveCrewLayoutSnapshot } from "./CrewStartupShell";
import { SpeakingBar } from "./SpeakingBar";
import { BrowserPipPreview } from "./BrowserPipPreview";
import { BrowserSecretCard } from "./BrowserSecretCard";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type BrowserNeedsHumanSignal = {
  readonly sessionId: string;
  readonly paneId: string;
  readonly url: string;
  readonly host: string;
  readonly reason: string;
};

type BrowserLoginClearedSignal = {
  readonly sessionId: string;
  readonly paneId: string;
};

const PIP_POLL_INTERVAL_MS = 1_500;

function extractHostFromText(text: string): string | null {
  const match = text.match(/https?:\/\/([a-z0-9.-]+)/i);
  return match?.[1]?.toLowerCase() ?? null;
}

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
  const state = useTeammatesState(); const {t}=useCrewText();
  const main = selectMainTeammate(state.profiles);
  const playbookRoute = activeTeammateId === PLAYBOOK_VIEW;
  const isHqView = activeTeammateId === CREW_HQ_ID || playbookRoute;
  const [draft, setDraft] = useState<{text:string; teammateId?:string} | null>(null);
  useEffect(()=>{
    const receive = (event:Event)=>setDraft((event as CustomEvent).detail);
    window.addEventListener("crew:draft",receive);
    return ()=>window.removeEventListener("crew:draft",receive);
  },[]);
  const isChannelRoute = Boolean(activeTeammateId?.startsWith("channel:"));
  const activeChannelId = isChannelRoute
    ? activeTeammateId!.slice("channel:".length)
    : activeTeammateId === CREW_WARROOM_ID
      ? "crew"
      : null;
  const isWarRoomView = activeChannelId !== null;
  const profile: TeammateProfile | undefined =
    isHqView || isWarRoomView || activeTeammateId === TASK_VIEW
      ? undefined
      : state.profiles.find((p) => p.id === activeTeammateId) ?? main;

  const [section,setSection]=useState<"activity"|"memory">("activity");
  const [infoOpen, setInfoOpen] = useState(()=>window.innerWidth>=760 && !!loadCrewLayoutSnapshot().infoOpen);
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
  const [pipScreenshotSrc, setPipScreenshotSrc] = useState<string | undefined>(undefined);
  const [browserTakenOver, setBrowserTakenOver] = useState(false);
  const [browserLoginSignals, setBrowserLoginSignals] = useState<
    Record<string, BrowserNeedsHumanSignal>
  >({});
  const [dismissedFallbackBlockId, setDismissedFallbackBlockId] = useState<string | null>(null);
  const [startupLayout] = useState(loadCrewLayoutSnapshot);
  const [splitTargetId, setSplitTargetId] = useState<string | null>(()=>
    window.innerWidth>=960 && startupLayout.activeId===activeTeammateId ? startupLayout.splitTargetId??null:null);
  const [loadedThreadsFor,setLoadedThreadsFor]=useState<string>();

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
    applyCachedCustomThemePaletteSync();
    void hydrateCustomThemePalette().catch(() => {});
    const stopPaletteWatch = subscribeCustomThemePaletteHotReload();
    window.addEventListener(TEAMMATE_SPLIT_EVENT, onSplit);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("vibegrid:crew-appearance-changed", onAppearance);
    window.addEventListener("storage", onStorage);
    return () => {
      stopPaletteWatch();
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
    if (!activeTeammateId || (profile && loadedThreadsFor!==profile.id)) return;
    saveCrewLayoutSnapshot({
      ...(activeSideThreadId ? {sideThreadId:activeSideThreadId}:{}),
      ...(splitTargetId ? {splitTargetId}:{}),
      infoOpen,
      railWidth: document.querySelector(".crew-rail")?.getBoundingClientRect().width || loadCrewLayoutSnapshot().railWidth,
      ...(activeTeammateId ? { activeId: activeTeammateId } : {}),
    });
  }, [infoOpen, activeTeammateId, activeSideThreadId, splitTargetId, loadedThreadsFor, profile?.id]);

  useEffect(() => {
    const refreshChannels = () => {
      void listCrewChannels().then(setChannels);
    };
    refreshChannels();
    window.addEventListener("vibegrid:crew-channels-changed", refreshChannels);
    return () => window.removeEventListener("vibegrid:crew-channels-changed", refreshChannels);
  }, []);

  const previousProfile=useRef(profile?.id);
  useEffect(() => {
    if(previousProfile.current && previousProfile.current!==profile?.id)setInfoOpen(false);
    if(profile && sessionStorage.getItem("crew:showInfo")===profile.id){setInfoOpen(true);sessionStorage.removeItem("crew:showInfo");}
    previousProfile.current=profile?.id;
    setLoadedThreadsFor(undefined);
    setSideThreads([]);
    setActiveSideThreadId(null);
    setPipDismissed(false);
    setPipScreenshotSrc(undefined);
    setBrowserTakenOver(false);
    setDismissedFallbackBlockId(null);
    if (splitTargetId === profile?.id) {
      setSplitTargetId(null);
    }
    if (!profile) {
      setSideThreads([]);
      return;
    }
    let cancelled = false;
    const saved=loadCrewLayoutSnapshot();
    void listTeammateSideThreads(profile.id).then((rows) => {
      if (cancelled) return;
      setSideThreads(rows);
      if(saved.activeId===profile.id && saved.sideThreadId && rows.some(t=>t.threadId===saved.sideThreadId && t.teammateId===profile.id))
        setActiveSideThreadId(current=>current??saved.sideThreadId??null);
      setLoadedThreadsFor(profile.id);
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if(event.defaultPrevented || event.isComposing || event.repeat) return;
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
        const waiting = findNextAttentionTeammate(crewRailEntries(state,sessions),profile?.id)?.profile;
        if (waiting) openTeammateUi(waiting.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.profiles, state.tasks, state.delegations, sessions, profile?.id]);

  const activeSideThread = useMemo(
    () => (activeSideThreadId ? sideThreads.find((t) => t.threadId === activeSideThreadId && t.teammateId===profile?.id) : undefined),
    [activeSideThreadId, sideThreads,profile?.id],
  );
  const [readThreads,setReadThreads]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem("crew:readThreads")||"{}")??{};}catch{return {};}});
  const effectiveSessionId = activeSideThread?.sessionId ?? profile?.sessionId;

  const lastReply=(id:string)=>sessions.find(s=>s.id===id)?.blocks.filter(b=>b.role==="assistant"&&!b.internal).pop()?.id;
  const replyId=activeSideThread && lastReply(activeSideThread.sessionId);
  useEffect(()=>{
    if(!replyId||!effectiveSessionId||readThreads[effectiveSessionId]===replyId)return;
    const next={...readThreads,[effectiveSessionId]:replyId};
    setReadThreads(next);
    try{localStorage.setItem("crew:readThreads",JSON.stringify(next));}catch{}
  },[replyId,effectiveSessionId,readThreads]);
  useEffect(() => {
    if (!profile || !effectiveSessionId) return;
    saveOpenTeammateId(profile.id);
    void markTeammateRead(profile.id).catch(() => {});
    const hasSession = sessions.some((s) => s.id === effectiveSessionId);
    if (!hasSession) {
      let selection=profile.chatModelSelection;
      try{
        const saved=JSON.parse(activeSideThread?.modelOverrideJson??"null");
        if(typeof saved?.model==="string" && saved.model.trim())selection={...selection,model:saved.model};
      }catch{}
      void getTeammateTurnBridge()
        ?.ensureSession({ ...profile, chatModelSelection:selection, sessionId: effectiveSessionId })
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

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const unlisteners: Array<() => void> = [];
    void listen<BrowserNeedsHumanSignal>("crew-browser-needs-human", (event) => {
      if (!alive) return;
      const payload = event.payload;
      if (!payload || !payload.sessionId || !payload.host) return;
      setBrowserLoginSignals((prev) => ({
        ...prev,
        [payload.sessionId]: payload,
      }));
    }).then((unlisten) => {
      if (alive) unlisteners.push(unlisten);
      else unlisten();
    });
    void listen<BrowserLoginClearedSignal>("crew-browser-login-cleared", (event) => {
      if (!alive) return;
      const payload = event.payload;
      if (!payload || !payload.sessionId) return;
      setBrowserLoginSignals((prev) => {
        const existing = prev[payload.sessionId];
        if (!existing) return prev;
        if (payload.paneId && existing.paneId && existing.paneId !== payload.paneId) {
          return prev;
        }
        const next = { ...prev };
        delete next[payload.sessionId];
        return next;
      });
      setBrowserTakenOver(false);
    }).then((unlisten) => {
      if (alive) unlisteners.push(unlisten);
      else unlisten();
    });
    return () => {
      alive = false;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);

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

  const pipActive = Boolean(activeBrowserBlock && !pipDismissed && session);

  useEffect(() => {
    if (!pipActive || !session) {
      setPipScreenshotSrc(undefined);
      return;
    }
    if (!isTauri()) return;
    let cancelled = false;
    const sessionId = session.id;
    const poll = () => {
      void invoke<string | null>("crew_browser_pip_capture", { sessionId })
        .then((path) => {
          if (cancelled) return;
          if (typeof path === "string" && path.trim().length > 0) {
            setPipScreenshotSrc(`${convertFileSrc(path)}?t=${Date.now()}`);
          } else {
            setPipScreenshotSrc(undefined);
          }
        })
        .catch(() => {
          if (!cancelled) setPipScreenshotSrc(undefined);
        });
    };
    poll();
    const timer = window.setInterval(poll, PIP_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pipActive, session?.id]);

  const activeBrowserLoginSignal = session ? browserLoginSignals[session.id] ?? null : null;

  const fallbackBrowserLoginBlock = useMemo(() => {
    const blocks = session?.blocks ?? [];
    const last = [...blocks].reverse().find((b) => b.role === "assistant" && b.text.trim());
    if (
      last &&
      /sign in privately|2fa|two-factor|login required|authenticate in browser/i.test(last.text)
    ) {
      return last;
    }
    return null;
  }, [session?.blocks]);

  const browserLoginHost = useMemo(() => {
    if (activeBrowserLoginSignal) return activeBrowserLoginSignal.host;
    if (fallbackBrowserLoginBlock && fallbackBrowserLoginBlock.id !== dismissedFallbackBlockId) {
      return extractHostFromText(fallbackBrowserLoginBlock.text) ?? t("crew.browser.fallbackHost");
    }
    return null;
  }, [activeBrowserLoginSignal, fallbackBrowserLoginBlock, dismissedFallbackBlockId, t]);

  const mergeTask = mergeCard
    ? state.tasks.find(
        (t) =>
          t.taskId === (mergeCard.payload.taskId as string | undefined) ||
          (t.progress?.pr && t.progress.pr.number === (mergeCard.payload.prNumber as number)),
      )
    : undefined;

  if (activeTeammateId === TASK_VIEW) {
    return <div className="tm tm-shell" data-teammates-page={TASK_VIEW}>
      <CrewTasksView sessions={sessions} draft={draft} clearDraft={()=>setDraft(null)} />
      {playbooksOpen && <PlaybookRunnerModal onClose={()=>setPlaybooksOpen(false)} />}
    </div>;
  }
  if (isHqView) {
    return (
      <div className="tm tm-shell" data-teammates-page={CREW_HQ_ID}>
        <CrewHqView onSourceMessage={(mate,blockId)=>{setJumpRequest({blockId,nonce:Date.now()});openTeammateUi(mate);}}
          sessions={sessions}
          onQuestionReply={onQuestionReply}
          onOpenTeammate={(id) => openTeammateUi(id)}
          onOpenTask={(teammateId, taskId) => openTeammateUi(teammateId, taskId)}
          onOpenWarRoom={() => openTeammateUi(CREW_WARROOM_ID)}
          onOpenPlaybooks={() => setPlaybooksOpen(true)}
        />
        {playbooksOpen || playbookRoute ? (
          <PlaybookRunnerModal
            key={activeTaskId ?? ""}
            initialId={playbookRoute ? activeTaskId : null}
            defaultCwd={sessions[0]?.cwd}
            onClose={() => {setPlaybooksOpen(false); if(playbookRoute) openTeammateUi(CREW_HQ_ID)}}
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
          requestedChannelId={activeChannelId ?? "crew"}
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

  const createThread = () => {
    void createTeammateSideThread(profile.id, `Thread ${sideThreads.length + 1}`).then(
      (created) => {
        setSideThreads((prev) => [...prev, created]);
        setActiveSideThreadId(created.threadId);
      },
    );
  };

  return (
    <div
      className="tm tm-shell relative"
      data-teammates-page={profile.id}
      data-crew-narrow={narrow ? "true" : undefined}
      data-bubble-style={appearance.bubbleStyle}
      data-backdrop={appearance.backdrop}
    >
      <CrewBackdropLayer
        backdrop={appearance.backdrop}
        backdropImageUrl={appearance.backdropImageUrl}
      />
      <SpeakingBar />
      {activeBrowserBlock && !pipDismissed ? (
        <BrowserPipPreview
          teammateName={profile.name}
          url={activeBrowserBlock.tool?.detail || activeBrowserBlock.tool?.title || "Active browser tab"}
          screenshotSrc={pipScreenshotSrc}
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
          onClose={() => {
            setPipDismissed(true);
            setPipScreenshotSrc(undefined);
            if (isTauri() && session) {
              void invoke("crew_browser_pip_cleanup", { sessionId: session.id }).catch(() => {});
            }
          }}
        />
      ) : null}
      {browserLoginHost && session ? (
        <div className="fixed bottom-16 right-4 z-40 max-w-md">
          <BrowserSecretCard
            teammateName={profile.name}
            siteLabel={browserLoginHost}
            takenOver={browserTakenOver}
            onTakeOver={() => {
              setBrowserTakenOver(true);
              if (isTauri()) {
                void invoke("browser_take_over", { sessionId: session.id }).catch(() => {});
              }
            }}
            onResumeTeammate={() => {
              setBrowserTakenOver(false);
              setBrowserLoginSignals((prev) => {
                if (!prev[session.id]) return prev;
                const next = { ...prev };
                delete next[session.id];
                return next;
              });
              if (fallbackBrowserLoginBlock) {
                setDismissedFallbackBlockId(fallbackBrowserLoginBlock.id);
              }
              if (isTauri()) {
                void invoke("browser_hand_back", { sessionId: session.id }).catch(() => {});
              }
            }}
            onDismiss={() => {
              setBrowserTakenOver(false);
              setBrowserLoginSignals((prev) => {
                if (!prev[session.id]) return prev;
                const next = { ...prev };
                delete next[session.id];
                return next;
              });
              if (fallbackBrowserLoginBlock) {
                setDismissedFallbackBlockId(fallbackBrowserLoginBlock.id);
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
          {sideThreads.length > 0 ? (
          <TeammateThreadTabs
            threads={sideThreads}
            activity={id=>sessions.find(s=>s.id===id)?.busy?"Working":id!==effectiveSessionId && lastReply(id) && readThreads[id]!==lastReply(id)?"Unread":undefined}
            onReorder={ids=>{
              setSideThreads(prev=>[...prev].sort((a,b)=>ids.indexOf(a.threadId)-ids.indexOf(b.threadId)));
              void reorderTeammateSideThreads(profile.id,ids);
            }}
            activeThreadId={activeSideThreadId}
            onSelectMain={() => setActiveSideThreadId(null)}
            onSelectThread={(tid) => setActiveSideThreadId(tid)}
            onCreateThread={createThread}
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
              if(!modelOverrideJson && session && tid===activeSideThreadId && profile.chatModelSelection.model){
                onModelChange(session.id,session.harness,profile.chatModelSelection.model);
              }
              if (modelOverrideJson && session && tid===activeSideThreadId) {
                try {
                  const parsed = JSON.parse(modelOverrideJson) as { model?: string };
                  if (parsed.model) onModelChange(session.id, session.harness, parsed.model);
                } catch {
                }
              }
            }}
          />
          ) : null}
          <ThreadPane
            key={`${profile.id}:${activeSideThreadId ?? "main"}`}
            profile={profile}
            session={session}
            sessions={sessions}
            running={running}
            visible
            composerFocused
            {...(sideThreads.length ? {} : { onNewThread: createThread })}
            infoOpen={infoOpen}
            onToggleInfo={() => {setSection("activity");setInfoOpen((open) => !open)}}
            onSection={tab=>{setSection(tab);setInfoOpen(true)}}
            onOpenTask={(taskId) => onTaskChange(taskId)}
            onOpenInWorkspace={onOpenInWorkspace}
            onStop={onStop}
            onQuestionReply={onQuestionReply}
            onModelChange={onModelChange}
            onModelSettingsChange={onModelSettingsChange}
            onSubmit={onSubmit}
            onSteerQueuedMessage={sessionPaneProps.onSteerQueuedMessage} onDeleteQueuedMessage={onDeleteQueuedMessage}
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
                onSteerQueuedMessage={sessionPaneProps.onSteerQueuedMessage} onDeleteQueuedMessage={onDeleteQueuedMessage}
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
        <TeammateInfoPanel key={profile.id+section} initialTab={section}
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
          onCreate={(inputs) => launchStarters(inputs, createTeammate)}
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
