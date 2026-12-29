import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import type { Block, Session } from "../../sessions/model/session";
import type { TeammateCard, TeammateProfile } from "../model/types";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { ArtifactCard } from "../../artifacts/ui/ArtifactCard";
import { copyText } from "../../../platform/tauri/clipboard";
import { ChevronDown, Copy, CornerDownRight, SmilePlus } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import { bubbleColors } from "../model/bubbleInk";
import {
  buildTeammateThreadRows,
  daySeparatorLabel,
  foldEarlierReplies,
  newDividerKey,
  type TeammateMessageRow,
  type TeammateThreadRow,
} from "../model/teammateThread.logic";
import {
  setTeammateStatus,
  toggleTeammateReaction,
  writeTeammateMemory,
} from "../model/teammatesActions";
import {
  appendMemoryBullet,
  readSharedCrewMemory,
  writeSharedCrewMemory,
} from "../model/memoryEntries";
import { useTeammatesState } from "../model/teammatesStore";
import { Attachment } from "../../sessions/model/session";
import { attachmentPreviewSrc } from "../../sessions/model/attachments";
import { Typing } from "./Typing";
import { MessageMenu, QUICK_REACTIONS } from "./MessageMenu";
import { HandoffLine } from "./HandoffLine";
import { ApprovalCard } from "./ApprovalCard";
import { TaskCard } from "./TaskCard";
import { ChoiceCards } from "./ChoiceCards";
import { CrewSelectionToolbar, type SelectionQuickAction } from "./CrewSelectionToolbar";
import { CrewVisualFrame, extractVisualHtmlBlocks } from "./CrewVisualFrame";
import { CrewDataTable, extractCsvTables } from "./CrewDataTable";
import { saveCrewAppearance } from "../model/crewAppearance";
import { parseGuardrailSettingTarget, SettingLinkCard } from "./SettingLinkCard";
import { speakTeammateMessage } from "../model/crewSpeech";
import { openEditTeammateDialog } from "../model/teammateUiBus";

function quoteSourceFor(row: TeammateMessageRow, blocks: readonly Block[]): string {
  if (row.quoteTargetId) {
    const found = blocks.find((b) => b.id === row.quoteTargetId);
    if (found?.text) return found.text;
  }
  const firstLines = row.block.text.match(/^(?: {0,3}>[^\n]*\n?)+/);
  return firstLines ? firstLines[0]!.replace(/^ {0,3}> ?/gm, "").trim() : "";
}

function mediaSrc(att: Attachment): string | undefined {
  const preview = attachmentPreviewSrc(att);
  if (preview) return preview;
  if (att.data && att.data.startsWith("data:")) return att.data;
  if (att.path) return convertFileSrc(att.path);
  return undefined;
}

