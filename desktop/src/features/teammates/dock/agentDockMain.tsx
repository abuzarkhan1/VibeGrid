import { followSignatureUtilityStyle } from "../../settings/model/workspaceStyle";
import { followSignature } from "../../themes/signature/secondary";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../../../styles/index.css";
import type { TeammateProfile } from "../model/types";
import type { CrewChannelRecord } from "../model/crewChannels";
import { AgentDockApp, type AgentDockSeat } from "./AgentDockApp";

function AgentDockBootstrap() {
  const [seats, setSeats] = useState<AgentDockSeat[]>([]);
  const [edge, setEdge] = useState<"left" | "right">(() =>
    localStorage.getItem("vibegrid:crew-dock-edge") === "left"
      ? "left"
      : "right",
  );
  const [autoHide, setAutoHide] = useState(
    () => localStorage.getItem("crew:dockAutoHide") !== "0",
  );
  const [shelf, setShelf] = useState<{ taskId: string; title: string }[]>([]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const loadRoster = async () => {
      try {
        const [snapshot, channels] = await Promise.all([
          invoke<{ profiles?: TeammateProfile[] }>("teammates_snapshot").catch(
            () => null,
          ),
          invoke<CrewChannelRecord[]>("teammates_channels_list").catch(
            () => [] as CrewChannelRecord[],
          ),
        ]);
        if (disposed) return;
        const profiles = Array.isArray(snapshot?.profiles)
          ? snapshot.profiles
          : [];
        const nextSeats: AgentDockSeat[] = [
          ...profiles.map((p) => ({
            kind: "teammate" as const,
            id: p.id,
            name: p.name,
            mascot: p.mascot,
            status: p.status,
          })),
          ...(Array.isArray(channels) ? channels : [])
            .filter((c) => !c.archivedAt)
            .map((c) => ({
              kind: "channel" as const,
              id: c.channelId,
              name: c.name,
            })),
        ];
        setSeats(nextSeats);
      } catch {}
    };
    void loadRoster();
    let unlistenCfg: (() => void) | undefined;
    let unlistenChanged: (() => void) | undefined;
    void listen<{ edge?: "left" | "right"; autoHide?: boolean }>(
      "crew_agent_dock_config",
      (ev) => {
        if (disposed || !ev.payload) return;
        if (ev.payload.edge === "left" || ev.payload.edge === "right")
          setEdge(ev.payload.edge);
        if (typeof ev.payload.autoHide === "boolean")
          setAutoHide(ev.payload.autoHide);
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unlistenCfg = fn;
      })
      .catch(() => {});
    let refresh: number | undefined;
    const completed = new Set<string>();
    void listen<{
      kind: string;
      task?: { taskId: string; state: string; title: string };
    }>("teammates:event", ({ payload }) => {
      if (disposed) return;
      const task = payload.task;
      if (task?.state === "completed" && !completed.has(task.taskId)) {
        if (completed.size >= 100) completed.clear();
        completed.add(task.taskId);
        setShelf((old) =>
          [task, ...old.filter((t) => t.taskId !== task.taskId)].slice(0, 4),
        );
      }
      clearTimeout(refresh);
      refresh = window.setTimeout(loadRoster, 250);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenChanged = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      clearTimeout(refresh);
      unlistenCfg?.();
      unlistenChanged?.();
    };
  }, []);

  return (
    <AgentDockApp
      seats={seats}
      shelf={shelf}
      onOpenTask={(id) =>
        void invoke("agent_dock_action", {
          action: { type: "openTask", id },
        }).catch(() => {})
      }
      onDismissTask={(id) =>
        setShelf((old) => old.filter((t) => t.taskId !== id))
      }
      edge={edge}
      autoHide={autoHide}
      onSend={(seat, text) => {
        if (!isTauri()) return;
        void invoke("agent_dock_action", {
          action: { type: "send", kind: seat.kind, id: seat.id, text },
        }).catch(() => {});
      }}
    />
  );
}

followSignature();
followSignatureUtilityStyle();
const root = document.getElementById("root");
if (root) createRoot(root).render(<AgentDockBootstrap />);
