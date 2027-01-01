import {writeTeammateMemory} from "../model/teammatesActions";
import { StatusGlyph } from "./CrewKit";
import { crewStatus } from "../model/crewStatus";
import { controlTask } from "../model/crewTaskControl";
import {invoke} from "@tauri-apps/api/core";
import {getTeammateTurnBridge} from "../model/teammateTurnBridge";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import "../styles/teammates.css";
import { estimateTurnCostUsd } from "../model/teammateSpend";
import { Pin, Settings, Sparkles } from "../../../shared/ui/icons";
import type { Attachment, Block, Session } from "../../sessions/model/session";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { TranscriptFind } from "../../sessions/ui/TranscriptFind";
import { copyText } from "../../../platform/tauri/clipboard";
import { VibeComposer } from "../../vibes/ui/VibeComposer";
import { Mascot } from "../kit/Mascot";
import { bubbleColors } from "../model/bubbleInk";
import {
  applyComposerInsertion,
  detectComposerTrigger,
} from "../model/crewComposerTokens";
import {
  appendMemoryBullet,
  readSharedCrewMemoryStrict,
  writeSharedCrewMemory,
} from "../model/memoryEntries";
import {
  listPinnedMessages,
  removePinnedMessage,
  togglePinnedMessage,
  type PinnedMessageRecord,
} from "../model/pinnedMessages";
import { getComposerDraft } from "../../sessions/model/draftCache";
import { setTeammateStatus } from "../model/teammatesActions";
import { draftCrewTask } from "../model/crewTasks";
import { refreshTeammates, useTeammatesState } from "../model/teammatesStore";
import {
  DOCK_CHANNEL_SEND,
  takeDockMessages,
  deliverWarRoomMessage,
  inFlight,
  readDeliveries,
  stopDelivery,
  subscribeDeliveries,
  warRoomMessageId,
  warRoomParent,
  type Delivery,
} from "../model/warRoomDelivery";
import "../styles/warRoom.css";
import {
  appendWarRoomMessage,
  loadWarRoomMessages,
  resolveWarRoomRecipients,
  type WarRoomMessage,
} from "../model/warRoom";
import type { TeammateProfile } from "../model/types";
import {
  CrewComposerOverlay,
  useCrewAutocompleteItems,
  type CrewAutocompleteItem,
} from "./CrewComposerOverlay";
import {
  deriveChannelWaitItems,
  loadResourceLockHolders,
  waitReasonLabelKey,
  type ChannelWaitItem,
  type ResourceLockSnapshot,
  type CrewChannelRecord,
} from "../model/crewChannels";
import { ChannelCreateDialog } from "./ChannelCreateDialog";
import { ChannelWaitBanner } from "./ChannelWaitBanner";
import { CrewScrollRail, type CrewScrollRailAnchor } from "./CrewScrollRail";
import {
  CrewSelectionToolbar,
  type SelectionQuickAction,
} from "./CrewSelectionToolbar";
import { CrewVisualFrame, extractVisualHtmlBlocks } from "./CrewVisualFrame";
import { CrewDataTable, extractCsvTables } from "./CrewDataTable";
import { PinnedMessagesPopover } from "./PinnedMessagesPopover";
import { speakTeammateMessage } from "../model/crewSpeech";
import { useCrewText } from "../model/crewI18n";

