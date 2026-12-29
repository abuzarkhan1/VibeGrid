import { useEffect, useState, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { probeProviderAuthStatus } from "../../providers/model/providerAuthStatus";
import { selectedProviderAccountId } from "../../providers/model/providerAccounts";
import {
  allModels,
  subscribeModels,
  getModelSnapshot,
} from "../../sessions/model/models";
import { localChoices } from "../model/starterCrew";
import type {
  LocalModelServer,
  ProviderRuntimeStatus,
} from "./ProviderRuntimeDrawer";

type CLI = "claude" | "codex";
type Status =
  | "Checking…"
  | "Unverified"
  | "CLI missing"
  | "Sign in required"
  | "Connected"
  | "CLI installed";

export function useStarterEngines(active: boolean, project: string) {
  const [scan, setScan] = useState(0);
  const [servers, setServers] = useState<LocalModelServer[]>([]);
  const [statuses, setStatuses] = useState<Record<CLI, Status>>({
    claude: "Unverified",
    codex: "Unverified",
  });
  useSyncExternalStore(subscribeModels, getModelSnapshot);
  useEffect(() => {
    if (!active || !isTauri()) return;
    let disposed = false;
    setStatuses({ claude: "Checking…", codex: "Checking…" });
    setServers([]);
    void invoke<LocalModelServer[]>("provider_runtime_detect_local_servers")
      .then((rows) => {
        if (!disposed && Array.isArray(rows)) setServers(rows);
      })
      .catch(() => {});
    const runtimes = invoke<ProviderRuntimeStatus[]>(
      "provider_runtime_probe",
    ).catch(() => []);
    for (const id of ["claude", "codex"] as const) {
      void Promise.all([
        runtimes,
        probeProviderAuthStatus(
          id,
          selectedProviderAccountId(id, project || undefined),
        ),
      ]).then(([rows, auth]) => {
        if (disposed) return;
        const cli = Array.isArray(rows)
          ? rows.find((row) => row.providerId === id)
          : undefined;
        const status: Status =
          auth === "authenticated"
            ? "Connected"
            : auth === "unauthenticated"
              ? "Sign in required"
              : cli?.installed
                ? "CLI installed"
                : cli
                  ? "CLI missing"
                  : "Unverified";
        setStatuses((prev) => ({ ...prev, [id]: status }));
      });
    }
    return () => {
      disposed = true;
    };
  }, [active, project, scan]);

  return {
    statuses,
    choices: localChoices(allModels(), servers),
    detected: servers.some((s) => s.reachable && s.models.length),
    rescan: () => setScan((prev) => prev + 1),
  };
}
