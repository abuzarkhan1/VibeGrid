import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Pin, Settings, Sparkles } from "../../../shared/ui/icons";
import type { Block, Session } from "../../sessions/model/session";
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
  readSharedCrewMemory,
  writeSharedCrewMemory,
} from "../model/memoryEntries";
import {
  listPinnedMessages,
  removePinnedMessage,
  togglePinnedMessage,
  type PinnedMessageRecord,
} from "../model/pinnedMessages";
import { useTeammatesState } from "../model/teammatesStore";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import {
  appendWarRoomMessage,
  buildWarRoomPromptForTeammate,
  loadWarRoomMessages,
  routeWarRoomTargets,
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
  type CrewChannelRecord,
} from "../model/crewChannels";
import { ChannelCreateDialog } from "./ChannelCreateDialog";
import { ChannelWaitBanner } from "./ChannelWaitBanner";
import { CrewScrollRail, type CrewScrollRailAnchor } from "./CrewScrollRail";
import { CrewSelectionToolbar, type SelectionQuickAction } from "./CrewSelectionToolbar";
import { CrewVisualFrame, extractVisualHtmlBlocks } from "./CrewVisualFrame";
import { CrewDataTable, extractCsvTables } from "./CrewDataTable";
import { PinnedMessagesPopover } from "./PinnedMessagesPopover";
import { speakTeammateMessage } from "../model/crewSpeech";
import { useCrewText } from "../model/crewI18n";

