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
  const [edge, setEdge] = useState<"left" | "right">("right");
  const [autoHide, setAutoHide] = useState(true);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const loadRoster = async () => {
      try {
        const [snapshot, channels] = await Promise.all([
          invoke<{ profiles?: TeammateProfile[] }>("teammates_snapshot").catch(() => null),
          invoke<CrewChannelRecord[]>("teammates_channels_list").catch(() => [] as CrewChannelRecord[]),
        ]);
        if (disposed) return;
        const profiles = Array.isArray(snapshot?.profiles) ? snapshot.profiles : [];
        const nextSeats: AgentDockSeat[] = [
          ...profiles.map((p) => ({
            kind: "teammate" as const,
            id: p.id,
            name: p.name,
            mascot: p.mascot,
            status: p.status,
          })),
          ...(Array.isArray(channels) ? channels : []).map((c) => ({
            kind: "channel" as const,
            id: c.channelId,
            name: c.name,
          })),
        ];
        setSeats(nextSeats);
      } catch {
      }
    };
    void loadRoster();
    let unlistenCfg: (() => void) | undefined;
    let unlistenChanged: (() => void) | undefined;
    void listen<{ edge?: "left" | "right"; autoHide?: boolean }>("crew_agent_dock_config", (ev) => {
      if (disposed || !ev.payload) return;
      if (ev.payload.edge === "left" || ev.payload.edge === "right") setEdge(ev.payload.edge);
      if (typeof ev.payload.autoHide === "boolean") setAutoHide(ev.payload.autoHide);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenCfg = fn;
      })
      .catch(() => {});
    void listen("teammates_changed", () => {
      void loadRoster();
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenChanged = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlistenCfg?.();
      unlistenChanged?.();
    };
  }, []);

  return (
    <AgentDockApp
      seats={seats}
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

const root = document.getElementById("root");
if (root) createRoot(root).render(<AgentDockBootstrap />);
