import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import { Check, MessageSquare, Sparkles, X } from "../../../shared/ui/icons";

export type DynamicIslandState = {
  readonly mode: "idle" | "working" | "message" | "question" | "approval" | "failed";
  readonly teammateId?: string | null;
  readonly teammateName?: string | null;
  readonly summary?: string | null;
  readonly pendingCount: number;
  readonly requestId?: number | null;
  readonly sessionId?: string | null;
};

const IDLE_STATE: DynamicIslandState = {
  mode: "idle",
  pendingCount: 0,
};

export function DynamicIslandApp({
  initialState,
}: {
  readonly initialState?: DynamicIslandState | undefined;
}) {
  const [state, setState] = useState<DynamicIslandState>(initialState ?? IDLE_STATE);
  const [expanded, setExpanded] = useState(false);
  const [replyText, setReplyText] = useState("");

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void invoke<DynamicIslandState>("dynamic_island_get_state")
      .then((s) => {
        if (!disposed && s?.mode) setState(s);
      })
      .catch(() => {});
    void listen<DynamicIslandState>("crew_dynamic_island_state", (ev) => {
      if (!disposed && ev.payload) setState(ev.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const setInteractive = (interactive: boolean) => {
    if (isTauri()) {
      void invoke("dynamic_island_set_interactive", { interactive }).catch(() => {});
    }
  };

  const dispatchAction = (action: Record<string, unknown>) => {
    if (isTauri()) {
      void invoke("dynamic_island_action", { action }).catch(() => {});
    }
  };

  const isApproval = state.mode === "approval";
  const isWorking = state.mode === "working";
  const isIdle = state.mode === "idle";

  return (
    <div
      className="tm flex h-full w-full items-start justify-center pt-1.5"
      onMouseEnter={() => {
        setInteractive(true);
        setExpanded(true);
      }}
      onMouseLeave={() => {
        setExpanded(false);
        setInteractive(false);
      }}
    >
      <div
        role="region"
        aria-label="Crew Dynamic Island"
        data-island-mode={state.mode}
        data-island-expanded={expanded ? "true" : "false"}
        className={`flex flex-col overflow-hidden rounded-[22px] border border-white/12 bg-[#0b0b0d]/95 text-white shadow-2xl backdrop-blur-xl transition-all duration-200 ${
          expanded ? "w-[360px] px-4 py-3" : "w-[216px] px-3 py-1.5"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`tm-dot shrink-0 ${
                isApproval
                  ? "tm-dot--waiting"
                  : isWorking
                    ? "tm-dot--working tm-dot--pulse"
                    : state.mode === "failed"
                      ? "bg-[#ef4444]"
                      : "bg-white/40"
              }`}
            />
            <span className="truncate text-[12px] font-semibold">
              {state.teammateName || (isIdle ? "Crew ready ✨" : "Crew")}
            </span>
          </div>
          <span className="shrink-0 text-[10.5px] font-medium text-white/65">
            {isApproval
              ? "Needs approval"
              : isWorking
                ? "Working"
                : state.mode === "question"
                  ? "Question"
                  : state.mode === "message"
                    ? "New reply"
                    : state.mode === "failed"
                      ? "Failed"
                      : "Idle"}
          </span>
        </div>

        {expanded ? (
          <div className="mt-2.5 flex flex-col gap-2">
            <p className="m-0 line-clamp-2 text-[12px] leading-snug text-white/80">
              {state.summary || "Your Crew is standing by. Click to jump into Mission Control."}
            </p>
            {isApproval && state.sessionId && state.requestId != null ? (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() =>
                    dispatchAction({
                      kind: "approve",
                      sessionId: state.sessionId,
                      requestId: state.requestId,
                      decision: "deny",
                    })
                  }
                >
                  <X className="size-3" />
                  Deny
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--primary"
                  onClick={() =>
                    dispatchAction({
                      kind: "approve",
                      sessionId: state.sessionId,
                      requestId: state.requestId,
                      decision: "allow",
                    })
                  }
                >
                  <Check className="size-3" />
                  Approve
                </button>
              </div>
            ) : state.mode === "message" || state.mode === "question" ? (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = replyText.trim();
                  if (!clean || !state.teammateId) return;
                  dispatchAction({
                    kind: "reply",
                    teammateId: state.teammateId,
                    text: clean,
                  });
                  setReplyText("");
                }}
              >
                <input
                  type="text"
                  className="h-7 flex-1 rounded-full border border-white/15 bg-white/10 px-3 text-[12px] text-white placeholder:text-white/45 focus:outline-none"
                  placeholder={`Reply to ${state.teammateName || "Crew"}…`}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <button type="submit" className="tm-btn tm-btn--sm tm-btn--primary">
                  Send
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() =>
                    dispatchAction({
                      kind: "open",
                      teammateId: state.teammateId ?? "__hq__",
                    })
                  }
                >
                  {state.teammateId ? <MessageSquare className="size-3" /> : <Sparkles className="size-3" />}
                  Open
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
