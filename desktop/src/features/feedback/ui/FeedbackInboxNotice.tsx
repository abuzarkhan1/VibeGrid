import { useEffect, useMemo, useState } from "react";
import { Modal } from "../../../shared/ui/Modal";
import {
  FEEDBACK_INBOX_CHANGE_EVENT,
  markFeedbackRepliesSeen,
  pollFeedbackInbox,
} from "../model/feedbackInbox";
import type { FeedbackReply } from "../model/feedback";

export function FeedbackInboxNotice() {
  const [unread, setUnread] = useState<FeedbackReply[]>([]);
  const [all, setAll] = useState<FeedbackReply[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await pollFeedbackInbox();
        if (!active) return;
        setAll(result.replies);
        setUnread(result.unread);
      } catch {
        if (active) setUnread([]);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5 * 60_000);
    const online = () => void refresh();
    window.addEventListener("online", online);
    window.addEventListener(FEEDBACK_INBOX_CHANGE_EVENT, online);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", online);
      window.removeEventListener(FEEDBACK_INBOX_CHANGE_EVENT, online);
    };
  }, []);

  const groups = useMemo(() => {
    const map = new Map<string, FeedbackReply[]>();
    for (const reply of all) {
      const group = map.get(reply.feedbackId) ?? [];
      group.push(reply);
      map.set(reply.feedbackId, group);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [all]);

  if (!unread.length && !open) return null;

  return (
    <>
      {unread.length > 0 && !open ? (
        <div role="status" className="flex items-center justify-between gap-3 border-b border-content/10 bg-accent/10 px-4 py-2 text-[12px] text-content">
          <span>{unread.length} support {unread.length === 1 ? "reply" : "replies"}</span>
          <button type="button" className="rounded px-2 py-1 text-content hover:bg-content/10" onClick={() => setOpen(true)}>
            View
          </button>
        </div>
      ) : null}
      {open ? (
        <Modal title="Support replies" size="md" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-4 px-5 py-4">
            {groups.length === 0 ? (
              <p className="text-[12px] text-content-muted">No replies yet.</p>
            ) : groups.map(([feedbackId, replies]) => (
              <section key={feedbackId} className="rounded-lg border border-stroke p-3">
                <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-content-muted">
                  Report {feedbackId.slice(0, 8)}
                </h3>
                <div className="flex flex-col gap-2">
                  {replies.map((reply) => (
                    <div key={reply.id} className="rounded-md bg-content/[.04] p-2">
                      <p className="text-[11px] text-content-muted">{new Date(reply.createdAt).toLocaleString()}</p>
                      <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-content">{reply.body}</p>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            <div className="flex justify-end">
              <button
                type="button"
                className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground"
                onClick={() => {
                  void markFeedbackRepliesSeen(all.map((reply) => reply.id)).finally(() => {
                    setUnread([]);
                    setOpen(false);
                  });
                }}
              >
                Done
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
