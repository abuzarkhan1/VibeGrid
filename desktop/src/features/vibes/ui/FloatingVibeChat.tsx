import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mascot } from "../../teammates/kit/Mascot";
import { moodForStatus, type MascotMood } from "../../teammates/kit/mood";
import { ApprovalCard } from "../../teammates/ui/ApprovalCard";
import { QuestionCard } from "../../teammates/ui/QuestionCard";
import { Typing } from "../../teammates/ui/Typing";
import {
  initTeammates,
  useTeammatesState,
} from "../../teammates/model/teammatesStore";
import { registerTeammateTurnBridge } from "../../teammates/model/teammateTurnBridge";
import { deriveListEntry } from "../../teammates/model/unread.logic";
import { buildTeammateRuntimeSignals } from "../../teammates/model/teammateRuntime";
import type { TeammateProfile } from "../../teammates/model/types";
import "../../teammates/styles/teammates.css";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Copy, ExternalLink, Plus, Square, X } from "../../../shared/ui/icons";
import { copyMessage } from "../../../platform/tauri/clipboard";
import {
  ArtifactContent,
  useArtifact,
} from "../../artifacts/ui/ArtifactContent";
import { artifactLabel } from "../../artifacts/artifacts";
import { AgentTranscript } from "../../sessions/ui/AgentTranscript";
import { QuestionForm } from "../../sessions/ui/QuestionForm";
import { revokeAttachment } from "../../sessions/model/attachments";
import { useVibeTranscript } from "../hooks/useVibeTranscript";
import { vibeState } from "../model/vibe";
import {
  vibeMessageDeliveries,
  vibePendingTranscriptBlocks,
} from "../model/vibeMessaging";
import { sessionWorkCwd, type Session } from "../../sessions/model/session";
import {
  FLOATING_VIBE_CHANGED,
  floatingVibeAttachments,
  type FloatingVibeAction,
  type FloatingVibeEntry,
  type FloatingVibeView,
} from "../model/floatingVibe";
import { VibeComposer } from "./VibeComposer";
import { VibeStatusDot } from "./VibeStatusDot";
import { VibeStatus } from "./VibeStatus";
import { MONO_PAGE_TURNS } from "../../sessions/data/sessionStore";

const EMPTY: FloatingVibeView = {
  monos: [],
  monoId: null,
  session: null,
  error: null,
};
const BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/8 hover:text-content disabled:opacity-30";
const SURFACE =
  "sidebar-surface flex h-full min-h-0 overflow-hidden rounded-2xl font-sans text-content";
const CARD =
  "body-surface relative my-1.5 mr-1.5 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg shadow-[0_0_0_100vmax_rgb(0_0_0/0.28)] [html.theme-light_&]:shadow-[0_0_0_100vmax_rgb(0_0_0/0.05)]";