export function CrewWarRoom({
  channel,
  requestedChannelId,
  sessions,
  onOpenTeammate,
  onOpenPlaybooks,
}: {
  readonly requestedChannelId?: string;
  readonly channel?: CrewChannelRecord | undefined;
  readonly sessions: readonly Session[];
  readonly onOpenTeammate: (teammateId: string) => void;
  readonly onOpenPlaybooks: () => void;
}) {
  const state = useTeammatesState();
  const { locale, t } = useCrewText();
  const channelId = requestedChannelId || channel?.channelId || "crew";
  const available =
    !channel?.archivedAt &&
    (!requestedChannelId || channel?.channelId === requestedChannelId);
  const draftId =
    channelId === "crew" ? "crew-warroom" : `crew-warroom:${channelId}`;
  const channelName = channel?.name || "crew";
  const pinScope = `warroom:${channelId}`;
  const [editChannelOpen, setEditChannelOpen] = useState(false);
  const [history, setHistory] = useState<WarRoomMessage[]>([]);
  const [replyTo, setReplyTo] = useState<WarRoomMessage>();
  const [error, setError] = useState("");
  const deliveries = useSyncExternalStore(subscribeDeliveries, readDeliveries);
  const receipts = useMemo(
    () => deliveries.filter((d) => d.channelId === channelId),
    [deliveries, channelId],
  );
  const active = useMemo(() => receipts.filter(inFlight), [receipts]);
  const messages = useMemo(() => {
    const all = new Map(history.map((m) => [m.id, m]));
    for (const d of receipts) {
      if (d.reply && all.has(d.messageId)) all.set(d.reply.id, d.reply);
    }
    return [...all.values()].sort((a, b) => a.createdAt - b.createdAt);
  }, [history, receipts]);
  const [draftState, setDraftState] = useState(() => ({
    text: getComposerDraft(draftId) ?? "",
    caret: 0,
  }));
  const [externalDraft, setExternalDraft] = useState<
    { id: number; text: string; caret?: number } | undefined
  >(undefined);
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(
    null,
  );
  const [pins, setPins] = useState<PinnedMessageRecord[]>([]);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const externalDraftSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const following = useRef(true);
  const [newCount, setNewCount] = useState<number | null>(null);
  const previousLength = useRef(0);
  const followLatest = useCallback(() => {
    following.current = true;
    setNewCount(null);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    let cancelled = false;
    void loadWarRoomMessages(channelId).then((rows) => {
      if (!cancelled)
        setHistory((sent) => {
          const merged = new Map([...rows, ...sent].map((m) => [m.id, m]));
          return [...merged.values()];
        });
    });
    void listPinnedMessages(pinScope).then((rows) => {
      if (!cancelled) setPins(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [channelId, pinScope]);

  const channelProfiles = useMemo(() => {
    if (!available) return [];
    if (!channel || channel.memberIds.length === 0) return state.profiles;
    const set = new Set(channel.memberIds);
    const filtered = state.profiles.filter((p) => set.has(p.id));
    return filtered;
  }, [available, channel, state.profiles]);
  const eligible = useMemo(
    () => channelProfiles.filter((p) => p.status !== "paused"),
    [channelProfiles],
  );
  const lead = eligible.find((p) => p.kind === "main") ?? eligible[0];
  const group = eligible.map((p) => "@" + p.name).join(" ");
  const preview = resolveWarRoomRecipients(
    draftState.text,
    channelProfiles,
    state.profiles,
  );

  const [busyTask, setBusyTask] = useState("");
  const channelTasks = state.tasks.filter(
    (task) =>
      channelProfiles.some((p) => p.id === task.teammateId) &&
      (!channel?.projectCwds.length ||
        channel.projectCwds.includes(task.targetProjectCwd)) &&
      (channelId === "crew" ||
        messages.some((m) => m.id === task.sourceMessageId) ||
        !!channel?.projectCwds.length) &&
      (["working", "waiting", "queued", "starting"].includes(task.state) ||
        (task.state === "idle" && task.progress?.pausedAt)),
  );
  const [locks, setLocks] = useState<ResourceLockSnapshot | undefined>(
    undefined,
  );
  const hasQueuedOrWaiting = useMemo(
    () =>
      state.tasks.some(
        (task) => task.state === "queued" || task.state === "waiting",
      ),
    [state.tasks],
  );

  useEffect(() => {
    if (!hasQueuedOrWaiting) {
      setLocks(undefined);
      return;
    }
    let cancelled = false;
    const refresh = () => {
      void loadResourceLockHolders().then((snapshot) => {
        if (!cancelled) setLocks(snapshot);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasQueuedOrWaiting]);

  const waitItems = useMemo(
    () =>
      deriveChannelWaitItems(
        state.tasks.filter((task) =>
          channelProfiles.some((p) => p.id === task.teammateId),
        ),
        channelProfiles,
        { maxParallelTasks: state.settings.maxParallelTasks, locks, locale },
      ),
    [
      state.tasks,
      channelProfiles,
      state.settings.maxParallelTasks,
      locks,
      locale,
    ],
  );

  const warRoomBlocks = useMemo<Block[]>(
    () =>
      messages.map((m) => ({
        id: m.id,
        role: m.senderKind === "user" ? "user" : "assistant",
        text: m.text,
        sentAt: m.createdAt,
      })),
    [messages],
  );

  const railAnchors = useMemo<CrewScrollRailAnchor[]>(() => {
    const out: CrewScrollRailAnchor[] = [];
    for (let i = 0; i < messages.length; i += 1) {
      const m = messages[i]!;
      if (m.senderKind !== "user") continue;
      const nextReply = messages
        .slice(i + 1)
        .find(
          (n) =>
            n.senderKind === "teammate" &&
            (!n.id.includes("~") || n.id.split("~")[1] === m.id.split("~")[0]),
        );
      out.push({
        id: m.id,
        prompt: m.text,
        replyPreview: nextReply
          ? `${nextReply.senderName}: ${nextReply.text}`
          : undefined,
      });
    }
    return out;
  }, [messages]);

  const jumpToMessage = useCallback((id: string | null) => {
    setActiveSearchId(id);
    if (!id) return false;
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(id)}"]`,
    );
    if (!el) return false;
    following.current = false;
    el.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "center",
    });
    el.classList.add("tm-flash");
    window.setTimeout(() => el.classList.remove("tm-flash"), 1600);
    return true;
  }, []);

  const pinnedIdSet = useMemo(
    () => new Set(pins.map((p) => p.messageId)),
    [pins],
  );

  const activeResponderIds = useMemo(
    () => active.map((d) => d.teammateId),
    [active],
  );
  const sessionById = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions],
  );
  const liveStreamingReplies = useMemo(() => {
    const out: Array<{
      readonly profile: TeammateProfile;
      readonly text: string;
    }> = [];
    for (const { startedAt, sessionId, teammateId: mateId } of active) {
      if (!sessionId) continue;
      const profile = state.profiles.find((p) => p.id === mateId);
      if (!profile) continue;
      const session = sessionById.get(sessionId);
      if (!session) continue;
      const streamingBlock = [...session.blocks]
        .reverse()
        .find(
          (b) =>
            b.role === "assistant" &&
            !b.tool &&
            !b.internal &&
            b.text.trim().length > 0 &&
            (b.startedAt ?? b.sentAt ?? (b.streaming ? startedAt : 0)) >=
              startedAt,
        );
      if (streamingBlock?.text.trim()) {
        out.push({ profile, text: streamingBlock.text });
      }
    }
    return out;
  }, [active, state.profiles, sessionById]);

  const streamLengths = liveStreamingReplies
    .map((r) => r.text.length)
    .join(",");
  useEffect(() => {
    const added = Math.max(0, messages.length - previousLength.current);
    previousLength.current = messages.length;
    if (following.current) followLatest();
    else if (added || streamLengths) setNewCount((n) => (n ?? 0) + added);
  }, [messages.length, active.length, streamLengths, followLatest]);

  const profileById = useMemo(() => {
    const map = new Map<string, TeammateProfile>();
    for (const p of state.profiles) map.set(p.id, p);
    return map;
  }, [state.profiles]);

  const fallbackSession = sessions.find(
    (s) =>
      eligible.some((p) => p.sessionId === s.id) &&
      (!channel?.projectCwds.length || channel.projectCwds.includes(s.cwd)),
  );
  const rawTrigger = useMemo(
    () => detectComposerTrigger(draftState.text, draftState.caret),
    [draftState.text, draftState.caret],
  );
  const triggerKey = rawTrigger
    ? `${rawTrigger.kind}:${rawTrigger.start}:${rawTrigger.query}`
    : null;
  const trigger =
    triggerKey && triggerKey !== dismissedTriggerKey ? rawTrigger : null;
  const autocompleteItems = useCrewAutocompleteItems({
    trigger,
    profiles: eligible,
    pinnedSkills: [],
    harness: fallbackSession?.harness ?? "codex",
    cwd: fallbackSession?.cwd ?? "",
    sessionId: fallbackSession?.id ?? "warroom",
  });

  useEffect(() => {
    setActiveAutocompleteIndex(0);
  }, [triggerKey]);

  const pushExternalDraft = (text: string, caret?: number) => {
    externalDraftSeq.current += 1;
    setExternalDraft({
      id: externalDraftSeq.current,
      text,
      ...(caret !== undefined ? { caret } : {}),
    });
  };

  const pickAutocomplete = (item: CrewAutocompleteItem) => {
    if (!trigger) return;
    if (item.kind === "command" && item.command.action === "playbook") {
      pushExternalDraft("", 0);
      onOpenPlaybooks();
      return;
    }
    const insertion =
      item.kind === "file"
        ? "\`@" + item.file.relative + "\` "
        : item.insertText;
    const next = applyComposerInsertion(draftState.text, trigger, insertion);
    pushExternalDraft(next.text, next.caret);
  };

  const deliver = (
    message: WarRoomMessage,
    target: TeammateProfile,
    files?: Attachment[],
  ) => {
    const index = messages.findIndex((m) => m.id === message.id);
    const context = index < 0 ? messages : messages.slice(0, index);
    const parent = warRoomParent(message, context);
    const history =
      parent && !context.slice(-10).includes(parent)
        ? [...context, parent]
        : context;
    void deliverWarRoomMessage({
      message,
      target,
      files,
      channel,
      history,
      peers: channelProfiles.filter((p) => message.mentionedIds.includes(p.id)),
      fallback: t("crew.warroom.finishedTurn"),
    });
  };

  const handleSubmit = (
    text: string,
    files: Attachment[] = [],
    fromDock = false,
  ) => {
    const trimmed = text.trim() || files.map((file) => file.name).join(", ");
    if (!available || !trimmed) return false;
    const { targets, issues } = resolveWarRoomRecipients(
      text,
      channelProfiles,
      state.profiles,
    );
    if (issues.length || !targets.length) {
      setError(issues.join(". "));
      return false;
    }
    const message: WarRoomMessage = {
      id: warRoomMessageId("u", fromDock ? undefined : replyTo),
      channelId,
      senderKind: "user",
      senderName: "You",
      text: trimmed,
      mentionedIds: targets.map((p) => p.id),
      createdAt: Date.now(),
    };
    setHistory((cur) => [...cur, message]);
    void appendWarRoomMessage(message);
    setError("");
    if (!fromDock) setReplyTo(undefined);
    followLatest();
    for (const target of targets) deliver(message, target, files);
    return true;
  };

  useEffect(() => {
    if (!available || !state.profiles.length) return;
    const receive = () => {
      const failed = takeDockMessages(channelId).filter(
        (text) => !handleSubmit(text, [], true),
      );
      if (failed.length)
        pushExternalDraft(
          [draftState.text, ...failed].filter(Boolean).join("\n"),
        );
    };
    receive();
    window.addEventListener(DOCK_CHANNEL_SEND, receive);
    return () => window.removeEventListener(DOCK_CHANNEL_SEND, receive);
  });

  const actOnDelivery = (receipt: Delivery, message: WarRoomMessage) => {
    setError("");
    if (inFlight(receipt)) {
      try {
        stopDelivery(receipt);
      } catch (err) {
        setError(String(err));
      }
      return;
    }
    const target = eligible.find((p) => p.id === receipt.teammateId);
    if (target) deliver(message, target, receipt.files);
    else
      setError(
        `${receipt.name} is unavailable. Check channel membership and activity before retrying.`,
      );
  };

  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col"
      data-has-composer="true"
      aria-label={t("crew.warroom.ariaLabel")}
      data-crew-warroom
    >
      <div className="tm-thread-pane__top">
        <div className="tm-thread-strip">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-[14px] font-semibold text-content">
              #{channelName}{" "}
              {channelId === "crew" ? t("crew.warroom.suffix") : ""}
            </span>
            {channel?.memoryMd ? (
              <span className="hidden min-w-0 truncate text-[11.5px] text-content-muted sm:inline">
                {channel.memoryMd.split("\n")[0]?.slice(0, 72)}
              </span>
            ) : null}
          </div>
          <div className="tm-thread-controls gap-2">
            <PinnedMessagesPopover
              pins={pins}
              onJump={(id) => void jumpToMessage(id)}
              onRemove={(id) => {
                void removePinnedMessage(pinScope, id).then(setPins);
              }}
            />
            <button
              type="button"
              className="tm-icon-btn"
              title={t("crew.warroom.channelSettings")}
              aria-label={t("crew.warroom.channelSettings")}
              onClick={() => setEditChannelOpen(true)}
            >
              <Settings className="size-3.5" />
            </button>
            <div className="hidden items-center -space-x-1 sm:flex">
              {channelProfiles.slice(0, 5).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="rounded-full transition-transform hover:scale-110"
                  title={t("crew.warroom.openTeammate", { name: p.name })}
                  onClick={() => onOpenTeammate(p.id)}
                >
                  <Mascot
                    shape={p.mascot.shape}
                    color={p.mascot.color}
                    size={22}
                    still
                    main={p.kind === "main"}
                  />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={onOpenPlaybooks}
            >
              <Sparkles className="size-3" />
              {t("crew.warroom.playbooks")}
            </button>
          </div>
        </div>
      </div>

      {channelTasks.length > 0 && (
        <details className="crew-chan-tasks mt-[var(--tm-bar)]">
          <summary>
            Member tasks <span className="crew-count">{channelTasks.length}</span>
          </summary>
          <div className="max-h-40 overflow-auto">
            {channelTasks.map((task) => {
              const owner = channelProfiles.find(
                (p) => p.id === task.teammateId,
              )!;
              const paused = task.state === "idle";
              const candidates = eligible.filter(
                (p) =>
                  p.id !== owner.id &&
                  (p.scope.projects === "all" ||
                    p.scope.projects.includes(task.targetProjectCwd)),
              );
              const control = async (
                action: "resume" | "stop" | "pause",
                target?: string,
              ) => {
                if (busyTask) return;
                if (
                  action === "stop" &&
                  !window.confirm(
                    target
                      ? `Transfer “${task.title}” and its progress to ${candidates.find((p) => p.id === target)?.name}?`
                      : `Stop “${task.title}”?`,
                  )
                )
                  return;
                setBusyTask(task.taskId);
                try {
                  if(!target) await controlTask(task,action);
                  else {
                    const bridge=getTeammateTurnBridge();
                    if(task.workerSessionId&&!bridge)throw new Error("Reconnect the worker before transferring.");
                    await invoke("teammates_transfer_task",{taskId:task.taskId,revision:task.revision,target});
                    if(task.workerSessionId)bridge?.stop(task.workerSessionId);
                    await refreshTeammates();
                  }
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusyTask("");
                }
              };
              return (
                <div key={task.taskId} className="crew-chan-tasks__row">
                  <StatusGlyph status={crewStatus(task)} label={crewStatus(task)} />
                  <span
                    className="flex-1 truncate"
                    title={task.targetProjectCwd}
                  >
                    {owner.name} · {task.title}
                  </span>
                  <button
                    disabled={!!busyTask}
                    type="button"
                    className="tm-btn tm-btn--sm tm-btn--ghost"
                    onClick={() => void control(paused ? "resume" : "pause")}
                  >
                    {paused ? "Resume" : "Pause"}
                  </button>
                  {!paused && (
                    <button
                      disabled={!!busyTask}
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      onClick={() => void control("stop")}
                    >
                      Stop
                    </button>
                  )}
                  {!paused && candidates.length > 0 && (
                    <select
                      disabled={!!busyTask}
                      aria-label={"Reassign " + task.title}
                      className="tm-select"
                      value=""
                      onChange={(e) => {
                        if (e.target.value)
                          void control("stop", e.target.value);
                      }}
                    >
                      <option value="">Reassign…</option>
                      {candidates.map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
      <ChannelWaitBanner
        items={waitItems}
        onOpenHolder={onOpenTeammate}
        onOpenWaiter={onOpenTeammate}
        onNotifyHolder={(item: ChannelWaitItem) => {
          if (!item.holderTeammateName) return;
          const nudge = t("crew.wait.notifyPrompt", {
            holder: item.holderTeammateName,
            waiter: item.teammateName,
            reason: t(waitReasonLabelKey(item.reason)),
          });
          pushExternalDraft(nudge, nudge.length);
        }}
      />

      <div className="tm-thread-body relative">
        <TranscriptFind
          blocks={warRoomBlocks}
          visible
          focused
          onNavigate={(blockId) => jumpToMessage(blockId)}
        />
        <div className="tm-transcript-wrap">
          <div
            className="tm-thread"
            ref={scrollRef}
            role="log"
            aria-live="polite"
            onScroll={(event) => {
              const el = event.currentTarget;
              following.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 56;
              if (following.current) setNewCount(null);
            }}
          >
            <div ref={feedRef} className="tm-thread__inner flex flex-col gap-3">
              <CrewSelectionToolbar
                scopeRef={feedRef}
                onAction={(action: SelectionQuickAction, text: string,messageId:string) => {
                  if (action === "copy") {
                    void copyText(text).catch(() => {});
                    return;
                  }
                  if (action === "read-aloud") {
                    speakTeammateMessage({
                      teammateId: channelId,
                      label: `#${channelName}`,
                      text,
                    });
                    return;
                  }
                  const author=messages.find(m=>m.id===messageId)?.teammateId;
                  const agent=channelProfiles.find(p=>p.id===author)??lead;
                  if(action==="remember"){
                    if(!agent){setError("Choose a teammate before saving a memory.");return;}
                    const next=appendMemoryBullet(agent.memory??"",text);
                    if(next!==agent.memory)void writeTeammateMemory(agent.id,next).catch(e=>setError(String(e)));
                    return;
                  }
                  if (action === "remember-shared") {
                    void readSharedCrewMemoryStrict()
                      .then((existing) => {
                        const next = appendMemoryBullet(existing, text);
                        if (next !== existing)
                          return writeSharedCrewMemory(next);
                      })
                      .catch((e) => setError(String(e)));
                    return;
                  }
                  const quoted = `> ${text.replace(/\n/g, "\n> ")}\n\n`;
                  if (action === "explain") {
                    const recipient = agent?.status==="paused"?lead:agent;
                    if (recipient) {
                      const message: WarRoomMessage = {
                        id: warRoomMessageId("u", undefined),
                        channelId,
                        senderKind: "user",
                        senderName: "You",
                        text: quoted + "Explain this clearly",
                        mentionedIds: [recipient.id],
                        createdAt: Date.now(),
                      };
                      setHistory((cur) => [...cur, message]);
                      void appendWarRoomMessage(message);
                      deliver(message, recipient);
                      followLatest();
                    } else setError("No available teammate in this channel.");
                    return;
                  }
                  const prefix =
                    action === "ask"
                      ? `${quoted}Question about this: `
                      : quoted;
                  externalDraftSeq.current += 1;
                  setExternalDraft({
                    id: externalDraftSeq.current,
                    text: prefix,
                    caret: prefix.length,
                  });
                }}
              />
              {messages.length === 0 ? (
                <div className="mx-auto my-12 max-w-md text-center">
                  <div className="text-[15px] font-semibold text-content">
                    {t("crew.warroom.welcomeTitle", { channel: channelName })}
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-content-muted">
                    Mention teammates to work in parallel. Review recipients
                    before sending.
                  </p>
                  <div className="wr-actions justify-center">
                    {[
                      "Plan a feature",
                      "Investigate a bug",
                      "Review changes",
                      "Run a standup",
                    ].map((label) => (
                      <button
                        key={label}
                        disabled={!eligible.length || Boolean(draftState.text)}
                        className="tm-btn tm-btn--sm"
                        onClick={() =>
                          pushExternalDraft(
                            group +
                              " " +
                              label +
                              ". Share your proposal before making changes. ",
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.senderKind === "user";
                  const parent = warRoomParent(msg, messages);
                  const status = isUser
                    ? receipts.filter((d) => d.messageId === msg.id)
                    : [];
                  const replies = isUser
                    ? messages.filter(
                        (m) =>
                          m.senderKind === "teammate" &&
                          m.id.split("~")[1] === msg.id.split("~")[0],
                      )
                    : [];
                  const mate = msg.teammateId
                    ? profileById.get(msg.teammateId)
                    : undefined;
                  const tint =
                    !isUser && mate && mate.kind !== "main"
                      ? bubbleColors(mate.mascot.color)
                      : null;
                  return (
                    <div
                      key={msg.id}
                      data-message-id={msg.id}
                      data-selection-message-id={msg.id}
                      data-search-match={
                        activeSearchId === msg.id ? "active" : undefined
                      }
                      className={`tm-row-msg ${isUser ? "tm-row-msg--user" : "tm-row-msg--mate"}`}
                    >
                      <div
                        className={`tm-msg-stack ${isUser ? "tm-msg-stack--user" : "tm-msg-stack--mate"}`}
                      >
                        <div className="mb-1 flex items-center gap-1.5">
                          {!isUser ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-content-muted hover:text-content"
                              onClick={() => mate && onOpenTeammate(mate.id)}
                            >
                              {mate ? (
                                <Mascot
                                  shape={mate.mascot.shape}
                                  color={mate.mascot.color}
                                  size={18}
                                  still
                                  main={mate.kind === "main"}
                                />
                              ) : null}
                              <span>{msg.senderName}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="wr-action"
                            onClick={() => {
                              setReplyTo(msg);
                              const prefix =
                                mate && !draftState.text
                                  ? `@${mate.name} `
                                  : "";
                              pushExternalDraft(prefix + draftState.text);
                            }}
                          >
                            Reply
                          </button>
                          <button
                            type="button"
                            className="wr-action"
                            onClick={() =>
                              draftCrewTask(
                                msg.text,
                                msg.teammateId ?? msg.mentionedIds[0],
                                channel?.projectCwds[0],
                              )
                            }
                          >
                            Create task
                          </button>
                          <button
                            type="button"
                            className={`tm-icon-btn size-5 opacity-60 hover:opacity-100 ${
                              pinnedIdSet.has(msg.id)
                                ? "text-[var(--tm-accent-text)] opacity-100"
                                : ""
                            }`}
                            title={
                              pinnedIdSet.has(msg.id)
                                ? t("crew.warroom.unpinMessage")
                                : t("crew.warroom.pinMessage")
                            }
                            aria-label={
                              pinnedIdSet.has(msg.id)
                                ? t("crew.warroom.unpinMessage")
                                : t("crew.warroom.pinMessage")
                            }
                            onClick={() => {
                              void togglePinnedMessage({
                                scopeKey: pinScope,
                                messageId: msg.id,
                                snippet: msg.text,
                                authorName: msg.senderName,
                              }).then((res) => setPins(res.list));
                            }}
                          >
                            <Pin className="size-3" />
                          </button>
                        </div>
                        {parent && (
                          <button
                            type="button"
                            className="wr-action wr-parent"
                            onClick={() => jumpToMessage(parent.id)}
                          >
                            ↳ {parent.senderName} · {parent.text.slice(0, 80)}
                          </button>
                        )}
                        <div
                          className={`tm-bubble ${
                            isUser
                              ? "tm-bubble--user"
                              : tint
                                ? "tm-bubble--mate tm-bubble--tinted"
                                : "tm-bubble--mate"
                          }`}
                          style={
                            tint
                              ? {
                                  ["--tm-bubble-tint" as string]: tint.fill,
                                  ["--tm-bubble-ink" as string]: tint.ink,
                                }
                              : undefined
                          }
                        >
                          <AgentMarkdown text={msg.text} />
                          {!isUser &&
                            extractVisualHtmlBlocks(msg.text).map(
                              (html, idx) => (
                                <CrewVisualFrame
                                  key={`wr-vis-${msg.id}-${idx}`}
                                  html={html}
                                  onInteractiveReply={(reply) =>
                                    pushExternalDraft(reply, reply.length)
                                  }
                                />
                              ),
                            )}
                          {!isUser &&
                            extractCsvTables(msg.text).map((table, idx) => (
                              <CrewDataTable
                                key={`wr-tbl-${msg.id}-${idx}`}
                                data={table}
                              />
                            ))}
                        </div>
                        {status.length > 0 && (
                          <div className="wr-receipts">
                            {status.map((d) => (
                              <span
                                key={d.teammateId}
                                className="wr-meta"
                                data-delivery={d.phase}
                              >
                                {d.name} ·{" "}
                                {d.phase === "completed"
                                  ? "Delivered"
                                  : d.phase}
                                {d.error && (
                                  <span className="wr-warning">{d.error}</span>
                                )}
                                {d.phase !== "completed" && (
                                  <button
                                    type="button"
                                    onClick={() => actOnDelivery(d, msg)}
                                  >
                                    {inFlight(d) ? "Stop" : "Retry"}
                                  </button>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                        {replies.length > 1 && (
                          <details className="wr-comparison">
                            <summary>Compare {replies.length} replies</summary>
                            <div>
                              {replies.map((r) => {
                                const d = status.find(
                                  (item) => item.reply?.id === r.id,
                                );
                                return (
                                  <article key={r.id}>
                                    <strong>{r.senderName}</strong>
                                    {d?.endedAt && (
                                      <small>
                                        {" "}
                                        ·{" "}
                                        {Math.max(
                                          0,
                                          (d.endedAt - d.startedAt) / 1000,
                                        ).toFixed(1)}
                                        s
                                      </small>
                                    )}
                                    {d?.model && (
                                      <small className="block">
                                        {d.model} · Estimated $
                                        {estimateTurnCostUsd({
                                          model: d.model,
                                          inputTokens: d.inputTokens ?? 0,
                                          outputTokens: Math.ceil(
                                            r.text.length / 4,
                                          ),
                                        }).toFixed(4)}{" "}
                                        for visible text
                                      </small>
                                    )}
                                    <AgentMarkdown text={r.text} />
                                  </article>
                                );
                              })}
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {liveStreamingReplies.map(({ profile: mate, text: liveText }) => {
                const tint =
                  mate.kind !== "main" ? bubbleColors(mate.mascot.color) : null;
                return (
                  <div
                    key={`stream-${mate.id}`}
                    className="tm-row-msg tm-row-msg--mate"
                    data-warroom-streaming={mate.id}
                  >
                    <div className="tm-msg-stack tm-msg-stack--mate">
                      <span className="mb-1 inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-content-muted">
                        <Mascot
                          shape={mate.mascot.shape}
                          color={mate.mascot.color}
                          size={18}
                          mood="working"
                          main={mate.kind === "main"}
                        />
                        <span>{mate.name}</span>
                        <span className="tm-dot tm-dot--working tm-dot--pulse" />
                      </span>
                      <div
                        className={`tm-bubble ${
                          tint
                            ? "tm-bubble--mate tm-bubble--tinted"
                            : "tm-bubble--mate"
                        }`}
                        style={
                          tint
                            ? {
                                ["--tm-bubble-tint" as string]: tint.fill,
                                ["--tm-bubble-ink" as string]: tint.ink,
                              }
                            : undefined
                        }
                      >
                        <AgentMarkdown text={liveText} streaming />
                      </div>
                    </div>
                  </div>
                );
              })}

              {activeResponderIds.filter(
                (id) => !liveStreamingReplies.some((r) => r.profile.id === id),
              ).length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {activeResponderIds
                    .filter(
                      (id) =>
                        !liveStreamingReplies.some((r) => r.profile.id === id),
                    )
                    .map((id) => {
                      const mate = profileById.get(id);
                      if (!mate) return null;
                      return (
                        <span key={id} className="tm-chip tm-chip--working">
                          <Mascot
                            shape={mate.mascot.shape}
                            color={mate.mascot.color}
                            size={14}
                            mood="working"
                            main={mate.kind === "main"}
                          />
                          {t("crew.warroom.replying", { name: mate.name })}
                        </span>
                      );
                    })}
                </div>
              ) : null}
            </div>
          </div>
          {newCount !== null && (
            <button
              type="button"
              className="tm-btn wr-latest"
              onClick={followLatest}
            >
              ↓{" "}
              {newCount
                ? `${newCount} new message${newCount === 1 ? "" : "s"}`
                : "Latest reply"}
            </button>
          )}
          {railAnchors.length >= 2 ? (
            <CrewScrollRail
              anchors={railAnchors}
              scrollContainerRef={scrollRef}
              onJump={(id) => void jumpToMessage(id)}
            />
          ) : null}
        </div>
      </div>

      <div className="tm-composer-zone">
        {messages.length > 0 && lead && !draftState.text && (
          <div className="wr-actions">
            <button
              className="wr-action"
              onClick={() =>
                pushExternalDraft(
                  "@" +
                    lead.name +
                    " Summarize recent decisions, disagreements, owners and next steps. Do not make changes.",
                )
              }
            >
              Summarize with {lead.name}
            </button>
            <button
              className="wr-action"
              onClick={() =>
                pushExternalDraft(
                  group +
                    " Team meeting. Propose an approach and flag risks from your role. Wait for my approval before acting. Agenda: ",
                )
              }
            >
              Start meeting
            </button>
          </div>
        )}
        {replyTo && (
          <div className="wr-meta">
            <span className="truncate">
              Reply to {replyTo.senderName} · {replyTo.text}
            </span>
            <button type="button" onClick={() => setReplyTo(undefined)}>
              Cancel
            </button>
          </div>
        )}
        {!available ? (
          <p className="wr-meta" role="status">
            Channel unavailable. Select a channel from the sidebar.
          </p>
        ) : (
          <div className="wr-meta" role="status">
            {preview.targets.length > 0 && (
              <span>To {preview.targets.map((p) => p.name).join(", ")}</span>
            )}
            {preview.issues.length > 0 && (
              <span className="wr-warning">{preview.issues.join(". ")}</span>
            )}
            {preview.paused.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => {
                  void setTeammateStatus(p.id, "idle")
                    .then(() => refreshTeammates())
                    .catch((err) => setError(String(err)));
                }}
              >
                Resume {p.name}
              </button>
            ))}
          </div>
        )}
        {error && !preview.issues.includes(error) && (
          <div className="wr-meta wr-warning" role="alert">
            {error}
          </div>
        )}
        <VibeComposer
          sessionId={draftId}
          name={t("crew.warroom.composerPlaceholder", { channel: channelName })}
          enabled={available}
          running={activeResponderIds.length > 0}
          onDraftStateChange={(text, caret) => {
            setError("");
            setDraftState({ text, caret });
            setDismissedTriggerKey(null);
          }}
          externalDraft={externalDraft}
          onKeyDownCapture={(event) => {
            if (!trigger || autocompleteItems.length === 0) return false;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveAutocompleteIndex(
                (i) => (i + 1) % autocompleteItems.length,
              );
              return true;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveAutocompleteIndex(
                (i) =>
                  (i - 1 + autocompleteItems.length) % autocompleteItems.length,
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
          onSubmit={(text, files) => handleSubmit(text, files)}
          controls={
            <span className="px-1 text-[11px] text-content-muted">
              {t("crew.warroom.activeTeammates", {
                count: eligible.length,
              })}
            </span>
          }
        />
      </div>
      {editChannelOpen ? (
        <ChannelCreateDialog
          initial={
            channel ?? {
              channelId,
              name: channelName,
              icon: "hash",
              memberIds: [],
              projectCwds: [],
              memoryMd: "",
              archivedAt: null,
              createdAt: 1,
              updatedAt: 1,
            }
          }
          onClose={() => setEditChannelOpen(false)}
        />
      ) : null}
    </section>
  );
}
