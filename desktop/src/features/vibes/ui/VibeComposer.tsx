import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isImeComposition } from "../../../shared/lib/keyboard";
import { ArrowUp, Plus, SmilePlus, Square } from "../../../shared/ui/icons";
import { AttachmentChip } from "../../sessions/ui/AttachmentChip";
import type { Attachment } from "../../sessions/model/session";
import {
  attachmentsFromFiles,
  filesFromClipboard,
  mergeAttachments,
  pickAttachments,
  revokeAttachment,
} from "../../sessions/model/attachments";
import {
  getComposerDraft,
  setComposerDraft,
} from "../../sessions/model/draftCache";
import { useFileDrop } from "../../sessions/hooks/useFileDrop";
import { resizeComposer } from "../../sessions/model/composerResize";
import { useComposerAutocorrect } from "../../settings/model/displayPrefs";
import {
  consumeQuoteRequest,
  type QuoteRequest,
} from "../../sessions/model/quoteDraft";

const EmojiPickerPopover = lazy(() =>
  import("../../../shared/ui/EmojiPicker").then((module) => ({
    default: module.EmojiPickerPopover,
  })),
);

const DROP_STATE = { current: { attachmentsSupported: true, remote: false } };

const MAX_HEIGHT = 160;
const TOOL_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-lg text-content/55 transition-[background-color,color,transform] duration-150 hover:bg-content/8 hover:text-content active:scale-[0.94] disabled:opacity-50";
const INPUT_COLUMNS = "grid-cols-[1.625rem_minmax(0,1fr)_1.625rem]";
const FIELD_CLASSES =
  "scrollbar-none block min-w-0 w-full resize-none bg-transparent py-1 text-[13px] leading-4.5 text-content outline-none focus:outline-none focus-visible:outline-none placeholder:text-content-muted";

type Props = {
  sessionId: string;
  name: string;
  enabled?: boolean;
  focusToken?: number;
  quoteRequest?: QuoteRequest;
  onQuoteRequestConsumed?: (id: number) => void;
  onDraftChange?: (text: string) => void;
  onDraftStateChange?: (text: string, caret: number) => void;
  externalDraft?: { readonly id: number; readonly text: string; readonly caret?: number } | undefined;
  onKeyDownCapture?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean | void;
  overlay?: ReactNode;
  onSubmit: (
    text: string,
    attachments: Attachment[],
  ) => boolean | void | Promise<boolean | void>;
  onFocus?: () => void;
  running?: boolean;
  onStop?: () => void;
  controls?: ReactNode;
  tools?: ReactNode;
};

