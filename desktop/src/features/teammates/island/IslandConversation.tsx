import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { IslandRow } from "./islandActivity";

export function Transcript({ row }: { row: IslandRow }) {
  const area = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [timeout, setTimeoutState] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTimeoutState(true), 4000);
    return () => clearTimeout(t);
  }, []);
  useLayoutEffect(() => {
    const el = area.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [row.chat]);
  if (!row.chat)
    return (
      <p className="vi-prompt">
        {timeout
          ? "Chat unavailable. Open the session to continue."
          : "Loading conversation…"}
      </p>
    );
  return (
    <div
      ref={area}
      className="vi-transcript"
      aria-label="Recent conversation"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
      }}
    >
      {row.chat.lines.length === 0 && <small>Waiting for a response…</small>}
      {row.chat.lines.map((line) =>
        line.role === "tool" ? (
          <details key={line.id}>
            <summary>
              {line.text} <small data-mode={line.status}>{line.status}</small>
            </summary>
            <code>{line.detail}</code>
          </details>
        ) : (
          <p key={line.id} data-role={line.role}>
            {line.role === "plan" && <strong>Plan · </strong>}
            {line.text}
          </p>
        ),
      )}
    </div>
  );
}

export function Composer({ row }: { row: IslandRow }) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const token = useRef("");
  const timer = useRef<number | undefined>(undefined);
  function finish(id: string, ok: boolean) {
    if (!id || token.current !== id) return;
    token.current = "";
    clearTimeout(timer.current);
    setPending(false);
    if (ok) setDraft("");
    else
      setError(
        "Couldn’t confirm the action. Check the session before retrying.",
      );
  }
  useEffect(() => {
    const sub = listen<{ token: string; ok: boolean }>("island-result", (e) =>
      finish(e.payload.token, e.payload.ok),
    );
    return () => {
      clearTimeout(timer.current);
      void sub.then((off) => off()).catch(() => {});
    };
  }, []);
  const text = draft.trim();
  const stopping = !!row.chat?.busy && !text;
  async function submit() {
    if (token.current || (!text && !stopping) || !row.chat) return;
    const id = crypto.randomUUID();
    token.current = id;
    setPending(true);
    setError("");
    timer.current = window.setTimeout(() => finish(id, false), 10000);
    try {
      await invoke("dynamic_island_action", {
        action: { kind: stopping ? "stop" : "send", row, token: id, text },
      });
    } catch {
      finish(id, false);
    }
  }
  if (
    row.taskId ||
    !row.chat ||
    row.mode === "approval" ||
    row.mode === "question"
  )
    return null;
  return (
    <div className="vi-compose">
      {error && <p role="alert">{error}</p>}
      {row.chat.queued > 0 && <small>{row.chat.queued} queued</small>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          rows={1}
          maxLength={8000}
          readOnly={pending}
          value={draft}
          aria-label="Message"
          placeholder={
            row.chat.busy ? "Give a follow-up instruction…" : "Reply…"
          }
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              if (text) void submit();
            }
          }}
        />
        <button
          disabled={pending || (!text && !stopping)}
          aria-label={stopping ? "Stop generation" : "Send message"}
          title={stopping ? "Stop generation" : "Send message"}
        >
          {pending ? "…" : stopping ? "■" : "↑"}
        </button>
      </form>
    </div>
  );
}