export function CrewWarRoom({
  channel,
  sessions,
  onOpenTeammate,
  onOpenPlaybooks,
}: {
  readonly channel?: CrewChannelRecord | undefined;
  readonly sessions: readonly Session[];
  readonly onOpenTeammate: (teammateId: string) => void;
  readonly onOpenPlaybooks: () => void;
}) {
  const state = useTeammatesState();
  const { t } = useCrewText();
  const channelId = channel?.channelId || "crew";
  const channelName = channel?.name || "crew";
  const pinScope = `warroom:${channelId}`;
  const [editChannelOpen, setEditChannelOpen] = useState(false);
  const [messages, setMessages] = useState<WarRoomMessage[]>([]);
  const [activeResponders, setActiveResponders] = useState<Record<string, number>>({});
  const [draftState, setDraftState] = useState<{ text: string; caret: number }>({
    text: "",
    caret: 0,
  });
  const [externalDraft, setExternalDraft] = useState<
    { id: number; text: string; caret?: number } | undefined
  >(undefined);
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [pins, setPins] = useState<PinnedMessageRecord[]>([]);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const externalDraftSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const activeChannelIdRef = useRef(channelId);
  activeChannelIdRef.current = channelId;

  useEffect(() => {
    let cancelled = false;
    void loadWarRoomMessages(channelId).then((rows) => {
      if (!cancelled) setMessages(rows);
    });
    void listPinnedMessages(pinScope).then((rows) => {
      if (!cancelled) setPins(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [channelId, pinScope]);

  const channelProfiles = useMemo(() => {
    if (!channel || channel.memberIds.length === 0) return state.profiles;
    const set = new Set(channel.memberIds);
    const filtered = state.profiles.filter((p) => set.has(p.id));
    return filtered.length > 0 ? filtered : state.profiles;
  }, [channel, state.profiles]);

  const waitItems = useMemo(
    () => deriveChannelWaitItems(state.tasks, channelProfiles),
    [state.tasks, channelProfiles],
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
      const nextReply = messages.slice(i + 1).find((n) => n.senderKind === "teammate");
      out.push({
        id: m.id,
        prompt: m.text,
        replyPreview: nextReply ? `${nextReply.senderName}: ${nextReply.text}` : undefined,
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
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("tm-flash");
    window.setTimeout(() => el.classList.remove("tm-flash"), 1600);
    return true;
  }, []);

  const pinnedIdSet = useMemo(() => new Set(pins.map((p) => p.messageId)), [pins]);

  const activeResponderIds = useMemo(
    () => Object.keys(activeResponders),
    [activeResponders],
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
    for (const mateId of activeResponderIds) {
      const profile = state.profiles.find((p) => p.id === mateId);
      const startedAt = activeResponders[mateId] ?? 0;
      if (!profile) continue;
      const session = sessionById.get(profile.sessionId);
      if (!session) continue;
      const streamingBlock = [...session.blocks]
        .reverse()
        .find(
          (b) =>
            b.role === "assistant" &&
            !b.tool &&
            !b.internal &&
            b.text.trim().length > 0 &&
            ((b.startedAt ?? b.sentAt ?? 0) >= startedAt - 2_000 || b.streaming),
        );
      if (streamingBlock?.text.trim()) {
        out.push({ profile, text: streamingBlock.text });
      }
    }
    return out;
  }, [activeResponderIds, activeResponders, state.profiles, sessionById]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, activeResponderIds.length, liveStreamingReplies.map((r) => r.text.length).join(",")]);

  const profileById = useMemo(() => {
    const map = new Map<string, TeammateProfile>();
    for (const p of state.profiles) map.set(p.id, p);
    return map;
  }, [state.profiles]);

  const fallbackSession = sessions[0];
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
    profiles: state.profiles,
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
    const next = applyComposerInsertion(draftState.text, trigger, item.insertText);
    pushExternalDraft(next.text, next.caret);
  };

  const handleSubmit = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const targets = routeWarRoomTargets(trimmed, channelProfiles);
    const userMsg: WarRoomMessage = {
      id: `wr-u-${crypto.randomUUID()}`,
      channelId,
      senderKind: "user",
      senderName: "You",
      text: trimmed,
      mentionedIds: targets.map((t) => t.id),
      createdAt: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    void appendWarRoomMessage(userMsg);

    const bridge = getTeammateTurnBridge();
    if (!bridge || targets.length === 0) return true;

    const sendStartedAt = Date.now();
    setActiveResponders((prev) => {
      const next = { ...prev };
      for (const t of targets) next[t.id] = sendStartedAt;
      return next;
    });

    for (const target of targets) {
      void (async () => {
        try {
          const session = await bridge.ensureSession(target);
          const prompt = buildWarRoomPromptForTeammate({
            teammate: target,
            message: trimmed,
            peers: targets,
            history: nextHistory,
            channelName,
            channelMemoryMd: channel?.memoryMd,
          });
          await new Promise<void>((resolve) => {
            void Promise.resolve(
              bridge.submit(session.id, prompt, undefined, {
                coldCacheBypass: true,
                onSettled: (outcome) => {
                  const replyText =
                    outcome.text?.trim() ||
                    outcome.error?.trim() ||
                    t("crew.warroom.finishedTurn");
                  const reply: WarRoomMessage = {
                    id: `wr-m-${crypto.randomUUID()}`,
                    channelId,
                    senderKind: "teammate",
                    teammateId: target.id,
                    senderName: target.name,
                    text: replyText,
                    mentionedIds: [],
                    createdAt: Date.now(),
                  };
                  if (activeChannelIdRef.current === channelId) {
                    setMessages((cur) => [...cur, reply]);
                  }
                  void appendWarRoomMessage(reply);
                  resolve();
                },
              }),
            ).then((accepted) => {
              if (accepted === false) resolve();
            });
          });
        } finally {
          setActiveResponders((prev) => {
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
        }
      })();
    }
    return true;
  };

  const welcomeParts = t("crew.warroom.welcomeBody", { example: "\u0000" }).split("\u0000");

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
            <span className="text-[14px] font-semibold text-content">
              #{channelName} {channelId === "crew" ? t("crew.warroom.suffix") : ""}
            </span>
            <span className="hidden text-[11.5px] text-content-muted sm:inline">
              {channel?.memoryMd
                ? channel.memoryMd.split("\n")[0]?.slice(0, 72)
                : t("crew.warroom.subtitle")}
            </span>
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
                  <Mascot shape={p.mascot.shape} color={p.mascot.color} size={22} still main={p.kind === "main"} />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={onOpenPlaybooks}
            >
              <Sparkles className="size-3" />
              {t("crew.warroom.playbooks")}
            </button>
          </div>
        </div>
      </div>

      <ChannelWaitBanner items={waitItems} onOpenTeammate={onOpenTeammate} />

      <div className="tm-thread-body relative">
        <TranscriptFind
          blocks={warRoomBlocks}
          visible
          focused
          onNavigate={(blockId) => jumpToMessage(blockId)}
        />
        <div className="tm-transcript-wrap">
          <div className="tm-thread" ref={scrollRef} role="log" aria-live="polite">
            <div ref={feedRef} className="tm-thread__inner flex flex-col gap-3">
              <CrewSelectionToolbar
                scopeRef={feedRef}
                onAction={(action: SelectionQuickAction, text: string) => {
                  if (action === "copy") {
                    void copyText(text).catch(() => {});
                    return;
                  }
                  if (action === "read-aloud") {
                    speakTeammateMessage({ teammateId: channelId, label: `#${channelName}`, text });
                    return;
                  }
                  if (action === "remember-shared" || action === "remember") {
                    void readSharedCrewMemory()
                      .then((existing) => {
                        const next = appendMemoryBullet(existing, text);
                        if (next !== existing) return writeSharedCrewMemory(next);
                      })
                      .catch(() => {});
                    return;
                  }
                  const quoted = `> ${text.replace(/\n/g, "\n> ")}\n\n`;
                  const prefix =
                    action === "explain"
                      ? `${quoted}Explain this clearly`
                      : action === "ask"
                        ? `${quoted}Question about this: `
                        : quoted;
                  externalDraftSeq.current += 1;
                  setExternalDraft({ id: externalDraftSeq.current, text: prefix, caret: prefix.length });
                }}
              />
              {messages.length === 0 ? (
                <div className="mx-auto my-12 max-w-md text-center">
                  <div className="text-[15px] font-semibold text-content">
                    {t("crew.warroom.welcomeTitle", { channel: channelName })}
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-content-muted">
                    {welcomeParts[0]}
                    <code>@Frontend build the modal and @QA write tests</code>
                    {welcomeParts[1] ?? ""}
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.senderKind === "user";
                  const mate = msg.teammateId ? profileById.get(msg.teammateId) : undefined;
                  const tint =
                    !isUser && mate && mate.kind !== "main"
                      ? bubbleColors(mate.mascot.color)
                      : null;
                  return (
                    <div
                      key={msg.id}
                      data-message-id={msg.id}
                      data-selection-message-id={msg.id}
                      data-search-match={activeSearchId === msg.id ? "active" : undefined}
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
                            className={`tm-icon-btn size-5 opacity-60 hover:opacity-100 ${
                              pinnedIdSet.has(msg.id) ? "text-[var(--tm-accent-text)] opacity-100" : ""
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
                            extractVisualHtmlBlocks(msg.text).map((html, idx) => (
                              <CrewVisualFrame
                                key={`wr-vis-${msg.id}-${idx}`}
                                html={html}
                                onInteractiveReply={(reply) => pushExternalDraft(reply, reply.length)}
                              />
                            ))}
                          {!isUser &&
                            extractCsvTables(msg.text).map((table, idx) => (
                              <CrewDataTable key={`wr-tbl-${msg.id}-${idx}`} data={table} />
                            ))}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {liveStreamingReplies.map(({ profile: mate, text: liveText }) => {
                const tint = mate.kind !== "main" ? bubbleColors(mate.mascot.color) : null;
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
                          tint ? "tm-bubble--mate tm-bubble--tinted" : "tm-bubble--mate"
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

              {activeResponderIds.filter((id) => !liveStreamingReplies.some((r) => r.profile.id === id)).length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {activeResponderIds
                    .filter((id) => !liveStreamingReplies.some((r) => r.profile.id === id))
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
        <VibeComposer
          sessionId="crew-warroom"
          name={t("crew.warroom.composerPlaceholder", { channel: channelName })}
          enabled
          running={activeResponderIds.length > 0}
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
          onSubmit={(text) => handleSubmit(text)}
          controls={
            <span className="px-1 text-[11px] text-content-muted">
              {t("crew.warroom.activeTeammates", {
                count: channelProfiles.filter((p) => p.status !== "paused").length,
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