export function FloatingVibeChat({ onShown }: { onShown: () => void }) {
  const teammates = useTeammatesState();
  const [view, setView] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState(0);
  const [artifactId, setArtifactId] = useState<string | null>(null);
  const selectedId = useRef(view.monoId);
  selectedId.current = view.monoId;
  const sessionRef = useRef(view.session);
  sessionRef.current = view.session;
  const monosRef = useRef(view.monos);
  monosRef.current = view.monos;
  const actionRef = useRef<(next: FloatingVibeAction) => Promise<boolean>>(
    async () => false,
  );
  const crewMoods = useMemo(() => {
    const map = new Map<string, MascotMood>();
    const signals = buildTeammateRuntimeSignals(view.session ? [view.session] : []);
    for (const profile of teammates.profiles) {
      const live = deriveListEntry(profile, {
        tasks: teammates.tasks,
        delegations: teammates.delegations,
        signals,
      }).status;
      map.set(profile.id, moodForStatus(live));
    }
    return map;
  }, [teammates.profiles, teammates.tasks, teammates.delegations, view.session]);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    let received = false;
    let selected: string | null = null;
    const receive = (next: FloatingVibeView) => {
      if (disposed) return;
      if (next.monoId !== selected) {
        selected = next.monoId;
        setError(null);
        setArtifactId(null);
        setFocus((n) => n + 1);
      }
      setView(next);
      onShown();
    };
    void getCurrentWebviewWindow()
      .listen<FloatingVibeView>(FLOATING_VIBE_CHANGED, (event) => {
        received = true;
        receive(event.payload);
      })
      .then(async (unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        stop = unlisten;
        const initial = await invoke<FloatingVibeView>("vibe_chat_state");
        if (!received) receive(initial);
      })
      .catch((reason) => {
        if (!disposed) setError(String(reason));
      });
    const onFocus = () => {
      onShown();
      setFocus((n) => n + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      stop?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [onShown]);

  useEffect(() => {
    // EXTERNAL(WKWebView): Hidden WKWebView instances can suspend requestAnimationFrame
    // callbacks, so window presentation must not wait on rAF after mounting.
    let disposed = false;
    void invoke("vibe_chat_ready").catch((reason) => {
      if (!disposed) setError(String(reason));
    });
    return () => {
      disposed = true;
    };
  }, []);

  const mono = view.monos.find((entry) => entry.id === view.monoId);
  const action = useCallback(
    async (next: FloatingVibeAction): Promise<boolean> => {
      if (!view.monoId) return false;
      const id = view.monoId;
      setError(null);
      try {
        await invoke("vibe_chat_action", { monoId: id, action: next });
        return true;
      } catch (reason) {
        if (selectedId.current === id)
          setError(reason instanceof Error ? reason.message : String(reason));
        return false;
      }
    },
    [view.monoId],
  );
  actionRef.current = action;

  useEffect(() => {
    try {
      void initTeammates().catch(() => undefined);
    } catch {
    }
    return registerTeammateTurnBridge({
      submit: (_sessionId, text, attachments) =>
        actionRef.current({
          kind: "submit",
          text,
          attachments: attachments ?? [],
        }),
      stop: () => void actionRef.current({ kind: "stop" }),
      approve: (sessionId, requestId, decision) => {
        const ownerMono =
          monosRef.current.find((entry) => entry.sessionId === sessionId)?.id ??
          selectedId.current;
        if (!ownerMono) return;
        if (ownerMono === selectedId.current) {
          void actionRef.current({ kind: "approval", requestId, decision });
          return;
        }
        void invoke("vibe_chat_action", {
          monoId: ownerMono,
          action: { kind: "approval", requestId, decision },
        }).catch(() => undefined);
      },
      answerQuestion: (_sessionId, requestId, reply) =>
        void actionRef.current({ kind: "question", requestId, reply }),
      ensureSession: async () => {
        if (sessionRef.current) return sessionRef.current;
        throw new Error("Session is not loaded in floating chat.");
      },
      ensureWorkerSession: async () => {
        if (sessionRef.current) return sessionRef.current;
        throw new Error("Session is not loaded in floating chat.");
      },
    });
  }, []);
  const switchTo = useCallback(
    async (to: string) => {
      if (!view.monoId || to === view.monoId) return;
      setError(null);
      try {
        await invoke("vibe_chat_switch", { from: view.monoId, to });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    },
    [view.monoId],
  );
  const state = view.session
    ? vibeState(view.session)
    : { status: "idle" as const };
  const failure = error ?? view.error;
  const loading = !mono || !view.session;
  const crewProfile = view.monoId
    ? teammates.profiles.find((profile) => profile.id === view.monoId)
    : undefined;
  const headerCrewMascot = crewProfile?.mascot ?? (crewProfile ? undefined : mono?.mascot);

  return (
    <div
      data-floating-mono
      data-floating-crew={crewProfile ? crewProfile.id : undefined}
      data-floating-mono-loading={loading || undefined}
      aria-busy={loading && !failure}
      className={SURFACE}
    >
      <MonoRail
        monos={view.monos}
        currentId={view.monoId}
        crewProfiles={teammates.profiles}
        crewMoods={crewMoods}
        onSwitch={(id) => void switchTo(id)}
        onCreate={() =>
          mono && (crewProfile || mono.mascot)
            ? action({ kind: "newTeammate" })
            : action({ kind: "create" })
        }
      />
      <div className={CARD}>
        <header
          data-tauri-drag-region
          className="flex min-h-12 shrink-0 items-center gap-2 border-b border-stroke px-3 py-1.5"
        >
          {headerCrewMascot && mono ? (
            <Mascot
              shape={headerCrewMascot.shape}
              color={headerCrewMascot.color}
              size={32}
              mood={crewMoods.get(mono.id) ?? "idle"}
              seed={crewProfile?.id ?? mono.id}
              kind={crewProfile?.kind ?? mono.kind}
              main={crewProfile?.kind === "main"}
            />
          ) : null}
          <div
            data-tauri-drag-region
            className="flex min-h-7 min-w-0 flex-1 flex-col justify-center"
          >
            {mono ? (
              <>
                <h1
                  data-tauri-drag-region
                  className="truncate text-[13px] leading-4 font-semibold"
                >
                  {mono.name}
                </h1>
                <VibeStatus
                  state={state}
                  color={mono.color}
                  className="pointer-events-none text-[11px] leading-3.5 text-content-muted"
                />
              </>
            ) : null}
          </div>
          {view.session?.busy ? (
            <button
              type="button"
              aria-label="Stop reply"
              title="Stop reply (Escape)"
              className={BUTTON}
              onClick={() => void action({ kind: "stop" })}
            >
              <Square className="size-3 fill-current" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Open in VibeGrid"
            title="Open in VibeGrid"
            disabled={loading}
            className={BUTTON}
            onClick={() => void action({ kind: "reveal" })}
          >
            <ExternalLink className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Hide chat"
            title="Hide chat"
            className={BUTTON}
            onClick={() => void getCurrentWindow().hide()}
          >
            <X className="size-4" />
          </button>
        </header>
        {loading ? (
          <div
            data-floating-mono-loader
            role={failure ? "alert" : "status"}
            className="grid min-h-0 flex-1 place-items-center px-6 text-center"
          >
            <img
              src="/splash.png"
              alt=""
              className="size-18 object-contain"
            />
            <p className="text-[13px] text-content-muted">
              {failure ?? "Loading conversation…"}
            </p>
          </div>
        ) : (
          <>
            {failure ? (
              <p
                role="alert"
                className="shrink-0 border-b border-content/8 px-3 py-2 text-[12px] text-state-danger"
              >
                {failure}
              </p>
            ) : null}
            <FloatingConversation
              key={view.session!.id}
              mono={mono!}
              session={view.session!}
              crew={crewProfile}
              focus={focus}
              action={action}
              onOpenArtifact={setArtifactId}
            />
          </>
        )}
        {artifactId && !loading ? (
          <ArtifactSheet
            key={artifactId}
            id={artifactId}
            action={action}
            onClose={() => {
              setArtifactId(null);
              setFocus((n) => n + 1);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function MonoRail({
  monos,
  currentId,
  crewProfiles,
  crewMoods,
  onSwitch,
  onCreate,
}: {
  monos: FloatingVibeEntry[];
  currentId: string | null;
  crewProfiles: readonly TeammateProfile[];
  crewMoods: ReadonlyMap<string, MascotMood>;
  onSwitch: (monoId: string) => void;
  onCreate: () => Promise<boolean>;
}) {
  const [creating, setCreating] = useState(false);
  const currentMono = monos.find((mono) => mono.id === currentId);
  const currentIsCrew = Boolean(
    currentMono && (currentMono.mascot || crewMoods.has(currentMono.id)),
  );
  return (
    <nav
      aria-label="Vibes"
      data-floating-mono-rail
      data-tauri-drag-region
      className="relative z-10 flex w-14 shrink-0 flex-col items-center gap-1.5 overflow-y-auto pt-[17px] pb-3 [scrollbar-width:none]"
    >
      {monos.map((mono) => {
        const selected = mono.id === currentId;
        const crewProfileEntry = crewProfiles.find(
          (profile) => profile.id === mono.id,
        );
        const crewMascot = crewProfileEntry?.mascot ?? mono.mascot;
        const crewKind = crewProfileEntry?.kind ?? mono.kind;
        const mood: MascotMood =
          crewMoods.get(mono.id) ??
          moodForStatus(
            mono.status === "working"
              ? "working"
              : mono.status === "needs-you"
                ? "waiting"
                : "idle",
          );
        return (
          <div
            key={mono.id}
            className="group relative flex w-full justify-center"
          >
            <span
              aria-hidden
              className={`absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-content transition-[height,opacity] duration-150 motion-reduce:transition-none ${
                selected
                  ? "h-5 opacity-100"
                  : "h-2 opacity-0 group-hover:opacity-100"
              }`}
            />
            <button
              type="button"
              title={mono.name}
              aria-label={mono.name}
              aria-current={selected ? "true" : undefined}
              onClick={() => onSwitch(mono.id)}
              className={`grid size-8 place-items-center rounded-lg transition-opacity ${
                selected ? "" : "opacity-60 hover:opacity-100 focus-visible:opacity-100"
              }`}
            >
              {crewMascot ? (
                <Mascot
                  shape={crewMascot.shape}
                  color={crewMascot.color}
                  size={30}
                  mood={mood}
                  kind={crewKind}
                  main={crewKind === "main"}
                  seed={mono.id}
                />
              ) : (
                <VibeStatusDot
                  status={mono.status}
                  color={mono.color}
                  className="pointer-events-none size-8"
                  dotClassName="size-2.5"
                />
              )}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        title={currentIsCrew ? "New Teammate" : "New Vibe"}
        aria-label={currentIsCrew ? "New Teammate" : "New Vibe"}
        disabled={creating || !currentId}
        onClick={() => {
          setCreating(true);
          void onCreate().finally(() => setCreating(false));
        }}
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-content/10 bg-content/5 text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
      >
        <Plus className="size-3.5" strokeWidth={1.75} />
      </button>
    </nav>
  );
}

function FloatingConversation({
  mono,
  session,
  crew,
  focus,
  action,
  onOpenArtifact,
}: {
  mono: FloatingVibeEntry;
  session: Session;
  crew?: TeammateProfile;
  focus: number;
  action: (action: FloatingVibeAction) => Promise<boolean>;
  onOpenArtifact: (id: string) => void;
}) {
  const transcript = useVibeTranscript(session, true);
  const pendingApprovals = crew
    ? session.blocks.filter((block) => block.approval && !block.approval.decided)
    : [];
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.nativeEvent.isComposing &&
          session.busy
        ) {
          event.preventDefault();
          void action({ kind: "stop" });
        }
      }}
    >
      <div className="@container relative min-h-0 flex-1">
        {!session.blocks.length ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-[13px] leading-6 text-content-muted">
              Say hello to {mono.name}, ask a question, or hand over some work.
            </p>
          </div>
        ) : null}
        <AgentTranscript
          blocks={
            transcript.viewingOlderPage
              ? transcript.blocks
              : vibePendingTranscriptBlocks(session, transcript.blocks)
          }
          historicalBlockIds={transcript.historicalBlockIds}
          initialTurns={MONO_PAGE_TURNS}
          pageSize={MONO_PAGE_TURNS}
          busy={!!session.busy && !transcript.viewingOlderPage}
          cwd={sessionWorkCwd(session)}
          agentName={mono.name}
          agentColor={mono}
          bottomAligned
          inlineWork
          daySeparators
          hideTurnMetrics
          visible
          messageDeliveries={vibeMessageDeliveries(session)}
          hasEarlier={transcript.hasEarlier}
          loadEarlierOnScroll
          onLoadEarlier={transcript.loadEarlier}
          onReturnToLatest={
            transcript.viewingOlderPage ? transcript.latest : undefined
          }
          harness={session.harness}
          model={session.model}
          modelSettings={session.modelSettings}
          pendingQuestion={!!session.pendingQuestion}
          backgroundTasks={session.backgroundTasks}
          onApproval={(requestId, decision) =>
            void action({ kind: "approval", requestId, decision })
          }
          onOpenFile={(path) => void action({ kind: "openFile", path })}
          onOpenArtifact={onOpenArtifact}
          onOpenDiff={() => void action({ kind: "reveal" })}
          onShowWork={() => void action({ kind: "reveal" })}
          onOpenSession={() => void action({ kind: "reveal" })}
        />
      </div>
      {crew && pendingApprovals.length > 0 ? (
        <div
          className="tm max-h-[40%] shrink-0 space-y-1 overflow-y-auto px-2"
          data-floating-crew-approvals
        >
          {pendingApprovals.map((block) => (
            <ApprovalCard
              key={block.id}
              sessionId={session.id}
              block={block}
              teammateId={crew.id}
              teammateName={crew.name}
              elevated={false}
            />
          ))}
        </div>
      ) : null}
      {session.pendingQuestion ? (
        <div
          className={
            crew
              ? "tm max-h-[45%] shrink-0 overflow-y-auto px-2 pb-2"
              : "max-h-[45%] shrink-0 overflow-y-auto px-2 pb-2"
          }
        >
          {crew ? (
            <QuestionCard
              prompt={session.pendingQuestion}
              onReply={(requestId, reply) =>
                void action({ kind: "question", requestId, reply })
              }
              elevated={false}
            />
          ) : (
            <QuestionForm
              prompt={session.pendingQuestion}
              onReply={(requestId, reply) =>
                void action({ kind: "question", requestId, reply })
              }
              onInteraction={(requestId) =>
                void action({ kind: "questionInteraction", requestId })
              }
            />
          )}
        </div>
      ) : null}
      {crew ? (
        <div className="tm shrink-0 px-2" data-floating-crew-typing>
          <Typing
            running={!!session.busy}
            blocks={session.blocks}
            shape={crew.mascot.shape}
            color={crew.mascot.color}
            seed={crew.id}
            main={crew.kind === "main"}
          />
        </div>
      ) : null}
      {session.usageLimit ? (
        <div className="shrink-0 px-3 pb-2 text-[12px] text-content/60">
          <p>The provider’s usage limit was reached.</p>
          <button
            type="button"
            className="mt-1 text-accent hover:underline"
            onClick={() => void action({ kind: "resume" })}
          >
            Try again
          </button>
          <span aria-hidden="true" className="mx-2 text-content/25">·</span>
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => void action({ kind: "reveal" })}
          >
            Change model in VibeGrid
          </button>
        </div>
      ) : null}
      <div className="shrink-0 px-1 pb-1">
        <VibeComposer
          sessionId={`floating:${session.id}`}
          name={mono.name}
          enabled={!session.worktreeRemoved}
          focusToken={focus}
          onSubmit={async (text, attachments) => {
            const accepted = await action({
              kind: "submit",
              text,
              attachments: floatingVibeAttachments(attachments),
            });
            if (accepted) attachments.forEach(revokeAttachment);
            return accepted;
          }}
        />
      </div>
    </div>
  );
}

const SHEET_MS = 280;

function ArtifactSheet({
  id,
  action,
  onClose,
}: {
  id: string;
  action: (action: FloatingVibeAction) => Promise<boolean>;
  onClose: () => void;
}) {
  const { artifact, loaded, error, setError } = useArtifact(id);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const close = useCallback(() => {
    if (closing.current) return;
    setOpen(false);
    closing.current = setTimeout(onClose, SHEET_MS);
  }, [onClose]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(closing.current);
    };
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [close]);

  const label = artifact ? artifactLabel(artifact.kind) : "Document";
  return (
    <div
      data-artifact-sheet={id}
      className="absolute inset-0 z-20 overflow-hidden"
    >
      <div
        aria-hidden
        onClick={close}
        className={`absolute inset-0 bg-black/15 transition-opacity duration-300 motion-reduce:transition-none ${
          open ? "opacity-100" : "opacity-0"
        }`}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={artifact?.title ?? label}
        className={`absolute inset-x-0 top-10 bottom-0 flex flex-col rounded-t-[10px] border-t border-content/10 bg-surface shadow-[0_-12px_32px_rgb(0_0_0/0.18)] transition-transform duration-300 ease-out motion-reduce:transition-none ${
          open ? "translate-y-0" : "translate-y-full"
        }`}
      >
        <div aria-hidden className="flex shrink-0 justify-center pt-2">
          <span className="h-1 w-9 rounded-full bg-content/20" />
        </div>
        <header className="flex shrink-0 items-center gap-1 px-3 pt-1 pb-2">
          <span className="min-w-0 flex-1 truncate px-1 text-[12px] text-content-muted">
            {label}
          </span>
          {artifact ? (
            <button
              type="button"
              aria-label={copied ? "Copied" : `Copy ${label.toLowerCase()}`}
              title={copied ? "Copied" : `Copy ${label.toLowerCase()}`}
              className={BUTTON}
              onClick={() =>
                void copyMessage(artifact.body).then(
                  () => setCopied(true),
                  () => setError("Could not copy this document."),
                )
              }
            >
              <Copy className="size-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Open in VibeGrid"
            title="Open in VibeGrid"
            className={BUTTON}
            onClick={() => void action({ kind: "openArtifact", id })}
          >
            <ExternalLink className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Close document"
            title="Close (Escape)"
            className={BUTTON}
            onClick={close}
          >
            <X className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-5">
          {!loaded ? (
            <p role="status" className="text-[13px] text-content-muted">
              Loading document…
            </p>
          ) : !artifact ? (
            <p role="alert" className="text-[13px] text-content/60">
              {error ?? "This document is no longer available."}
            </p>
          ) : (
            <article data-artifact-reader={artifact.id}>
              <ArtifactContent
                artifact={artifact}
                onOpenFile={(path) => void action({ kind: "openFile", path })}
              />
              {error ? (
                <p role="alert" className="mt-3 text-[12px] text-content/60">
                  {error}
                </p>
              ) : null}
            </article>
          )}
        </div>
      </section>
    </div>
  );
}