export function MessageList({
  profile,
  session,
  running,
  readAtOnOpen,
  onOpenTask,
  onQuote,
  onAskSelection,
  onExplainSelection,
  onOpenArtifact,
  onOpenFile,
  onOpenMergeProof,
  activeSearchBlockId,
  pinnedMessageIds,
  onTogglePin,
  jumpTarget,
  sessions = [],
}: {
  readonly profile: TeammateProfile;
  readonly session: Session;
  readonly running: boolean;
  readonly readAtOnOpen?: number | undefined;
  readonly onOpenTask: (taskId: string) => void;
  readonly onQuote: (text: string) => void;
  readonly onAskSelection?: ((text: string) => void) | undefined;
  readonly onExplainSelection?: ((text: string) => void) | undefined;
  readonly onOpenArtifact?: ((sessionId: string, artifactId: string) => void) | undefined;
  readonly onOpenFile?: ((path: string) => void) | undefined;
  readonly onOpenMergeProof?: ((card: TeammateCard) => void) | undefined;
  readonly activeSearchBlockId?: string | null | undefined;
  readonly pinnedMessageIds?: ReadonlySet<string> | undefined;
  readonly onTogglePin?: ((blockId: string, snippet: string, authorName: string) => void) | undefined;
  readonly jumpTarget?: { readonly blockId: string; readonly nonce: number } | null | undefined;
  readonly sessions?: readonly Session[];
}) {
  const state = useTeammatesState();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<{
    anchor: { x: number; y: number };
    blockId: string;
    text: string;
    selection: string;
  } | null>(null);
  const [reactAnchor, setReactAnchor] = useState<{ el: HTMLElement; blockId: string } | null>(null);
  const scrollHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setExpanded(new Set());
  }, [session.id]);

  useEffect(() => {
    if (!jumpTarget) return;
    const root = scrollHostRef.current?.closest(".tm-thread") ?? document;
    const el = root.querySelector(`[data-block-id="${CSS.escape(jumpTarget.blockId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("tm-flash");
      setTimeout(() => el.classList.remove("tm-flash"), 1700);
    }
  }, [jumpTarget]);

  const namesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of state.profiles) map.set(p.id, p.name);
    return map;
  }, [state.profiles]);

  const sessionsById = useMemo(() => {
    const map = new Map<string, Session>();
    for (const item of sessions) map.set(item.id, item);
    return map;
  }, [sessions]);

  const baseRows = useMemo(
    () =>
      buildTeammateThreadRows({
        blocks: session.blocks,
        sessionId: session.id,
        teammateId: profile.id,
        tasks: state.tasks,
        delegations: state.delegations,
        cards: state.cards,
        reactions: state.reactions,
      }),
    [
      session.blocks,
      session.id,
      profile.id,
      state.tasks,
      state.delegations,
      state.cards,
      state.reactions,
    ],
  );

  const rows = useMemo(
    () => foldEarlierReplies(baseRows, { running, expanded }),
    [baseRows, running, expanded],
  );
  const dividerKey = useMemo(() => newDividerKey(rows, readAtOnOpen), [rows, readAtOnOpen]);

  const toggleExpand = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const flashBlock = (blockId: string | null | undefined) => {
    if (!blockId) return;
    const root = scrollHostRef.current?.closest(".tm-thread") ?? document;
    const el = root.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("tm-flash");
    setTimeout(() => el.classList.remove("tm-flash"), 1700);
  };

  const renderMessage = (row: TeammateMessageRow, keyOverride?: string) => {
    const tint = !row.userSide || profile.kind === "main" ? null : bubbleColors(profile.mascot.color);
    const bubbleClasses = [
      "tm-bubble",
      row.userSide ? "tm-bubble--user" : "tm-bubble--mate",
      tint ? "tm-bubble--tinted" : "",
      row.reactions.length > 0 ? "tm-bubble--has-reactions" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const quotedText = quoteSourceFor(row, session.blocks);
    const images = (row.block.attachments ?? []).filter((a) => a.kind === "image");
    const files = (row.block.attachments ?? []).filter((a) => a.kind !== "image");
    const guardrailLink =
      !row.userSide && row.text.trim()
        ? parseGuardrailSettingTarget(profile.id, row.text)
        : null;
    const showGuardrailCard =
      Boolean(guardrailLink) &&
      (/guardrail held approval|daily spend cap/i.test(row.text) ||
        /^\[\[setting:/i.test(row.text.trim()));
    return (
      <div
        key={keyOverride ?? row.key}
        className={`tm-row-msg ${row.userSide ? "tm-row-msg--user" : "tm-row-msg--mate"}`}
        data-block-id={row.block.id}
        data-message-id={row.block.id}
        data-selection-message-id={row.block.id}
        data-search-match={activeSearchBlockId === row.block.id ? "active" : undefined}
        {...(row.block.id.startsWith("teammate-greeting-") ? { "data-greeting": "true" } : {})}
        {...(row.groupStart ? { "data-group-start": "true" } : {})}
        {...(!row.groupStart ? { "data-joined-above": "true" } : {})}
        {...(row.joinedBelow ? { "data-joined-below": "true" } : {})}
        onContextMenu={(e) => {
          e.preventDefault();
          const selection = window.getSelection()?.toString() ?? "";
          setMenu({
            anchor: { x: e.clientX, y: e.clientY },
            blockId: row.block.id,
            text: row.text,
            selection,
          });
        }}
      >
        <div className={`tm-msg-stack ${row.userSide ? "tm-msg-stack--user" : "tm-msg-stack--mate"}`}>
          <div className="tm-msg-flex">
            {row.userSide ? (
              <div className="tm-msg-actions" aria-label="Message actions">
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="Reply"
                  aria-label="Reply"
                  onClick={() => onQuote(row.text)}
                >
                  <CornerDownRight className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="Copy"
                  aria-label="Copy message"
                  onClick={() => void copyText(row.text).catch(() => {})}
                >
                  <Copy className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="React"
                  aria-label="React"
                  onClick={(e) => setReactAnchor({ el: e.currentTarget, blockId: row.block.id })}
                >
                  <SmilePlus className="size-3.5" />
                </button>
              </div>
            ) : null}
            <div
              className={bubbleClasses}
              style={
                tint
                  ? {
                      ["--tm-bubble-tint" as string]: tint.fill,
                      ["--tm-bubble-ink" as string]: tint.ink,
                    }
                  : undefined
              }
            >
              {row.quoteTargetId || row.text !== row.block.text ? (
                <button
                  type="button"
                  className="tm-quote-preview"
                  onClick={() => flashBlock(row.quoteTargetId)}
                  disabled={!row.quoteTargetId}
                >
                  <span className="tm-quote-preview__body">{quotedText || "Quoted message"}</span>
                </button>
              ) : null}
              <AgentMarkdown
                text={row.text}
                streaming={row.block.streaming}
                cwd={session.cwd}
                {...(onOpenFile ? { onOpenFile } : {})}
              />
              {!row.userSide &&
                extractVisualHtmlBlocks(row.text).map((html, idx) => (
                  <CrewVisualFrame
                    key={`vis-${row.block.id}-${idx}`}
                    html={html}
                    onInteractiveReply={(reply) => onQuote(reply)}
                  />
                ))}
              {!row.userSide &&
                extractCsvTables(row.text).map((table, idx) => (
                  <CrewDataTable key={`tbl-${row.block.id}-${idx}`} data={table} />
                ))}
              {images.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {images.map((att) => {
                    const src = mediaSrc(att);
                    return src ? (
                      <div key={att.id} className="group/img relative inline-flex flex-col gap-1">
                        <img
                          src={src}
                          alt={att.name}
                          className="max-h-56 max-w-full rounded-lg object-contain"
                        />
                        <button
                          type="button"
                          className="self-start rounded-md bg-content/10 px-2 py-0.5 text-[10.5px] text-content-muted transition-colors hover:bg-content/16 hover:text-content"
                          onClick={() => saveCrewAppearance({ backdropImageUrl: src })}
                        >
                          Use as chat backdrop
                        </button>
                      </div>
                    ) : (
                      <span key={att.id} className="text-[11px] opacity-75">
                        {att.name}
                      </span>
                    );
                  })}
                </div>
              ) : null}
              {files.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {files.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      className="rounded-md bg-content/10 px-2 py-0.5 text-[11px] transition-colors hover:bg-content/16"
                      onClick={() => att.path && onOpenFile?.(att.path)}
                    >
                      {att.name}
                    </button>
                  ))}
                </div>
              ) : null}
              {row.block.artifactCards?.length ? (
                <div className="mt-2 flex flex-col gap-1.5">
                  {row.block.artifactCards.map((card) => (
                    <ArtifactCard
                      key={card.id}
                      card={card}
                      {...(onOpenArtifact ? { onOpen: (id: string) => onOpenArtifact(session.id, id) } : {})}
                    />
                  ))}
                </div>
              ) : null}
              {showGuardrailCard && guardrailLink ? (
                <div className="mt-2">
                  <SettingLinkCard
                    teammateId={profile.id}
                    title="Adjust teammate guardrail"
                    detail={row.text.slice(0, 180)}
                    target={guardrailLink.target}
                    buttonLabel={guardrailLink.buttonLabel}
                  />
                </div>
              ) : null}
            </div>
            {!row.userSide ? (
              <div className="tm-msg-actions" aria-label="Message actions">
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="React"
                  aria-label="React"
                  onClick={(e) => setReactAnchor({ el: e.currentTarget, blockId: row.block.id })}
                >
                  <SmilePlus className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="Reply"
                  aria-label="Reply"
                  onClick={() => onQuote(row.text)}
                >
                  <CornerDownRight className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="tm-icon-btn"
                  title="Copy"
                  aria-label="Copy message"
                  onClick={() => void copyText(row.text).catch(() => {})}
                >
                  <Copy className="size-3.5" />
                </button>
              </div>
            ) : null}
          </div>
          {row.reactions.length > 0 ? (
            <div className="tm-reactions" role="group" aria-label="Reactions">
              {row.reactions.map((badge) => (
                <button
                  key={badge.emoji}
                  type="button"
                  className="tm-reaction-badge"
                  data-own={badge.mine ? "true" : "false"}
                  aria-pressed={badge.mine}
                  aria-label={`${badge.emoji} ${badge.count}${badge.mine ? ", you reacted" : ""}`}
                  onClick={() => void toggleTeammateReaction(session.id, row.block.id, badge.emoji)}
                >
                  <span>{badge.emoji}</span>
                  {badge.count > 1 ? <span>{badge.count}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  const renderRow = (row: TeammateThreadRow) => {
    switch (row.kind) {
      case "separator":
        return (
          <div key={row.key} className="tm-sep" role="separator">
            {daySeparatorLabel(row.at)}
          </div>
        );
      case "message":
        return renderMessage(row);
      case "earlier": {
        const isOpen = expanded.has(row.groupKey);
        return (
          <div key={row.key} className="tm-earlier flex justify-center py-1.5">
            <button
              type="button"
              className="tm-earlier__btn inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] text-content-muted"
              onClick={() => toggleExpand(row.groupKey)}
              aria-expanded={isOpen}
            >
              <ChevronDown className={isOpen ? "size-3" : "size-3 rotate-[-90deg]"} />
              {isOpen
                ? "Show fewer"
                : `${row.rows.length} earlier message${row.rows.length === 1 ? "" : "s"}`}
            </button>
          </div>
        );
      }
      case "handoff":
        return (
          <div key={row.key} data-row-key={row.key}>
            <div data-delegation={row.delegation.delegationId}><HandoffLine delegation={row.delegation} direction={row.direction} namesById={namesById} /></div>
          </div>
        );
      case "card":
        return (
          <div key={row.key} data-row-key={row.key}>
            <ChoiceCards
              card={row.card}
              {...(onOpenMergeProof ? { onOpenMergeProof } : {})}
              onOpenTask={onOpenTask}
            />
          </div>
        );
      case "task":
        return (
          <div key={row.key} data-row-key={row.key}>
            <TaskCard
              task={row.task}
              workerSession={
                row.task.workerSessionId ? sessionsById.get(row.task.workerSessionId) : undefined
              }
              teammateName={profile.name}
              teammateShape={profile.mascot.shape}
              teammateColor={profile.mascot.color}
              onOpen={onOpenTask}
            />
          </div>
        );
      case "approval":
        return (
          <div key={row.key} className="py-2" data-row-key={row.key}>
            <ApprovalCard
              sessionId={session.id}
              block={row.block}
              teammateId={profile.id}
              teammateName={profile.name}
              harness={session.harness}
            />
          </div>
        );
      case "notice":
        return (
          <div key={row.key} className="tm-notice" data-row-key={row.key}>
            {row.block.text}
          </div>
        );
    }
  };

  return (
    <div ref={scrollHostRef} className="tm-message-list" data-session-key={session.id}>
      {rows.map((row) => (
        <MessageRowWithNew key={row.key} showNew={dividerKey === row.key}>
          {renderRow(row)}
        </MessageRowWithNew>
      ))}
      <Typing
        running={running}
        blocks={session.blocks}
        shape={profile.mascot.shape}
        color={profile.mascot.color}
        seed={profile.id}
        main={profile.kind === "main"}
      />
      <CrewSelectionToolbar
        scopeRef={scrollHostRef}
        onAction={(action: SelectionQuickAction, text: string) => {
          if (action === "quote") onQuote(text);
          else if (action === "ask") (onAskSelection ?? onQuote)(text);
          else if (action === "explain") (onExplainSelection ?? onQuote)(text);
          else if (action === "copy") void copyText(text).catch(() => {});
          else if (action === "read-aloud") {
            speakTeammateMessage({ teammateId: profile.id, label: profile.name, text });
          } else if (action === "remember") {
            const next = appendMemoryBullet(profile.memory ?? "", text);
            if (next !== (profile.memory ?? "")) {
              void writeTeammateMemory(profile.id, next).catch(() => {});
            }
          } else if (action === "remember-shared") {
            void readSharedCrewMemory()
              .then((existing) => {
                const next = appendMemoryBullet(existing, text);
                if (next !== existing) return writeSharedCrewMemory(next);
              })
              .catch(() => {});
          }
        }}
      />
      {menu ? (
        <MessageMenu
          anchor={menu.anchor}
          selectionText={menu.selection}
          messageText={menu.text}
          pinned={pinnedMessageIds?.has(menu.blockId)}
          onTogglePin={
            onTogglePin
              ? () => {
                  const block = session.blocks.find((b) => b.id === menu.blockId);
                  const author = block?.role === "user" ? "You" : profile.name;
                  onTogglePin(menu.blockId, menu.text, author);
                }
              : undefined
          }
          onReact={(emoji) => void toggleTeammateReaction(session.id, menu.blockId, emoji)}
          onReply={() => onQuote(menu.text)}
          onReadAloud={(snippet) =>
            speakTeammateMessage({ teammateId: profile.id, label: profile.name, text: snippet })
          }
          onRemember={(snippet) => {
            const next = appendMemoryBullet(profile.memory ?? "", snippet);
            if (next !== (profile.memory ?? "")) {
              void writeTeammateMemory(profile.id, next).catch(() => {});
            }
          }}
          onRememberShared={(snippet) => {
            void readSharedCrewMemory()
              .then((existing) => {
                const next = appendMemoryBullet(existing, snippet);
                if (next !== existing) return writeSharedCrewMemory(next);
              })
              .catch(() => {});
          }}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {reactAnchor ? (
        <Popover
          anchor={reactAnchor.el}
          onDismiss={() => setReactAnchor(null)}
          width={224}
          autoFocus={false}
        >
          <div className="tm">
            <div className="tm-menu">
              <div className="tm-menu__reactions" role="group" aria-label="Quick reactions">
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="tm-menu__emoji"
                    onClick={() => {
                      void toggleTeammateReaction(session.id, reactAnchor.blockId, emoji);
                      setReactAnchor(null);
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Popover>
      ) : null}
      {profile.status === "paused" ? (
        <div className="tm-notice mt-2">
          <span>{profile.name} is paused. Resume from the edit sheet or by sending a message.</span>
          <button
            type="button"
            className="tm-btn tm-btn--ghost tm-btn--sm"
            onClick={() => {
              void setTeammateStatus(profile.id, "idle").catch(() => {});
            }}
          >
            Resume
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--ghost tm-btn--sm"
            onClick={() => {
              openEditTeammateDialog(profile.id);
            }}
          >
            Edit
          </button>
        </div>
      ) : null}
    </div>
  );
}

function MessageRowWithNew({
  showNew,
  children,
}: {
  readonly showNew: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <>
      {showNew ? (
        <div className="tm-sep tm-sep--new" role="separator" aria-label="New messages">
          New
        </div>
      ) : null}
      {children}
    </>
  );
}

