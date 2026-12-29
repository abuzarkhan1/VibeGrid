import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { CornerDownRight, MessageMultiple, X } from "../../../shared/ui/icons";
import { Mascot } from "../kit/Mascot";
import type { TeammateMascot } from "../model/types";
import {
  SPRING_LIQUID_CLOSE,
  SPRING_LIQUID_OPEN,
  SpringSolver,
} from "./liquidPhysics";

export type AgentDockSeat =
  | {
      readonly kind: "teammate";
      readonly id: string;
      readonly name: string;
      readonly mascot: TeammateMascot;
      readonly status: "idle" | "working" | "waiting" | "paused";
      readonly unread?: boolean;
    }
  | {
      readonly kind: "channel";
      readonly id: string;
      readonly name: string;
      readonly unread?: boolean;
    };

export function AgentDockApp({
  seats,
  edge = "right",
  autoHide = true,
  shelf = [],
  onOpenTask,
  onDismissTask,
  onSend,
}: {
  readonly seats: readonly AgentDockSeat[];
  readonly edge?: "left" | "right";
  readonly autoHide?: boolean;
  readonly shelf?: readonly { taskId: string; title: string }[];
  readonly onOpenTask?: (id: string) => void;
  readonly onDismissTask?: (id: string) => void;
  readonly onSend?: ((seat: AgentDockSeat, text: string) => void) | undefined;
}) {
  const hideTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem("crew:dockPins") || "[]");
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  });
  const [order, setOrder] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem("crew:dockOrder") || "[]");
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  });
  const pin = (key: string, before?: string) => {
    const next = pins.filter((id) => id !== key);
    if (before) {
      const ids = [...seats]
        .sort((a, b) => rank(a) - rank(b))
        .map((s) => s.kind + ":" + s.id);
      const index = ids.indexOf(before);
      ids.splice(ids.indexOf(key), 1);
      ids.splice(index, 0, key);
      setOrder(ids);
      try {
        localStorage.setItem("crew:dockOrder", JSON.stringify(ids));
      } catch {
      }
      if (pins.includes(before))
        next.splice(
          ids.filter((id) => next.includes(id) && ids.indexOf(id) < index)
            .length,
          0,
          key,
        );
    } else if (!pins.includes(key)) next.push(key);
    setPins(next);
    try {
      localStorage.setItem("crew:dockPins", JSON.stringify(next));
    } catch {
    }
  };
  const rank = (s: AgentDockSeat) => {
    const i = pins.indexOf(s.kind + ":" + s.id);
    const pos = order.indexOf(s.kind + ":" + s.id);
    return i >= 0 ? i : pos < 0 ? Infinity : pins.length + pos;
  };
  const [tucked, setTucked] = useState(autoHide);
  useEffect(() => {
    if (!autoHide) {
      clearTimeout(hideTimer.current);
      setTucked(false);
    }
  }, [autoHide]);
  const [openSeatKey, setOpenSeatKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [springProgress, setSpringProgress] = useState(autoHide ? 0 : 1);
  const solverRef = useRef(
    new SpringSolver(autoHide ? 0 : 1, SPRING_LIQUID_OPEN),
  );

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const solver = solverRef.current;
    solver.to(
      tucked ? 0 : 1,
      Boolean(reduced),
      tucked ? SPRING_LIQUID_CLOSE : SPRING_LIQUID_OPEN,
    );
    if (reduced) {
      setSpringProgress(solver.value);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const moving = solver.step(dt);
      setSpringProgress(solver.value);
      if (moving) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [tucked]);

  const activeSeat =
    seats.find((s) => `${s.kind}:${s.id}` === openSeatKey) ?? null;

  const setInteractive = (interactive: boolean) => {
    if (isTauri()) {
      void invoke("agent_dock_set_interactive", { interactive, edge }).catch(
        () => {},
      );
    }
  };

  return (
    <div
      className={`tm flex h-full w-full items-center ${
        edge === "left" ? "justify-start" : "justify-end"
      }`}
      onMouseEnter={() => {
        clearTimeout(hideTimer.current);
        setTucked(false);
        if (openSeatKey) setInteractive(true);
      }}
      onMouseLeave={() => {
        if (!openSeatKey) {
          setInteractive(false);
          if (autoHide)
            hideTimer.current = window.setTimeout(() => setTucked(true), 900);
        }
      }}
    >
      {openSeatKey === "finished" && (
        <section
          aria-label="Finished tasks"
          className="mx-1 w-64 rounded-2xl border border-[var(--tm-border)] bg-surface p-3 text-xs shadow-xl"
        >
          <div className="flex justify-between">
            <strong>Finished tasks</strong>
            <button
              aria-label="Close finished tasks"
              onClick={() => {
                setOpenSeatKey(null);
                setInteractive(false);
              }}
            >
              ×
            </button>
          </div>
          {shelf.map((task) => (
            <div key={task.taskId} className="mt-2 flex gap-2">
              <button
                className="flex-1 truncate text-left"
                title={task.title}
                onClick={() => {
                  onOpenTask?.(task.taskId);
                  setOpenSeatKey(null);
                  setInteractive(false);
                }}
              >
                {task.title}
              </button>
              <button
                aria-label={"Dismiss " + task.title}
                onClick={() => {
                  onDismissTask?.(task.taskId);
                  if (shelf.length === 1) {
                    setOpenSeatKey(null);
                    setInteractive(false);
                  }
                }}
              >
                ×
              </button>
            </div>
          ))}
        </section>
      )}
      {activeSeat ? (
        <div
          className="mr-2 flex w-72 flex-col overflow-hidden rounded-2xl border border-[var(--tm-border)] bg-surface/95 p-3 shadow-2xl backdrop-blur-xl"
          role="dialog"
          aria-label={`Quick chat with ${activeSeat.name}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate text-[13px] font-semibold text-content">
              {activeSeat.kind === "channel"
                ? `#${activeSeat.name}`
                : activeSeat.name}
            </span>
            <button
              type="button"
              className="tm-icon-btn size-6"
              aria-label="Close dock chat"
              onClick={() => {
                setOpenSeatKey(null);
                setInteractive(false);
              }}
            >
              <X className="size-3.5" />
            </button>
          </div>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = draft.trim();
              if (!clean) return;
              onSend?.(activeSeat, clean);
              setDraft("");
            }}
          >
            <input
              type="text"
              className="tm-input flex-1 text-[12px]"
              placeholder={`Message ${activeSeat.name}…`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              type="submit"
              className="tm-btn tm-btn--sm tm-btn--primary"
              aria-label="Send"
            >
              <CornerDownRight className="size-3" />
            </button>
          </form>
        </div>
      ) : null}

      {tucked ? (
        <button
          type="button"
          className="h-24 w-1.5 rounded-full bg-[var(--tm-accent)]/75 transition-all hover:w-2.5"
          aria-label="Expand Crew Dock"
          onClick={() => setTucked(false)}
        />
      ) : (
        <nav
          aria-label="Crew Agent Dock"
          className="flex max-h-[88%] flex-col items-center gap-2 overflow-y-auto rounded-full border border-[var(--tm-border)] bg-surface/92 px-2 py-2.5 shadow-2xl backdrop-blur-xl"
          style={{
            transform: `scale(${(0.92 + 0.08 * springProgress).toFixed(3)})`,
            opacity: Math.max(0.2, Math.min(1, springProgress)),
          }}
        >
          {shelf.length > 0 && (
            <button
              aria-label="Finished tasks"
              aria-expanded={openSeatKey === "finished"}
              className="size-10 shrink-0 rounded-full text-xs hover:bg-surface"
              onClick={() => {
                const show = openSeatKey !== "finished";
                setOpenSeatKey(show ? "finished" : null);
                setInteractive(show);
              }}
            >
              ✓ {shelf.length}
            </button>
          )}
          {[...seats]
            .sort((a, b) => rank(a) - rank(b))
            .map((seat) => {
              const key = `${seat.kind}:${seat.id}`;
              const isOpen = openSeatKey === key;
              return (
                <button
                  key={key}
                  draggable
                  onDragStart={(e) =>
                    e.dataTransfer.setData("application/x-crew-seat", key)
                  }
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData(
                      "application/x-crew-seat",
                    );
                    if (
                      id !== key &&
                      seats.some((s) => s.kind + ":" + s.id === id)
                    )
                      pin(id, key);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    pin(key);
                  }}
                  type="button"
                  className={`relative grid size-10 shrink-0 place-items-center rounded-full transition-transform hover:scale-105 ${
                    isOpen ? "ring-2 ring-[var(--tm-accent)]" : ""
                  }`}
                  title={
                    seat.name +
                    " · Right-click to " +
                    (pins.includes(key) ? "unpin" : "pin")
                  }
                  data-pinned={pins.includes(key)}
                  aria-label={
                    seat.kind === "channel"
                      ? `Open #${seat.name}`
                      : `Open ${seat.name}`
                  }
                  onClick={() => {
                    const next = isOpen ? null : key;
                    clearTimeout(hideTimer.current);
                    if (next !== openSeatKey) setDraft("");
                    setOpenSeatKey(next);
                    setInteractive(next !== null);
                  }}
                >
                  {pins.includes(key) && (
                    <span
                      aria-hidden
                      className="absolute -left-1 top-0 text-xs"
                    >
                      ★
                    </span>
                  )}
                  {seat.kind === "teammate" ? (
                    <Mascot
                      shape={seat.mascot.shape}
                      color={seat.mascot.color}
                      size={28}
                      mood={
                        seat.status === "working"
                          ? "working"
                          : seat.status === "waiting"
                            ? "waiting"
                            : "idle"
                      }
                      seed={seat.id}
                    />
                  ) : (
                    <span className="grid size-8 place-items-center rounded-full bg-content/10 text-content">
                      <MessageMultiple className="size-4" />
                    </span>
                  )}
                  {seat.unread ? (
                    <span className="tm-dot tm-dot--unread absolute right-0.5 top-0.5" />
                  ) : null}
                </button>
              );
            })}
        </nav>
      )}
    </div>
  );
}