export function VibeComposer({
  sessionId,
  name,
  enabled = true,
  focusToken,
  quoteRequest,
  onQuoteRequestConsumed,
  onDraftChange,
  onDraftStateChange,
  externalDraft,
  onKeyDownCapture,
  overlay,
  onSubmit,
  onFocus,
  running = false,
  onStop,
  controls,
  tools,
}: Props) {
  const [text, setText] = useState(() => getComposerDraft(sessionId) ?? "");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const autocorrect = useComposerAutocorrect();
  const textRef = useRef(text);
  const attachmentsRef = useRef(attachments);
  const consumedQuote = useRef<number | null>(null);
  const readGeneration = useRef(0);
  const pendingReadsRef = useRef(0);
  const [pendingReads, setPendingReads] = useState(0);
  const [multiline, setMultiline] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const inlineMeasure = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const ready =
    enabled &&
    !submitting &&
    pendingReads === 0 &&
    (text.trim().length > 0 || attachments.length > 0);
  const inline = !controls;
  const stacked = inline && (multiline || attachments.length > 0);

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const measure = inlineMeasure.current;
    const fit = () => {
      if (!el.clientWidth) return;
      if (measure?.clientWidth) {
        const style = getComputedStyle(measure);
        const singleLineHeight =
          Number.parseFloat(style.lineHeight) +
          Number.parseFloat(style.paddingTop) +
          Number.parseFloat(style.paddingBottom);
        setMultiline(measure.scrollHeight > singleLineHeight + 1);
      }
      resizeComposer(el, MAX_HEIGHT);
      el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
    };
    fit();
    const sized = measure ?? el;
    if (!text && sized.clientWidth) return;
    let width = sized.clientWidth;
    const observer = new ResizeObserver(() => {
      if (sized.clientWidth === width) return;
      width = sized.clientWidth;
      fit();
    });
    observer.observe(sized);
    return () => observer.disconnect();
  }, [text, multiline, stacked]);

  useLayoutEffect(() => {
    if (focusToken != null) field.current?.focus();
  }, [focusToken]);

  const consumedExternalDraft = useRef<number | null>(null);
  const update = (next: string, caret?: number) => {
    textRef.current = next;
    setText(next);
    setComposerDraft(sessionId, next);
    onDraftChange?.(next);
    onDraftStateChange?.(next, caret ?? next.length);
  };
  useLayoutEffect(() => {
    if (!externalDraft || consumedExternalDraft.current === externalDraft.id) return;
    consumedExternalDraft.current = externalDraft.id;
    update(externalDraft.text, externalDraft.caret ?? externalDraft.text.length);
    const caret = externalDraft.caret ?? externalDraft.text.length;
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(caret, caret);
    });
  }, [externalDraft]);
  const emojiButton = useRef<HTMLButtonElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const emojiSelection = useRef<[number, number] | null>(null);
  const toggleEmoji = () => {
    if (emojiOpen) return setEmojiOpen(false);
    const el = field.current;
    emojiSelection.current = el ? [el.selectionStart, el.selectionEnd] : null;
    setEmojiOpen(true);
  };
  const insertEmoji = (emoji: string) => {
    const current = textRef.current;
    const [start, end] = emojiSelection.current ?? [
      current.length,
      current.length,
    ];
    update(current.slice(0, start) + emoji + current.slice(end));
    setEmojiOpen(false);
    const caret = start + emoji.length;
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(caret, caret);
    });
  };
  useLayoutEffect(() => {
    const next = consumeQuoteRequest(
      textRef.current,
      consumedQuote.current,
      quoteRequest,
    );
    consumedQuote.current = next.consumedId;
    if (next.changed) {
      update(next.draft);
      if (enabled) field.current?.focus();
    }
    if (next.consumedId != null) onQuoteRequestConsumed?.(next.consumedId);
  }, [quoteRequest, onQuoteRequestConsumed, enabled]);
  useLayoutEffect(
    () => () => {
      readGeneration.current++;
      for (const file of attachmentsRef.current) revokeAttachment(file);
    },
    [],
  );
  const add = (incoming: Attachment[]) => {
    if (incoming.length === 0) return;
    const next = mergeAttachments(attachmentsRef.current, incoming);
    attachmentsRef.current = next;
    setAttachments(next);
  };
  const readAttachments = useCallback(
    (read: () => Promise<Attachment[]>, dropped = false) => {
      if (submittingRef.current) return;
      const generation = readGeneration.current;
      pendingReadsRef.current++;
      setPendingReads(pendingReadsRef.current);
      setDropError(null);
      Promise.resolve()
        .then(read)
        .then((incoming) => {
          if (generation !== readGeneration.current) {
            incoming.forEach(revokeAttachment);
            return;
          }
          if (incoming.length === 0) {
            if (dropped)
              setDropError(
                "Nothing to attach from that drop — the file may have been moved, renamed, or deleted.",
              );
            return;
          }
          add(incoming);
        })
        .catch((reason: unknown) => {
          if (generation === readGeneration.current)
            setDropError(
              reason instanceof Error ? reason.message : String(reason),
            );
        })
        .finally(() => {
          pendingReadsRef.current--;
          if (generation === readGeneration.current)
            setPendingReads(pendingReadsRef.current);
        });
    },
    [],
  );
  const readDropped = useCallback(
    (read: () => Promise<Attachment[]>) => {
      readAttachments(read, true);
    },
    [readAttachments],
  );
  const fileDrag = useFileDrop({
    anchor: box,
    enabled: enabled && !submitting,
    state: DROP_STATE,
    read: readDropped,
    onError: setDropError,
  });
  const send = () => {
    if (!enabled || submittingRef.current || pendingReadsRef.current > 0)
      return;
    const message = textRef.current.trim();
    const draft = textRef.current;
    const files = attachmentsRef.current;
    if (!message && !files.length) return;
    const generation = readGeneration.current;
    const clear = (accepted: boolean | void) => {
      if (accepted === false) return;
      if (generation !== readGeneration.current) {
        if (getComposerDraft(sessionId) === draft)
          setComposerDraft(sessionId, "");
        return;
      }
      update("");
      attachmentsRef.current = [];
      setAttachments([]);
      setDropError(null);
    };
    const result = onSubmit(message, files);
    if (result instanceof Promise) {
      submittingRef.current = true;
      setSubmitting(true);
      void result
        .then(clear)
        .catch((reason: unknown) => {
          if (generation === readGeneration.current)
            setDropError(
              reason instanceof Error ? reason.message : String(reason),
            );
        })
        .finally(() => {
          submittingRef.current = false;
          if (generation === readGeneration.current) setSubmitting(false);
        });
    } else clear(result);
  };

  const attachButton = (className: string, tool = false) => (
    <button
      type="button"
      title="Attach files"
      aria-label="Attach files"
      disabled={!enabled || submitting}
      onClick={() => readAttachments(pickAttachments)}
      className={className}
    >
      <Plus
        className={tool ? "size-4.25" : "size-3.5"}
        strokeWidth={tool ? 1.5 : 1.75}
      />
    </button>
  );
  const input = (className: string) => (
    <textarea
      ref={field}
      rows={1}
      aria-label={`Message ${name}`}
      placeholder={`Message ${name}`}
      spellCheck={autocorrect}
      autoCorrect={autocorrect ? "on" : "off"}
      disabled={!enabled || submitting}
      value={text}
      onFocus={(event) => {
        onFocus?.();
        onDraftStateChange?.(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
      }}
      onClick={(event) => {
        onDraftStateChange?.(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
      }}
      onKeyUp={(event) => {
        onDraftStateChange?.(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
      }}
      onChange={(event) =>
        update(event.target.value, event.target.selectionStart ?? event.target.value.length)
      }
      onKeyDown={(event) => {
        if (onKeyDownCapture?.(event) === true) {
          return;
        }
        if (
          event.key !== "Enter" ||
          event.shiftKey ||
          isImeComposition(event.nativeEvent)
        ) {
          return;
        }
        event.preventDefault();
        send();
      }}
      onPaste={(event) => {
        const files = filesFromClipboard(event.clipboardData);
        if (files.length === 0) return;
        event.preventDefault();
        readAttachments(() => attachmentsFromFiles(files));
      }}
      className={`${FIELD_CLASSES} ${className}`}
    />
  );
  const sendButton = (className: string) => (
    <button
      type="submit"
      aria-label="Send"
      title={pendingReads ? "Reading attachments…" : "Send"}
      disabled={!ready}
      className={`composer-send primary-action grid shrink-0 place-items-center rounded-full transition-[background-color,color,transform,opacity] duration-150 active:scale-[0.94] disabled:cursor-default disabled:active:scale-100 ${className}`}
    >
      <ArrowUp className="size-3.5" strokeWidth={2.1} />
    </button>
  );
  const showStop = running && !!onStop;
  const inputColumns = showStop
    ? "grid-cols-[1.625rem_minmax(0,1fr)_3.5rem]"
    : INPUT_COLUMNS;
  const stopButton = (className: string) => (
    <button
      type="button"
      aria-label={`Stop ${name}`}
      title={`Stop ${name}`}
      onClick={() => onStop?.()}
      className={`composer-stop grid shrink-0 place-items-center rounded-full ${className}`}
    >
      <Square className="size-2.5 fill-current rounded-[2px]" strokeWidth={0} />
    </button>
  );

  return (
    <form
      className="mx-auto w-full max-w-4xl shrink-0 p-1.5 pt-0 font-sans"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div
        ref={box}
        className={`agent-chat-composer chat-input-surface relative ${fileDrag ? "chat-input-drop-target" : ""}`}
      >
        {overlay}
        {fileDrag ? (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-[var(--composer-radius)] bg-accent/8 text-[12px] text-content/70">
            Drop files to attach
          </div>
        ) : null}
        {dropError ? (
          <p role="alert" className="px-3 pt-2 text-xs text-state-danger">
            {dropError}
          </p>
        ) : null}
        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
            {attachments.map((file) => (
              <AttachmentChip
                key={file.id}
                attachment={file}
                onRemove={() => {
                  if (submittingRef.current) return;
                  revokeAttachment(file);
                  const next = attachmentsRef.current.filter(
                    (item) => item.id !== file.id,
                  );
                  attachmentsRef.current = next;
                  setAttachments(next);
                }}
              />
            ))}
          </div>
        ) : null}
        {inline ? (
          <div
            data-layout={stacked ? "multiline" : "inline"}
            className={`relative grid min-h-9 ${inputColumns} items-center gap-x-1.5 p-1 ${stacked ? "gap-y-1" : ""}`}
          >
            <div
              aria-hidden="true"
              className={`pointer-events-none invisible absolute inset-x-1 top-1 grid ${inputColumns} gap-x-1.5`}
            >
              <textarea
                ref={inlineMeasure}
                tabIndex={-1}
                readOnly
                rows={1}
                value={text}
                className={`${FIELD_CLASSES} col-start-2 h-0 overflow-hidden`}
              />
            </div>
            {attachButton(
              `col-start-1 grid size-6.5 place-items-center rounded-full bg-content/8 text-content/55 transition-[background-color,color,transform] duration-150 hover:bg-content/14 hover:text-content active:scale-[0.94] ${stacked ? "row-start-2" : "row-start-1"}`,
            )}
            {input(
              `row-start-1 ${stacked ? "col-span-3 col-start-1 px-2" : "col-start-2 px-1"}`,
            )}
            <div
              className={`col-start-3 flex items-center justify-end gap-1 ${stacked ? "row-start-2" : "row-start-1"}`}
            >
              {showStop ? stopButton("size-6.5") : null}
              {sendButton("size-6.5")}
            </div>
          </div>
        ) : (
          <div className="flex items-end gap-2 py-1.5 pl-3.5 pr-1.5">
            {input("flex-1 self-center py-1 px-0.5")}
            {showStop ? stopButton("size-7.5 self-end") : null}
            {sendButton("size-7.5 self-end")}
          </div>
        )}
      </div>
      {inline ? null : (
        <div className="chat-input-toolbar chat-input-toolbar-mono @container">
          {attachButton(TOOL_BUTTON, true)}
          <button
            ref={emojiButton}
            type="button"
            title="Emoji"
            aria-label="Add emoji"
            aria-expanded={emojiOpen}
            disabled={!enabled || submitting}
            onClick={toggleEmoji}
            className={`${TOOL_BUTTON} ${emojiOpen ? "bg-content/8 text-content" : ""}`}
          >
            <SmilePlus className="size-3.25" strokeWidth={2} />
          </button>
          {emojiOpen ? (
            <Suspense fallback={null}>
              <EmojiPickerPopover
                anchor={emojiButton}
                onPick={insertEmoji}
                onDismiss={() => {
                  setEmojiOpen(false);
                  field.current?.focus();
                }}
              />
            </Suspense>
          ) : null}
          {tools}
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {controls}
          </div>
        </div>
      )}
    </form>
  );
}
