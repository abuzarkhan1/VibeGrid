import {useIslandPreferences} from "./islandPreferences";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { formatLiveElapsed } from "../../sessions/model/liveAgents";
import { Mascot } from "../kit/Mascot";
import { Check, ChevronDown, ChevronUp } from "../../../shared/ui/icons";
import { priority, orderRows, type IslandRow } from "./islandActivity";
import type { IslandAction } from "./islandActions";
import { Composer, Transcript } from "./IslandConversation";
import "../styles/teammates.css";
import "./island.css";

const labels = {
  plan: "Plan ready",
  approval: "Needs approval",
  question: "Needs input",
  working: "Working",
  completed: "Finished",
  failed: "Failed",
  stopped: "Stopped",
  queued: "Queued",
};
function badgeText(rows: IslandRow[]) {
  const first = rows[0];
  const needs = rows.filter(
    (r) => r.mode === "approval" || r.mode === "question" || r.mode === "plan",
  ).length;
  if (needs > 1) return needs + " need you";

  if (first.mode === "working" || first.mode === "queued") {
    const n = rows.filter((r) => r.mode === first.mode).length;
    if (n > 1) return n + " " + labels[first.mode].toLowerCase();
  }
  return labels[first.mode];
}

function Icon({ row }: { row: IslandRow }) {
  return (
    <span className="vi-icon" aria-hidden>
      {row.mascot ? (
        <Mascot {...row.mascot} still size="pill" seed={row.teammateId} />
      ) : row.harness ? (
        <HarnessIcon harness={row.harness} className="size-4" />
      ) : row.teammateId ? (
        "C"
      ) : (
        "V"
      )}
    </span>
  );
}

function Elapsed({ row }: { row: IslandRow }) {
  const [now, setNow] = useState(Date.now);
  const live = row.mode === "working" && row.startedAt;
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  if (!live && !row.durationMs) return null;
  const ms = row.durationMs ?? Math.max(0, now - row.startedAt!);
  return <time>{formatLiveElapsed(0, ms)}</time>;
}

function group(row: IslandRow) {
  switch (row.mode) {
    case "question":
    case "approval":
    case "plan":
      return "Needs you";
    case "working":
    case "queued":
      return "In progress";
    case "failed":
    case "stopped":
      return "Needs review";
    default:
      return "Ready for review";
  }
}

