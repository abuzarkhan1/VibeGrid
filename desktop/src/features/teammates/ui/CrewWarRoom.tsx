import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Sparkles } from "../../../shared/ui/icons";
import type { Session } from "../../sessions/model/session";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { VibeComposer } from "../../vibes/ui/VibeComposer";
import { Mascot } from "../kit/Mascot";
import { bubbleColors } from "../model/bubbleInk";
import {
  applyComposerInsertion,
  detectComposerTrigger,
} from "../model/crewComposerTokens";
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

export function CrewWarRoom({
  sessions,
  onOpenTeammate,
  onOpenPlaybooks,
}: {
  readonly sessions: readonly Session[];
  readonly onOpenTeammate: (teammateId: string) => void;
  readonly onOpenPlaybooks: () => void;
}) {
  const state = useTeammatesState();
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
  const externalDraftSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadWarRoomMessages().then((rows) => {
      if (!cancelled) setMessages(rows);
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
    const targets = routeWarRoomTargets(trimmed, state.profiles);
    const userMsg: WarRoomMessage = {
      id: `wr-u-${crypto.randomUUID()}`,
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
          });
          await new Promise<void>((resolve) => {
            void Promise.resolve(
              bridge.submit(session.id, prompt, undefined, {
                coldCacheBypass: true,
                onSettled: (outcome) => {
                  const replyText =
                    outcome.text?.trim() ||
                    outcome.error?.trim() ||
                    "Finished turn (check direct chat for details).";
                  const reply: WarRoomMessage = {
                    id: `wr-m-${crypto.randomUUID()}`,
                    senderKind: "teammate",
                    teammateId: target.id,
                    senderName: target.name,
                    text: replyText,
                    mentionedIds: [],
                    createdAt: Date.now(),
                  };
                  setMessages((cur) => [...cur, reply]);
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

  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col"
      data-has-composer="true"
      aria-label="Crew War Room"
      data-crew-warroom
    >
      <div className="tm-thread-pane__top">
        <div className="tm-thread-strip">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-[14px] font-semibold text-content">#crew War Room</span>
            <span className="hidden text-[11.5px] text-content-muted sm:inline">
              Tag @Frontend, @Backend, @QA in one message to collaborate in parallel
            </span>
          </div>
          <div className="tm-thread-controls gap-2">
            <div className="hidden items-center -space-x-1 sm:flex">
              {state.profiles.slice(0, 5).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="rounded-full transition-transform hover:scale-110"
                  title={`Open ${p.name}`}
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
              Playbooks
            </button>
          </div>
        </div>
      </div>

      <div className="tm-thread-body">
        <div className="tm-transcript-wrap">
          <div className="tm-thread" ref={scrollRef} role="log" aria-live="polite">
            <div className="tm-thread__inner flex flex-col gap-3">
              {messages.length === 0 ? (
                <div className="mx-auto my-12 max-w-md text-center">
                  <div className="text-[15px] font-semibold text-content">
                    Welcome to #crew War Room
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-content-muted">
                    Mention multiple teammates in a single message (for example{" "}
                    <code>@Frontend build the modal and @QA write tests</code>) and watch them
                    respond side-by-side here.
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
                      className={`tm-row-msg ${isUser ? "tm-row-msg--user" : "tm-row-msg--mate"}`}
                    >
                      <div
                        className={`tm-msg-stack ${isUser ? "tm-msg-stack--user" : "tm-msg-stack--mate"}`}
                      >
                        {!isUser ? (
                          <button
                            type="button"
                            className="mb-1 inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-content-muted hover:text-content"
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
                          {mate.name} is replying…
                        </span>
                      );
                    })}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="tm-composer-zone">
        <VibeComposer
          sessionId="crew-warroom"
          name="#crew (use @name to tag teammates)"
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
              {state.profiles.filter((p) => p.status !== "paused").length} active teammates
            </span>
          }
        />
      </div>
    </section>
  );
}
