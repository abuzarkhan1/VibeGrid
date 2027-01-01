import {openUrl} from "@tauri-apps/plugin-opener";
import {CrewBriefing} from "./CrewBriefing";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Clock, Laptop, Lock, Mic, Plus, Settings, Square, WandSparkles, X } from "../../../shared/ui/icons";
import type { Attachment, HarnessId, Session } from "../../sessions/model/session";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { Mascot } from "../kit/Mascot";
import { ModelPicker, ModelControlPills } from "../../sessions/ui/ModelPicker";
import { MessageQueue } from "../../sessions/ui/MessageQueue";
import { TranscriptFind } from "../../sessions/ui/TranscriptFind";
import { useDictation } from "../../sessions/ui/useDictation";
import { usePromptEnhance } from "../../sessions/ui/usePromptEnhance";
import { VibeComposer } from "../../vibes/ui/VibeComposer";
import { useVibeTranscript } from "../../vibes/hooks/useVibeTranscript";
import type { QuoteRequest } from "../../sessions/model/quoteDraft";
import {
  TeammateRevisionConflict,
  setTeammateStatus,
  updateTeammate,

} from "../model/teammatesActions";
import { controlTask } from "../model/crewTaskControl";
import {TaskDiffModal} from "./TaskDiffModal";
import { getTeammatesState, refreshTeammates, useTeammatesState } from "../model/teammatesStore";
import { countUnreadSince } from "../model/unread.logic";
import { openEditTeammateDialog } from "../model/teammateUiBus";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  loadTeammateCapabilities,
  type TeammateCapabilities,
} from "../model/capabilityGuard";
import { loadTeammateUsageSummaries } from "../model/teammateSpend";
import {
  listPinnedMessages,
  removePinnedMessage,
  togglePinnedMessage,
  type PinnedMessageRecord,
} from "../model/pinnedMessages";
import {
  applyComposerInsertion,
  detectComposerTrigger,
  extractMentionedTeammates,
  type ComposerTrigger,
} from "../model/crewComposerTokens";
import {
  CrewComposerOverlay,
  useCrewAutocompleteItems,
  type CrewAutocompleteItem,
} from "./CrewComposerOverlay";
import { Transcript } from "./Transcript";
import { MessageList } from "./MessageList";
import { QuestionCard } from "./QuestionCard";
import { ApprovalTray } from "./ApprovalTray";
import { CrewRunDock } from "./CrewRunDock";
import { PinnedMessagesPopover } from "./PinnedMessagesPopover";
import { CrewContextPopover } from "./CrewContextPopover";
import { ComposerStackCard } from "./ComposerStackCard";
import { VoiceRecordingMorph } from "./VoiceRecordingMorph";
import type { CrewScrollRailAnchor } from "./CrewScrollRail";
import {getTeammateTurnBridge} from "../model/teammateTurnBridge";
import { loadTeammateBusyPrefs } from "../model/busyMessageMode";
import { useCrewText } from "../model/crewI18n";
import { parseMeetSlashCommand } from "../model/crewSpeech";
import { Modal } from "../../../shared/ui/Modal";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ThreadPane({
  profile,
  session,
  sessions,
  running,
  visible,
  composerFocused,
  composerFocusToken,
  infoOpen,
  onToggleInfo,
  onSection,
  onNewThread,
  onOpenTask,
  onOpenInWorkspace,
  onStop,
  onQuestionReply,
  onModelChange,
  onModelSettingsChange,
  onSubmit,
  onSteerQueuedMessage,
  onDeleteQueuedMessage,
  onEditQueuedMessage,
  onResumeQueue,
  onOpenFile,
  onOpenArtifact,
  onOpenMergeProof,
  onCompactContext,
  onStartFreshChat,
  onOpenPlaybooks,
  jumpRequest,
}: {
  readonly profile: TeammateProfile;
  readonly session: Session;
  readonly sessions: readonly Session[];
  readonly running: boolean;
  readonly visible: boolean;
  readonly composerFocused: boolean;
  readonly composerFocusToken?: number | undefined;
  readonly infoOpen: boolean;
  readonly onSection?: (tab:"memory"|"activity")=>void;
  readonly onNewThread?: (() => void) | undefined;
  readonly onToggleInfo: () => void;
  readonly onOpenTask: (taskId: string) => void;
  readonly onOpenInWorkspace: (sessionId: string) => void;
  readonly onStop: (sessionId: string) => void;
  readonly onQuestionReply: (sessionId: string, requestId: number, reply: UserQuestionReply) => void;
  readonly onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  readonly onModelSettingsChange: (sessionId: string, settings: Record<string, string>) => void;
  readonly onSubmit: (sessionId: string, text: string, attachments: Attachment[]) => boolean | void | Promise<boolean | void>;
  readonly onSteerQueuedMessage?: (sessionId:string,messageId:string)=>void;
  readonly onDeleteQueuedMessage: (sessionId: string, messageId: string) => void;
  readonly onEditQueuedMessage: (sessionId: string, messageId: string, text: string) => void;
  readonly onResumeQueue: (sessionId: string) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onOpenArtifact?: ((sessionId: string, artifactId: string) => void) | undefined;
  readonly onOpenMergeProof?: ((card: TeammateCard) => void) | undefined;
  readonly onCompactContext?: ((sessionId: string) => boolean) | undefined;
  readonly onStartFreshChat?: (() => void) | undefined;
  readonly onOpenPlaybooks?: (() => void) | undefined;
  readonly jumpRequest?: { readonly blockId: string; readonly nonce: number } | null | undefined;
}) {
  const crewState = useTeammatesState();
  const { t } = useCrewText();
  const [quoteRequest, setQuoteRequest] = useState<QuoteRequest | undefined>(undefined);
  const [readAtOnOpen] = useState<number | undefined>(() => profile.readAt ?? Date.now());
  const [jumpTarget, setJumpTarget] = useState<{ blockId: string; nonce: number } | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<{ text: string; caret: number }>({ text: "", caret: 0 });
  const [externalDraft, setExternalDraft] = useState<{ id: number; text: string; caret?: number } | undefined>(undefined);
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [activeSearchBlockId, setActiveSearchBlockId] = useState<string | null>(null);
  const [pins, setPins] = useState<PinnedMessageRecord[]>([]);
  const [capabilities, setCapabilities] = useState<TeammateCapabilities>(DEFAULT_TEAMMATE_CAPABILITIES);
  const [dailyLimitUsd, setDailyLimitUsd] = useState<number | null>(null);
  const [pendingNextModel, setPendingNextModel] = useState<string | null>(null);
  const [meetConsentUrl, setMeetConsentUrl] = useState<string | null>(null);
  const [meetingError,setMeetingError]=useState("");
  const [activeMeetUrl, setActiveMeetUrl] = useState<string | null>(null);
  const externalDraftSeq = useRef(0);
  const { blocks: transcriptBlocks, hasEarlier, loadEarlier, reveal } = useVibeTranscript(
    session,
    true,
  );

  const pinScope = `dm:${profile.id}`;
  useEffect(() => {
    let cancelled = false;
    void listPinnedMessages(pinScope).then((rows) => {
      if (!cancelled) setPins(rows);
    });
    void loadTeammateCapabilities(profile.id).then((caps) => {
      if (!cancelled) setCapabilities(caps);
    });
    void loadTeammateUsageSummaries(profile.id).then((rows) => {
      if (!cancelled) setDailyLimitUsd(rows[0]?.dailyLimitUsd ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [pinScope, profile.id, profile.revision]);

  useEffect(() => {
    if (!running && pendingNextModel) setPendingNextModel(null);
  }, [running, pendingNextModel]);

  const pinnedIdSet = useMemo(() => new Set(pins.map((p) => p.messageId)), [pins]);

  const railAnchors = useMemo<CrewScrollRailAnchor[]>(() => {
    const out: CrewScrollRailAnchor[] = [];
    for (let i = 0; i < transcriptBlocks.length; i += 1) {
      const b = transcriptBlocks[i]!;
      if (b.role !== "user" || b.internal || !b.text.trim()) continue;
      const nextReply = transcriptBlocks
        .slice(i + 1)
        .find((n) => n.role === "assistant" && !n.tool && !n.internal && n.text.trim().length > 0);
      out.push({
        id: b.id,
        prompt: b.text.trim(),
        replyPreview: nextReply?.text.trim(),
      });
    }
    return out;
  }, [transcriptBlocks]);

  const [showDiff,setShowDiff]=useState(false);
  const latestChange=crewState.tasks.filter(t=>t.teammateId===profile.id && t.branch).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  const ownActiveTasks = useMemo(
    () =>
      crewState.tasks.filter(
        (t) =>
          t.teammateId === profile.id &&
          (t.state === "waiting" || t.state === "working" || t.state === "starting" || t.state === "queued"),
      ),
    [crewState.tasks, profile.id],
  );

  const ownActiveDelegations = useMemo(
    () =>
      crewState.delegations.filter(
        (d) =>
          (d.fromTeammateId === profile.id || d.toTeammateId === profile.id) &&
          (d.state === "sent" ||
            d.state === "working" ||
            d.state === "waiting" ||
            d.state === "awaiting-start"),
      ),
    [crewState.delegations, profile.id],
  );

  const guardrailSummary = useMemo(() => {
    const tags: string[] = [];
    if (!capabilities.canWriteFiles) tags.push("Read-only");
    if (!capabilities.canRunShell) tags.push("No shell");
    if (!capabilities.canUseBrowser) tags.push("No browser");
    if (capabilities.enforcePathScope) tags.push("Scoped");
    if (dailyLimitUsd != null) tags.push(`$${dailyLimitUsd}/d`);
    return tags;
  }, [capabilities, dailyLimitUsd]);

  const jumpToBlock = useCallback(
    async (blockId: string | null) => {
      setActiveSearchBlockId(blockId);
      if (!blockId) return false;
      if (!transcriptBlocks.some((b) => b.id === blockId)) {
        await reveal(blockId).catch(() => false);
      }
      setJumpTarget({ blockId, nonce: Date.now() });
      return true;
    },
    [transcriptBlocks, reveal],
  );

  const rawTrigger: ComposerTrigger | null = useMemo(
    () => detectComposerTrigger(draftState.text, draftState.caret),
    [draftState.text, draftState.caret],
  );
  const triggerKey = rawTrigger ? `${rawTrigger.kind}:${rawTrigger.start}:${rawTrigger.query}` : null;
  const trigger = triggerKey && triggerKey !== dismissedTriggerKey ? rawTrigger : null;
  const autocompleteItems = useCrewAutocompleteItems({
    trigger,
    profiles: crewState.profiles,
    pinnedSkills: profile.pinnedSkills,
    harness: session.harness,
    cwd: session.cwd,
    sessionId: session.id,
  });

  useEffect(() => {
    setActiveAutocompleteIndex(0);
  }, [triggerKey]);

  const pushExternalDraft = useCallback((text: string, caret?: number) => {
    externalDraftSeq.current += 1;
    setExternalDraft({ id: externalDraftSeq.current, text, ...(caret !== undefined ? { caret } : {}) });
  }, []);

  const dictation = useDictation(
    useCallback(
      (spoken: string) => {
        const clean = spoken.trim();
        if (!clean) return;
        const current = draftState.text;
        const next = current.trim() ? `${current.trimEnd()} ${clean}` : clean;
        pushExternalDraft(next, next.length);
      },
      [draftState.text, pushExternalDraft],
    ),
  );

  const promptEnhance = usePromptEnhance(
    useMemo(
      () => ({
        harness: session.harness,
        cwd: session.cwd,
        model: session.model,
        ...(session.modelSettings ? { modelSettings: session.modelSettings } : {}),
        ...(session.providerAccountId ? { providerAccountId: session.providerAccountId } : {}),
      }),
      [session.harness, session.cwd, session.model, session.modelSettings, session.providerAccountId],
    ),
  );

  const pickAutocomplete = useCallback(
    (item: CrewAutocompleteItem) => {
      if (!trigger) return;
      if (item.kind === "command" && item.command.action === "compact") {
        onCompactContext?.(session.id);
        pushExternalDraft("", 0);
        return;
      }
      if (item.kind === "command" && item.command.action === "playbook") {
        pushExternalDraft("", 0);
        onOpenPlaybooks?.();
        return;
      }
      const next = applyComposerInsertion(draftState.text, trigger, item.insertText);
      pushExternalDraft(next.text, next.caret);
    },
    [trigger, draftState.text, onCompactContext, onOpenPlaybooks, session.id, pushExternalDraft],
  );

  useEffect(() => {
    if (!jumpRequest) return;
    let cancelled = false;
    void (async () => {
      if (!transcriptBlocks.some((b) => b.id === jumpRequest.blockId)) {
        await reveal(jumpRequest.blockId).catch(() => false);
      }
      if (!cancelled) setJumpTarget({ ...jumpRequest });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpRequest]);

  const mood =
    profile.status === "working" || running
      ? "working"
      : profile.status === "waiting"
        ? "waiting"
        : profile.status === "paused"
          ? "paused"
          : "idle";
  const revisionKey = `${transcriptBlocks.length}:${transcriptBlocks[0]?.id ?? ""}:${transcriptBlocks[transcriptBlocks.length - 1]?.text.length ?? 0}:${running}`;

  const persistModelField = useCallback(
    async (patch: { chatHarness?: HarnessId; chatModel?: string } | { chatModelSettings: Record<string, string> }) => {
      setModelError(null);
      try {
        await updateTeammate(profile.id, patch, profile.revision);
      } catch (firstError) {
        if (firstError instanceof TeammateRevisionConflict || (firstError as { name?: string })?.name === "TeammateRevisionConflict") {
          await refreshTeammates().catch(() => undefined);
          const fresh = getTeammatesState().profiles.find((p) => p.id === profile.id);
          try {
            await updateTeammate(profile.id, patch, fresh?.revision ?? profile.revision);
            return;
          } catch (retryError) {
            setModelError(errorMessage(retryError));
            return;
          }
        }
        setModelError(errorMessage(firstError));
      }
    },
    [profile.id, profile.revision],
  );

  const handleModelChange = (harness: HarnessId, model: string) => {
    if (running) setPendingNextModel(model);
    onModelChange(session.id, harness, model);
    if(session.id===profile.sessionId)void persistModelField({ chatHarness: harness, chatModel: model });
  };

  const handleSettingsChange = (settings: Record<string, string>) => {
    onModelSettingsChange(session.id, settings);
    if(session.id===profile.sessionId)void persistModelField({ chatModelSettings: settings });
  };


  const holdTimer=useRef<number|undefined>(undefined);
  const holdActive=useRef(false);
  const ignoreClick=useRef(false);
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{
    if(dictation.status!=="listening")return;
    setSeconds(0);
    const timer=window.setInterval(()=>setSeconds(n=>n+1),1000);
    return ()=>clearInterval(timer);
  },[dictation.status]);
  useEffect(()=>{
    const release=()=>{
      clearTimeout(holdTimer.current);
      if(holdActive.current){
        holdActive.current=false;
        dictation.stop();
      }
    };
    const keyRelease=(e:KeyboardEvent)=>{if(e.code==="Space"&&holdActive.current){e.preventDefault();release();}};
    window.addEventListener("keyup",keyRelease);
    window.addEventListener("pointerup",release);
    window.addEventListener("pointercancel",release);
    window.addEventListener("blur",release);
    return ()=>{clearTimeout(holdTimer.current);window.removeEventListener("keyup",keyRelease);window.removeEventListener("pointerup",release);window.removeEventListener("pointercancel",release);window.removeEventListener("blur",release);};
  },[dictation.stop]);
  const meetingSession=useRef("");
  const [transcribing,setTranscribing]=useState(false);
  const meetingVoice=useDictation(text=>{
    if(!activeMeetUrl || meetingSession.current!==session.id)return;
    pushExternalDraft([draftState.text,text.trim()].filter(Boolean).join("\n"));
  });
  useEffect(()=>{
    if(!transcribing || !activeMeetUrl || meetingSession.current!==session.id)return;
    if(meetingVoice.error){setTranscribing(false);return;}
    if(meetingVoice.status!=="idle" || dictation.status!=="idle")return;
    const timer=window.setTimeout(meetingVoice.toggle,250);
    return ()=>clearTimeout(timer);
  },[transcribing,activeMeetUrl,session.id,meetingVoice.status,meetingVoice.toggle,meetingVoice.error,dictation.status]);
  const leaveMeeting=()=>{
    setTranscribing(false);
    meetingSession.current="";
    meetingVoice.abort();
    setActiveMeetUrl(null);
    setMeetConsentUrl(null);
  };
  useEffect(()=>{
    setActiveMeetUrl(null);
    setTranscribing(false);
    setMeetConsentUrl(null);
    return ()=>{meetingSession.current="";meetingVoice.abort();};
  },[session.id,meetingVoice.abort]);
  const canSendNowSteer = running && !!onSteerQueuedMessage;
  const handleSendQueuedNow = (messageId:string) => onSteerQueuedMessage?.(session.id,messageId);

  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col"
      data-has-composer="true"
      data-sectioned={onSection ? "true" : undefined}
      aria-label={`Chat with ${profile.name}`}
    >
      <div className="tm-thread-pane__top">
        <div className="tm-thread-strip">
          <button
            type="button"
            className="tm-name-pill"
            onClick={onToggleInfo}
            aria-expanded={infoOpen}
            aria-label={`Toggle ${profile.name} details`}
            title={profile.role || profile.name}
          >
            <Mascot
              shape={profile.mascot.shape}
              color={profile.mascot.color}
              size="pill"
              mood={mood}
              seed={profile.id}
              main={profile.kind === "main"}
            />
            <span className="tm-name-pill__name">{profile.name}</span>
            <span className="tm-name-pill__role hidden sm:inline" title={session.cwd}>
              {onSection
                ? [running ? "Working" : profile.status === "paused" ? "Paused" : "", session.cwd?.split(/[\\/]/).filter((part)=>part && part!=="~").pop()].filter(Boolean).join(" · ") || profile.role
                : profile.role}
            </span>
          </button>
          <div className="tm-thread-controls">
            {onSection ? (
              <div className="crew-chat-tabs" role="group" aria-label={`${profile.name} details`}>
                <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={()=>onSection("activity")}>
                  Tasks{ownActiveTasks.length ? <span className="crew-count">{ownActiveTasks.length}</span> : null}
                </button>
                {latestChange ? (
                  <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={()=>setShowDiff(true)}>Changes</button>
                ) : null}
                <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={()=>onSection("memory")}>Memory</button>
              </div>
            ) : null}
            {guardrailSummary.length > 0 ? (
              <button
                type="button"
                className="tm-header-pill tm-header-pill--guard"
                title={`Active guardrails: ${guardrailSummary.join(" · ")} — click to configure`}
                aria-label={`Active guardrails: ${guardrailSummary.join(", ")}`}
                onClick={() => openEditTeammateDialog(profile.id, { tab: "guardrails" })}
              >
                <Lock className="size-3" />
                <span className="hidden md:inline">{guardrailSummary.slice(0, 2).join(" · ")}</span>
              </button>
            ) : null}
            {pendingNextModel ? (
              <details className="relative">
                <summary className="tm-header-pill cursor-pointer"><Clock className="size-3" />Next turn</summary>
                <div className="absolute right-0 z-30 mt-2 w-52 rounded-lg border border-[var(--tm-border)] bg-surface p-3 text-xs shadow-lg">
                  The current turn will finish first. The next message will use <strong>{pendingNextModel}</strong>.
                </div>
              </details>
            ) : null}
            <PinnedMessagesPopover
              pins={pins}
              onJump={(id) => void jumpToBlock(id)}
              onRemove={(id) => {
                void removePinnedMessage(pinScope, id).then(setPins);
              }}
            />
            {running ? (
              <button
                type="button"
                className="tm-icon-btn"
                title={`Stop ${profile.name}`}
                aria-label={`Stop ${profile.name}`}
                onClick={() => onStop(session.id)}
              >
                <Square className="size-3.5 fill-current" />
              </button>
            ) : null}
            {onNewThread ? (
              <button
                type="button"
                className="tm-icon-btn"
                title="New side thread"
                aria-label="New side thread"
                onClick={onNewThread}
              >
                <Plus className="size-4" />
              </button>
            ) : null}
            <button
              type="button"
              className="tm-icon-btn"
              title="Open in workspace"
              aria-label="Open in workspace"
              onClick={() => onOpenInWorkspace(session.id)}
            >
              <Laptop className="size-3.5" />
            </button>
            <button
              type="button"
              className="tm-icon-btn"
              title={`Edit ${profile.name}`}
              aria-label={`Edit ${profile.name}`}
              onClick={() => openEditTeammateDialog(profile.id)}
            >
              <Settings className="size-3.5" />
            </button>
            {infoOpen ? (
              <button
                type="button"
                className="tm-icon-btn sm:hidden"
                title="Close details"
                aria-label="Close details"
                onClick={onToggleInfo}
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {profile.kind==="main"&&onSection&&<CrewBriefing/>}
      {showDiff&&latestChange&&<TaskDiffModal task={latestChange} onClose={()=>setShowDiff(false)}/>}
      <div className="tm-thread-body relative">
        <TranscriptFind
          blocks={transcriptBlocks}
          visible={visible}
          focused={composerFocused}
          onNavigate={(blockId) => jumpToBlock(blockId)}
        />
        <Transcript
          sessionKey={session.id}
          revisionKey={revisionKey}
          unreadSinceBottom={countUnreadSince(transcriptBlocks, readAtOnOpen)}
          hasMore={hasEarlier}
          onLoadOlder={() => void loadEarlier()}
          railAnchors={railAnchors}
          onRailJump={(id) => void jumpToBlock(id)}
          activeWork={[...ownActiveTasks.map(t=>t.taskId),...ownActiveDelegations.map(d=>d.delegationId)]}
          topOverlay={
            <CrewRunDock
              activeTasks={ownActiveTasks}
              activeDelegations={ownActiveDelegations}
              onOpenTask={onOpenTask}
              onStopTask={(taskId) => {
                const target = ownActiveTasks.find((t) => t.taskId === taskId);
                if (!target) return;
                void controlTask(target,"stop").catch(e=>setModelError(String(e)));
              }}
            />
          }
        >
          <MessageList
            profile={profile}
            session={{ ...session, blocks: transcriptBlocks }}
            running={running}
            readAtOnOpen={readAtOnOpen}
            onOpenTask={onOpenTask}
            onQuote={(text) =>
              setQuoteRequest({ id: Date.now(), text, mode: "quote" })
            }
            onAskSelection={(text) => {
              const quoted = `> ${text.replace(/\n/g, "\n> ")}\n\n`;
              pushExternalDraft(quoted, quoted.length);
            }}
            onExplainSelection={(text) => {
              const prompt = `Explain this clearly:\n\n> ${text.replace(/\n/g, "\n> ")}`;
              void onSubmit(session.id, prompt, []);
            }}
            activeSearchBlockId={activeSearchBlockId}
            pinnedMessageIds={pinnedIdSet}
            onTogglePin={(blockId, snippet, authorName) => {
              void togglePinnedMessage({
                scopeKey: pinScope,
                messageId: blockId,
                snippet,
                authorName,
              }).then((res) => setPins(res.list));
            }}
            {...(onOpenArtifact ? { onOpenArtifact } : {})}
            onOpenFile={onOpenFile}
            {...(onOpenMergeProof ? { onOpenMergeProof } : {})}
            jumpTarget={jumpTarget}
            sessions={sessions}
          />
        </Transcript>
      </div>

      <div className="tm-composer-zone">
        <div className="flex flex-col gap-1.5">
          <ApprovalTray teammateId={profile.id} sessions={sessions} onReview={onOpenTask} />
          <ComposerStackCard open={/^> /m.test(draftState.text)}>
            <div className="tm-quote-preview flex items-center gap-2 px-3 py-1 text-xs">
              <span className="truncate flex-1">{draftState.text.match(/^> (.*)/m)?.[1]}</span>
              <button type="button" aria-label="Remove quoted passage" onClick={()=>pushExternalDraft(draftState.text.replace(/^(?:> [^\n]*(?:\n|$))+/m,"").trimStart())}>×</button>
            </div>
          </ComposerStackCard>
          <ComposerStackCard open={(session.queuedMessages?.length ?? 0) > 0}>
            <MessageQueue
              messages={session.queuedMessages ?? []}
              status={session.queueStatus}
              sendingId={session.sendingQueuedMessageId}
              busy={running}
              onDelete={(messageId) => onDeleteQueuedMessage(session.id, messageId)}
              onEdit={(messageId, text) => onEditQueuedMessage(session.id, messageId, text)}
              onResume={() => onResumeQueue(session.id)}
              {...(canSendNowSteer
                ? {
                    onSendNow: handleSendQueuedNow,
                    sendNowLabel: t("crew.queue.sendNowSteer"),
                  }
                : {})}
              variant="messages"
            />
          </ComposerStackCard>
          <ComposerStackCard open={Boolean(session.pendingQuestion)}>
            {session.pendingQuestion ? (
              <div className="mb-1">
                <QuestionCard
                  key={`${session.id}:${session.pendingQuestion.requestId}`}
                  prompt={session.pendingQuestion}
                  onReply={(requestId, reply) => onQuestionReply(session.id, requestId, reply)}
                />
              </div>
            ) : null}
          </ComposerStackCard>
          {modelError || dictation.error || promptEnhance.error ? (
            <div role="alert" className="tm-inline-error mb-1 text-xs text-state-danger">
              {modelError || dictation.error || promptEnhance.error}
            </div>
          ) : null}
          <VibeComposer
            key={session.id}
            sessionId={session.id}
            name={profile.name}
            enabled={visible}
            running={running}
            onStop={() => onStop(session.id)}
            {...(quoteRequest ? { quoteRequest } : {})}
            onQuoteRequestConsumed={(id) =>
              setQuoteRequest((current) => (current?.id === id ? undefined : current))
            }
            onDraftStateChange={(text, caret) => {
              setDraftState({ text, caret });
              setDismissedTriggerKey(null);
            }}
            externalDraft={externalDraft}
            onKeyDownCapture={(event) => {
              if (!trigger || autocompleteItems.length === 0) return false;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveAutocompleteIndex((i) => (i + 1) % autocompleteItems.length);
                return true;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveAutocompleteIndex(
                  (i) => (i - 1 + autocompleteItems.length) % autocompleteItems.length,
                );
                return true;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setDismissedTriggerKey(triggerKey);
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const chosen = autocompleteItems[activeAutocompleteIndex];
                if (chosen) {
                  event.preventDefault();
                  pickAutocomplete(chosen);
                  return true;
                }
              }
              return false;
            }}
            overlay={
              trigger && autocompleteItems.length > 0 ? (
                <CrewComposerOverlay
                  items={autocompleteItems}
                  activeIndex={activeAutocompleteIndex}
                  onHover={setActiveAutocompleteIndex}
                  onPick={pickAutocomplete}
                />
              ) : null
            }
            focusToken={composerFocused ? composerFocusToken : undefined}
            onFocus={() => {}}
            onSubmit={async (text, attachments) => {
              const meetCmd = parseMeetSlashCommand(text);
              if (meetCmd) {
                if (meetCmd.action === "leave") {
                  leaveMeeting();
                  return true;
                }
                setMeetingError("");setMeetConsentUrl(meetCmd.url);
                return true;
              }
              if (profile.status === "paused") {
                await setTeammateStatus(profile.id, "idle").catch(() => undefined);
              }
              const busyPref = loadTeammateBusyPrefs(profile.id);
              const mentioned = extractMentionedTeammates(text, crewState.profiles).filter(
                (m) => m.id !== profile.id,
              );
              const payloadText =
                mentioned.length > 0
                  ? `${text}\n\n[Mentioned teammates: ${mentioned.map((m) => `${m.name} (${m.role || "teammate"})`).join(", ")}]`
                  : text;
              const bridge = getTeammateTurnBridge();
              if (!bridge) return onSubmit(session.id, payloadText, attachments);
              return (await bridge.submit(session.id,payloadText,attachments,{followUpBehavior:busyPref.busyMode})) !== false;
            }}
            tools={
              <>
                {dictation.capability.supported ? (
                  dictation.status === "listening" || dictation.status==="finishing" ? (
                    <VoiceRecordingMorph
                      phase={dictation.status==="listening"?"recording":"transcribing"} elapsedSec={seconds}
                      level={dictation.capability.provider==="web"?0.5:dictation.level??0}
                      onStart={dictation.toggle}
                      onStop={dictation.toggle}
                    />
                  ) : (
                    <button
                      type="button"
                      title="Click to dictate or hold Space here to talk"
                      onKeyDown={e=>{
                        if(e.code!=="Space")return;
                        e.preventDefault();
                        if(!e.repeat&&!holdActive.current){holdActive.current=true;dictation.toggle();}
                      }}
                      disabled={transcribing || meetingVoice.status!=="idle" || dictation.status==="starting"}
                      onPointerDown={e=>{
                        if(e.button!==0)return;
                        clearTimeout(holdTimer.current);
                        ignoreClick.current=false;
                        holdTimer.current=window.setTimeout(()=>{ignoreClick.current=true;holdActive.current=true;dictation.toggle();},300);
                      }}
                      aria-label="Dictate message"
                      aria-pressed={false}
                      onClick={e=>{if(!ignoreClick.current || e.detail===0)dictation.toggle();}}
                      className="grid size-7 shrink-0 place-items-center rounded-lg text-content/55 transition-[background-color,color,transform] duration-150 hover:bg-content/8 hover:text-content active:scale-[0.94]"
                    >
                      <Mic className="size-3.5" strokeWidth={1.9} />
                    </button>
                  )
                ) : null}
                {promptEnhance.canEnhance && draftState.text.trim().length >= 8 ? (
                  <button
                    type="button"
                    title={promptEnhance.status === "enhancing" ? "Cancel prompt enhance" : "Enhance prompt"}
                    aria-label="Enhance prompt"
                    disabled={running}
                    onClick={() => {
                      if (promptEnhance.status === "enhancing") {
                        promptEnhance.cancel();
                        return;
                      }
                      void promptEnhance.enhance(draftState.text).then((outcome) => {
                        if (outcome.kind === "enhanced") {
                          pushExternalDraft(outcome.text, outcome.text.length);
                        }
                      });
                    }}
                    className={`grid size-7 shrink-0 place-items-center rounded-lg transition-[background-color,color,transform] duration-150 active:scale-[0.94] ${
                      promptEnhance.status === "enhancing"
                        ? "bg-accent/15 text-accent"
                        : "text-content/55 hover:bg-content/8 hover:text-content"
                    }`}
                  >
                    <WandSparkles className="size-3.5" strokeWidth={1.9} />
                  </button>
                ) : null}
              </>
            }
            controls={
              <>
                <ModelPicker
                  harness={session.harness}
                  model={session.model}
                  values={session.modelSettings ?? {}}
                  project={session.cwd}
                  hideSettings
                  hotkeys={visible && composerFocused}
                  variant="text"
                  labelClassName="@max-sm:hidden"
                  onChange={handleModelChange}
                  onSettingsChange={handleSettingsChange}
                />
                <ModelControlPills
                  harness={session.harness}
                  model={session.model}
                  values={session.modelSettings ?? {}}
                  variant="text"
                  labelClassName="@max-sm:hidden"
                  onSettingsChange={handleSettingsChange}
                />
                <CrewContextPopover
                  profile={profile}
                  session={session}
                  running={running}
                  onCompact={onCompactContext ? () => onCompactContext(session.id) : undefined}
                  onStartFreshChat={onStartFreshChat}
                />
              </>
            }
          />
        </div>
      </div>
      {activeMeetUrl ? (
        <div className="tm-banner mx-4 mb-2 flex items-center justify-between gap-2 text-[12px]">
          <span className="truncate">Meeting notes · {new URL(activeMeetUrl).hostname}</span>
          {meetingVoice.capability.supported && <button type="button" className="tm-btn" onClick={()=>{
            if(transcribing){setTranscribing(false);meetingVoice.stop();}
            else{meetingVoice.clearError();setTranscribing(true);}
          }} disabled={dictation.status!=="idle"||meetingVoice.status==="finishing"}>{transcribing?"Pause transcription":"Transcribe microphone"}</button>}
          {transcribing && <span role="status" className="max-w-60 truncate">{meetingVoice.partial || (meetingVoice.status==="listening"?"Listening…":"Starting…")}</span>}
          {meetingVoice.error && <span role="alert">{meetingVoice.error}</span>}
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={leaveMeeting}
          >
            End notes
          </button>
        </div>
      ) : null}
      {meetConsentUrl ? (
        <Modal
          title="Confirm meeting companion consent"
          description="Opens the meeting in your browser. Start microphone transcription to capture speech near you until paused. Remote audio through headphones is excluded. Review notes in the composer before sending. End the call separately in your browser."
          size="sm"
          onClose={() => setMeetConsentUrl(null)}
        >
          <div className="tm flex flex-col gap-3 px-5 pb-5 pt-1 text-[12.5px]">
            <p className="m-0 text-content-muted">
              Confirm everyone in <code>{meetConsentUrl}</code> consents to taking notes with {profile.name}.
              {meetingError && <span role="alert">{meetingError}</span>}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost"
                onClick={() => setMeetConsentUrl(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                onClick={async()=>{
                  try{
                    const url=new URL(meetConsentUrl);
                    if(url.protocol!=="https:"||url.username||url.password)throw new Error();
                    meetingSession.current=session.id;
                    await openUrl(url.href);
                    if(meetingSession.current!==session.id)return;
                    setMeetConsentUrl(null);
                    setActiveMeetUrl(url.href);
                  }catch{setMeetingError("Could not open the meeting. Check the HTTPS link.");}
                }}
              >
                Confirm & open meeting
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