function Activity({
  row,
  inspect,
  detail = false,
}: {
  row: IslandRow;
  inspect?: () => void;
  detail?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  async function send(action: Omit<IslandAction, "row">) {
    if (busy && action.kind !== "open") return;
    setError("");
    setBusy(true);
    try {
      await invoke("dynamic_island_action", { action: { ...action, row } });
      if (action.kind === "open") {
        setBusy(false);
        return;
      }
      reset.current = window.setTimeout(() => {
        setBusy(false);
        setError("Still waiting. Open the session to review.");
      }, 4500);
    } catch {
      setBusy(false);
      setError("Could not send. Check the session.");
    }
  }
  const needs = row.mode === "approval" || row.mode === "question";
  return (
    <li className="vi-row" data-mode={row.mode}>
      <button
        className="vi-open"
        onClick={() =>
          row.preview && inspect ? inspect() : void send({ kind: "open" })
        }
        title={
          (row.preview && inspect ? "View conversation · " : "Open ") +
          row.title
        }
      >
        <Icon row={row} />
        <span className="vi-info">
          <strong>{row.title}</strong>
          {row.project && <small>{row.project}</small>}
        </span>
        <span className="vi-note">
          {labels[row.mode]}
          <Elapsed row={row} />
        </span>
        <span aria-hidden>{row.preview && inspect ? "›" : "↗"}</span>
      </button>
      {detail && <Transcript row={row} />}
      {row.summary && (needs || !detail) && (
        <p className={needs ? "vi-prompt" : "vi-activity"}>{row.summary}</p>
      )}
      {needs && (
        <div className="vi-actions">
          {(!detail || (!row.quick && !row.options && !row.freeText)) && (
            <button onClick={() => void send({ kind: "open" })}>
              {row.quick || row.options || row.freeText
                ? "Open"
                : "Review in " + (row.teammateId ? "Crew" : "Chat")}
            </button>
          )}
          {row.quick && (
            <>
              <button
                disabled={busy}
                onClick={() => void send({ kind: "approve", decision: "deny" })}
              >
                Deny
              </button>
              <button
                disabled={busy}
                className="vi-primary"
                onClick={() =>
                  void send({ kind: "approve", decision: "allow" })
                }
              >
                Approve once
              </button>
            </>
          )}
          {row.options?.map((o) => (
            <button
              key={o.id}
              disabled={busy}
              onClick={() => void send({ kind: "answer", option: o.id })}
            >
              {o.label}
            </button>
          ))}
          {row.freeText && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) void send({ kind: "answer", text });
              }}
            >
              <input
                aria-label={"Answer " + row.title}
                placeholder="Type your answer"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={busy}
              />
              <button className="vi-primary" disabled={busy || !text.trim()}>
                Send
              </button>
            </form>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

export function DynamicIslandApp({
  initialRows = [],
}: {
  initialRows?: IslandRow[];
}) {
  const prefs=useIslandPreferences();
  const [rows, setRows] = useState(initialRows);
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const order = useRef<string[]>([]);
  const [notch, setNotch] = useState(0);
  const [selected, setSelected] = useState("");
  const [detached, setDetached] = useState(false);
  const [openError, setOpenError] = useState(false);
  const identity = (r: IslandRow) =>
    JSON.stringify([r.owner, r.id, r.sessionId]);
  const current = rows.find((r) => r.preview && identity(r) === selected);
  const visible = rows.length > 0;
  const attached = notch > 0 && !detached;
  function back() {
    setSelected("");
    setOpenError(false);
    setDetached(false);
  }
  useEffect(() => {
    if (!current?.owner) {
      if (selected) back();
      return;
    }
    const owner = current.owner;
    void emitTo(owner, "island-selection", current.id).catch(() => {});
    return () => {
      void emitTo(owner, "island-selection", "").catch(() => {});
    };
  }, [selected, current?.owner, current?.id]);
  useEffect(() => {
    if (!isTauri()) return;
    let changed = false;
    const sub = listen<number>("island-notch", (e) => {
      changed = true;
      setNotch(e.payload);
    });
    void sub
      .then(() => invoke<number>("dynamic_island_notch"))
      .then((n) => {
        if (!changed) setNotch(n || 0);
      })
      .catch(() => {});
    return () => {
      void sub.then((off) => off()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!expanded || detached || (pinned && !selected)) return;
    const blur = () => {
      const draft = panel.current?.querySelector<
        HTMLTextAreaElement | HTMLInputElement
      >("textarea, input");
      if (!draft?.value && !panel.current?.matches(":hover")) close();
    };
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  }, [expanded, detached, pinned, selected]);
  const closing = useRef<Animation | null>(null);
  function collapse() {
    const el = panel.current;
    if (
      !el ||
      detached ||
      !el.animate ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "reduced"
    ) {
      close();
      return;
    }
    closing.current?.cancel();
    const animation = el.animate(
      [
        { clipPath: "inset(0 round 0 0 26px 26px)" },
        { clipPath: "inset(0 15% calc(100% - 38px) round 0 0 16px 16px)" },
      ],
      { duration: 175, easing: "cubic-bezier(.45,0,.45,1)" },
    );
    closing.current = animation;
    animation.onfinish = close;
  }
  function close() {
    closing.current?.cancel();
    closing.current = null;
    back();
    clearTimeout(timer.current);
    setExpanded(false);
    setPinned(false);
    order.current = [];
  }
  function pin() {
    closing.current?.cancel();
    clearTimeout(timer.current);
    setExpanded(true);
    setPinned(true);
  }
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false,
      updated = false;
    const apply = (items: IslandRow[]) => {
      if (disposed) return;
      const sorted = orderRows(items);
      if (!sorted.length) close();
      setRows(sorted);
    };
    const sub = listen<IslandRow[]>("crew_dynamic_island_state", (e) => {
      updated = true;
      apply(e.payload);
    });
    void sub
      .then(() => invoke<IslandRow[]>("dynamic_island_get_state"))
      .then((data) => {
        if (!updated) apply(data);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      void sub.then((stop) => stop()).catch(() => {});
    };
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!isTauri() || !visible || !panel.current) return;
    const el = panel.current;
    const resize = () => {
      const height = el.offsetHeight + (attached ? 0 : 6);
      void invoke("dynamic_island_set_interactive", {
        interactive: expanded,
        detached,
        height,
      }).catch(() => {});
    };
    resize();
    if (!expanded || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, visible, attached, detached]);
  useEffect(() => {
    if (!expanded) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selected) back();
        else close();
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [expanded, selected, detached]);
  if (!visible) return prefs.enabled && prefs.showIdle ? <div role="status" aria-label="No visible sessions" style={{background:"black",color:"#aaa",height:"100vh",display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 18px",borderRadius:attached?"0 0 14px 14px":"999px"}}><span>◉</span><small>Idle</small></div>:null;
  const head = current ?? rows[0];
  const status = current ? labels[current.mode] : badgeText(rows);
  const single = rows.length === 1;
  const ranks = new Map(order.current.map((id, i) => [id, i]));
  const sorted =
    expanded && ranks.size
      ? [...rows].sort((a, b) =>
          group(a) === group(b)
            ? (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)
            : priority.indexOf(a.mode) - priority.indexOf(b.mode),
        )
      : rows;
  return (
    <div
      ref={panel}
      className="vi"
      data-notch={attached}
      data-detached={detached}
      style={{ "--cutout": notch + "px" } as React.CSSProperties}
      role="region"
      aria-label={"VibeGrid Island · " + status}
      data-mode={head.mode}
      data-island-expanded={expanded}
      data-pinned={pinned}
      onMouseEnter={() => {
        if (!pinned) closing.current?.cancel();
        clearTimeout(timer.current);
        if (!expanded)
          timer.current = window.setTimeout(() => setExpanded(true), 90);
      }}
      onMouseLeave={() => {
        clearTimeout(timer.current);
        if (expanded && !pinned)
          timer.current = window.setTimeout(collapse, 240);
      }}
    >
      <button
        ref={button}
        className="vi-head"
        aria-expanded={expanded}
        aria-label={
          pinned
            ? "Collapse activity"
            : expanded
              ? "Keep activity open"
              : "Show activity"
        }
        onClick={() => (pinned ? collapse() : pin())}
      >
        {expanded ? (
          <strong>VibeGrid</strong>
        ) : attached ? (
          <>
            <Icon row={head} />
            <span
              className="vi-status"
              role="status"
              key={head.mode + rows.length}
              title={badgeText(rows)}
            >
              <i />
              {rows.length}
            </span>
          </>
        ) : (
          <span className="vi-icons">
            {rows.slice(0, 3).map((row) => (
              <Icon key={row.id} row={row} />
            ))}
            {rows.length > 3 && <span>+{rows.length - 3}</span>}
          </span>
        )}
        {!attached && !expanded && single && (
          <strong>
            {head.mode === "working" && head.summary
              ? head.summary
              : head.title}
          </strong>
        )}
        {(expanded || !attached) && (
          <>
            <span className="vi-status" role="status" key={head.mode}>
              {head.mode === "completed" ? <Check className="size-3" /> : <i />}
              {attached && status === "Needs approval" ? "Approval" : status}
            </span>
            {!attached && !expanded && single && <Elapsed row={head} />}
            {expanded ? (
              <ChevronUp className="size-3" />
            ) : (
              <ChevronDown className="size-3" />
            )}
          </>
        )}
      </button>
      {expanded && current && (
        <div className="vi-detail">
          <div className="vi-nav">
            <button onClick={back}>‹ Activity</button>
            <span data-tauri-drag-region={detached ? "" : undefined}>
              {detached ? "⠿" : ""}
            </span>
            <button onClick={() => setDetached(!detached)}>
              {detached ? "Dock" : "Pop out"}
            </button>
            <button
              onClick={() =>
                void invoke("dynamic_island_action", {
                  action: { row: current, kind: "open" },
                })
                  .then(close)
                  .catch(() => setOpenError(true))
              }
            >
              Open {current.teammateId ? "Crew" : "Chat"} ↗
            </button>
          </div>
          {openError && (
            <p role="alert">
              Session changed. Return to activity and try again.
            </p>
          )}
          <ul>
            <Activity
              key={JSON.stringify([
                selected,
                current.requestId,
                current.blockId,
              ])}
              row={current}
              detail
            />
          </ul>
          <Composer key={selected} row={current} />
        </div>
      )}
      {expanded && !current && (
        <ul
          onPointerEnter={() => {
            order.current = sorted.map((r) => r.id);
          }}
          onFocus={() => {
            pin();
            order.current = sorted.map((r) => r.id);
          }}
        >
          {sorted.map((row, index) => (
            <Fragment key={identity(row)}>
              {(!index || group(sorted[index - 1]) !== group(row)) && (
                <li className="vi-section">{group(row)}</li>
              )}
              <Activity
                inspect={() => {
                  pin();
                  setSelected(identity(row));
                }}
                key={JSON.stringify([
                  row.owner,
                  row.id,
                  row.mode,
                  row.requestId,
                  row.blockId,
                  row.questionId,
                ])}
                row={row}
              />
            </Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}
