import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Laptop, Mic, Settings, Square, WandSparkles, X } from "../../../shared/ui/icons";
import type { Attachment, HarnessId, Session } from "../../sessions/model/session";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { Mascot } from "../kit/Mascot";
import { ModelPicker, ModelControlPills } from "../../sessions/ui/ModelPicker";
import { ContextMeter } from "../../sessions/ui/ContextMeter";
import { MessageQueue } from "../../sessions/ui/MessageQueue";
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
import { getTeammatesState, refreshTeammates, useTeammatesState } from "../model/teammatesStore";
import { countUnreadSince } from "../model/unread.logic";
import { openEditTeammateDialog } from "../model/teammateUiBus";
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
  onOpenTask,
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
  onOpenMergeProof,
  onCompactContext,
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
  readonly onToggleInfo: () => void;
  readonly onOpenTask: (taskId: string) => void;
  readonly onOpenInWorkspace: (sessionId: string) => void;
  readonly onStop: (sessionId: string) => void;
  readonly onQuestionReply: (sessionId: string, requestId: number, reply: UserQuestionReply) => void;
  readonly onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  readonly onModelSettingsChange: (sessionId: string, settings: Record<string, string>) => void;
  readonly onSubmit: (sessionId: string, text: string, attachments: Attachment[]) => boolean | void | Promise<boolean | void>;
  readonly onDeleteQueuedMessage: (sessionId: string, messageId: string) => void;
  readonly onEditQueuedMessage: (sessionId: string, messageId: string, text: string) => void;
  readonly onResumeQueue: (sessionId: string) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onOpenArtifact?: ((sessionId: string, artifactId: string) => void) | undefined;
  readonly onOpenMergeProof?: ((card: TeammateCard) => void) | undefined;
  readonly onCompactContext?: ((sessionId: string) => boolean) | undefined;
  readonly onOpenPlaybooks?: (() => void) | undefined;
  readonly jumpRequest?: { readonly blockId: string; readonly nonce: number } | null | undefined;
}) {
  const crewState = useTeammatesState();
  const [quoteRequest, setQuoteRequest] = useState<QuoteRequest | undefined>(undefined);
  const [readAtOnOpen] = useState<number | undefined>(() => profile.readAt ?? Date.now());
  const [jumpTarget, setJumpTarget] = useState<{ blockId: string; nonce: number } | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<{ text: string; caret: number }>({ text: "", caret: 0 });
  const [externalDraft, setExternalDraft] = useState<{ id: number; text: string; caret?: number } | undefined>(undefined);
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const externalDraftSeq = useRef(0);
  const { blocks: transcriptBlocks, hasEarlier, loadEarlier, reveal } = useVibeTranscript(
    session,
    true,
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
    onModelChange(session.id, harness, model);
    void persistModelField({ chatHarness: harness, chatModel: model });
  };

  const handleSettingsChange = (settings: Record<string, string>) => {
    onModelSettingsChange(session.id, settings);
    void persistModelField({ chatModelSettings: settings });
  };

  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col"
      data-has-composer="true"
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
            {profile.role ? <span className="tm-name-pill__role hidden sm:inline">{profile.role}</span> : null}
          </button>
          <div className="tm-thread-controls">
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

      <div className="tm-thread-body">
        <Transcript
          sessionKey={session.id}
          revisionKey={revisionKey}
          unreadSinceBottom={countUnreadSince(transcriptBlocks, readAtOnOpen)}
          hasMore={hasEarlier}
          onLoadOlder={() => void loadEarlier()}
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
          <MessageQueue
            messages={session.queuedMessages ?? []}
            status={session.queueStatus}
            sendingId={session.sendingQueuedMessageId}
            onDelete={(messageId) => onDeleteQueuedMessage(session.id, messageId)}
            onEdit={(messageId, text) => onEditQueuedMessage(session.id, messageId, text)}
            onResume={() => onResumeQueue(session.id)}
            variant="messages"
          />
          {session.pendingQuestion ? (
            <div className="mb-1">
              <QuestionCard
                key={`${session.id}:${session.pendingQuestion.requestId}`}
                prompt={session.pendingQuestion}
                onReply={(requestId, reply) => onQuestionReply(session.id, requestId, reply)}
              />
            </div>
          ) : null}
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
              if (profile.status === "paused") {
                await setTeammateStatus(profile.id, "idle").catch(() => undefined);
              }
              const mentioned = extractMentionedTeammates(text, crewState.profiles).filter(
                (m) => m.id !== profile.id,
              );
              const payloadText =
                mentioned.length > 0
                  ? `${text}\n\n[Mentioned teammates: ${mentioned.map((m) => `${m.name} (${m.role || "teammate"})`).join(", ")}]`
                  : text;
              return onSubmit(session.id, payloadText, attachments);
            }}
            tools={
              <>
                {dictation.capability.supported ? (
                  <button
                    type="button"
                    title={dictation.status === "listening" ? "Stop dictation" : "Dictate message"}
                    aria-label={dictation.status === "listening" ? "Stop dictation" : "Dictate message"}
                    aria-pressed={dictation.status === "listening"}
                    onClick={dictation.toggle}
                    className={`grid size-7 shrink-0 place-items-center rounded-lg transition-[background-color,color,transform] duration-150 active:scale-[0.94] ${
                      dictation.status === "listening"
                        ? "bg-state-danger/15 text-state-danger"
                        : "text-content/55 hover:bg-content/8 hover:text-content"
                    }`}
                  >
                    <Mic className="size-3.5" strokeWidth={1.9} />
                  </button>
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
                <ContextMeter
                  usage={session.context}
                  blocks={session.blocks}
                  {...(onCompactContext
                    ? {
                        onCompact: () => {
                          onCompactContext(session.id);
                        },
                        compactDisabled: running,
                      }
                    : {})}
                />
              </>
            }
          />
        </div>
      </div>
    </section>
  );
}
