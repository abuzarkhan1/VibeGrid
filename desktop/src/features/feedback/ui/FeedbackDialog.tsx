import { useEffect, useRef, useState } from "react";
import { Modal } from "../../../shared/ui/Modal";
import { Loader } from "../../../shared/ui/icons";
import { analyticsEnabled, consentedAnalyticsIdentity } from "../../telemetry/telemetry";
import {
  FEEDBACK_CATEGORIES,
  fetchFeedbackReplies,
  submitFeedback,
  uploadFeedbackAttachment,
  type FeedbackCategory,
  type FeedbackReply,
  type FeedbackThreadContext,
} from "../model/feedback";

type Identity = { installationId: string; installationKey: string };
type PendingAttachment = { name: string; text: string };

/** Text only: the host redacts it again, so this bound is about size alone. */
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_CHARS = 20_000;
const TEXT_FILE = /\.(txt|log|md|json|csv|out)$/i;

type Props = {
  open: boolean;
  context: FeedbackThreadContext;
  onClose: () => void;
};

export function FeedbackDialog({ open, context, onClose }: Props) {
  // The form mounts per open, so every report starts blank without a reset.
  if (!open) return null;
  return <FeedbackBody context={context} onClose={onClose} />;
}

function FeedbackBody({
  context,
  onClose,
}: {
  context: FeedbackThreadContext;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<FeedbackCategory | null>(null);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkAnalytics, setLinkAnalytics] = useState(false);
  const [allowReply, setAllowReply] = useState(false);
  // Only a report filed with contact consent can receive replies, and only
  // the same installation that filed it can fetch them.
  const [repliedTo, setRepliedTo] = useState<Identity | null>(null);
  const [replies, setReplies] = useState<FeedbackReply[]>([]);
  const [files, setFiles] = useState<PendingAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentsSent, setAttachmentsSent] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const busy = sending || uploading;

  useEffect(() => {
    textarea.current?.focus();
  }, []);

  useEffect(() => {
    if (!sent || !repliedTo) return;
    let cancelled = false;
    const poll = async () => {
      let next: FeedbackReply[] = [];
      try {
        next = await fetchFeedbackReplies(repliedTo);
      } catch {
        return;
      }
      if (cancelled || next.length === 0) return;
      setReplies((previous) => {
        const known = new Set(previous.map((reply) => reply.id));
        return [...previous, ...next.filter((reply) => !known.has(reply.id))].slice(-20);
      });
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sent, repliedTo]);

  const canSubmit = details.trim().length > 0 && !busy;

  const addFiles = async (list: FileList | null) => {
    setAttachmentError(null);
    const next: PendingAttachment[] = [];
    for (const file of [...(list ?? [])]) {
      if (files.length + next.length >= MAX_ATTACHMENTS) {
        setAttachmentError(`Attach at most ${MAX_ATTACHMENTS} files.`);
        break;
      }
      if (!TEXT_FILE.test(file.name)) {
        setAttachmentError(`${file.name} is not a text file.`);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_CHARS) {
        setAttachmentError(`${file.name} is larger than 20 KB.`);
        continue;
      }
      let text = "";
      try {
        text = await file.text();
      } catch {
        setAttachmentError(`${file.name} could not be read.`);
        continue;
      }
      if (text.trim().length === 0) {
        setAttachmentError(`${file.name} is empty.`);
        continue;
      }
      next.push({ name: file.name.slice(0, 120), text: text.slice(0, MAX_ATTACHMENT_CHARS) });
    }
    if (next.length === 0) return;
    setFiles((previous) => [...previous, ...next].slice(0, MAX_ATTACHMENTS));
  };

  const onSubmit = async () => {
    if (!canSubmit) return;
    setSending(true);
    setError(null);
    const identity = linkAnalytics || allowReply ? consentedAnalyticsIdentity() : null;
    try {
      if ((linkAnalytics || allowReply) && !identity)
        throw new Error("Enable anonymous analytics to link this report.");
      const reportId = await submitFeedback({
        category,
        details: details.trim(),
        context,
        ...(identity ? { installation: identity } : {}),
        ...(allowReply && identity ? { contactConsent: true } : {}),
      });
      if (allowReply && identity) setRepliedTo(identity);
      if (allowReply && identity && files.length > 0) {
        if (!reportId) {
          setAttachmentsSent("The host did not confirm the report, so no attachments were sent.");
        } else {
          setUploading(true);
          let count = 0;
          const failed: string[] = [];
          for (const file of files) {
            try {
              await uploadFeedbackAttachment({
                installation: identity,
                feedbackId: reportId,
                filename: file.name,
                content: file.text,
              });
              count += 1;
            } catch {
              failed.push(file.name);
            }
          }
          setUploading(false);
          setAttachmentsSent(
            failed.length === 0
              ? `${count} diagnostic ${count === 1 ? "attachment" : "attachments"} sent.`
              : count === 0
                ? "No diagnostic attachments were sent."
                : `${count} sent; ${failed.join(", ")} could not be sent.`,
          );
        }
      }
      setSent(true);
    } catch (cause) {
      setError(typeof cause === "string" ? cause : String(cause));
    } finally {
      setSending(false);
      setUploading(false);
    }
  };

  return (
    <Modal
      // Escape and the scrim keep working, but a report on the wire cannot be
      // dismissed until the host answers.
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Share feedback"
      size="md"
      hideClose={busy}
    >
      {sent ? (
        <div className="px-5 py-4">
          <p role="status" className="text-[13px] font-medium text-content">
            Feedback sent
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
            Thanks for helping make VibeGrid better.
          </p>
          {attachmentsSent ? (
            <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
              {attachmentsSent}
            </p>
          ) : null}
          {repliedTo ? (
            <div className="mt-3 flex flex-col gap-2" aria-live="polite">
              {replies.map((reply) => (
                <div
                  key={reply.id}
                  className="rounded-md border border-stroke bg-background-base p-2"
                >
                  <p className="text-[11px] text-content-muted">
                    Reply · {new Date(reply.createdAt).toLocaleDateString()}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-content">
                    {reply.body}
                  </p>
                </div>
              ))}
              {replies.length === 0 ? (
                <p className="text-[12px] leading-relaxed text-content-muted">
                  Replies from the team appear here while this dialog is open.
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground hover:brightness-110"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3 px-5 pb-5"
          onSubmit={(event) => {
            event.preventDefault();
            void onSubmit();
          }}
        >
          <div className="flex flex-wrap gap-1.5" aria-label="Feedback category">
            {FEEDBACK_CATEGORIES.map((option) => {
              const selected = category === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  disabled={sending}
                  // Keeps the caret and focus ring in the details field.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setCategory(selected ? null : option.value)}
                  className={`rounded-full border px-3.5 py-1 text-[12px] transition-colors ${
                    selected
                      ? "border-content/30 bg-content/10 text-content"
                      : "border-content/15 bg-content/[.045] text-content/70 hover:bg-content/[.075]"
                  } disabled:opacity-40`}
                >
                  <span aria-hidden="true">{selected ? "−" : "+"}</span>
                  {option.label}
                </button>
              );
            })}
          </div>

          <textarea
            ref={textarea}
            value={details}
            maxLength={5000}
            placeholder="Share details (required)"
            aria-label="Feedback details"
            disabled={sending}
            onChange={(event) => setDetails(event.target.value)}
            className="min-h-32 w-full resize-y rounded-md border border-stroke bg-background-base px-3 py-2 text-[13px] leading-relaxed text-content placeholder:text-content-muted focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
          />

          <p className="text-[12px] leading-relaxed text-content-muted">
            Diagnostics include app version, OS, provider/model, modes, and
            session state — never prompts, messages, paths, or logs.
          </p>

          {analyticsEnabled() && <label className="flex items-start gap-2 text-[12px] text-content">
            <input type="checkbox" checked={linkAnalytics} disabled={sending} onChange={(event) => setLinkAnalytics(event.target.checked)} />
            <span>Link this report to my anonymous analytics for troubleshooting</span>
          </label>}

          {analyticsEnabled() && <label className="flex items-start gap-2 text-[12px] text-content">
            <input type="checkbox" checked={allowReply} disabled={sending} onChange={(event) => setAllowReply(event.target.checked)} />
            <span>Let the team reply to me in this app</span>
          </label>}

          {analyticsEnabled() && (
            <div className="rounded-md border border-stroke bg-background-base p-2">
              <p className="text-[12px] font-medium text-content">Diagnostic attachments</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-content-muted">
                Text files only, up to five and 20 KB each. They are redacted again by
                the server, every access is logged and they expire after seven days.
              </p>
              {allowReply ? (
                <>
                  <input
                    type="file"
                    multiple
                    accept=".txt,.log,.md,.json,.csv,.out"
                    aria-label="Diagnostic attachments"
                    disabled={busy}
                    onChange={(event) => {
                      void addFiles(event.target.files);
                      event.target.value = "";
                    }}
                    className="mt-2 block w-full text-[11px] text-content-muted file:mr-2 file:rounded-md file:border file:border-stroke file:bg-content/[.045] file:px-2 file:py-1 file:text-[11px] file:text-content"
                  />
                  {files.map((file) => (
                    <div key={file.name} className="mt-1 flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-content">{file.name}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setFiles((previous) => previous.filter((item) => item.name !== file.name))}
                        className="text-[11px] text-content-muted hover:text-content"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <p className="mt-1 text-[11px] leading-relaxed text-content-muted">
                  Turn on “Let the team reply to me in this app” to attach files.
                </p>
              )}
              {attachmentError ? (
                <p role="alert" className="mt-1 text-[11px] text-state-danger">
                  {attachmentError}
                </p>
              ) : null}
            </div>
          )}

          {error ? (
            <p
              role="alert"
              className="rounded-md border border-state-danger/30 bg-state-danger/10 p-2 text-[12px] text-state-danger"
            >
              Could not send feedback. {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground hover:brightness-110 disabled:cursor-default disabled:opacity-40"
          >
            {sending ? (
              <>
                <Loader className="size-3.5 animate-spin" aria-hidden />
                Sending…
              </>
            ) : (
              "Submit"
            )}
          </button>
        </form>
      )}
    </Modal>
  );
}
